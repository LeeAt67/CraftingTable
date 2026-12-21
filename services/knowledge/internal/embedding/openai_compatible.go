package embedding

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
)

const MaxEmbeddingResponseBytes = 16 << 20

type OpenAICompatibleConfig struct {
	BaseURL    string
	APIKey     string
	Model      string
	Dimensions int
	Client     *http.Client
}

type OpenAICompatible struct {
	profile Profile
	baseURL string
	apiKey  string
	client  *http.Client
}

func NewOpenAICompatible(config OpenAICompatibleConfig) (*OpenAICompatible, error) {
	profile, err := BuildProfile(
		"openai_compatible",
		config.BaseURL,
		config.Model,
		config.Dimensions,
	)
	if err != nil {
		return nil, err
	}
	if err := validateEndpointForTransport(profile.EndpointIdentity); err != nil {
		return nil, err
	}
	client := config.Client
	if client == nil {
		client = &http.Client{}
	}
	copyClient := *client
	copyClient.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	return &OpenAICompatible{
		profile: profile,
		baseURL: profile.EndpointIdentity,
		apiKey:  strings.TrimSpace(config.APIKey),
		client:  &copyClient,
	}, nil
}

func (p *OpenAICompatible) Profile() Profile {
	return p.profile
}

func (p *OpenAICompatible) Embed(
	ctx context.Context,
	inputs []string,
) ([][]float32, error) {
	if len(inputs) == 0 {
		return [][]float32{}, nil
	}
	payload, err := json.Marshal(struct {
		Model string   `json:"model"`
		Input []string `json:"input"`
	}{
		Model: p.profile.Model,
		Input: inputs,
	})
	if err != nil {
		return nil, fmt.Errorf("encode embedding request: %w", err)
	}
	request, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		p.baseURL+"/embeddings",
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
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return nil, err
		}
		return nil, fmt.Errorf("%w: %v", ErrProviderUnavailable, err)
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusTooManyRequests {
		return nil, ErrRateLimited
	}
	if response.StatusCode >= 500 {
		return nil, fmt.Errorf("%w: upstream returned HTTP %d", ErrProviderUnavailable, response.StatusCode)
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("%w: upstream returned HTTP %d", ErrInvalidResponse, response.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, MaxEmbeddingResponseBytes+1))
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrProviderUnavailable, err)
	}
	if len(body) > MaxEmbeddingResponseBytes {
		return nil, ErrInvalidResponse
	}
	var decoded struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &decoded); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidResponse, err)
	}
	if len(decoded.Data) != len(inputs) {
		return nil, fmt.Errorf("%w: received %d vectors for %d inputs", ErrInvalidResponse, len(decoded.Data), len(inputs))
	}
	result := make([][]float32, len(inputs))
	seen := make([]bool, len(inputs))
	for _, item := range decoded.Data {
		if item.Index < 0 || item.Index >= len(inputs) || seen[item.Index] {
			return nil, fmt.Errorf("%w: invalid vector index %d", ErrInvalidResponse, item.Index)
		}
		if len(item.Embedding) != p.profile.Dimensions {
			return nil, fmt.Errorf(
				"%w: got %d dimensions, want %d",
				ErrDimensionMismatch,
				len(item.Embedding),
				p.profile.Dimensions,
			)
		}
		for _, value := range item.Embedding {
			if math.IsNaN(float64(value)) || math.IsInf(float64(value), 0) {
				return nil, fmt.Errorf("%w: non-finite vector value", ErrInvalidResponse)
			}
		}
		seen[item.Index] = true
		result[item.Index] = item.Embedding
	}
	return result, nil
}
