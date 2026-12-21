package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/connector"
	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
	"github.com/leeat/craftingtable/services/knowledge/internal/extract"
	"github.com/leeat/craftingtable/services/knowledge/internal/retrieval"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

type WorkerStore interface {
	ClaimNextJob(context.Context, time.Time, time.Duration) (store.JobClaim, error)
	CompleteIndex(context.Context, store.IndexCompletion) error
	FailJob(context.Context, store.JobFailure) error
	ListSourceChunks(context.Context, string) ([]domain.Chunk, error)
	MissingEmbeddingChunks(context.Context, string, string, int) ([]store.EmbeddingChunk, error)
	SaveEmbeddings(context.Context, string, int, []store.EmbeddingWrite) error
	CompleteEmbedding(context.Context, store.EmbeddingCompletion) error
}

type WorkerConfig struct {
	Store                   WorkerStore
	Connectors              *connector.Registry
	Extractor               extract.Extractor
	Provider                embedding.Provider
	EmbeddingProfile        string
	EmbeddingDimensions     int
	EmbeddingEnabled        bool
	IndexVersion            string
	ChunkerVersion          string
	BatchSize               int
	EmbeddingMaxConcurrency int
	IndexTimeout            time.Duration
	Lease                   time.Duration
	Now                     func() time.Time
}

type Worker struct {
	store                   WorkerStore
	connectors              *connector.Registry
	extractor               extract.Extractor
	provider                embedding.Provider
	embeddingProfile        string
	embeddingDimensions     int
	embeddingEnabled        bool
	indexVersion            string
	chunkerVersion          string
	batchSize               int
	embeddingMaxConcurrency int
	indexTimeout            time.Duration
	lease                   time.Duration
	now                     func() time.Time

	summaryMu   sync.Mutex
	heartbeatAt time.Time
	activeJobs  int
}

func NewWorker(config WorkerConfig) *Worker {
	indexVersion := config.IndexVersion
	if indexVersion == "" {
		indexVersion = domain.IndexVersion
	}
	chunkerVersion := config.ChunkerVersion
	if chunkerVersion == "" {
		chunkerVersion = domain.ChunkerVersion
	}
	batchSize := config.BatchSize
	if batchSize <= 0 || batchSize > 256 {
		batchSize = 32
	}
	embeddingMaxConcurrency := config.EmbeddingMaxConcurrency
	if embeddingMaxConcurrency <= 0 {
		embeddingMaxConcurrency = 2
	}
	if embeddingMaxConcurrency > 32 {
		embeddingMaxConcurrency = 32
	}
	indexTimeout := config.IndexTimeout
	if indexTimeout <= 0 {
		indexTimeout = 30 * time.Second
	}
	lease := config.Lease
	if lease <= 0 {
		lease = 30 * time.Second
	}
	now := config.Now
	if now == nil {
		now = func() time.Time { return time.Now().UTC() }
	}
	extractor := config.Extractor
	if extractor == nil {
		extractor = extract.New()
	}
	return &Worker{
		store:                   config.Store,
		connectors:              config.Connectors,
		extractor:               extractor,
		provider:                config.Provider,
		embeddingProfile:        config.EmbeddingProfile,
		embeddingDimensions:     config.EmbeddingDimensions,
		embeddingEnabled:        config.EmbeddingEnabled,
		indexVersion:            indexVersion,
		chunkerVersion:          chunkerVersion,
		batchSize:               batchSize,
		embeddingMaxConcurrency: embeddingMaxConcurrency,
		indexTimeout:            indexTimeout,
		lease:                   lease,
		now:                     now,
	}
}

