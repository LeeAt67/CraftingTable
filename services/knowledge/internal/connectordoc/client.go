package connectordoc

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
)

const (
	ConnectorID        = "documents"
	MaxDocumentBytes   = 2 << 20
	maxManifestBytes   = 16 << 20
	defaultHTTPTimeout = 10 * time.Second
)

type Client struct {
	baseURL string
	token   string
	http    *http.Client
}

func New(baseURL, token string, client *http.Client) *Client {
	if client == nil {
		client = &http.Client{Timeout: defaultHTTPTimeout}
	}
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/"),
		token:   token,
		http:    client,
	}
}

func (c *Client) ID() string   { return ConnectorID }
func (c *Client) Kind() string { return ConnectorID }

type manifestEnvelope struct {
	Data struct {
		Nodes []manifestNode `json:"nodes"`
	} `json:"data"`
}

type manifestNode struct {
	ID        string  `json:"id"`
	ParentID  *string `json:"parentId"`
	Kind      string  `json:"kind"`
	Title     string  `json:"title"`
	UpdatedAt string  `json:"updatedAt"`
}

type snapshotEnvelope struct {
	Data struct {
		ID        string `json:"id"`
		Title     string `json:"title"`
		Content   string `json:"content"`
		UpdatedAt string `json:"updatedAt"`
	} `json:"data"`
}

type cursorState struct {
	Version int               `json:"v"`
	Items   map[string]string `json:"items"`
}

func (c *Client) Scan(ctx context.Context, cursor string) (domain.ScanPage, error) {
	request, err := http.NewRequestWithContext(
		ctx,
		http.MethodGet,
		c.baseURL+"/internal/knowledge/manifest",
		nil,
	)
	if err != nil {
		return domain.ScanPage{}, transient("REQUEST_BUILD_FAILED", err)
	}
	request.Header.Set("X-CraftingTable-Internal-Token", c.token)
	response, err := c.http.Do(request)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return domain.ScanPage{}, err
		}
		return domain.ScanPage{}, transient("MANIFEST_UNAVAILABLE", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return domain.ScanPage{}, classifyStatus(response.StatusCode, "MANIFEST_FAILED")
	}
	body, err := readLimited(response.Body, maxManifestBytes)
	if err != nil {
		return domain.ScanPage{}, transient("MANIFEST_READ_FAILED", err)
	}
	var envelope manifestEnvelope
	if err := json.Unmarshal(body, &envelope); err != nil {
		return domain.ScanPage{}, transient("MANIFEST_DECODE_FAILED", err)
	}

	previous, reset, valid := decodeCursor(cursor)
	current := make(map[string]string)
	byID := make(map[string]manifestNode, len(envelope.Data.Nodes))
	for _, node := range envelope.Data.Nodes {
		byID[node.ID] = node
	}

	documents := make([]manifestNode, 0)
	for _, node := range envelope.Data.Nodes {
		if node.Kind == "document" {
			documents = append(documents, node)
		}
	}
	sort.Slice(documents, func(left, right int) bool {
		return documents[left].ID < documents[right].ID
	})

	changes := make([]domain.SourceChange, 0)
	for _, document := range documents {
		ref, err := c.sourceRef(document, byID)
		if err != nil {
			return domain.ScanPage{}, err
		}
		version := metadataVersion(ref)
		current[document.ID] = version
		if valid && previous[document.ID] == version {
			continue
		}
		changes = append(changes, domain.SourceChange{
			Kind: domain.ChangeUpsert,
			Ref:  ref,
		})
	}
	if valid {
		deleted := make([]string, 0)
		for id := range previous {
			if _, stillPresent := current[id]; !stillPresent {
				deleted = append(deleted, id)
			}
		}
		sort.Strings(deleted)
		for _, id := range deleted {
			changes = append(changes, domain.SourceChange{
				Kind: domain.ChangeDelete,
				Ref: domain.SourceRef{
					ConnectorID: ConnectorID,
					ExternalID:  id,
					SourceKind:  "document",
				},
			})
		}
	}

	nextCursor := encodeCursor(current)
	return domain.ScanPage{
		Changes:    changes,
		NextCursor: nextCursor,
		Reset:      !valid || reset,
		Complete:   true,
	}, nil
}

