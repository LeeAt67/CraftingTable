package knowledge

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const maxKnowledgeResponseBytes = 16 << 20

var ErrUnavailable = errors.New("knowledge service unavailable")

type RemoteError struct {
	Status    int
	Code      string
	Message   string
	Retryable bool
}

func (e *RemoteError) Error() string {
	if e == nil {
		return ""
	}
	return fmt.Sprintf("knowledge service returned %s", e.Code)
}

type SearchRequest struct {
	Query       string `json:"query"`
	Mode        string `json:"mode,omitempty"`
	ConnectorID string `json:"connectorId,omitempty"`
	Limit       int    `json:"limit,omitempty"`
}

type PathSegment struct {
	ID    string `json:"id"`
	Title string `json:"title"`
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

type SearchResult struct {
	Query         string       `json:"query"`
	RequestedMode string       `json:"requestedMode"`
	RetrievalMode string       `json:"retrievalMode"`
	Items         []SearchItem `json:"items"`
	Coverage      Coverage     `json:"coverage"`
	Warnings      []Warning    `json:"warnings"`
	LowConfidence bool         `json:"lowConfidence"`
}

type ConnectorSummary struct {
	ID                string     `json:"id"`
	Kind              string     `json:"kind"`
	DisplayName       string     `json:"displayName"`
	Status            string     `json:"status"`
	Enabled           bool       `json:"enabled"`
	Searchable        bool       `json:"searchable"`
	LastScanCompleted *time.Time `json:"lastScanCompletedAt"`
	LastErrorCode     string     `json:"lastErrorCode,omitempty"`
	SourceCount       int        `json:"sourceCount"`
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

type Client struct {
	baseURL string
	token   string
	http    *http.Client
}

func NewClient(baseURL, token string, httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 5 * time.Second}
	}
	return &Client{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		token:   strings.TrimSpace(token),
		http:    httpClient,
	}
}

func (c *Client) Search(ctx context.Context, request SearchRequest) (SearchResult, error) {
	var result SearchResult
	if err := c.do(ctx, http.MethodPost, "/v1/search", request, &result); err != nil {
		return SearchResult{}, err
	}
	return result, nil
}

func (c *Client) Status(ctx context.Context) (Status, error) {
	var result Status
	if err := c.do(ctx, http.MethodGet, "/v1/status", nil, &result); err != nil {
		return Status{}, err
	}
	return result, nil
}

func (c *Client) Sync(ctx context.Context, connectorID string) (int, error) {
	var result struct {
		Accepted int `json:"accepted"`
	}
	if err := c.do(ctx, http.MethodPost, "/v1/sync", map[string]string{
		"connectorId": connectorID,
	}, &result); err != nil {
		return 0, err
	}
	return result.Accepted, nil
}

func (c *Client) Retry(ctx context.Context, request RetryRequest) (int, error) {
	var result struct {
		Accepted int `json:"accepted"`
	}
	if err := c.do(ctx, http.MethodPost, "/v1/retry", request, &result); err != nil {
		return 0, err
	}
	return result.Accepted, nil
}

func (c *Client) do(
	ctx context.Context,
	method string,
	path string,
	body any,
	destination any,
) error {
	var payload io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return errors.New("encode knowledge request")
		}
		payload = bytes.NewReader(encoded)
	}
	request, err := http.NewRequestWithContext(
		ctx,
		method,
		c.baseURL+path,
		payload,
	)
	if err != nil {
		return ErrUnavailable
	}
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		request.Header.Set("Authorization", "Bearer "+c.token)
	}
	response, err := c.http.Do(request)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return ErrUnavailable
		}
		return ErrUnavailable
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(response.Body, maxKnowledgeResponseBytes+1))
	if err != nil || len(raw) > maxKnowledgeResponseBytes {
		return ErrUnavailable
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		var envelope struct {
			Error *struct {
				Code      string `json:"code"`
				Message   string `json:"message"`
				Retryable bool   `json:"retryable"`
			} `json:"error"`
		}
		_ = json.Unmarshal(raw, &envelope)
		if response.StatusCode == http.StatusUnauthorized ||
			response.StatusCode == http.StatusForbidden ||
			response.StatusCode == http.StatusTooManyRequests ||
			response.StatusCode >= 500 {
			return ErrUnavailable
		}
		if envelope.Error != nil && envelope.Error.Code != "" {
			return &RemoteError{
				Status:    response.StatusCode,
				Code:      envelope.Error.Code,
				Message:   envelope.Error.Message,
				Retryable: envelope.Error.Retryable,
			}
		}
		return ErrUnavailable
	}
	var envelope struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil || len(envelope.Data) == 0 {
		return ErrUnavailable
	}
	if err := json.Unmarshal(envelope.Data, destination); err != nil {
		return ErrUnavailable
	}
	return nil
}