func (w *Worker) ProcessNext(ctx context.Context) (bool, error) {
	w.recordHeartbeat(0)
	claim, err := w.store.ClaimNextJob(ctx, w.now(), w.lease)
	if errors.Is(err, store.ErrNoJob) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	w.recordHeartbeat(1)
	defer w.recordHeartbeat(0)
	var processErr error
	if claim.Job.Kind == domain.JobIndex {
		processErr = w.processIndex(ctx, claim)
	} else {
		processErr = w.processEmbedding(ctx, claim)
	}
	if processErr == nil {
		return true, nil
	}
	if ctx.Err() != nil || errors.Is(processErr, context.Canceled) {
		return true, nil
	}
	code, permanent := classifyJobError(claim.Job.Kind, processErr)
	if err := w.store.FailJob(ctx, store.JobFailure{
		JobID:     claim.Job.ID,
		SourceID:  claim.Source.ID,
		Kind:      claim.Job.Kind,
		Code:      code,
		Message:   processErr.Error(),
		Permanent: permanent,
		Now:       w.now(),
	}); err != nil {
		return true, err
	}
	return true, nil
}

func (w *Worker) Snapshot() (time.Time, int) {
	w.summaryMu.Lock()
	defer w.summaryMu.Unlock()
	return w.heartbeatAt, w.activeJobs
}

func (w *Worker) recordHeartbeat(active int) {
	w.summaryMu.Lock()
	w.heartbeatAt = w.now()
	w.activeJobs = active
	w.summaryMu.Unlock()
}

func (w *Worker) processIndex(ctx context.Context, claim store.JobClaim) error {
	source := claim.Source
	if source.IndexedVersion != "" &&
		source.SourceRevision == source.IndexedRevision &&
		source.IndexVersion == w.indexVersion &&
		source.ChunkerVersion == w.chunkerVersion {
		chunks, err := w.store.ListSourceChunks(ctx, source.ID)
		if err != nil {
			return err
		}
		return w.store.CompleteIndex(ctx, store.IndexCompletion{
			SourceID:         source.ID,
			JobID:            claim.Job.ID,
			TargetVersion:    claim.Job.TargetVersion,
			BuiltRevision:    source.IndexedRevision,
			IndexVersion:     w.indexVersion,
			ChunkerVersion:   w.chunkerVersion,
			MetadataOnly:     true,
			Chunks:           w.buildChunkInputs(source, chunks),
			EmbeddingProfile: w.embeddingProfile,
			EmbeddingEnabled: w.embeddingEnabled,
			Now:              w.now(),
		})
	}
	item, ok := w.connectors.Get(source.ConnectorID)
	if !ok {
		return &domain.ConnectorError{
			Kind: domain.ConnectorUnsupportedSource,
			Code: "CONNECTOR_NOT_FOUND",
		}
	}
	content, err := item.Open(ctx, sourceRef(source), source.SourceRevision)
	if err != nil {
		return err
	}
	revision := content.Revision
	if revision == "" {
		revision = source.SourceRevision
	}
	mimeType := content.MIMEType
	if mimeType == "" {
		mimeType = source.MIMEType
	}
	extracted, err := w.extractor.Extract(mimeType, content.Content)
	if err != nil {
		return err
	}
	contentVersion := revision + ":" + w.indexVersion + ":" + w.chunkerVersion
	chunks := retrieval.ChunkDocument(source.ID, contentVersion, []byte(extracted))
	return w.store.CompleteIndex(ctx, store.IndexCompletion{
		SourceID:         source.ID,
		JobID:            claim.Job.ID,
		TargetVersion:    claim.Job.TargetVersion,
		BuiltRevision:    revision,
		IndexVersion:     w.indexVersion,
		ChunkerVersion:   w.chunkerVersion,
		Chunks:           w.buildChunkInputs(source, chunks),
		EmbeddingProfile: w.embeddingProfile,
		EmbeddingEnabled: w.embeddingEnabled,
		Now:              w.now(),
	})
}

