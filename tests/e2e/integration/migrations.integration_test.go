package integration

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"

	"github.com/leeat/craftingtable/server/testkit"
)

func TestSQLiteMigrationsAreRecordedAndChecksumGuarded(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "migration-ledger.sqlite")
	first, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	rows, err := db.QueryContext(
		ctx,
		`SELECT name, checksum FROM schema_migrations ORDER BY name`,
	)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	applied := make(map[string]string)
	for rows.Next() {
		var name string
		var checksum string
		if err := rows.Scan(&name, &checksum); err != nil {
			t.Fatal(err)
		}
		applied[name] = checksum
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		"001_initial.sql",
		"002_agent.sql",
		"003_agent_reasoning.sql",
		"005_agent_tools.sql",
		"006_docs.sql",
		"007_agent_tool_skill.sql",
		"008_settings.sql",
		"009_agent_memories.sql",
		"010_agent_context_snapshot.sql",
		"011_agent_plan_part.sql",
		"012_agent_tasks.sql",
		"013_agent_actions.sql",
	} {
		if len(applied[name]) != 64 {
			t.Fatalf("migration %s checksum = %q", name, applied[name])
		}
	}
	if _, err := db.ExecContext(
		ctx,
		`UPDATE schema_migrations SET checksum = 'tampered'
		 WHERE name = '001_initial.sql'`,
	); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	_, err = testkit.OpenSQLite(ctx, path)
	if err == nil || !strings.Contains(err.Error(), "checksum") {
		t.Fatalf("reopen error = %v, want checksum mismatch", err)
	}
}

