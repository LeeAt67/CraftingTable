package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/docs"
)

const (
	idempotencyTaskFromSource   = "task.from_source"
	todaySourceDescriptionLimit = 2000
	docSourceTextLimit          = 4000
	taskSourceLabelLimit        = 200
)

type todayItemSourceSnapshot struct {
	Type                 string `json:"type"`
	ID                   string `json:"id"`
	Title                string `json:"title"`
	Kind                 string `json:"kind,omitempty"`
	Status               string `json:"status"`
	Date                 string `json:"date,omitempty"`
	Timezone             string `json:"timezone,omitempty"`
	Description          string `json:"description"`
	DescriptionTruncated bool   `json:"descriptionTruncated"`
	StartAt              string `json:"startAt,omitempty"`
	EndAt                string `json:"endAt,omitempty"`
	UpdatedAt            string `json:"updatedAt"`
}

type docSourceSnapshot struct {
	Type         string `json:"type"`
	ID           string `json:"id"`
	Title        string `json:"title"`
	UpdatedAt    string `json:"updatedAt"`
	HasSelection bool   `json:"hasSelection"`
	SelectedText string `json:"selectedText"`
	Excerpt      string `json:"excerpt"`
	Truncated    bool   `json:"truncated"`
}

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

func (s *SQLiteStore) CreateAgentTaskFromSource(
	ctx context.Context,
	input core.CreateTaskFromSourceRecord,
) (domain.Task, domain.Session, error) {
	if input.Source.Type != domain.TaskSourceTodayItem &&
		input.Source.Type != domain.TaskSourceDoc {
		return domain.Task{}, domain.Session{}, fmt.Errorf(
			"%w: source type %q is not supported",
			core.ErrTaskSourceInvalid,
			input.Source.Type,
		)
	}
	if strings.TrimSpace(input.Source.ID) == "" {
		return domain.Task{}, domain.Session{}, fmt.Errorf(
			"%w: source id is required",
			core.ErrTaskSourceInvalid,
		)
	}
	if strings.TrimSpace(input.ClientRequestID) == "" ||
		strings.TrimSpace(input.RequestHash) == "" {
		return domain.Task{}, domain.Session{}, fmt.Errorf(
			"%w: client request id is required",
			core.ErrTaskInvalid,
		)
	}

	var (
		task    domain.Task
		session domain.Session
	)
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		sessionID, _, found, err := lookupIdempotency(
			ctx,
			tx,
			idempotencyTaskFromSource,
			input.ClientRequestID,
			input.RequestHash,
		)
		if err != nil {
			return err
		}
		if found {
			if sessionID == "" {
				return requestIDConflict(input.ClientRequestID)
			}
			existingSession, err := getSessionRecord(ctx, tx, sessionID)
			if err != nil {
				return err
			}
			if existingSession.TaskID == nil || *existingSession.TaskID == "" {
				return fmt.Errorf(
					"task source session %s is not bound to a task",
					sessionID,
				)
			}
			existingTask, err := getTaskRecord(ctx, tx, *existingSession.TaskID)
			if err != nil {
				return err
			}
			task = existingTask
			session = existingSession
			return nil
		}

		source, title, err := resolveTaskSourceTx(ctx, tx, input.Source)
		if err != nil {
			return err
		}
		goal := strings.TrimSpace(input.Instruction)
		if goal == "" {
			goal = "处理：" + title
		}
		now := timestamp()
		taskID, err := newID()
		if err != nil {
			return fmt.Errorf("create task id: %w", err)
		}
		sessionID, err = newID()
		if err != nil {
			return fmt.Errorf("create task session id: %w", err)
		}
		task = domain.Task{
			ID:              taskID,
			Title:           title,
			Goal:            goal,
			Status:          domain.TaskOpen,
			Source:          source,
			ProgressSummary: "",
			CreatedAt:       now,
			UpdatedAt:       now,
		}
		if err := task.Validate(); err != nil {
			return fmt.Errorf("%w: %v", core.ErrTaskInvalid, err)
		}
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
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_sessions (
			  id, title, task_id, client_request_id, activity_seq, created_at,
			  updated_at
			) VALUES (?, ?, ?, ?, 0, ?, ?)`,
			sessionID,
			"新会话",
			taskID,
			sessionID,
			now,
			now,
		); err != nil {
			return fmt.Errorf("insert agent task session: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_tasks
			 SET primary_session_id = ?
			 WHERE id = ?`,
			sessionID,
			taskID,
		); err != nil {
			return fmt.Errorf("bind primary task session: %w", err)
		}
		if err := appendTaskEventTx(
			ctx,
			tx,
			task.ID,
			"",
			"",
			"",
			"task_created",
			map[string]any{
				"title":       task.Title,
				"goal":        task.Goal,
				"sourceType":  task.Source.Type,
				"sourceId":    input.Source.ID,
				"sourceLabel": task.Source.Label,
				"sessionId":   sessionID,
			},
			now,
		); err != nil {
			return err
		}
		if err := insertIdempotency(
			ctx,
			tx,
			idempotencyTaskFromSource,
			input.ClientRequestID,
			input.RequestHash,
			sessionID,
			"",
		); err != nil {
			return err
		}
		task.PrimarySessionID = &sessionID
		session = domain.Session{
			ID:        sessionID,
			Title:     "新会话",
			TaskID:    &taskID,
			CreatedAt: now,
			UpdatedAt: now,
		}
		return nil
	})
	if err != nil {
		return domain.Task{}, domain.Session{}, err
	}
	return task, session, nil
}