func (w *Worker) buildChunkInputs(
	source store.SourceRecord,
	chunks []domain.Chunk,
) []store.ChunkInput {
	pathTitles := make([]string, 0, len(source.Path))
	for _, segment := range source.Path {
		pathTitles = append(pathTitles, segment.Title)
	}
	titleTokens := retrieval.TokenText(source.Title)
	pathTokens := retrieval.TokenText(strings.Join(pathTitles, " "))
	result := make([]store.ChunkInput, 0, len(chunks))
	for _, chunk := range chunks {
		chunk.EmbeddingInputHash = embedding.HashInput(embedding.Input(
			source.Title,
			chunk.HeadingPath,
			chunk.Content,
		))
		result = append(result, store.ChunkInput{
			Chunk:         chunk,
			TitleTokens:   titleTokens,
			HeadingTokens: retrieval.TokenText(strings.Join(chunk.HeadingPath, " ")),
			PathTokens:    pathTokens,
			ContentTokens: retrieval.TokenText(chunk.Content),
		})
	}
	return result
}

func (w *Worker) processEmbedding(ctx context.Context, claim store.JobClaim) error {
	source := claim.Source
	if !w.embeddingEnabled || w.provider == nil || w.embeddingProfile == "" {
		return w.store.CompleteEmbedding(ctx, store.EmbeddingCompletion{
			SourceID:   source.ID,
			JobID:      claim.Job.ID,
			Profile:    w.embeddingProfile,
			Dimensions: w.embeddingDimensions,
			Enabled:    false,
			Now:        w.now(),
		})
	}
	wroteVectors := false
	fetchLimit := w.batchSize * w.embeddingMaxConcurrency
	if fetchLimit > 256 {
		fetchLimit = 256
	}
	for batch := 0; batch < 64; batch++ {
		targets, err := w.store.MissingEmbeddingChunks(
			ctx,
			source.ID,
			w.embeddingProfile,
			fetchLimit,
		)
		if err != nil {
			return err
		}
		if len(targets) == 0 {
			break
		}
		inputs, hashes := uniqueEmbeddingInputs(targets)
		embeddingBatches := splitEmbeddingBatches(
			inputs,
			hashes,
			w.batchSize,
		)
		results, batchErrors := w.embedBatches(ctx, embeddingBatches)
		writes := make([]store.EmbeddingWrite, 0, len(inputs))
		var firstBatchError error
		for index, current := range embeddingBatches {
			if batchErrors[index] != nil {
				if firstBatchError == nil {
					firstBatchError = batchErrors[index]
				}
				continue
			}
			for vectorIndex, vector := range results[index] {
				writes = append(writes, store.EmbeddingWrite{
					InputHash: current.hashes[vectorIndex],
					Vector:    vector,
				})
			}
		}
		if len(writes) > 0 {
			if err := w.store.SaveEmbeddings(
				ctx,
				w.embeddingProfile,
				w.embeddingDimensions,
				writes,
			); err != nil {
				return err
			}
			wroteVectors = true
		}
		if firstBatchError != nil {
			return firstBatchError
		}
	}
	return w.store.CompleteEmbedding(ctx, store.EmbeddingCompletion{
		SourceID:     source.ID,
		JobID:        claim.Job.ID,
		Profile:      w.embeddingProfile,
		Dimensions:   w.embeddingDimensions,
		Enabled:      true,
		WroteVectors: wroteVectors,
		Now:          w.now(),
	})
}

type embeddingBatch struct {
	inputs []string
	hashes []string
}

func splitEmbeddingBatches(
	inputs []string,
	hashes []string,
	batchSize int,
) []embeddingBatch {
	if batchSize <= 0 {
		batchSize = 32
	}
	result := make([]embeddingBatch, 0, (len(inputs)+batchSize-1)/batchSize)
	for start := 0; start < len(inputs); start += batchSize {
		end := start + batchSize
		if end > len(inputs) {
			end = len(inputs)
		}
		result = append(result, embeddingBatch{
			inputs: inputs[start:end],
			hashes: hashes[start:end],
		})
	}
	return result
}

