package store

import (
	"errors"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

var (
	ErrNoJob                   = errors.New("no knowledge job available")
	ErrSourceConnectorMismatch = errors.New("source does not belong to connector")
	ErrInvalidRetrySelection   = errors.New("invalid retry selection")
	ErrInvalidRebuildSelection = errors.New("invalid rebuild selection")
)

type ConnectorConfig struct {
	ID          string
	Kind        string
	DisplayName string
	Enabled     bool
}

type SourceListQuery struct {
	Limit int
}

type ConnectorRecord struct {
	domain.ConnectorSummary
	ScanCursor        string
	LastScanStartedAt *time.Time
	LastErrorCode     string
	LastErrorMessage  string
}

type SourceRecord struct {
	ID                    string
	ConnectorID           string
	ExternalID            string
	SourceKind            string
	Title                 string
	Path                  []domain.PathSegment
	MIMEType              string
	SourceUpdatedAt       time.Time
	SourceRevision        string
	MetadataVersion       string
	DesiredVersion        string
	IndexedRevision       string
	IndexedContentHash    string
	IndexedVersion        string
	IndexedAt             *time.Time
	IndexVersion          string
	ChunkerVersion        string
	State                 domain.SourceState
	EmbeddingState        domain.EmbeddingState
	IndexErrorCode        string
	IndexErrorMessage     string
	EmbeddingErrorCode    string
	EmbeddingErrorMessage string
}

type ScanApply struct {
	ConnectorID      string
	Changes          []domain.SourceChange
	NextCursor       string
	Reset            bool
	Complete         bool
	Now              time.Time
	IndexVersion     string
	ChunkerVersion   string
	EmbeddingEnabled bool
}

type JobClaim struct {
	Job    domain.Job
	Source SourceRecord
}

type ChunkInput struct {
	domain.Chunk
	TitleTokens   string
	HeadingTokens string
	PathTokens    string
	ContentTokens string
}

type IndexCompletion struct {
	SourceID         string
	JobID            string
	TargetVersion    string
	BuiltRevision    string
	IndexVersion     string
	ChunkerVersion   string
	MetadataOnly     bool
	Chunks           []ChunkInput
	EmbeddingProfile string
	EmbeddingEnabled bool
	Now              time.Time
}

type JobFailure struct {
	JobID     string
	SourceID  string
	Kind      domain.JobKind
	Code      string
	Message   string
	Permanent bool
	Now       time.Time
}

type EmbeddingChunk struct {
	Chunk       domain.Chunk
	SourceTitle string
	InputHash   string
}

type EmbeddingWrite struct {
	InputHash string
	Vector    []float32
}

type EmbeddingCompletion struct {
	SourceID     string
	JobID        string
	Profile      string
	Dimensions   int
	Enabled      bool
	WroteVectors bool
	Now          time.Time
}

type TextSearchInput struct {
	TSQuery     string
	ConnectorID string
	Limit       int
}

type VectorSearchInput struct {
	Profile     string
	Dimensions  int
	Vector      string
	ConnectorID string
	Limit       int
}

type Candidate struct {
	Item             domain.SearchItem
	Ordinal          int
	TextRank         float64
	VectorSimilarity float64
}

type CoverageQuery struct {
	Profile     string
	Dimensions  int
	Configured  bool
	ConnectorID string
}

type StatusQuery struct {
	Profile           string
	Provider          string
	Model             string
	Dimensions        int
	Configured        bool
	WorkerHeartbeatAt *time.Time
	ActiveJobs        int
}

type RetrySelection struct {
	ConnectorID      string
	SourceID         string
	Kind             string
	Profile          string
	EmbeddingEnabled bool
	IndexVersion     string
	ChunkerVersion   string
	Now              time.Time
}

type RebuildSelection struct {
	ConnectorID      string
	Scope            string
	Profile          string
	EmbeddingEnabled bool
	IndexVersion     string
	ChunkerVersion   string
	Now              time.Time
}
