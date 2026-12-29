package domain

import (
	"encoding/json"
	"time"
)

const (
	IndexVersion     = "1"
	ChunkerVersion   = "1"
	RetrievalVersion = "4"
)

type ConnectorStatus string

const (
	ConnectorStatusOK          ConnectorStatus = "ok"
	ConnectorStatusDegraded    ConnectorStatus = "degraded"
	ConnectorStatusAuthRevoked ConnectorStatus = "auth_revoked"
	ConnectorStatusDisabled    ConnectorStatus = "disabled"
)

type SourceState string

const (
	SourcePending    SourceState = "pending"
	SourceProcessing SourceState = "processing"
	SourceReady      SourceState = "ready"
	SourceFailed     SourceState = "failed"
	SourceDeleted    SourceState = "deleted"
)

type EmbeddingState string

const (
	EmbeddingDisabled   EmbeddingState = "disabled"
	EmbeddingPending    EmbeddingState = "pending"
	EmbeddingProcessing EmbeddingState = "processing"
	EmbeddingReady      EmbeddingState = "ready"
	EmbeddingPartial    EmbeddingState = "partial"
	EmbeddingFailed     EmbeddingState = "failed"
)

type JobKind string

const (
	JobIndex JobKind = "index"
	JobEmbed JobKind = "embed"
)

type JobStatus string

const (
	JobQueued    JobStatus = "queued"
	JobRunning   JobStatus = "running"
	JobCompleted JobStatus = "completed"
	JobFailed    JobStatus = "failed"
)

type ChangeKind string

const (
	ChangeUpsert ChangeKind = "upsert"
	ChangeDelete ChangeKind = "delete"
)

type PathSegment struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

type SourceRef struct {
	ConnectorID string        `json:"connectorId"`
	ExternalID  string        `json:"externalId"`
	SourceKind  string        `json:"sourceKind"`
	Title       string        `json:"title"`
	Path        []PathSegment `json:"path"`
	MIMEType    string        `json:"mimeType"`
	Revision    string        `json:"revision"`
	UpdatedAt   time.Time     `json:"updatedAt"`
}

type SourceChange struct {
	Kind ChangeKind `json:"kind"`
	Ref  SourceRef  `json:"ref"`
}

type ScanPage struct {
	Changes     []SourceChange `json:"changes"`
	NextCursor  string         `json:"nextCursor"`
	Reset       bool           `json:"reset"`
	Complete    bool           `json:"complete"`
	SnapshotKey string         `json:"snapshotKey,omitempty"`
}

type SourceContent struct {
	Content  []byte
	Revision string
	MIMEType string
}

type Chunk struct {
	ID                 string
	SourceID           string
	Version            string
	Ordinal            int
	HeadingPath        []string
	Content            string
	StartOffset        int
	EndOffset          int
	ContentHash        string
	EmbeddingInputHash string
}

type Job struct {
	ID               string
	SourceID         string
	Kind             JobKind
	Status           JobStatus
	Attempts         int
	TargetVersion    string
	EmbeddingProfile string
	AvailableAt      time.Time
	LeaseUntil       *time.Time
}

type EmbeddingProfileSummary struct {
	ID             string `json:"id"`
	Provider       string `json:"provider"`
	Model          string `json:"model"`
	Dimensions     int    `json:"dimensions"`
	Configured     bool   `json:"configured"`
	CoveredChunks  int    `json:"coveredChunkCount"`
	EligibleChunks int    `json:"eligibleChunkCount"`
	PendingChunks  int    `json:"pendingChunkCount"`
	FailedChunks   int    `json:"failedChunkCount"`
	ErrorCode      string `json:"errorCode,omitempty"`
}

type SemanticCoverage struct {
	State              string `json:"state"`
	CoveredChunkCount  int    `json:"coveredChunkCount"`
	EligibleChunkCount int    `json:"eligibleChunkCount"`
	PendingCount       int    `json:"pendingCount"`
	FailedCount        int    `json:"failedCount"`
}

type Coverage struct {
	State        string           `json:"state"`
	PendingCount int              `json:"pendingCount"`
	FailedCount  int              `json:"failedCount"`
	Semantic     SemanticCoverage `json:"semantic"`
}

