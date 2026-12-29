package embedding

import (
	"context"
	"errors"
)

var (
	ErrInvalidConfig       = errors.New("invalid embedding configuration")
	ErrDimensionMismatch   = errors.New("embedding dimension mismatch")
	ErrInvalidResponse     = errors.New("invalid embedding response")
	ErrRateLimited         = errors.New("embedding provider rate limited")
	ErrProviderUnavailable = errors.New("embedding provider unavailable")
)

type Provider interface {
	Embed(ctx context.Context, inputs []string) ([][]float32, error)
}
