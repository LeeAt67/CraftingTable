package rerank

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
)

const maxRerankResponseBytes = 4 << 20

type HTTPConfig struct {
	BaseURL string
	APIKey  string
	Model   string
	Client  *http.Client
}

type HTTP struct {
	baseURL string
	apiKey  string
	model   string
	client  *http.Client
}

func NewHTTP(config HTTPConfig) (*HTTP, error) {
	baseURL, err := canonicalBaseURL(config.BaseURL)
	if err != nil {
		return nil, err
	}
	model := strings.TrimSpace(config.Model)
	if model == "" {
		return nil, ErrInvalidConfig
	}
	client := config.Client
	if client == nil {
		client = &http.Client{}
	}
	copyClient := *client
	copyClient.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	return &HTTP{
		baseURL: baseURL,
		apiKey:  strings.TrimSpace(config.APIKey),
		model:   model,
		client:  &copyClient,
	}, nil
}

func canonicalBaseURL(raw string) (string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return "", ErrInvalidConfig
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" || parsed.User != nil {
		return "", ErrInvalidConfig
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", ErrInvalidConfig
	}
	if scheme == "http" {
		host := strings.ToLower(parsed.Hostname())
		if host != "localhost" && host != "127.0.0.1" && host != "::1" {
			return "", ErrInvalidConfig
		}
	}
	return scheme + "://" + strings.ToLower(parsed.Host) +
		strings.TrimRight(parsed.EscapedPath(), "/"), nil
}

func (p *HTTP) Rerank(
	ctx context.Context,
	query string,
	documents []string,
) ([]float64, error) {
	if len(documents) == 0 {
		return []float64{}, nil
	}
	payload, err := json.Marshal(struct {
		Model     string   `json:"model"`
		Query     string   `json:"query"`
		Documents []string `json:"documents"`
		TopN      int      `json:"top_n"`
	}{
		Model:     p.model,
		Query:     query,
		Documents: documents,
		TopN:      len(documents),
	})
	if err != nil {
		return nil, ErrInvalidConfig
	}
	request, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		p.baseURL+"/rerank",
		bytes.NewReader(payload),
	)
	if err != nil {
		return nil, ErrInvalidConfig
	}
	request.Header.Set("Content-Type", "application/json")
	if p.apiKey != "" {
		request.Header.Set("Authorization", "Bearer "+p.apiKey)
	}
	response, err := p.client.Do(request)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("%w: request failed", ErrUnavailable)
	}
	defer response.Body.Close()
	switch {
	case response.StatusCode == http.StatusTooManyRequests:
		return nil, ErrRateLimited
	case response.StatusCode >= http.StatusInternalServerError:
		return nil, ErrUnavailable
	case response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices:
		return nil, ErrInvalidResponse
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxRerankResponseBytes+1))
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("%w: read failed", ErrUnavailable)
	}
	if len(body) > maxRerankResponseBytes {
		return nil, ErrInvalidResponse
	}
	var decoded struct {
		Results []struct {
			Index          int      `json:"index"`
			RelevanceScore *float64 `json:"relevance_score"`
		} `json:"results"`
	}
	if err := json.Unmarshal(body, &decoded); err != nil {
		return nil, fmt.Errorf("%w: invalid JSON", ErrInvalidResponse)
	}
	if len(decoded.Results) != len(documents) {
		return nil, fmt.Errorf("%w: result count mismatch", ErrInvalidResponse)
	}
	scores := make([]float64, len(documents))
	seen := make([]bool, len(documents))
	for _, result := range decoded.Results {
		if result.Index < 0 || result.Index >= len(documents) ||
			seen[result.Index] || result.RelevanceScore == nil {
			return nil, fmt.Errorf("%w: invalid result index", ErrInvalidResponse)
		}
		score := *result.RelevanceScore
		if math.IsNaN(score) || math.IsInf(score, 0) {
			return nil, fmt.Errorf("%w: non-finite score", ErrInvalidResponse)
		}
		seen[result.Index] = true
		scores[result.Index] = score
	}
	return scores, nil
}
