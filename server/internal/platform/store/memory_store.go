package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

const (
	memoryMaxContentRunes = 2_000
	memoryMaxKeyRunes     = 64
)

func (s *SQLiteStore) WriteAgentMemory(
	ctx context.Context,
	input core.WriteAgentMemoryRecord,
) (domain.Memory, error) {
	kind, content, key, err := normalizeMemoryWrite(input)
	if err != nil {
		return domain.Memory{}, err
	}
	contentHash := hashMemoryContent(content)
	var memory domain.Memory
	err = s.withTx(ctx, func(tx *sql.Tx) error {
		if err := ensureMemorySession(ctx, tx, input.SessionID); err != nil {
			return err
		}
		if input.RunID != "" {
			var exists int
			err := tx.QueryRowContext(
				ctx,
				`SELECT 1 FROM agent_runs WHERE id = ? AND session_id = ?`,
				input.RunID,
				input.SessionID,
			).Scan(&exists)
			if errors.Is(err, sql.ErrNoRows) {
				return core.ErrRunNotFound
			}
			if err != nil {
				return fmt.Errorf("verify memory source run: %w", err)
			}
		}

		now := timestamp()
		memoryID, err := findExistingMemoryID(
			ctx,
			tx,
			input.SessionID,
			key,
			contentHash,
		)
		if err != nil {
			return err
		}
		if memoryID != "" {
			if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_memories
				 SET kind = ?, memory_key = ?, content = ?, content_hash = ?,
				     source_run_id = ?, updated_at = ?
				 WHERE id = ? AND session_id = ?`,
				string(kind),
				nullableString(key),
				content,
				contentHash,
				nullableString(input.RunID),
				now,
				memoryID,
				input.SessionID,
			); err != nil {
				return fmt.Errorf("update agent memory: %w", err)
			}
		} else {
			memoryID, err = newID()
			if err != nil {
				return fmt.Errorf("create agent memory id: %w", err)
			}
			if _, err := tx.ExecContext(
				ctx,
				`INSERT INTO agent_memories (
				   id, session_id, kind, memory_key, content, content_hash,
				   source_run_id, created_at, updated_at
				 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				memoryID,
				input.SessionID,
				string(kind),
				nullableString(key),
				content,
				contentHash,
				nullableString(input.RunID),
				now,
				now,
			); err != nil {
				return fmt.Errorf("insert agent memory: %w", err)
			}
		}
		loaded, err := loadAgentMemory(ctx, tx, input.SessionID, memoryID)
		if err != nil {
			return err
		}
		memory = loaded
		return nil
	})
	return memory, err
}

func (s *SQLiteStore) SearchAgentMemories(
	ctx context.Context,
	input core.SearchAgentMemoriesRecord,
) ([]domain.Memory, error) {
	if err := ensureMemorySession(ctx, s.db, input.SessionID); err != nil {
		return nil, err
	}
	query := strings.TrimSpace(input.Query)
	if query == "" {
		return nil, fmt.Errorf("memory query must not be empty")
	}
	kind, err := normalizeOptionalMemoryKind(input.Kind)
	if err != nil {
		return nil, err
	}
	limit := clampLimit(input.Limit, 5, 20)
	args := []any{input.SessionID, "%" + escapeLike(query) + "%"}
	statement := `SELECT
	  id, session_id, kind, memory_key, content, content_hash,
	  source_run_id, created_at, updated_at
	FROM agent_memories
	WHERE session_id = ? AND content LIKE ? ESCAPE '\'`
	if kind != "" {
		statement += ` AND kind = ?`
		args = append(args, string(kind))
	}
	statement += ` ORDER BY updated_at DESC, id DESC LIMIT ?`
	args = append(args, limit)
	return queryAgentMemories(ctx, s.db, statement, args...)
}

