package config

import (
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	embeddingNone             = "none"
	embeddingOpenAICompatible = "openai_compatible"
)

type Config struct {
	Port                    int
	DatabaseURL             string
	InternalToken           string
	SyncInterval            time.Duration
	DocumentsURL            string
	DocumentsToken          string
	EnabledConnectors       []string
	EmbeddingProvider       string
	EmbeddingBaseURL        string
	EmbeddingAPIKey         string
	EmbeddingModel          string
	EmbeddingDimensions     int
	EmbeddingBatchSize      int
	EmbeddingIndexTimeout   time.Duration
	EmbeddingQueryTimeout   time.Duration
	EmbeddingMaxConcurrency int
}

func (c Config) EmbeddingEnabled() bool {
	return c.EmbeddingProvider != embeddingNone
}

func Load(lookup func(string) string) (Config, error) {
	if lookup == nil {
		return Config{}, errors.New("configuration lookup is required")
	}
	port, err := integerValue(lookup("KNOWLEDGE_SERVICE_PORT"), 3003, 0, 65535)
	if err != nil {
		return Config{}, fmt.Errorf("KNOWLEDGE_SERVICE_PORT: %w", err)
	}
	syncInterval, err := durationValue(lookup("KNOWLEDGE_SYNC_INTERVAL"), 5*time.Second)
	if err != nil {
		return Config{}, fmt.Errorf("KNOWLEDGE_SYNC_INTERVAL: %w", err)
	}
	batchSize, err := integerValue(lookup("KNOWLEDGE_EMBEDDING_BATCH_SIZE"), 32, 1, 256)
	if err != nil {
		return Config{}, fmt.Errorf("KNOWLEDGE_EMBEDDING_BATCH_SIZE: %w", err)
	}
	indexTimeout, err := durationValue(
		lookup("KNOWLEDGE_EMBEDDING_INDEX_TIMEOUT"),
		30*time.Second,
	)
	if err != nil {
		return Config{}, fmt.Errorf("KNOWLEDGE_EMBEDDING_INDEX_TIMEOUT: %w", err)
	}
	queryTimeout, err := durationValue(
		lookup("KNOWLEDGE_EMBEDDING_QUERY_TIMEOUT"),
		3*time.Second,
	)
	if err != nil {
		return Config{}, fmt.Errorf("KNOWLEDGE_EMBEDDING_QUERY_TIMEOUT: %w", err)
	}
	maxConcurrency, err := integerValue(
		lookup("KNOWLEDGE_EMBEDDING_MAX_CONCURRENCY"),
		2,
		1,
		32,
	)
	if err != nil {
		return Config{}, fmt.Errorf("KNOWLEDGE_EMBEDDING_MAX_CONCURRENCY: %w", err)
	}

	databaseURL := strings.TrimSpace(lookup("KNOWLEDGE_DATABASE_URL"))
	if databaseURL == "" {
		return Config{}, errors.New("KNOWLEDGE_DATABASE_URL is required")
	}
	if err := validateDatabaseURL(databaseURL); err != nil {
		return Config{}, err
	}
	internalToken := strings.TrimSpace(lookup("KNOWLEDGE_INTERNAL_TOKEN"))
	if internalToken == "" {
		return Config{}, errors.New("KNOWLEDGE_INTERNAL_TOKEN is required")
	}
	documentsURL := strings.TrimSpace(lookup("KNOWLEDGE_DOCUMENTS_URL"))
	if documentsURL == "" {
		documentsURL = "http://127.0.0.1:3001"
	}
	if err := validateHTTPURL(documentsURL); err != nil {
		return Config{}, fmt.Errorf("KNOWLEDGE_DOCUMENTS_URL: %w", err)
	}
	enabled, err := enabledConnectors(lookup("KNOWLEDGE_ENABLED_CONNECTORS"))
	if err != nil {
		return Config{}, err
	}
	provider := strings.TrimSpace(lookup("KNOWLEDGE_EMBEDDING_PROVIDER"))
	if provider == "" {
		provider = embeddingNone
	}
	if provider != embeddingNone && provider != embeddingOpenAICompatible {
		return Config{}, errors.New("KNOWLEDGE_EMBEDDING_PROVIDER must be none or openai_compatible")
	}

	config := Config{
		Port:                    port,
		DatabaseURL:             databaseURL,
		InternalToken:           internalToken,
		SyncInterval:            syncInterval,
		DocumentsURL:            documentsURL,
		DocumentsToken:          strings.TrimSpace(lookup("CRAFTINGTABLE_INTERNAL_TOKEN")),
		EnabledConnectors:       enabled,
		EmbeddingProvider:       provider,
		EmbeddingBaseURL:        strings.TrimSpace(lookup("KNOWLEDGE_EMBEDDING_BASE_URL")),
		EmbeddingAPIKey:         strings.TrimSpace(lookup("KNOWLEDGE_EMBEDDING_API_KEY")),
		EmbeddingModel:          strings.TrimSpace(lookup("KNOWLEDGE_EMBEDDING_MODEL")),
		EmbeddingDimensions:     integerOrZero(lookup("KNOWLEDGE_EMBEDDING_DIMENSIONS")),
		EmbeddingBatchSize:      batchSize,
		EmbeddingIndexTimeout:   indexTimeout,
		EmbeddingQueryTimeout:   queryTimeout,
		EmbeddingMaxConcurrency: maxConcurrency,
	}
	if provider == embeddingOpenAICompatible {
		if config.EmbeddingBaseURL == "" ||
			config.EmbeddingModel == "" ||
			config.EmbeddingDimensions <= 0 {
			return Config{}, errors.New(
				"KNOWLEDGE_EMBEDDING_BASE_URL, KNOWLEDGE_EMBEDDING_MODEL and KNOWLEDGE_EMBEDDING_DIMENSIONS are required when embedding is enabled",
			)
		}
		if err := validateHTTPURL(config.EmbeddingBaseURL); err != nil {
			return Config{}, fmt.Errorf("KNOWLEDGE_EMBEDDING_BASE_URL: %w", err)
		}
	} else {
		config.EmbeddingBaseURL = ""
		config.EmbeddingAPIKey = ""
		config.EmbeddingModel = ""
		config.EmbeddingDimensions = 0
	}
	return config, nil
}