func resolveTaskSourceTx(
	ctx context.Context,
	tx *sql.Tx,
	input core.TaskSourceInput,
) (domain.TaskSource, string, error) {
	switch input.Type {
	case domain.TaskSourceTodayItem:
		return resolveTodayItemSourceTx(ctx, tx, input)
	case domain.TaskSourceDoc:
		return resolveDocSourceTx(ctx, tx, input)
	default:
		return domain.TaskSource{}, "", fmt.Errorf(
			"%w: source type %q is not supported",
			core.ErrTaskSourceInvalid,
			input.Type,
		)
	}
}

func resolveTodayItemSourceTx(
	ctx context.Context,
	tx *sql.Tx,
	input core.TaskSourceInput,
) (domain.TaskSource, string, error) {
	var (
		id          string
		kind        string
		title       string
		status      string
		description sql.NullString
		startAt     sql.NullString
		endAt       sql.NullString
		updatedAt   string
	)
	err := tx.QueryRowContext(
		ctx,
		`SELECT id, kind, title, status, description, start_at, end_at,
		        updated_at
		 FROM items
		 WHERE id = ? AND deleted_at IS NULL`,
		strings.TrimSpace(input.ID),
	).Scan(
		&id,
		&kind,
		&title,
		&status,
		&description,
		&startAt,
		&endAt,
		&updatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.TaskSource{}, "", core.ErrTaskSourceNotFound
	}
	if err != nil {
		return domain.TaskSource{}, "", fmt.Errorf(
			"load today item source: %w",
			err,
		)
	}

	date, timezone, err := normalizeTodaySourceDate(input.Date, input.Timezone)
	if err != nil {
		return domain.TaskSource{}, "", err
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = "Today 事项"
	}
	taskTitle, _ := truncateTaskSourceRunes(title, taskSourceLabelLimit)
	rawDescription := ""
	if description.Valid {
		rawDescription = description.String
	}
	truncatedDescription, descriptionTruncated := truncateTaskSourceRunes(
		rawDescription,
		todaySourceDescriptionLimit,
	)
	snapshot := todayItemSourceSnapshot{
		Type:                 string(domain.TaskSourceTodayItem),
		ID:                   id,
		Title:                title,
		Kind:                 kind,
		Status:               status,
		Date:                 date,
		Timezone:             timezone,
		Description:          truncatedDescription,
		DescriptionTruncated: descriptionTruncated,
		StartAt:              startAt.String,
		EndAt:                endAt.String,
		UpdatedAt:            updatedAt,
	}
	rawSnapshot, err := json.Marshal(snapshot)
	if err != nil {
		return domain.TaskSource{}, "", fmt.Errorf(
			"encode today item source snapshot: %w",
			err,
		)
	}
	source := domain.TaskSource{
		Type:     domain.TaskSourceTodayItem,
		ID:       &id,
		Version:  &updatedAt,
		Label:    taskTitle,
		Excerpt:  truncatedDescription,
		Snapshot: rawSnapshot,
	}
	return source, taskTitle, nil
}

