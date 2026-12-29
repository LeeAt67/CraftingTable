package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

const selectTask = `
SELECT
  id, title, goal, status, source_type, source_id, source_version,
  source_label, source_excerpt, source_snapshot_json, primary_session_id,
  plan_json, plan_revision, progress_summary, result_json, created_at,
  updated_at, completed_at, archived_at
FROM agent_tasks`

func (s *SQLiteStore) CreateAgentTask(
	ctx context.Context,
	input core.CreateTaskRecord,
) (domain.Task, error) {
	source := input.Source
	if source.Type == "" {
		source.Type = domain.TaskSourceManual
	}
	if source.Type != domain.TaskSourceManual {
		return domain.Task{}, fmt.Errorf(
			"%w: source type %q is not supported",
			core.ErrTaskInvalid,
			source.Type,
		)
	}
	now := timestamp()
	task := domain.Task{
		Title:           strings.TrimSpace(input.Title),
		Goal:            strings.TrimSpace(input.Goal),
		Status:          domain.TaskOpen,
		Source:          source,
		ProgressSummary: "",
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	if err := task.Validate(); err != nil {
		return domain.Task{}, fmt.Errorf("%w: %v", core.ErrTaskInvalid, err)
	}
	id, err := newID()
	if err != nil {
		return domain.Task{}, fmt.Errorf("create task id: %w", err)
	}
	task.ID = id
	err = s.withTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_tasks (
			  id, title, goal, status, source_type, source_id, source_version,
			  source_label, source_excerpt, source_snapshot_json,
			  plan_revision, progress_summary, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?)`,
			task.ID,
			task.Title,
			task.Goal,
			string(task.Status),
			string(task.Source.Type),
			nullableStringPointer(task.Source.ID),
			nullableStringPointer(task.Source.Version),
			nullableString(task.Source.Label),
			nullableString(task.Source.Excerpt),
			nullableRawJSON(task.Source.Snapshot),
			task.CreatedAt,
			task.UpdatedAt,
		); err != nil {
			return fmt.Errorf("insert agent task: %w", err)
		}
		return appendTaskEventTx(
			ctx,
			tx,
			task.ID,
			"",
			"",
			"",
			"task_created",
			map[string]any{
				"title":      task.Title,
				"goal":       task.Goal,
				"sourceType": task.Source.Type,
			},
			now,
		)
	})
	if err != nil {
		return domain.Task{}, err
	}
	return task, nil
}

func (s *SQLiteStore) ListAgentTasks(
	ctx context.Context,
	filter core.TaskListFilter,
) ([]domain.Task, error) {
	limit := filter.Limit
	if limit <= 0 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	query := selectTask
	args := make([]any, 0, 2)
	if filter.Status != "" {
		query += ` WHERE status = ?`
		args = append(args, string(filter.Status))
	}
	query += ` ORDER BY updated_at DESC, id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list agent tasks: %w", err)
	}
	defer rows.Close()

	tasks := make([]domain.Task, 0)
	for rows.Next() {
		task, err := scanTask(rows)
		if err != nil {
			return nil, err
		}
		tasks = append(tasks, task)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate agent tasks: %w", err)
	}
	return tasks, nil
}

func (s *SQLiteStore) GetAgentTask(
	ctx context.Context,
	taskID string,
) (domain.TaskDetail, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return domain.TaskDetail{}, fmt.Errorf(
			"begin agent task read transaction: %w",
			err,
		)
	}
	defer tx.Rollback()

	task, err := getTaskRecord(ctx, tx, taskID)
	if err != nil {
		return domain.TaskDetail{}, err
	}
	sessions, err := listSessionsByTask(ctx, tx, taskID)
	if err != nil {
		return domain.TaskDetail{}, err
	}
	events, err := listTaskEvents(ctx, tx, taskID)
	if err != nil {
		return domain.TaskDetail{}, err
	}
	return domain.TaskDetail{
		Task:     task,
		Sessions: sessions,
		Events:   events,
	}, nil
}