func enabledConnectors(raw string) ([]string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		raw = "documents"
	}
	seen := make(map[string]struct{})
	result := make([]string, 0)
	for _, item := range strings.Split(raw, ",") {
		id := strings.TrimSpace(item)
		if id == "" {
			continue
		}
		if id != "documents" {
			return nil, errors.New("KNOWLEDGE_ENABLED_CONNECTORS contains an unsupported connector")
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		result = append(result, id)
	}
	if len(result) == 0 {
		return nil, errors.New("KNOWLEDGE_ENABLED_CONNECTORS is empty")
	}
	return result, nil
}

func validateDatabaseURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return errors.New("KNOWLEDGE_DATABASE_URL must be a valid PostgreSQL URL")
	}
	if parsed.Scheme != "postgres" && parsed.Scheme != "postgresql" {
		return errors.New("KNOWLEDGE_DATABASE_URL must use postgres or postgresql")
	}
	return nil
}

func validateHTTPURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return errors.New("must be a valid HTTP URL")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return errors.New("must use http or https")
	}
	if parsed.User != nil {
		return errors.New("must not contain credentials")
	}
	return nil
}

func integerValue(raw string, fallback, minimum, maximum int) (int, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return fallback, nil
	}
	value, err := strconv.Atoi(raw)
	if err != nil || value < minimum || value > maximum {
		return 0, fmt.Errorf("must be an integer from %d to %d", minimum, maximum)
	}
	return value, nil
}

func integerOrZero(raw string) int {
	value, _ := strconv.Atoi(strings.TrimSpace(raw))
	return value
}

func durationValue(raw string, fallback time.Duration) (time.Duration, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return fallback, nil
	}
	value, err := time.ParseDuration(raw)
	if err != nil || value <= 0 {
		return 0, errors.New("must be a positive duration")
	}
	return value, nil
}
