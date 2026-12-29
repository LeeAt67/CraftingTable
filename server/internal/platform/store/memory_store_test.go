package store

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

func TestAgentMemoryPersistsAcrossRestartAndUpsertsByKey(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "memory-upsert.sqlite")
	store, err := OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	session := createMemorySession(t, store, "memory-upsert-session")
	run := createMemoryRun(t, store, session.ID, "memory-upsert-run")

	first, err := store.WriteAgentMemory(
		ctx,
		core.WriteAgentMemoryRecord{
			SessionID: session.ID,
			RunID:     run.ID,
			Kind:      domain.MemoryPreference,
			Key:       "response-style",
			Content:   "Prefer concise answers.",
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	updated, err := store.WriteAgentMemory(
		ctx,
		core.WriteAgentMemoryRecord{
			SessionID: session.ID,
			RunID:     run.ID,
			Kind:      domain.MemoryPreference,
			Key:       "response-style",
			Content:   "Prefer concise answers with examples.",
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	if updated.ID != first.ID {
		t.Fatalf("upsert id = %q, want %q", updated.ID, first.ID)
	}
	if updated.Content != "Prefer concise answers with examples." {
		t.Fatalf("updated content = %q", updated.Content)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	items, err := reopened.ListAgentMemories(
		ctx,
		core.ListAgentMemoriesRecord{SessionID: session.ID, Limit: 8},
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Content != updated.Content {
		t.Fatalf("memories = %#v", items)
	}
}

func TestAgentMemoryDeduplicatesUnkeyedContentByHash(t *testing.T) {
	ctx := context.Background()
	store := openMemoryTestStore(t, ctx, "memory-dedupe.sqlite")
	session := createMemorySession(t, store, "memory-dedupe-session")

	first, err := store.WriteAgentMemory(
		ctx,
		core.WriteAgentMemoryRecord{
			SessionID: session.ID,
			Kind:      domain.MemoryFact,
			Content:   "  The launch date is Friday.  ",
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	duplicate, err := store.WriteAgentMemory(
		ctx,
		core.WriteAgentMemoryRecord{
			SessionID: session.ID,
			Kind:      domain.MemoryFact,
			Content:   "The launch date is Friday.",
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	if duplicate.ID != first.ID {
		t.Fatalf("dedupe id = %q, want %q", duplicate.ID, first.ID)
	}
	items, err := store.ListAgentMemories(
		ctx,
		core.ListAgentMemoriesRecord{SessionID: session.ID, Limit: 8},
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 {
		t.Fatalf("memory count = %d, want 1", len(items))
	}
}

func TestAgentMemoryEnforcesSessionIsolationAndEscapesLike(t *testing.T) {
	ctx := context.Background()
	store := openMemoryTestStore(t, ctx, "memory-isolation.sqlite")
	sessionA := createMemorySession(t, store, "memory-session-a")
	sessionB := createMemorySession(t, store, "memory-session-b")

	literal, err := store.WriteAgentMemory(
		ctx,
		core.WriteAgentMemoryRecord{
			SessionID: sessionA.ID,
			Kind:      domain.MemoryExperience,
			Content:   `Path 100%_done\archive`,
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.WriteAgentMemory(
		ctx,
		core.WriteAgentMemoryRecord{
			SessionID: sessionA.ID,
			Kind:      domain.MemoryExperience,
			Content:   "Path 100XXdonearchive",
		},
	); err != nil {
		t.Fatal(err)
	}
	if _, err := store.WriteAgentMemory(
		ctx,
		core.WriteAgentMemoryRecord{
			SessionID: sessionB.ID,
			Kind:      domain.MemoryExperience,
			Content:   "Path 100%_done\\archive",
		},
	); err != nil {
		t.Fatal(err)
	}

	matches, err := store.SearchAgentMemories(
		ctx,
		core.SearchAgentMemoriesRecord{
			SessionID: sessionA.ID,
			Query:     `%_done\`,
			Limit:     8,
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(matches) != 1 || matches[0].ID != literal.ID {
		t.Fatalf("search matches = %#v, want literal match only", matches)
	}
	listedA, err := store.ListAgentMemories(
		ctx,
		core.ListAgentMemoriesRecord{SessionID: sessionA.ID, Limit: 8},
	)
	if err != nil {
		t.Fatal(err)
	}
	listedB, err := store.ListAgentMemories(
		ctx,
		core.ListAgentMemoriesRecord{SessionID: sessionB.ID, Limit: 8},
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(listedA) != 2 || len(listedB) != 1 {
		t.Fatalf("session A/B counts = %d/%d, want 2/1", len(listedA), len(listedB))
	}

	err = store.DeleteAgentMemory(
		ctx,
		core.DeleteAgentMemoryRecord{
			SessionID: sessionB.ID,
			ID:        literal.ID,
		},
	)
	if !errors.Is(err, core.ErrMemoryNotFound) {
		t.Fatalf("cross-session delete error = %v, want ErrMemoryNotFound", err)
	}
	remaining, err := store.ListAgentMemories(
		ctx,
		core.ListAgentMemoriesRecord{SessionID: sessionA.ID, Limit: 8},
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(remaining) != 2 {
		t.Fatalf("source session memory count = %d, want 2", len(remaining))
	}
}

func TestAgentMemoryRejectsRunFromAnotherSession(t *testing.T) {
	ctx := context.Background()
	store := openMemoryTestStore(t, ctx, "memory-run-owner.sqlite")
	sessionA := createMemorySession(t, store, "memory-owner-a")
	sessionB := createMemorySession(t, store, "memory-owner-b")
	runA := createMemoryRun(t, store, sessionA.ID, "memory-owner-run-a")

	_, err := store.WriteAgentMemory(
		ctx,
		core.WriteAgentMemoryRecord{
			SessionID: sessionB.ID,
			RunID:     runA.ID,
			Kind:      domain.MemoryBehavior,
			Content:   "This write must be rejected.",
		},
	)
	if !errors.Is(err, core.ErrRunNotFound) {
		t.Fatalf("run ownership error = %v, want ErrRunNotFound", err)
	}
}

func openMemoryTestStore(
	t *testing.T,
	ctx context.Context,
	name string,
) *SQLiteStore {
	t.Helper()
	store, err := OpenSQLite(ctx, filepath.Join(t.TempDir(), name))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := store.Close(); err != nil {
			t.Errorf("close store: %v", err)
		}
	})
	return store
}

func createMemorySession(
	t *testing.T,
	store *SQLiteStore,
	requestID string,
) domain.Session {
	t.Helper()
	session, err := store.CreateAgentSession(
		context.Background(),
		CreateAgentSessionInput{
			ClientRequestID: requestID,
			RequestHash:     requestID + "-hash",
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	return session
}

func createMemoryRun(
	t *testing.T,
	store *SQLiteStore,
	sessionID string,
	requestID string,
) domain.Run {
	t.Helper()
	execution, err := store.CreateAgentSendRun(
		context.Background(),
		CreateAgentSendRunInput{
			SessionID:       sessionID,
			ClientRequestID: requestID,
			RequestHash:     requestID + "-hash",
			UserMessageID:   requestID + "-user",
			UserParts:       []string{"remember this"},
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	return execution.Run
}
