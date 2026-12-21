package config

import (
	"strings"
	"testing"
	"time"
)

func environment(values map[string]string) func(string) string {
	return func(key string) string {
		return values[key]
	}
}

func TestLoadDefaultsEmbeddingOff(t *testing.T) {
	config, err := Load(environment(map[string]string{
		"KNOWLEDGE_DATABASE_URL":       "postgres://localhost/knowledge",
		"KNOWLEDGE_INTERNAL_TOKEN":     "secret",
		"CRAFTINGTABLE_INTERNAL_TOKEN": "documents-secret",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if config.Port != 3003 ||
		config.SyncInterval != 5*time.Second ||
		config.DocumentsURL != "http://127.0.0.1:3001" ||
		config.EmbeddingProvider != "none" ||
		config.EmbeddingBatchSize != 32 ||
		config.EmbeddingIndexTimeout != 30*time.Second ||
		config.EmbeddingQueryTimeout != 3*time.Second ||
		config.EmbeddingMaxConcurrency != 2 ||
		config.RerankProvider != "none" ||
		config.RerankTimeout != 3*time.Second {
		t.Fatalf("defaults = %#v", config)
	}
	if len(config.EnabledConnectors) != 1 || config.EnabledConnectors[0] != "documents" {
		t.Fatalf("connectors = %#v", config.EnabledConnectors)
	}
	if config.EmbeddingEnabled() {
		t.Fatal("embedding enabled by default")
	}
	if config.RerankEnabled() {
		t.Fatal("rerank enabled by default")
	}
}

func TestLoadEmbeddingConfiguration(t *testing.T) {
	config, err := Load(environment(map[string]string{
		"KNOWLEDGE_DATABASE_URL":              "postgres://localhost/knowledge",
		"KNOWLEDGE_INTERNAL_TOKEN":            "secret",
		"KNOWLEDGE_EMBEDDING_PROVIDER":        "openai_compatible",
		"KNOWLEDGE_EMBEDDING_BASE_URL":        "https://embedding.example.com/v1",
		"KNOWLEDGE_EMBEDDING_API_KEY":         "provider-secret",
		"KNOWLEDGE_EMBEDDING_MODEL":           "embedding-model",
		"KNOWLEDGE_EMBEDDING_DIMENSIONS":      "1024",
		"KNOWLEDGE_EMBEDDING_BATCH_SIZE":      "16",
		"KNOWLEDGE_EMBEDDING_INDEX_TIMEOUT":   "45s",
		"KNOWLEDGE_EMBEDDING_QUERY_TIMEOUT":   "4s",
		"KNOWLEDGE_EMBEDDING_MAX_CONCURRENCY": "3",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if !config.EmbeddingEnabled() ||
		config.EmbeddingBaseURL != "https://embedding.example.com/v1" ||
		config.EmbeddingModel != "embedding-model" ||
		config.EmbeddingDimensions != 1024 ||
		config.EmbeddingBatchSize != 16 ||
		config.EmbeddingIndexTimeout != 45*time.Second ||
		config.EmbeddingQueryTimeout != 4*time.Second ||
		config.EmbeddingMaxConcurrency != 3 {
		t.Fatalf("embedding config = %#v", config)
	}
}

func TestLoadRerankConfiguration(t *testing.T) {
	config, err := Load(environment(map[string]string{
		"KNOWLEDGE_DATABASE_URL":    "postgres://localhost/knowledge",
		"KNOWLEDGE_INTERNAL_TOKEN":  "secret",
		"KNOWLEDGE_RERANK_PROVIDER": "http",
		"KNOWLEDGE_RERANK_BASE_URL": "https://rerank.example.com/v1",
		"KNOWLEDGE_RERANK_API_KEY":  "rerank-secret",
		"KNOWLEDGE_RERANK_MODEL":    "rerank-model",
		"KNOWLEDGE_RERANK_TIMEOUT":  "4s",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if !config.RerankEnabled() ||
		config.RerankProvider != "http" ||
		config.RerankBaseURL != "https://rerank.example.com/v1" ||
		config.RerankAPIKey != "rerank-secret" ||
		config.RerankModel != "rerank-model" ||
		config.RerankTimeout != 4*time.Second {
		t.Fatalf("rerank config = %#v", config)
	}
}

func TestLoadRerankNoneClearsProviderFields(t *testing.T) {
	config, err := Load(environment(map[string]string{
		"KNOWLEDGE_DATABASE_URL":    "postgres://localhost/knowledge",
		"KNOWLEDGE_INTERNAL_TOKEN":  "secret",
		"KNOWLEDGE_RERANK_PROVIDER": "none",
		"KNOWLEDGE_RERANK_BASE_URL": "https://rerank.example.com/v1",
		"KNOWLEDGE_RERANK_API_KEY":  "rerank-secret",
		"KNOWLEDGE_RERANK_MODEL":    "rerank-model",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if config.RerankEnabled() ||
		config.RerankBaseURL != "" ||
		config.RerankAPIKey != "" ||
		config.RerankModel != "" {
		t.Fatalf("disabled rerank retained provider fields: %#v", config)
	}
}

func TestLoadRejectsInvalidConfigurationWithoutEchoingSecrets(t *testing.T) {
	cases := []map[string]string{
		{},
		{"KNOWLEDGE_DATABASE_URL": "postgres://localhost/knowledge"},
		{
			"KNOWLEDGE_DATABASE_URL":   "postgres://localhost/knowledge",
			"KNOWLEDGE_INTERNAL_TOKEN": "service-secret",
			"KNOWLEDGE_SERVICE_PORT":   "bad",
		},
		{
			"KNOWLEDGE_DATABASE_URL":   "postgres://localhost/knowledge",
			"KNOWLEDGE_INTERNAL_TOKEN": "service-secret",
			"KNOWLEDGE_SYNC_INTERVAL":  "0s",
		},
		{
			"KNOWLEDGE_DATABASE_URL":       "postgres://localhost/knowledge",
			"KNOWLEDGE_INTERNAL_TOKEN":     "service-secret",
			"KNOWLEDGE_ENABLED_CONNECTORS": "documents,unknown",
		},
		{
			"KNOWLEDGE_DATABASE_URL":       "postgres://localhost/knowledge",
			"KNOWLEDGE_INTERNAL_TOKEN":     "service-secret",
			"KNOWLEDGE_EMBEDDING_PROVIDER": "remote",
		},
		{
			"KNOWLEDGE_DATABASE_URL":       "postgres://localhost/knowledge",
			"KNOWLEDGE_INTERNAL_TOKEN":     "service-secret",
			"KNOWLEDGE_EMBEDDING_PROVIDER": "openai_compatible",
			"KNOWLEDGE_EMBEDDING_BASE_URL": "https://embedding.example.com/v1",
			"KNOWLEDGE_EMBEDDING_API_KEY":  "provider-secret",
		},
		{
			"KNOWLEDGE_DATABASE_URL":    "postgres://localhost/knowledge",
			"KNOWLEDGE_INTERNAL_TOKEN":  "service-secret",
			"KNOWLEDGE_RERANK_PROVIDER": "remote",
		},
		{
			"KNOWLEDGE_DATABASE_URL":    "postgres://localhost/knowledge",
			"KNOWLEDGE_INTERNAL_TOKEN":  "service-secret",
			"KNOWLEDGE_RERANK_PROVIDER": "http",
			"KNOWLEDGE_RERANK_BASE_URL": "https://rerank.example.com/v1",
		},
		{
			"KNOWLEDGE_DATABASE_URL":    "postgres://localhost/knowledge",
			"KNOWLEDGE_INTERNAL_TOKEN":  "service-secret",
			"KNOWLEDGE_RERANK_PROVIDER": "http",
			"KNOWLEDGE_RERANK_BASE_URL": "http://rerank.example.com/v1",
			"KNOWLEDGE_RERANK_MODEL":    "rerank-model",
		},
		{
			"KNOWLEDGE_DATABASE_URL":    "postgres://localhost/knowledge",
			"KNOWLEDGE_INTERNAL_TOKEN":  "service-secret",
			"KNOWLEDGE_RERANK_PROVIDER": "http",
			"KNOWLEDGE_RERANK_BASE_URL": "https://rerank.example.com/v1",
			"KNOWLEDGE_RERANK_MODEL":    "rerank-model",
			"KNOWLEDGE_RERANK_TIMEOUT":  "0s",
		},
	}
	for index, values := range cases {
		_, err := Load(environment(values))
		if err == nil {
			t.Fatalf("case %d accepted", index)
		}
		if strings.Contains(err.Error(), "secret") {
			t.Fatalf("case %d leaked secret: %v", index, err)
		}
	}
}