type Warning struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type SearchRequest struct {
	Query       string `json:"query"`
	Mode        string `json:"mode,omitempty"`
	ConnectorID string `json:"connectorId,omitempty"`
	Limit       int    `json:"limit,omitempty"`
}

type SearchItem struct {
	ChunkID         string        `json:"chunkId"`
	ConnectorID     string        `json:"connectorId"`
	SourceKind      string        `json:"sourceKind"`
	ExternalID      string        `json:"externalId"`
	Title           string        `json:"title"`
	Path            []PathSegment `json:"path"`
	MIMEType        string        `json:"mimeType"`
	HeadingPath     []string      `json:"headingPath"`
	Snippet         string        `json:"snippet"`
	Content         string        `json:"content"`
	SourceRevision  string        `json:"sourceRevision"`
	SourceUpdatedAt time.Time     `json:"sourceUpdatedAt"`
	IndexedAt       *time.Time    `json:"indexedAt"`
	Stale           bool          `json:"stale"`
}

type SearchResult struct {
	Query         string       `json:"query"`
	RequestedMode string       `json:"requestedMode"`
	RetrievalMode string       `json:"retrievalMode"`
	Items         []SearchItem `json:"items"`
	Coverage      Coverage     `json:"coverage"`
	Warnings      []Warning    `json:"warnings"`
	LowConfidence bool         `json:"lowConfidence"`
}

type IndexedSource struct {
	ConnectorID string        `json:"connectorId"`
	SourceKind  string        `json:"sourceKind"`
	ExternalID  string        `json:"externalId"`
	Title       string        `json:"title"`
	Path        []PathSegment `json:"path"`
	MIMEType    string        `json:"mimeType"`
	UpdatedAt   time.Time     `json:"updatedAt"`
}

type SourceListResult struct {
	Items     []IndexedSource `json:"items"`
	Total     int             `json:"total"`
	Limit     int             `json:"limit"`
	Truncated bool            `json:"truncated"`
}

type ConnectorSummary struct {
	ID                string          `json:"id"`
	Kind              string          `json:"kind"`
	DisplayName       string          `json:"displayName"`
	Status            ConnectorStatus `json:"status"`
	Enabled           bool            `json:"enabled"`
	Searchable        bool            `json:"searchable"`
	LastScanCompleted *time.Time      `json:"lastScanCompletedAt"`
	LastErrorCode     string          `json:"lastErrorCode,omitempty"`
	SourceCount       int             `json:"sourceCount"`
}

type SourceSummary struct {
	Pending    int `json:"pending"`
	Processing int `json:"processing"`
	Ready      int `json:"ready"`
	Failed     int `json:"failed"`
	Deleted    int `json:"deleted"`
}

type JobSummary struct {
	Queued  int `json:"queued"`
	Running int `json:"running"`
	Failed  int `json:"failed"`
}

type WorkerSummary struct {
	LastHeartbeatAt *time.Time `json:"lastHeartbeatAt"`
	ActiveJobs      int        `json:"activeJobs"`
}

type Status struct {
	Service          string                  `json:"service"`
	IndexVersion     string                  `json:"indexVersion"`
	ChunkerVersion   string                  `json:"chunkerVersion"`
	RetrievalVersion string                  `json:"retrievalVersion"`
	Sources          SourceSummary           `json:"sources"`
	Jobs             JobSummary              `json:"jobs"`
	Embedding        EmbeddingProfileSummary `json:"embedding"`
	Connectors       []ConnectorSummary      `json:"connectors"`
	Worker           WorkerSummary           `json:"worker"`
}

type RetryRequest struct {
	SourceID    string `json:"sourceId,omitempty"`
	ConnectorID string `json:"connectorId,omitempty"`
	Kind        string `json:"kind,omitempty"`
}

type RebuildRequest struct {
	Scope       string `json:"scope,omitempty"`
	ConnectorID string `json:"connectorId,omitempty"`
}

func MarshalJSONPath(path []PathSegment) string {
	value, _ := json.Marshal(path)
	return string(value)
}