func TestSQLiteMigration012PreservesLegacySessionsRunsAndPlans(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "task-ledger-migration.sqlite")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `
		CREATE TABLE schema_migrations (
		  name TEXT PRIMARY KEY,
		  checksum TEXT NOT NULL,
		  applied_at TEXT NOT NULL
		)
	`); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		"001_initial.sql",
		"002_agent.sql",
		"003_agent_reasoning.sql",
		"004_item_deletion_and_time.sql",
		"005_agent_tools.sql",
		"006_docs.sql",
		"007_agent_tool_skill.sql",
		"008_settings.sql",
		"009_agent_memories.sql",
		"010_agent_context_snapshot.sql",
		"011_agent_plan_part.sql",
	} {
		body, contentErr := testkit.MigrationContent(name)
		if contentErr != nil {
			t.Fatal(contentErr)
		}
		checksum, checksumErr := testkit.MigrationChecksum(name)
		if checksumErr != nil {
			t.Fatal(checksumErr)
		}
		if _, execErr := db.ExecContext(ctx, body); execErr != nil {
			t.Fatalf("apply %s: %v", name, execErr)
		}
		if _, execErr := db.ExecContext(
			ctx,
			`INSERT INTO schema_migrations (name, checksum, applied_at)
			 VALUES (?, ?, '2026-12-29T00:00:00.000Z')`,
			name,
			checksum,
		); execErr != nil {
			t.Fatalf("record %s: %v", name, execErr)
		}
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO agent_sessions (
		  id, title, client_request_id, activity_seq, created_at, updated_at
		) VALUES (
		  'legacy-task-agent-session', '旧会话', 'legacy-session-request', 0,
		  '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'
		);
		INSERT INTO agent_messages (
		  id, session_id, seq, role, status, active_run_id, user_message_id,
		  created_at, updated_at
		) VALUES
		  ('legacy-user', 'legacy-task-agent-session', 1, 'user', 'complete',
		   NULL, NULL, '2026-12-29T00:00:00.000Z',
		   '2026-12-29T00:00:00.000Z'),
		  ('legacy-assistant', 'legacy-task-agent-session', 2, 'assistant',
		   'streaming', 'legacy-run', 'legacy-user',
		   '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z');
		INSERT INTO agent_runs (
		  id, session_id, user_message_id, assistant_message_id, status,
		  client_request_id, next_event_sequence, started_at, created_at,
		  updated_at
		) VALUES (
		  'legacy-run', 'legacy-task-agent-session', 'legacy-user',
		  'legacy-assistant', 'running', 'legacy-run-request', 1,
		  '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z',
		  '2026-12-29T00:00:00.000Z'
		);
		INSERT INTO agent_message_parts (
		  id, message_id, run_id, part_index, type, status, text_content,
		  plan_json, created_at, updated_at
		) VALUES
		  ('legacy-plan-part', 'legacy-assistant', 'legacy-run', 0, 'plan',
		   'streaming', '',
		   '{"planId":"plan-1","revision":1,"explanation":"旧计划","steps":[{"id":"step-1","title":"确认","status":"pending"}]}',
		   '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'),
		  ('legacy-text-part', 'legacy-assistant', 'legacy-run', 1, 'text',
		   'streaming', '旧正文', NULL,
		   '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z');
	`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	detail, err := store.GetAgentSession(ctx, "legacy-task-agent-session")
	if err != nil {
		t.Fatal(err)
	}
	if detail.Session.TaskID != nil {
		t.Fatalf("legacy session taskId = %v, want nil", detail.Session.TaskID)
	}
	if detail.ActiveRun == nil {
		t.Fatal("legacy active run was not preserved")
	}
	foundPlan := false
	foundText := false
	for _, part := range detail.MessageParts {
		if part.ID == "legacy-plan-part" && part.Plan != nil &&
			part.Plan.PlanID == "plan-1" {
			foundPlan = true
		}
		if part.ID == "legacy-text-part" && part.Text == "旧正文" {
			foundText = true
		}
	}
	if !foundPlan || !foundText {
		t.Fatalf("legacy parts after 012 = %#v", detail.MessageParts)
	}

	verification, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer verification.Close()
	for table, column := range map[string]string{
		"agent_sessions": "task_id",
		"agent_runs":     "task_id",
	} {
		var count int
		if err := verification.QueryRowContext(
			ctx,
			`SELECT COUNT(*) FROM pragma_table_info(?) WHERE name = ?`,
			table,
			column,
		).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 1 {
			t.Fatalf("%s.%s column count = %d, want 1", table, column, count)
		}
	}
	var legacyRunTaskID sql.NullString
	if err := verification.QueryRowContext(
		ctx,
		`SELECT task_id FROM agent_runs WHERE id = 'legacy-run'`,
	).Scan(&legacyRunTaskID); err != nil {
		t.Fatal(err)
	}
	if legacyRunTaskID.Valid {
		t.Fatalf("legacy run task_id = %q, want NULL", legacyRunTaskID.String)
	}
	for _, table := range []string{"agent_tasks", "agent_task_events"} {
		var count int
		if err := verification.QueryRowContext(
			ctx,
			`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?`,
			table,
		).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 1 {
			t.Fatalf("table %s count = %d, want 1", table, count)
		}
	}
}

func TestSQLiteMigration007KeepsLegacyToolSkillAuditEmpty(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "tool-skill-migration.sqlite")
	store, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	session, err := store.CreateAgentSession(
		ctx,
		testkit.CreateSessionRecord{
			ClientRequestID: "migration-session",
			RequestHash:     "migration-session-hash",
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	execution, err := store.CreateAgentSendRun(
		ctx,
		testkit.CreateSendRunRecord{
			SessionID:       session.ID,
			ClientRequestID: "migration-run",
			RequestHash:     "migration-run-hash",
			UserMessageID:   "migration-user-message",
			UserParts:       []string{"legacy tool"},
		},
	)
	if err != nil {
		t.Fatal(err)
	}

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.ExecContext(
		ctx,
		`INSERT INTO agent_steps (
		   id, run_id, step_index, kind, parent_step_id, status, created_at
		 ) VALUES (
		   'legacy-tool-step', ?, 99, 'tool', ?, 'completed',
		   '2026-11-05T00:00:00Z'
		 );
		 INSERT INTO agent_tool_invocations (
		   id, step_id, run_id, provider_call_id, tool_name, tool_version,
		   arguments_json, arguments_hash, created_at, updated_at
		 ) VALUES (
		   'legacy-tool-invocation', 'legacy-tool-step', ?,
		   'legacy-provider-call', 'legacy_tool', '0.1.0',
		   '{}', 'hash', '2026-11-05T00:00:00Z', '2026-11-05T00:00:00Z'
		 );`,
		execution.Run.ID,
		execution.ModelStepID,
		execution.Run.ID,
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	detail, err := reopened.GetAgentSession(ctx, session.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.ToolInvocations) != 1 {
		t.Fatalf("tool invocation count = %d, want 1", len(detail.ToolInvocations))
	}
	invocation := detail.ToolInvocations[0]
	if invocation.SkillName != "" || invocation.SkillVersion != "" {
		t.Fatalf("legacy skill audit = %q/%q, want empty",
			invocation.SkillName, invocation.SkillVersion)
	}
}

func TestSQLiteMigration011PreservesLegacyPartsAndAllowsPlan(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "plan-part-migration.sqlite")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `
		CREATE TABLE schema_migrations (
		  name TEXT PRIMARY KEY,
		  checksum TEXT NOT NULL,
		  applied_at TEXT NOT NULL
		)
	`); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		"001_initial.sql",
		"002_agent.sql",
		"003_agent_reasoning.sql",
		"004_item_deletion_and_time.sql",
		"005_agent_tools.sql",
		"006_docs.sql",
		"007_agent_tool_skill.sql",
		"008_settings.sql",
		"009_agent_memories.sql",
		"010_agent_context_snapshot.sql",
	} {
		body, contentErr := testkit.MigrationContent(name)
		if contentErr != nil {
			t.Fatal(contentErr)
		}
		checksum, checksumErr := testkit.MigrationChecksum(name)
		if checksumErr != nil {
			t.Fatal(checksumErr)
		}
		if _, execErr := db.ExecContext(ctx, body); execErr != nil {
			t.Fatalf("apply %s: %v", name, execErr)
		}
		if _, execErr := db.ExecContext(
			ctx,
			`INSERT INTO schema_migrations (name, checksum, applied_at)
			 VALUES (?, ?, '2026-12-29T00:00:00.000Z')`,
			name,
			checksum,
		); execErr != nil {
			t.Fatalf("record %s: %v", name, execErr)
		}
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO agent_sessions (
		  id, title, client_request_id, activity_seq, created_at, updated_at
		) VALUES (
		  'legacy-session', '旧会话', 'legacy-session-request', 0,
		  '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'
		);
		INSERT INTO agent_messages (
		  id, session_id, seq, role, status, active_run_id, user_message_id,
		  created_at, updated_at
		) VALUES (
		  'legacy-user', 'legacy-session', 1, 'user', 'complete', NULL, NULL,
		  '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'
		);
		INSERT INTO agent_messages (
		  id, session_id, seq, role, status, active_run_id, user_message_id,
		  created_at, updated_at
		) VALUES (
		  'legacy-assistant', 'legacy-session', 2, 'assistant', 'streaming',
		  NULL, 'legacy-user',
		  '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'
		);
		INSERT INTO agent_runs (
		  id, session_id, user_message_id, assistant_message_id, status,
		  client_request_id, next_event_sequence, started_at, created_at,
		  updated_at
		) VALUES (
		  'legacy-run', 'legacy-session', 'legacy-user', 'legacy-assistant',
		  'running', 'legacy-run-request', 1,
		  '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z',
		  '2026-12-29T00:00:00.000Z'
		);
		INSERT INTO agent_message_parts (
		  id, message_id, run_id, part_index, type, status, text_content,
		  created_at, updated_at
		) VALUES (
		  'legacy-text-part', 'legacy-assistant', 'legacy-run', 1, 'text',
		  'streaming', '旧正文',
		  '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'
		);
		UPDATE agent_messages SET active_run_id = 'legacy-run'
		WHERE id = 'legacy-assistant';
	`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	detail, err := store.GetAgentSession(ctx, "legacy-session")
	if err != nil {
		t.Fatal(err)
	}
	foundLegacyText := false
	for _, part := range detail.MessageParts {
		if part.ID == "legacy-text-part" && part.Text == "旧正文" {
			foundLegacyText = true
		}
	}
	if !foundLegacyText {
		t.Fatalf("legacy parts after migration = %#v", detail.MessageParts)
	}

	verification, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer verification.Close()
	var planColumnCount int
	if err := verification.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM pragma_table_info('agent_message_parts')
		 WHERE name = 'plan_json'`,
	).Scan(&planColumnCount); err != nil {
		t.Fatal(err)
	}
	if planColumnCount != 1 {
		t.Fatalf("plan_json column count = %d, want 1", planColumnCount)
	}
	if _, err := verification.ExecContext(ctx, `
		INSERT INTO agent_message_parts (
		  id, message_id, run_id, part_index, type, status, text_content,
		  plan_json, created_at, updated_at
		) VALUES (
		  'legacy-plan-part', 'legacy-assistant', 'legacy-run', 0, 'plan',
		  'streaming', '',
		  '{"planId":"plan-1","revision":1,"explanation":"","steps":[{"id":"step-1","title":"确认","status":"pending"}]}',
		  '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'
		)
	`); err != nil {
		t.Fatalf("insert plan part after migration: %v", err)
	}
	detail, err = store.GetAgentSession(ctx, "legacy-session")
	if err != nil {
		t.Fatal(err)
	}
	foundPlan := false
	for _, part := range detail.MessageParts {
		if part.ID == "legacy-plan-part" &&
			part.Type == "plan" &&
			part.Plan != nil &&
			part.Plan.PlanID == "plan-1" {
			foundPlan = true
		}
	}
	if !foundPlan {
		t.Fatalf("plan part after migration = %#v", detail.MessageParts)
	}
}

func TestSQLiteMigrationUpgradesLegacyDatabaseWithoutLosingTodayData(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "legacy.sqlite")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.ExecContext(ctx, `
		CREATE TABLE categories (
		  id TEXT PRIMARY KEY,
		  name TEXT NOT NULL,
		  color TEXT NOT NULL
		);
		CREATE TABLE items (
		  id TEXT PRIMARY KEY,
		  kind TEXT NOT NULL CHECK (kind IN ('task', 'event')),
		  title TEXT NOT NULL,
		  description TEXT,
		  status TEXT NOT NULL CHECK (status IN ('unplanned', 'planned', 'done')),
		  category_id TEXT REFERENCES categories(id),
		  start_at TEXT,
		  end_at TEXT,
		  completed_at TEXT,
		  created_at TEXT NOT NULL,
		  updated_at TEXT NOT NULL
		);
		INSERT INTO categories (id, name, color)
		VALUES ('legacy-category', '旧分类', '#123456');
		INSERT INTO items (
		  id, kind, title, status, category_id, created_at, updated_at
		) VALUES (
		  'legacy-item', 'task', '保留的任务', 'unplanned',
		  'legacy-category', '2026-11-05T00:00:00Z',
		  '2026-11-05T00:00:00Z'
		);
	`)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	items, err := store.ListToday(
		ctx,
		"2026-11-05T00:00:00Z",
		"2026-11-06T00:00:00Z",
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].ID != "legacy-item" {
		t.Fatalf("items = %#v", items)
	}
}

func TestSQLiteMigrationAddsDeletionTombstoneAndNormalizesTimestamps(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "normalized.sqlite")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.ExecContext(ctx, `
		CREATE TABLE categories (
		  id TEXT PRIMARY KEY,
		  name TEXT NOT NULL,
		  color TEXT NOT NULL
		);
		CREATE TABLE items (
		  id TEXT PRIMARY KEY,
		  kind TEXT NOT NULL,
		  title TEXT NOT NULL,
		  description TEXT,
		  status TEXT NOT NULL,
		  category_id TEXT,
		  start_at TEXT,
		  end_at TEXT,
		  completed_at TEXT,
		  created_at TEXT NOT NULL,
		  updated_at TEXT NOT NULL
		);
		INSERT INTO categories (id, name, color)
		VALUES ('legacy-category', '旧分类', '#123456');
		INSERT INTO items (
		  id, kind, title, status, category_id, start_at, end_at, completed_at,
		  created_at, updated_at
		) VALUES
		  ('nano-item', 'event', '纳秒格式', 'done', 'legacy-category',
		   '2026-11-05T09:00:00.123456789Z', '2026-11-05T10:00:00Z',
		   '2026-11-05T10:01:00.5Z',
		   '2026-11-05T08:00:00Z', '2026-11-05T10:01:00Z'),
		  ('plain-item', 'task', '无小数位', 'planned', NULL,
		   '2026-11-05T11:00:00+08:00', NULL, NULL,
		   '2026-11-05T00:00:00Z', '2026-11-05T00:00:00Z');
	`)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := testkit.OpenSQLite(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	verification, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer verification.Close()

	var deletedAtColumns int
	if err := verification.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM pragma_table_info('items') WHERE name = 'deleted_at'`,
	).Scan(&deletedAtColumns); err != nil {
		t.Fatal(err)
	}
	if deletedAtColumns != 1 {
		t.Fatalf("deleted_at column count = %d, want 1", deletedAtColumns)
	}

	var rowCount int
	if err := verification.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM items`,
	).Scan(&rowCount); err != nil {
		t.Fatal(err)
	}
	if rowCount != 2 {
		t.Fatalf("item count after migration = %d, want 2", rowCount)
	}

	fixedWidthGlob := "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]" +
		"T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z"
	for _, column := range []string{
		"created_at",
		"updated_at",
		"start_at",
		"end_at",
		"completed_at",
	} {
		var mismatched int
		query := `SELECT COUNT(*) FROM items
			WHERE ` + column + ` IS NOT NULL AND ` + column + ` <> ''
			AND ` + column + ` NOT GLOB ?`
		if err := verification.QueryRowContext(ctx, query, fixedWidthGlob).Scan(&mismatched); err != nil {
			t.Fatalf("verify %s: %v", column, err)
		}
		if mismatched != 0 {
			t.Fatalf("column %s has %d values outside fixed width format", column, mismatched)
		}
	}

	items, err := store.ListToday(
		ctx,
		"2026-11-05T00:00:00.000Z",
		"2026-11-06T00:00:00.000Z",
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 2 {
		t.Fatalf("items = %#v", items)
	}
	if items[0].StartAt == nil || *items[0].StartAt != "2026-11-05T03:00:00.000Z" {
		t.Fatalf("plain-item startAt = %v", items[0].StartAt)
	}
}
