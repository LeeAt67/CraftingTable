package rerank

import (
	"context"
	"errors"
)

var (
	ErrInvalidConfig   = errors.New("invalid rerank configuration")
	ErrUnavailable     = errors.New("rerank provider unavailable")
	ErrRateLimited     = errors.New("rerank provider rate limited")
	ErrInvalidResponse = errors.New("invalid rerank response")
)

type Provider interface {
	Rerank(ctx context.Context, query string, documents []string) ([]float64, error)
}