func resolveDocSourceTx(
	ctx context.Context,
	tx *sql.Tx,
	input core.TaskSourceInput,
) (domain.TaskSource, string, error) {
	var (
		id        string
		kind      string
		title     string
		content   string
		updatedAt string
	)
	err := tx.QueryRowContext(
		ctx,
		`SELECT id, kind, title, content, updated_at
		 FROM doc_nodes
		 WHERE id = ? AND deleted_at IS NULL`,
		strings.TrimSpace(input.ID),
	).Scan(&id, &kind, &title, &content, &updatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.TaskSource{}, "", core.ErrTaskSourceNotFound
	}
	if err != nil {
		return domain.TaskSource{}, "", fmt.Errorf(
			"load doc source: %w",
			err,
		)
	}
	if kind != string(docs.NodeKindDocument) {
		return domain.TaskSource{}, "", fmt.Errorf(
			"%w: source node is not a document",
			core.ErrTaskSourceInvalid,
		)
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = docs.DefaultDocumentTitle
	}
	taskTitle, _ := truncateTaskSourceRunes(title, taskSourceLabelLimit)

	hasSelection := strings.TrimSpace(input.SelectionText) != ""
	var (
		selectedText string
		excerpt      string
		truncated    bool
	)
	if hasSelection {
		selectedText, truncated = truncateTaskSourceRunes(
			input.SelectionText,
			docSourceTextLimit,
		)
		excerpt = selectedText
	} else {
		excerpt, truncated = truncateTaskSourceRunes(
			content,
			docSourceTextLimit,
		)
	}
	snapshot := docSourceSnapshot{
		Type:         string(domain.TaskSourceDoc),
		ID:           id,
		Title:        title,
		UpdatedAt:    updatedAt,
		HasSelection: hasSelection,
		SelectedText: selectedText,
		Excerpt:      excerpt,
		Truncated:    truncated,
	}
	rawSnapshot, err := json.Marshal(snapshot)
	if err != nil {
		return domain.TaskSource{}, "", fmt.Errorf(
			"encode doc source snapshot: %w",
			err,
		)
	}
	source := domain.TaskSource{
		Type:     domain.TaskSourceDoc,
		ID:       &id,
		Version:  &updatedAt,
		Label:    taskTitle,
		Excerpt:  excerpt,
		Snapshot: rawSnapshot,
	}
	return source, taskTitle, nil
}

func normalizeTodaySourceDate(
	dateValue string,
	timezoneValue string,
) (string, string, error) {
	date := strings.TrimSpace(dateValue)
	timezone := strings.TrimSpace(timezoneValue)
	location := time.Local
	if timezone != "" {
		loaded, err := time.LoadLocation(timezone)
		if err != nil {
			return "", "", fmt.Errorf(
				"%w: timezone must be a valid IANA timezone",
				core.ErrTaskSourceInvalid,
			)
		}
		location = loaded
	}
	if date == "" {
		return time.Now().In(location).Format("2006-01-02"), timezone, nil
	}
	parsed, err := time.ParseInLocation("2006-01-02", date, location)
	if err != nil {
		return "", "", fmt.Errorf(
			"%w: date must be YYYY-MM-DD",
			core.ErrTaskSourceInvalid,
		)
	}
	return parsed.Format("2006-01-02"), timezone, nil
}

