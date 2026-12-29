package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata"

	"github.com/leeat/craftingtable/server/internal/agent/access"
	"github.com/leeat/craftingtable/server/internal/docs"
	"github.com/leeat/craftingtable/server/internal/knowledge"
	"github.com/leeat/craftingtable/server/internal/platform/config"
	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
	"github.com/leeat/craftingtable/server/internal/platform/store"
	"github.com/leeat/craftingtable/server/internal/settings"
	"github.com/leeat/craftingtable/server/internal/today"
)

func main() {
	if err := run(); err != nil {
		slog.Error("craftingtabled stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	envFile := flag.String(
		"env-file",
		".env.local",
		"optional local environment file",
	)
	resetDatabase := flag.Bool(
		"reset-database",
		false,
		"remove the selected SQLite database before startup",
	)
	flag.Parse()

	if err := loadEnvironment(*envFile); err != nil {
		return err
	}

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	}))
	slog.SetDefault(logger)

	databasePath, err := resolveDatabasePath()
	if err != nil {
		return err
	}
	if *resetDatabase {
		if err := removeDatabase(databasePath); err != nil {
			return err
		}
	}
	if err := os.MkdirAll(filepath.Dir(databasePath), 0o755); err != nil {
		return fmt.Errorf("create database directory: %w", err)
	}

	openContext, cancelOpen := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelOpen()
	sqliteStore, err := store.OpenSQLite(openContext, databasePath)
	if err != nil {
		return err
	}
	defer sqliteStore.Close()

	router := httpapi.NewRouter(logger)
	today.NewController(sqliteStore, logger).Register(router)
	settings.NewController(sqliteStore, logger).Register(router)
	docs.NewController(sqliteStore, logger).Register(router)
	internalToken, err := resolveInternalToken(logger)
	if err != nil {
		return err
	}
	knowledge.NewInternalController(
		sqliteStore,
		internalToken,
		logger,
	).Register(router)
	access.NewInternalGatewayController(
		sqliteStore,
		internalToken,
		logger,
	).Register(router)
	knowledgeServiceURL := firstEnvironment("KNOWLEDGE_SERVICE_URL")
	if knowledgeServiceURL == "" {
		knowledgeServiceURL = "http://127.0.0.1:3003"
	}
	knowledge.NewController(
		knowledge.NewClient(
			knowledgeServiceURL,
			strings.TrimSpace(os.Getenv("KNOWLEDGE_INTERNAL_TOKEN")),
			nil,
		),
		logger,
	).Register(router)

	port, err := resolvePort()
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		return fmt.Errorf("listen on loopback: %w", err)
	}

	server := &http.Server{
		Handler:           router.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	serverErrors := make(chan error, 1)
	go func() {
		logger.Info(
			"craftingtabled listening",
			"address", listener.Addr().String(),
			"database", databasePath,
		)
		serverErrors <- server.Serve(listener)
	}()

	shutdownContext, stop := signal.NotifyContext(
		context.Background(),
		os.Interrupt,
		syscall.SIGTERM,
	)
	defer stop()

	select {
	case <-shutdownContext.Done():
	case err := <-serverErrors:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			return fmt.Errorf("serve HTTP: %w", err)
		}
		return nil
	}

	gracefulContext, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(gracefulContext); err != nil {
		return fmt.Errorf("shutdown HTTP server: %w", err)
	}
	return nil
}

func loadEnvironment(path string) error {
	values, err := config.LoadEnvFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	for key, value := range values {
		if _, exists := os.LookupEnv(key); !exists {
			if err := os.Setenv(key, value); err != nil {
				return fmt.Errorf("set %s from %s: %w", key, path, err)
			}
		}
	}
	return nil
}

func resolveDatabasePath() (string, error) {
	configured := firstEnvironment(
		"CRAFTINGTABLE_DATABASE_PATH",
		"LEEAT_DATABASE_PATH",
	)
	if configured != "" {
		return filepath.Abs(configured)
	}

	current := filepath.Join("data", "craftingtable.sqlite")
	if _, err := os.Stat(current); err == nil {
		return filepath.Abs(current)
	}
	legacy := filepath.Join("data", "leeat.sqlite")
	if _, err := os.Stat(legacy); err == nil {
		return filepath.Abs(legacy)
	}
	return filepath.Abs(current)
}

func removeDatabase(path string) error {
	if path == ":memory:" {
		return nil
	}
	for _, suffix := range []string{"", "-shm", "-wal"} {
		if err := os.Remove(path + suffix); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("reset database %s: %w", path+suffix, err)
		}
	}
	return nil
}

func resolvePort() (int, error) {
	value := strings.TrimSpace(os.Getenv("API_PORT"))
	if value == "" {
		return 3001, nil
	}
	port, err := strconv.Atoi(value)
	if err != nil || port < 0 || port > 65535 {
		return 0, fmt.Errorf("API_PORT must be an integer from 0 to 65535")
	}
	return port, nil
}

func resolveInternalToken(logger *slog.Logger) (string, error) {
	token := strings.TrimSpace(os.Getenv("CRAFTINGTABLE_INTERNAL_TOKEN"))
	if token != "" {
		return token, nil
	}
	if strings.EqualFold(
		strings.TrimSpace(os.Getenv("NODE_ENV")),
		"production",
	) {
		return "", fmt.Errorf(
			"CRAFTINGTABLE_INTERNAL_TOKEN is required in production",
		)
	}
	logger.Warn(
		"CRAFTINGTABLE_INTERNAL_TOKEN is unset; internal Agent routes are limited to loopback",
	)
	return "", nil
}

func firstEnvironment(names ...string) string {
	for _, name := range names {
		if value := strings.TrimSpace(os.Getenv(name)); value != "" {
			return value
		}
	}
	return ""
}
