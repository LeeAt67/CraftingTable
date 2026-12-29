package store

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"
)

var (
	ErrPgvectorUnavailable = errors.New("pgvector extension is not installed")
	ErrMigrationChecksum   = errors.New("knowledge migration checksum mismatch")
)

//go:embed migrations/*.sql
var migrationFiles embed.FS

type pgvectorQueryer interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func ensurePgvector(ctx context.Context, queryer pgvectorQueryer) error {
	var exists bool
	if err := queryer.QueryRow(
		ctx,
		`SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector')`,
	).Scan(&exists); err != nil {
		return fmt.Errorf("check pgvector extension: %w", err)
	}
	if !exists {
		return ErrPgvectorUnavailable
	}
	return nil
}

func (s *Postgres) Migrate(ctx context.Context) error {
	transaction, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin knowledge migration: %w", err)
	}
	defer func() { _ = transaction.Rollback(ctx) }()

	if err := ensurePgvector(ctx, transaction); err != nil {
		return err
	}
	if _, err := transaction.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS knowledge_schema_migrations (
		  name text PRIMARY KEY,
		  sha256 text NOT NULL,
		  applied_at timestamptz NOT NULL DEFAULT now()
		)`); err != nil {
		return fmt.Errorf("create knowledge migration ledger: %w", err)
	}

	entries, err := fs.ReadDir(migrationFiles, "migrations")
	if err != nil {
		return fmt.Errorf("read knowledge migrations: %w", err)
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".sql") {
			names = append(names, entry.Name())
		}
	}
	sort.Strings(names)

	for _, name := range names {
		content, err := migrationFiles.ReadFile("migrations/" + name)
		if err != nil {
			return fmt.Errorf("read migration %s: %w", name, err)
		}
		sum := sha256.Sum256(content)
		checksum := hex.EncodeToString(sum[:])
		var existing string
		err = transaction.QueryRow(
			ctx,
			`SELECT sha256 FROM knowledge_schema_migrations WHERE name = $1`,
			name,
		).Scan(&existing)
		if err == nil {
			if existing != checksum {
				return fmt.Errorf("%w: %s", ErrMigrationChecksum, name)
			}
			continue
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("read migration state %s: %w", name, err)
		}
		if _, err := transaction.Exec(ctx, string(content)); err != nil {
			return fmt.Errorf("apply migration %s: %w", name, err)
		}
		if _, err := transaction.Exec(
			ctx,
			`INSERT INTO knowledge_schema_migrations (name, sha256) VALUES ($1, $2)`,
			name,
			checksum,
		); err != nil {
			return fmt.Errorf("record migration %s: %w", name, err)
		}
	}
	if err := transaction.Commit(ctx); err != nil {
		return fmt.Errorf("commit knowledge migration: %w", err)
	}
	return nil
}