func (w *Worker) embedBatches(
	ctx context.Context,
	batches []embeddingBatch,
) ([][][]float32, []error) {
	results := make([][][]float32, len(batches))
	errs := make([]error, len(batches))
	semaphore := make(chan struct{}, w.embeddingMaxConcurrency)
	var wait sync.WaitGroup
	for index := range batches {
		wait.Add(1)
		semaphore <- struct{}{}
		go func(batchIndex int) {
			defer wait.Done()
			defer func() { <-semaphore }()
			embedContext, cancel := context.WithTimeout(ctx, w.indexTimeout)
			vectors, err := w.provider.Embed(
				embedContext,
				batches[batchIndex].inputs,
			)
			cancel()
			if err == nil && len(vectors) != len(batches[batchIndex].inputs) {
				err = fmt.Errorf(
					"%w: provider returned %d vectors for %d inputs",
					embedding.ErrInvalidResponse,
					len(vectors),
					len(batches[batchIndex].inputs),
				)
			}
			if err == nil {
				for _, vector := range vectors {
					if len(vector) != w.embeddingDimensions {
						err = embedding.ErrDimensionMismatch
						break
					}
				}
			}
			results[batchIndex] = vectors
			errs[batchIndex] = err
		}(index)
	}
	wait.Wait()
	return results, errs
}

func uniqueEmbeddingInputs(
	targets []store.EmbeddingChunk,
) ([]string, []string) {
	seen := make(map[string]struct{}, len(targets))
	inputs := make([]string, 0, len(targets))
	hashes := make([]string, 0, len(targets))
	for _, target := range targets {
		if _, exists := seen[target.InputHash]; exists {
			continue
		}
		seen[target.InputHash] = struct{}{}
		inputs = append(inputs, embedding.Input(
			target.SourceTitle,
			target.Chunk.HeadingPath,
			target.Chunk.Content,
		))
		hashes = append(hashes, target.InputHash)
	}
	return inputs, hashes
}

func classifyJobError(kind domain.JobKind, err error) (string, bool) {
	var connectorError *domain.ConnectorError
	if errors.As(err, &connectorError) {
		code := connectorError.Code
		if code == "" {
			code = strings.ToUpper(string(connectorError.Kind))
		}
		permanent := connectorError.Kind == domain.ConnectorUnsupportedSource ||
			connectorError.Kind == domain.ConnectorPermissionDenied ||
			connectorError.Kind == domain.ConnectorAuthRevoked
		return code, permanent
	}
	if errors.Is(err, domain.ErrRevisionChanged) {
		return "REVISION_CHANGED", false
	}
	if errors.Is(err, domain.ErrSourceNotFound) {
		return "SOURCE_NOT_FOUND", false
	}
	if errors.Is(err, extract.ErrUnsupportedMIME) ||
		errors.Is(err, extract.ErrInvalidUTF8) {
		return "SOURCE_UNSUPPORTED", true
	}
	if kind == domain.JobEmbed {
		switch {
		case errors.Is(err, embedding.ErrRateLimited):
			return "EMBEDDING_RATE_LIMITED", false
		case errors.Is(err, embedding.ErrDimensionMismatch):
			return "EMBEDDING_DIMENSION_MISMATCH", true
		case errors.Is(err, embedding.ErrInvalidConfig):
			return "EMBEDDING_NOT_CONFIGURED", true
		case errors.Is(err, embedding.ErrInvalidResponse):
			return "EMBEDDING_INVALID_RESPONSE", false
		case errors.Is(err, embedding.ErrProviderUnavailable):
			return "EMBEDDING_UNAVAILABLE", false
		default:
			return "EMBEDDING_FAILED", false
		}
	}
	return "INDEX_FAILED", false
}

func sourceRef(source store.SourceRecord) domain.SourceRef {
	return domain.SourceRef{
		ConnectorID: source.ConnectorID,
		ExternalID:  source.ExternalID,
		SourceKind:  source.SourceKind,
		Title:       source.Title,
		Path:        source.Path,
		MIMEType:    source.MIMEType,
		Revision:    source.SourceRevision,
		UpdatedAt:   source.SourceUpdatedAt,
	}
}