func (s *SQLiteStore) DeleteAgentMemory(
	ctx context.Context,
	input core.DeleteAgentMemoryRecord,
) error {
	result, err := s.db.ExecContext(
		ctx,
		`DELETE FROM agent_memories WHERE id = ? AND session_id = ?`,
		input.ID,
		input.SessionID,
	)
	if err != nil {
		return fmt.Errorf("delete agent memory: %w", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("delete agent memory rows: %w", err)
	}
	if affected != 1 {
		return core.ErrMemoryNotFound
	}
	return nil
}

func (s *SQLiteStore) ListAgentMemories(
	ctx context.Context,
	input core.ListAgentMemoriesRecord,
) ([]domain.Memory, error) {
	if err := ensureMemorySession(ctx, s.db, input.SessionID); err != nil {
		return nil, err
	}
	limit := clampLimit(input.Limit, 8, 50)
	return queryAgentMemories(
		ctx,
		s.db,
		`SELECT
		   id, session_id, kind, memory_key, content, content_hash,
		   source_run_id, created_at, updated_at
		 FROM agent_memories
		 WHERE session_id = ?
		 ORDER BY updated_at DESC, id DESC
		 LIMIT ?`,
		input.SessionID,
		limit,
	)
}

func normalizeMemoryWrite(
	input core.WriteAgentMemoryRecord,
) (domain.MemoryKind, string, string, error) {
	if !validMemoryKind(input.Kind) {
		return "", "", "", fmt.Errorf("invalid memory kind %q", input.Kind)
	}
	content := normalizeMemoryContent(input.Content)
	contentLength := utf8.RuneCountInString(content)
	if contentLength < 1 || contentLength > memoryMaxContentRunes {
		return "", "", "", fmt.Errorf(
			"memory content must contain 1 to %d characters",
			memoryMaxContentRunes,
		)
	}
	key := strings.TrimSpace(input.Key)
	if utf8.RuneCountInString(key) > memoryMaxKeyRunes {
		return "", "", "", fmt.Errorf(
			"memory key must be at most %d characters",
			memoryMaxKeyRunes,
		)
	}
	return input.Kind, content, key, nil
}

func normalizeMemoryContent(value string) string {
	normalized := strings.ReplaceAll(value, "\r\n", "\n")
	return strings.TrimSpace(normalized)
}

func hashMemoryContent(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}

func validMemoryKind(kind domain.MemoryKind) bool {
	switch kind {
	case domain.MemoryPreference,
		domain.MemoryFact,
		domain.MemoryProfile,
		domain.MemoryBehavior,
		domain.MemoryExperience:
		return true
	}
	return false
}

func normalizeOptionalMemoryKind(
	kind domain.MemoryKind,
) (domain.MemoryKind, error) {
	if kind == "" {
		return "", nil
	}
	if !validMemoryKind(kind) {
		return "", fmt.Errorf("invalid memory kind %q", kind)
	}
	return kind, nil
}

func ensureMemorySession(
	ctx context.Context,
	queryer interface {
		QueryRowContext(context.Context, string, ...any) *sql.Row
	},
	sessionID string,
) error {
	var exists int
	err := queryer.QueryRowContext(
		ctx,
		`SELECT 1 FROM agent_sessions WHERE id = ?`,
		sessionID,
	).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return core.ErrSessionNotFound
	}
	if err != nil {
		return fmt.Errorf("verify memory session: %w", err)
	}
	return nil
}

func findExistingMemoryID(
	ctx context.Context,
	tx *sql.Tx,
	sessionID string,
	key string,
	contentHash string,
) (string, error) {
	var (
		query string
		args  []any
	)
	if key != "" {
		query = `SELECT id FROM agent_memories
			WHERE session_id = ? AND memory_key = ?`
		args = []any{sessionID, key}
	} else {
		query = `SELECT id FROM agent_memories
			WHERE session_id = ? AND memory_key IS NULL AND content_hash = ?`
		args = []any{sessionID, contentHash}
	}
	var id string
	err := tx.QueryRowContext(ctx, query, args...).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("find existing agent memory: %w", err)
	}
	return id, nil
}

func loadAgentMemory(
	ctx context.Context,
	tx *sql.Tx,
	sessionID string,
	memoryID string,
) (domain.Memory, error) {
	memory, err := scanAgentMemory(tx.QueryRowContext(
		ctx,
		`SELECT
		   id, session_id, kind, memory_key, content, content_hash,
		   source_run_id, created_at, updated_at
		 FROM agent_memories
		 WHERE id = ? AND session_id = ?`,
		memoryID,
		sessionID,
	))
	if errors.Is(err, sql.ErrNoRows) {
		return domain.Memory{}, core.ErrMemoryNotFound
	}
	if err != nil {
		return domain.Memory{}, fmt.Errorf("load agent memory: %w", err)
	}
	return memory, nil
}

func queryAgentMemories(
	ctx context.Context,
	db *sql.DB,
	statement string,
	args ...any,
) ([]domain.Memory, error) {
	rows, err := db.QueryContext(ctx, statement, args...)
	if err != nil {
		return nil, fmt.Errorf("query agent memories: %w", err)
	}
	defer rows.Close()
	memories := make([]domain.Memory, 0)
	for rows.Next() {
		memory, err := scanAgentMemory(rows)
		if err != nil {
			return nil, fmt.Errorf("scan agent memory: %w", err)
		}
		memories = append(memories, memory)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate agent memories: %w", err)
	}
	return memories, nil
}

func scanAgentMemory(scanner rowScanner) (domain.Memory, error) {
	var (
		memory      domain.Memory
		kind        string
		key         sql.NullString
		sourceRunID sql.NullString
	)
	if err := scanner.Scan(
		&memory.ID,
		&memory.SessionID,
		&kind,
		&key,
		&memory.Content,
		&memory.ContentHash,
		&sourceRunID,
		&memory.CreatedAt,
		&memory.UpdatedAt,
	); err != nil {
		return domain.Memory{}, err
	}
	memory.Kind = domain.MemoryKind(kind)
	memory.Key = key.String
	memory.SourceRunID = sourceRunID.String
	return memory, nil
}

func escapeLike(value string) string {
	return strings.NewReplacer(
		`\`, `\\`,
		`%`, `\%`,
		`_`, `\_`,
	).Replace(value)
}

func clampLimit(value int, fallback int, maximum int) int {
	if value <= 0 {
		return fallback
	}
	if value > maximum {
		return maximum
	}
	return value
}