func truncateTaskSourceRunes(value string, limit int) (string, bool) {
	if limit <= 0 || utf8.RuneCountInString(value) <= limit {
		return value, false
	}
	runes := []rune(value)
	return string(runes[:limit]), true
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
	if task.Source.Type == domain.TaskSourceTodayItem ||
		task.Source.Type == domain.TaskSourceDoc {
		available, err := taskSourceAvailableTx(ctx, tx, task.Source)
		if err != nil {
			return domain.TaskDetail{}, err
		}
		task.Source.Available = &available
	}
	sessions, err := listSessionsByTask(ctx, tx, taskID)
	if err != nil {
		return domain.TaskDetail{}, err
	}
	events, err := listTaskEvents(ctx, tx, taskID)
	if err != nil {
		return domain.TaskDetail{}, err
	}
	actions, err := listAgentActionsByTaskTx(ctx, tx, taskID)
	if err != nil {
		return domain.TaskDetail{}, err
	}
	return domain.TaskDetail{
		Task:     task,
		Sessions: sessions,
		Events:   events,
		Actions:  actions,
	}, nil
}

func taskSourceAvailableTx(
	ctx context.Context,
	tx *sql.Tx,
	source domain.TaskSource,
) (bool, error) {
	if source.ID == nil || strings.TrimSpace(*source.ID) == "" {
		return false, nil
	}
	var exists int
	var err error
	switch source.Type {
	case domain.TaskSourceTodayItem:
		err = tx.QueryRowContext(
			ctx,
			`SELECT 1 FROM items WHERE id = ? AND deleted_at IS NULL`,
			*source.ID,
		).Scan(&exists)
	case domain.TaskSourceDoc:
		err = tx.QueryRowContext(
			ctx,
			`SELECT 1 FROM doc_nodes
			 WHERE id = ? AND kind = 'document' AND deleted_at IS NULL`,
			*source.ID,
		).Scan(&exists)
	default:
		return true, nil
	}
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("check task source availability: %w", err)
	}
	return true, nil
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
				if err := cancelPendingTaskActionsTx(ctx, tx, task.ID, now); err != nil {
					return err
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

func listAgentActionsByTaskTx(
	ctx context.Context,
	queryer interface {
		QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	},
	taskID string,
) ([]domain.Action, error) {
	rows, err := queryer.QueryContext(
		ctx,
		selectAgentAction+` WHERE task_id = ? ORDER BY created_at DESC, id DESC`,
		taskID,
	)
	if err != nil {
		return nil, fmt.Errorf("list agent task actions: %w", err)
	}
	defer rows.Close()
	actions := make([]domain.Action, 0)
	for rows.Next() {
		action, err := scanAction(rows)
		if err != nil {
			return nil, fmt.Errorf("scan agent task action: %w", err)
		}
		actions = append(actions, action)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate agent task actions: %w", err)
	}
	return actions, nil
}

func cancelPendingTaskActionsTx(
	ctx context.Context,
	tx *sql.Tx,
	taskID string,
	now string,
) error {
	rows, err := tx.QueryContext(
		ctx,
		`SELECT id FROM agent_actions
		 WHERE task_id = ? AND status = 'pending'
		 ORDER BY created_at ASC, id ASC`,
		taskID,
	)
	if err != nil {
		return fmt.Errorf("list pending task actions: %w", err)
	}
	identifiers := make([]string, 0)
	for rows.Next() {
		var identifier string
		if err := rows.Scan(&identifier); err != nil {
			_ = rows.Close()
			return fmt.Errorf("scan pending task action: %w", err)
		}
		identifiers = append(identifiers, identifier)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return fmt.Errorf("iterate pending task actions: %w", err)
	}
	_ = rows.Close()
	for _, identifier := range identifiers {
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_actions
			 SET status = 'cancelled', updated_at = ?
			 WHERE id = ? AND status = 'pending'`,
			now,
			identifier,
		); err != nil {
			return fmt.Errorf("cancel pending task action: %w", err)
		}
		if err := appendTaskEventTx(
			ctx,
			tx,
			taskID,
			"",
			"",
			identifier,
			"action_cancelled",
			map[string]any{
				"actionId": identifier,
				"status":   domain.ActionCancelled,
			},
			now,
		); err != nil {
			return err
		}
	}
	return nil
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
