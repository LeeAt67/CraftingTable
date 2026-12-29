package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/leeat/craftingtable/services/knowledge/internal/app"
	"github.com/leeat/craftingtable/services/knowledge/internal/config"
	"github.com/leeat/craftingtable/services/knowledge/internal/connector"
	"github.com/leeat/craftingtable/services/knowledge/internal/connectordoc"
	"github.com/leeat/craftingtable/services/knowledge/internal/embedding"
	"github.com/leeat/craftingtable/services/knowledge/internal/httpapi"
	"github.com/leeat/craftingtable/services/knowledge/internal/rerank"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

type runtimeHealth struct {
	store *store.Postgres
	ready *atomic.Bool
}

func (h runtimeHealth) Ping(ctx context.Context) error {
	if !h.ready.Load() {
		return errors.New("knowledge database is not ready")
	}
	return h.store.Ping(ctx)
}

func main() {
	if err := run(); err != nil {
		slog.Error("knowledged stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	envFile := flag.String("env-file", ".env.local", "optional local environment file")
	flag.Parse()
	if err := loadEnvironment(*envFile); err != nil {
		return err
	}

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	}))
	slog.SetDefault(logger)

	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}

	rootContext, stop := signal.NotifyContext(
		context.Background(),
		os.Interrupt,
		syscall.SIGTERM,
	)
	defer stop()

	database, err := store.OpenLazy(rootContext, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer database.Close()

	var provider embedding.Provider
	var profile embedding.Profile
	if cfg.EmbeddingEnabled() {
		adapter, err := embedding.NewOpenAICompatible(embedding.OpenAICompatibleConfig{
			BaseURL:    cfg.EmbeddingBaseURL,
			APIKey:     cfg.EmbeddingAPIKey,
			Model:      cfg.EmbeddingModel,
			Dimensions: cfg.EmbeddingDimensions,
		})
		if err != nil {
			return fmt.Errorf("configure embedding provider: %w", err)
		}
		provider = adapter
		profile = adapter.Profile()
	}
	var reranker rerank.Provider
	if cfg.RerankEnabled() {
		adapter, err := rerank.NewHTTP(rerank.HTTPConfig{
			BaseURL: cfg.RerankBaseURL,
			APIKey:  cfg.RerankAPIKey,
			Model:   cfg.RerankModel,
		})
		if err != nil {
			return fmt.Errorf("configure rerank provider: %w", err)
		}
		reranker = adapter
	}

	documents := connectordoc.New(cfg.DocumentsURL, cfg.DocumentsToken, nil)
	registry := connector.NewRegistry(documents)
	syncer := app.NewSyncer(app.SyncConfig{
		Store:            database,
		Connectors:       registry,
		EmbeddingEnabled: cfg.EmbeddingEnabled(),
	})
	coordinator := app.NewSyncCoordinator(syncer, registry)
	defer coordinator.Close()

	worker := app.NewWorker(app.WorkerConfig{
		Store:                   database,
		Connectors:              registry,
		Provider:                provider,
		EmbeddingProfile:        profile.ID,
		EmbeddingDimensions:     profile.Dimensions,
		EmbeddingEnabled:        cfg.EmbeddingEnabled(),
		BatchSize:               cfg.EmbeddingBatchSize,
		EmbeddingMaxConcurrency: cfg.EmbeddingMaxConcurrency,
		IndexTimeout:            cfg.EmbeddingIndexTimeout,
	})
	searcher := app.NewSearcher(app.SearcherConfig{
		Store:        database,
		Provider:     provider,
		Profile:      profile,
		Configured:   cfg.EmbeddingEnabled(),
		QueryTimeout: cfg.EmbeddingQueryTimeout,
		Reranker:     reranker,
		RerankTimeout: cfg.RerankTimeout,
	})
	service := app.NewService(app.ServiceConfig{
		Store:            database,
		Profile:          profile,
		Configured:       cfg.EmbeddingEnabled(),
		EmbeddingEnabled: cfg.EmbeddingEnabled(),
		Worker:           worker.Snapshot,
		SyncCoordinator:  coordinator,
	})

	var ready atomic.Bool
	mux := http.NewServeMux()
	httpapi.NewController(httpapi.ControllerConfig{
		Search:  searcher,
		Control: service,
		Health: runtimeHealth{
			store: database,
			ready: &ready,
		},
		Token:  cfg.InternalToken,
		Logger: logger,
	}).Register(mux)

	listener, err := net.Listen(
		"tcp",
		net.JoinHostPort("127.0.0.1", strconv.Itoa(cfg.Port)),
	)
	if err != nil {
		return fmt.Errorf("listen on loopback: %w", err)
	}
	server := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	serverErrors := make(chan error, 1)
	go func() {
		logger.Info("knowledged listening", "address", listener.Addr().String())
		serverErrors <- server.Serve(listener)
	}()

	fatalErrors := make(chan error, 1)
	go bootstrapAndRun(
		rootContext,
		cfg,
		database,
		registry,
		coordinator,
		service,
		worker,
		&ready,
		logger,
		fatalErrors,
	)

	select {
	case <-rootContext.Done():
	case err := <-serverErrors:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			return fmt.Errorf("serve HTTP: %w", err)
		}
		return nil
	case err := <-fatalErrors:
		return err
	}

	shutdownContext, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdownContext); err != nil {
		return fmt.Errorf("shutdown HTTP server: %w", err)
	}
	return nil
}

