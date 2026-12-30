package store

import (
	"testing"
	"time"

	"github.com/leeat/craftingtable/server/internal/docs"
	"github.com/leeat/craftingtable/server/internal/today"
)

func assertStrictlyAfter(t *testing.T, previous string, next string) {
	t.Helper()
	before, beforeErr := time.Parse(time.RFC3339Nano, previous)
	after, afterErr := time.Parse(time.RFC3339Nano, next)
	if beforeErr != nil || afterErr != nil {
		t.Fatalf("parse timestamps %q -> %q: %v / %v", previous, next, beforeErr, afterErr)
	}
	if !after.After(before) {
		t.Fatalf("timestamp did not advance: %q -> %q", previous, next)
	}
}

func TestTodayWritesAlwaysAdvanceUpdatedAt(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	item, err := sqlite.CreateItem(ctx, today.CreateItemInput{Title: "初始"})
	if err != nil {
		t.Fatal(err)
	}
	previous := item.UpdatedAt
	for index := 0; index < 12; index++ {
		title := "标题" + string(rune('A'+index))
		updated, err := sqlite.UpdateItem(ctx, today.UpdateItemInput{
			ID:    item.ID,
			Title: &title,
		})
		if err != nil {
			t.Fatal(err)
		}
		assertStrictlyAfter(t, previous, updated.UpdatedAt)
		previous = updated.UpdatedAt
	}
	completed, err := sqlite.CompleteItem(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	assertStrictlyAfter(t, previous, completed.UpdatedAt)
	previous = completed.UpdatedAt
	uncompleted, err := sqlite.UncompleteItem(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	assertStrictlyAfter(t, previous, uncompleted.UpdatedAt)
	previous = uncompleted.UpdatedAt
	deleted, err := sqlite.DeleteItem(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	assertStrictlyAfter(t, previous, deleted.DeletedAt)
	previous = deleted.DeletedAt
	restored, err := sqlite.RestoreItem(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	assertStrictlyAfter(t, previous, restored.UpdatedAt)
}

func TestDocsWritesAlwaysAdvanceUpdatedAt(t *testing.T) {
	sqlite, ctx := openTaskStore(t)
	document, err := sqlite.CreateNode(ctx, docs.CreateNodeInput{
		Kind:  docs.NodeKindDocument,
		Title: "文档",
	})
	if err != nil {
		t.Fatal(err)
	}
	previous := document.UpdatedAt
	for index := 0; index < 12; index++ {
		updatedAt, err := sqlite.SaveContent(ctx, docs.SaveContentInput{
			ID:      document.ID,
			Content: "内容" + string(rune('A'+index)),
		})
		if err != nil {
			t.Fatal(err)
		}
		assertStrictlyAfter(t, previous, updatedAt)
		previous = updatedAt
	}
	renamed, err := sqlite.RenameNode(ctx, docs.RenameNodeInput{
		ID:    document.ID,
		Title: "改名",
	})
	if err != nil {
		t.Fatal(err)
	}
	assertStrictlyAfter(t, previous, renamed.UpdatedAt)
	previous = renamed.UpdatedAt
	if _, err := sqlite.SoftDelete(
		ctx,
		document.ID,
		time.Now().UTC().Format(time.RFC3339Nano),
	); err != nil {
		t.Fatal(err)
	}
	var deletedUpdatedAt string
	if err := sqlite.db.QueryRowContext(
		ctx,
		`SELECT updated_at FROM doc_nodes WHERE id = ?`,
		document.ID,
	).Scan(&deletedUpdatedAt); err != nil {
		t.Fatal(err)
	}
	assertStrictlyAfter(t, previous, deletedUpdatedAt)
}