func (s *SQLiteStore) UpdateAgentTask(
	ctx context.Context,
	input core.UpdateTaskRecord,
) (domain.Task, error) {
	var updated domain.Task
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		task, err := getTaskRecord(ctx, tx, input.TaskID)
		if err != nil {
			return err
		}
		now := timestamp()
		if input.Title != nil {
			title := strings.TrimSpace(*input.Title)
			if title != task.Title {
				task.Title = title
				if err := appendTaskEventTx(
					ctx,
					tx,
					task.ID,
					"",
					"",
					"",
					"task_updated",
					map[string]any{"title": title},
					now,
				); err != nil {
					return err
				}
			}
		}
		if input.ProgressSummary != nil {
			summary := strings.TrimSpace(*input.ProgressSummary)
			if summary != task.ProgressSummary {
				task.ProgressSummary = summary
				if err := appendTaskEventTx(
					ctx,
					tx,
					task.ID,
					"",
					"",
					"",
					"progress_updated",
					map[string]any{"progressSummary": summary},
					now,
				); err != nil {
					return err
				}
			}
		}
		recompute := false
		if input.Status != nil {
			switch *input.Status {
			case domain.TaskOpen:
				if task.Status != domain.TaskOpen {
					task.Status = domain.TaskOpen
					task.CompletedAt = nil
					task.ArchivedAt = nil
					recompute = true
					if err := appendTaskEventTx(
						ctx,
						tx,
						task.ID,
						"",
						"",
						"",
						"task_reopened",
						map[string]any{"status": task.Status},
						now,
					); err != nil {
						return err
					}
				}
			case domain.TaskCompleted:
				if task.Status != domain.TaskCompleted {
					task.Status = domain.TaskCompleted
					task.CompletedAt = &now
					task.ArchivedAt = nil
					if err := appendTaskEventTx(
						ctx,
						tx,
						task.ID,
						"",
						"",
						"",
						"task_completed",
						map[string]any{"status": task.Status},
						now,
					); err != nil {
						return err
					}
				}
			case domain.TaskCancelled:
				if task.Status != domain.TaskCancelled {
					task.Status = domain.TaskCancelled
					task.CompletedAt = nil
					if err := appendTaskEventTx(
						ctx,
						tx,
						task.ID,
						"",
						"",
						"",
						"task_cancelled",
						map[string]any{"status": task.Status},
						now,
					); err != nil {
						return err
					}
				}
			case domain.TaskArchived:
				if task.Status != domain.TaskArchived {
					task.Status = domain.TaskArchived
					task.ArchivedAt = &now
					if err := appendTaskEventTx(
						ctx,
						tx,
						task.ID,
						"",
						"",
						"",
						"task_archived",
						map[string]any{"status": task.Status},
						now,
					); err != nil {
						return err
					}
				}
			default:
				return fmt.Errorf(
					"%w: status %q cannot be set directly",
					core.ErrTaskInvalid,
					*input.Status,
				)
			}
		}
		task.UpdatedAt = now
		if err := task.Validate(); err != nil {
			return fmt.Errorf("%w: %v", core.ErrTaskInvalid, err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_tasks
			 SET title = ?, status = ?, progress_summary = ?, updated_at = ?,
			     completed_at = ?, archived_at = ?
			 WHERE id = ?`,
			task.Title,
			string(task.Status),
			task.ProgressSummary,
			now,
			nullableStringPointer(task.CompletedAt),
			nullableStringPointer(task.ArchivedAt),
			task.ID,
		); err != nil {
			return fmt.Errorf("update agent task: %w", err)
		}
		if recompute {
			status, err := recomputeTaskStatusTx(ctx, tx, task.ID, false, now)
			if err != nil {
				return err
			}
			task.Status = status
		}
		updated, err = getTaskRecord(ctx, tx, task.ID)
		return err
	})
	return updated, err
}

func (s *SQLiteStore) CreateAgentTaskSession(
	ctx context.Context,
	input core.CreateTaskSessionRecord,
) (domain.Task, domain.Session, error) {
	if _, err := getTaskRecord(ctx, s.db, input.TaskID); err != nil {
		return domain.Task{}, domain.Session{}, err
	}
	session, err := s.CreateAgentSession(ctx, core.CreateSessionRecord{
		ClientRequestID: input.ClientRequestID,
		RequestHash:     input.RequestHash,
		TaskID:          input.TaskID,
	})
	if err != nil {
		return domain.Task{}, domain.Session{}, err
	}
	taskDetail, err := s.GetAgentTask(ctx, input.TaskID)
	if err != nil {
		return domain.Task{}, domain.Session{}, err
	}
	return taskDetail.Task, session, nil
}

func getTaskRecord(
	ctx context.Context,
	queryer interface {
		QueryRowContext(context.Context, string, ...any) *sql.Row
	},
	taskID string,
) (domain.Task, error) {
	row := queryer.QueryRowContext(ctx, selectTask+` WHERE id = ?`, taskID)
	task, err := scanTask(row)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.Task{}, core.ErrTaskNotFound
	}
	if err != nil {
		return domain.Task{}, err
	}
	return task, nil
}

func scanTask(scanner rowScanner) (domain.Task, error) {
	var (
		task        domain.Task
		status      string
		sourceType  string
		sourceID    sql.NullString
		sourceVer   sql.NullString
		sourceLabel sql.NullString
		sourceExc   sql.NullString
		sourceSnap  sql.NullString
		primarySess sql.NullString
		planJSON    sql.NullString
		resultJSON  sql.NullString
		completedAt sql.NullString
		archivedAt  sql.NullString
	)
	err := scanner.Scan(
		&task.ID,
		&task.Title,
		&task.Goal,
		&status,
		&sourceType,
		&sourceID,
		&sourceVer,
		&sourceLabel,
		&sourceExc,
		&sourceSnap,
		&primarySess,
		&planJSON,
		&task.PlanRevision,
		&task.ProgressSummary,
		&resultJSON,
		&task.CreatedAt,
		&task.UpdatedAt,
		&completedAt,
		&archivedAt,
	)
	if err != nil {
		return domain.Task{}, err
	}
	task.Status = domain.TaskStatus(status)
	task.Source = domain.TaskSource{
		Type:    domain.TaskSourceType(sourceType),
		ID:      stringPointer(sourceID),
		Version: stringPointer(sourceVer),
		Label:   sourceLabel.String,
		Excerpt: sourceExc.String,
	}
	if sourceSnap.Valid && sourceSnap.String != "" {
		task.Source.Snapshot = json.RawMessage(sourceSnap.String)
	}
	task.PrimarySessionID = stringPointer(primarySess)
	if planJSON.Valid && planJSON.String != "" {
		var plan domain.AgentPlanSnapshot
		if err := json.Unmarshal([]byte(planJSON.String), &plan); err != nil {
			return domain.Task{}, fmt.Errorf("decode agent task plan: %w", err)
		}
		if err := plan.Validate(); err != nil {
			return domain.Task{}, fmt.Errorf("validate agent task plan: %w", err)
		}
		task.Plan = &plan
	}
	if resultJSON.Valid && resultJSON.String != "" {
		task.Result = json.RawMessage(resultJSON.String)
	}
	task.CompletedAt = stringPointer(completedAt)
	task.ArchivedAt = stringPointer(archivedAt)
	if err := task.Validate(); err != nil {
		return domain.Task{}, fmt.Errorf("validate stored agent task: %w", err)
	}
	return task, nil
}

func listSessionsByTask(
	ctx context.Context,
	queryer interface {
		QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	},
	taskID string,
) ([]domain.Session, error) {
	rows, err := queryer.QueryContext(
		ctx,
		`SELECT id, title, task_id, created_at, updated_at
		 FROM agent_sessions
		 WHERE task_id = ?
		 ORDER BY updated_at DESC, id DESC`,
		taskID,
	)
	if err != nil {
		return nil, fmt.Errorf("list agent task sessions: %w", err)
	}
	defer rows.Close()
	sessions := make([]domain.Session, 0)
	for rows.Next() {
		var (
			session domain.Session
			taskRef sql.NullString
		)
		if err := rows.Scan(
			&session.ID,
			&session.Title,
			&taskRef,
			&session.CreatedAt,
			&session.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan agent task session: %w", err)
		}
		session.TaskID = stringPointer(taskRef)
		sessions = append(sessions, session)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate agent task sessions: %w", err)
	}
	return sessions, nil
}

func listTaskEvents(
	ctx context.Context,
	queryer interface {
		QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	},
	taskID string,
) ([]domain.TaskEvent, error) {
	rows, err := queryer.QueryContext(
		ctx,
		`SELECT id, task_id, session_id, run_id, action_id, event_type,
		        payload_json, created_at
		 FROM agent_task_events
		 WHERE task_id = ?
		 ORDER BY created_at ASC, id ASC`,
		taskID,
	)
	if err != nil {
		return nil, fmt.Errorf("list agent task events: %w", err)
	}
	defer rows.Close()
	events := make([]domain.TaskEvent, 0)
	for rows.Next() {
		var (
			event      domain.TaskEvent
			sessionID  sql.NullString
			runID      sql.NullString
			actionID   sql.NullString
			payloadRaw string
		)
		if err := rows.Scan(
			&event.ID,
			&event.TaskID,
			&sessionID,
			&runID,
			&actionID,
			&event.Type,
			&payloadRaw,
			&event.CreatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan agent task event: %w", err)
		}
		event.SessionID = stringPointer(sessionID)
		event.RunID = stringPointer(runID)
		event.ActionID = stringPointer(actionID)
		if payloadRaw == "" {
			payloadRaw = "{}"
		}
		event.Payload = make(map[string]any)
		if err := json.Unmarshal([]byte(payloadRaw), &event.Payload); err != nil {
			return nil, fmt.Errorf("decode agent task event payload: %w", err)
		}
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate agent task events: %w", err)
	}
	return events, nil
}

func appendTaskEventTx(
	ctx context.Context,
	tx *sql.Tx,
	taskID string,
	sessionID string,
	runID string,
	actionID string,
	eventType string,
	payload any,
	now string,
) error {
	id, err := newID()
	if err != nil {
		return fmt.Errorf("create task event id: %w", err)
	}
	payloadJSON, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("encode task event payload: %w", err)
	}
	if _, err := tx.ExecContext(
		ctx,
		`INSERT INTO agent_task_events (
		  id, task_id, session_id, run_id, action_id, event_type,
		  payload_json, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		id,
		taskID,
		nullableString(sessionID),
		nullableString(runID),
		nullableString(actionID),
		eventType,
		string(payloadJSON),
		now,
	); err != nil {
		return fmt.Errorf("insert agent task event: %w", err)
	}
	return nil
}

func recomputeTaskStatusTx(
	ctx context.Context,
	tx *sql.Tx,
	taskID string,
	reopenCompleted bool,
	now string,
) (domain.TaskStatus, error) {
	var status domain.TaskStatus
	if err := tx.QueryRowContext(
		ctx,
		`SELECT status FROM agent_tasks WHERE id = ?`,
		taskID,
	).Scan(&status); errors.Is(err, sql.ErrNoRows) {
		return "", core.ErrTaskNotFound
	} else if err != nil {
		return "", fmt.Errorf("load task status: %w", err)
	}
	if status == domain.TaskCancelled || status == domain.TaskArchived {
		return status, nil
	}
	if status == domain.TaskCompleted && !reopenCompleted {
		return status, nil
	}
	if status == domain.TaskCompleted && reopenCompleted {
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_tasks SET completed_at = NULL WHERE id = ?`,
			taskID,
		); err != nil {
			return "", fmt.Errorf("reopen completed task: %w", err)
		}
	}
	pendingActions, err := pendingActionCountTx(ctx, tx, taskID)
	if err != nil {
		return "", err
	}
	var runningRuns int
	if err := tx.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM agent_runs
		 WHERE task_id = ? AND status = 'running'`,
		taskID,
	).Scan(&runningRuns); err != nil {
		return "", fmt.Errorf("count running task runs: %w", err)
	}
	next := domain.TaskOpen
	if pendingActions > 0 {
		next = domain.TaskWaitingForApproval
	} else if runningRuns > 0 {
		next = domain.TaskInProgress
	}
	if _, err := tx.ExecContext(
		ctx,
		`UPDATE agent_tasks SET status = ?, updated_at = ? WHERE id = ?`,
		string(next),
		now,
		taskID,
	); err != nil {
		return "", fmt.Errorf("recompute task status: %w", err)
	}
	return next, nil
}

func pendingActionCountTx(
	ctx context.Context,
	tx *sql.Tx,
	taskID string,
) (int, error) {
	var tableName string
	err := tx.QueryRowContext(
		ctx,
		`SELECT name FROM sqlite_master
		 WHERE type = 'table' AND name = 'agent_actions'`,
	).Scan(&tableName)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("check agent actions table: %w", err)
	}
	var count int
	if err := tx.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM agent_actions
		 WHERE task_id = ? AND status = 'pending'`,
		taskID,
	).Scan(&count); err != nil {
		return 0, fmt.Errorf("count pending task actions: %w", err)
	}
	return count, nil
}

func startTaskRunTx(
	ctx context.Context,
	tx *sql.Tx,
	taskID string,
	sessionID string,
	runID string,
	now string,
) error {
	status, err := recomputeTaskStatusTx(ctx, tx, taskID, true, now)
	if err != nil {
		return err
	}
	return appendTaskEventTx(
		ctx,
		tx,
		taskID,
		sessionID,
		runID,
		"",
		"run_started",
		map[string]any{
			"runId":  runID,
			"status": status,
		},
		now,
	)
}

func finishTaskRunTx(
	ctx context.Context,
	tx *sql.Tx,
	taskID string,
	sessionID string,
	runID string,
	runStatus domain.RunStatus,
	now string,
) error {
	status, err := recomputeTaskStatusTx(ctx, tx, taskID, false, now)
	if err != nil {
		return err
	}
	return appendTaskEventTx(
		ctx,
		tx,
		taskID,
		sessionID,
		runID,
		"",
		"run_finished",
		map[string]any{
			"runId":     runID,
			"runStatus": runStatus,
			"status":    status,
		},
		now,
	)
}

func syncTaskPlanTx(
	ctx context.Context,
	tx *sql.Tx,
	taskID string,
	plan domain.AgentPlanSnapshot,
	planJSON []byte,
	now string,
) error {
	var (
		currentRevision int
		currentPlan     sql.NullString
	)
	err := tx.QueryRowContext(
		ctx,
		`SELECT plan_revision, plan_json FROM agent_tasks WHERE id = ?`,
		taskID,
	).Scan(&currentRevision, &currentPlan)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("load task plan: %w", err)
	}
	if plan.Revision < currentRevision {
		return nil
	}
	if plan.Revision == currentRevision &&
		currentPlan.Valid &&
		currentPlan.String == string(planJSON) {
		return nil
	}
	if _, err := tx.ExecContext(
		ctx,
		`UPDATE agent_tasks
		 SET plan_json = ?, plan_revision = ?, updated_at = ?
		 WHERE id = ?`,
		string(planJSON),
		plan.Revision,
		now,
		taskID,
	); err != nil {
		return fmt.Errorf("update task plan: %w", err)
	}
	return appendTaskEventTx(
		ctx,
		tx,
		taskID,
		"",
		"",
		"",
		"plan_updated",
		map[string]any{
			"planId":   plan.PlanID,
			"revision": plan.Revision,
		},
		now,
	)
}

func nullableStringPointer(value *string) any {
	if value == nil || *value == "" {
		return nil
	}
	return *value
}

func nullableRawJSON(value json.RawMessage) any {
	if len(value) == 0 {
		return nil
	}
	return string(value)
}

func sessionTaskID(
	ctx context.Context,
	tx *sql.Tx,
	sessionID string,
) (sql.NullString, error) {
	var taskID sql.NullString
	err := tx.QueryRowContext(
		ctx,
		`SELECT task_id FROM agent_sessions WHERE id = ?`,
		sessionID,
	).Scan(&taskID)
	if errors.Is(err, sql.ErrNoRows) {
		return sql.NullString{}, core.ErrSessionNotFound
	}
	if err != nil {
		return sql.NullString{}, fmt.Errorf("load session task: %w", err)
	}
	return taskID, nil
}