func bootstrapAndRun(
	ctx context.Context,
	cfg config.Config,
	database *store.Postgres,
	registry *connector.Registry,
	coordinator *app.SyncCoordinator,
	service *app.Service,
	worker *app.Worker,
	ready *atomic.Bool,
	logger *slog.Logger,
	fatalErrors chan<- error,
) {
	if err := waitForMigration(ctx, database, logger); err != nil {
		if ctx.Err() == nil {
			select {
			case fatalErrors <- err:
			default:
			}
		}
		return
	}
	enabled := make(map[string]struct{}, len(cfg.EnabledConnectors))
	for _, id := range cfg.EnabledConnectors {
		enabled[id] = struct{}{}
	}
	for _, item := range registry.List() {
		_, isEnabled := enabled[item.ID()]
		if err := database.EnsureConnector(ctx, store.ConnectorConfig{
			ID:          item.ID(),
			Kind:        item.Kind(),
			DisplayName: "Documents",
			Enabled:     isEnabled,
		}); err != nil {
			if ctx.Err() == nil {
				select {
				case fatalErrors <- err:
				default:
				}
			}
			return
		}
	}
	ready.Store(true)

	go runWorkerLoop(ctx, worker, logger)
	go runSyncLoop(ctx, cfg.SyncInterval, service, logger)
	if _, err := service.RequestSync(ctx, ""); err != nil && ctx.Err() == nil {
		logger.Warn("initial knowledge sync was not scheduled", "error_code", "SYNC_SCHEDULE_FAILED")
	}
	_ = coordinator
}

func waitForMigration(
	ctx context.Context,
	database *store.Postgres,
	logger *slog.Logger,
) error {
	delay := time.Second
	for {
		attemptContext, cancel := context.WithTimeout(ctx, 10*time.Second)
		err := database.Migrate(attemptContext)
		cancel()
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		var databaseError *pgconn.PgError
		if errors.Is(err, store.ErrPgvectorUnavailable) ||
			errors.Is(err, store.ErrMigrationChecksum) ||
			errors.As(err, &databaseError) {
			return err
		}
		logger.Warn(
			"knowledge database is unavailable; retrying",
			"error_code", "DATABASE_UNAVAILABLE",
		)
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
		if delay < 10*time.Second {
			delay *= 2
		}
	}
}

func runWorkerLoop(
	ctx context.Context,
	worker *app.Worker,
	logger *slog.Logger,
) {
	for ctx.Err() == nil {
		processed, err := worker.ProcessNext(ctx)
		if err != nil {
			logger.Error("knowledge worker iteration failed", "error_code", "WORKER_FAILED")
			sleep(ctx, time.Second)
			continue
		}
		if processed {
			continue
		}
		sleep(ctx, 250*time.Millisecond)
	}
}

func runSyncLoop(
	ctx context.Context,
	interval time.Duration,
	service *app.Service,
	logger *slog.Logger,
) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if _, err := service.RequestSync(ctx, ""); err != nil && ctx.Err() == nil {
				logger.Warn("periodic knowledge sync failed", "error_code", "SYNC_SCHEDULE_FAILED")
			}
		}
	}
}

func sleep(ctx context.Context, duration time.Duration) {
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-ctx.Done():
	case <-timer.C:
	}
}

func loadEnvironment(path string) error {
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("open environment file: %w", err)
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 4*1024), 256*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")
		key, value, found := strings.Cut(line, "=")
		if !found {
			return errors.New("invalid environment file entry")
		}
		key = strings.TrimSpace(key)
		value = strings.TrimSpace(value)
		if len(value) >= 2 {
			if (value[0] == '"' && value[len(value)-1] == '"') ||
				(value[0] == '\'' && value[len(value)-1] == '\'') {
				value = value[1 : len(value)-1]
			}
		}
		if _, exists := os.LookupEnv(key); !exists {
			if err := os.Setenv(key, value); err != nil {
				return fmt.Errorf("set environment variable: %w", err)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return fmt.Errorf("read environment file: %w", err)
	}
	return nil
}