func (c *Client) Open(
	ctx context.Context,
	ref domain.SourceRef,
	revision string,
) (domain.SourceContent, error) {
	request, err := http.NewRequestWithContext(
		ctx,
		http.MethodGet,
		c.baseURL+"/internal/knowledge/documents/"+url.PathEscape(ref.ExternalID),
		nil,
	)
	if err != nil {
		return domain.SourceContent{}, transient("REQUEST_BUILD_FAILED", err)
	}
	request.Header.Set("X-CraftingTable-Internal-Token", c.token)
	response, err := c.http.Do(request)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return domain.SourceContent{}, err
		}
		return domain.SourceContent{}, transient("DOCUMENT_UNAVAILABLE", err)
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return domain.SourceContent{}, domain.ErrSourceNotFound
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return domain.SourceContent{}, classifyStatus(response.StatusCode, "DOCUMENT_FAILED")
	}
	body, err := readLimited(response.Body, MaxDocumentBytes)
	if err != nil {
		if errors.Is(err, errBodyTooLarge) {
			return domain.SourceContent{}, &domain.ConnectorError{
				Kind: domain.ConnectorUnsupportedSource,
				Code: "SOURCE_TOO_LARGE",
				Err:  err,
			}
		}
		return domain.SourceContent{}, transient("DOCUMENT_READ_FAILED", err)
	}
	var envelope snapshotEnvelope
	if err := json.Unmarshal(body, &envelope); err != nil {
		return domain.SourceContent{}, transient("DOCUMENT_DECODE_FAILED", err)
	}
	expected := strings.TrimSpace(revision)
	if expected == "" {
		expected = ref.Revision
	}
	if expected != "" && envelope.Data.UpdatedAt != expected {
		return domain.SourceContent{}, domain.ErrRevisionChanged
	}
	return domain.SourceContent{
		Content:  []byte(envelope.Data.Content),
		Revision: envelope.Data.UpdatedAt,
		MIMEType: "text/markdown",
	}, nil
}

func (c *Client) sourceRef(
	node manifestNode,
	byID map[string]manifestNode,
) (domain.SourceRef, error) {
	updatedAt, err := time.Parse(time.RFC3339Nano, node.UpdatedAt)
	if err != nil {
		return domain.SourceRef{}, &domain.ConnectorError{
			Kind: domain.ConnectorUnsupportedSource,
			Code: "INVALID_UPDATED_AT",
			Err:  err,
		}
	}
	path := make([]domain.PathSegment, 0)
	visited := make(map[string]struct{})
	parentID := node.ParentID
	for depth := 0; parentID != nil && depth < 32; depth++ {
		parent, exists := byID[*parentID]
		if !exists {
			break
		}
		if _, seen := visited[parent.ID]; seen {
			break
		}
		visited[parent.ID] = struct{}{}
		path = append(path, domain.PathSegment{ID: parent.ID, Title: parent.Title})
		parentID = parent.ParentID
	}
	for left, right := 0, len(path)-1; left < right; left, right = left+1, right-1 {
		path[left], path[right] = path[right], path[left]
	}
	return domain.SourceRef{
		ConnectorID: ConnectorID,
		ExternalID:  node.ID,
		SourceKind:  "document",
		Title:       node.Title,
		Path:        path,
		MIMEType:    "text/markdown",
		Revision:    node.UpdatedAt,
		UpdatedAt:   updatedAt.UTC(),
	}, nil
}

func metadataVersion(ref domain.SourceRef) string {
	payload, _ := json.Marshal(struct {
		Title      string               `json:"title"`
		Path       []domain.PathSegment `json:"path"`
		MIMEType   string               `json:"mimeType"`
		Revision   string               `json:"revision"`
		SourceKind string               `json:"sourceKind"`
	}{
		Title:      ref.Title,
		Path:       ref.Path,
		MIMEType:   ref.MIMEType,
		Revision:   ref.Revision,
		SourceKind: ref.SourceKind,
	})
	sum := sha256.Sum256(payload)
	return hex.EncodeToString(sum[:])
}

func encodeCursor(items map[string]string) string {
	payload, _ := json.Marshal(cursorState{Version: 1, Items: items})
	return base64.RawURLEncoding.EncodeToString(payload)
}

func decodeCursor(raw string) (map[string]string, bool, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return map[string]string{}, true, false
	}
	decoded, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return map[string]string{}, true, false
	}
	var state cursorState
	if err := json.Unmarshal(decoded, &state); err != nil ||
		state.Version != 1 || state.Items == nil {
		return map[string]string{}, true, false
	}
	return state.Items, false, true
}

func classifyStatus(status int, code string) error {
	kind := domain.ConnectorTransient
	switch status {
	case http.StatusUnauthorized:
		kind = domain.ConnectorAuthRevoked
		code = "AUTH_REVOKED"
	case http.StatusForbidden:
		kind = domain.ConnectorPermissionDenied
		code = "PERMISSION_DENIED"
	case http.StatusTooManyRequests:
		kind = domain.ConnectorRateLimited
		code = "RATE_LIMITED"
	}
	return &domain.ConnectorError{
		Kind: kind,
		Code: code,
		Err:  fmt.Errorf("upstream returned HTTP %d", status),
	}
}

func transient(code string, err error) error {
	return &domain.ConnectorError{
		Kind: domain.ConnectorTransient,
		Code: code,
		Err:  err,
	}
}

var errBodyTooLarge = errors.New("response body too large")

func readLimited(reader io.Reader, limit int64) ([]byte, error) {
	value, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(value)) > limit {
		return nil, errBodyTooLarge
	}
	return value, nil
}
