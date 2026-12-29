package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

const (
	idempotencySessionCreate = "session.create"
	idempotencyMessageSend   = "message.send"
	idempotencyMessageRetry  = "message.retry"
)

type CreateAgentSessionInput = core.CreateSessionRecord
type CreateAgentSendRunInput = core.CreateSendRunRecord
type CreateAgentRetryRunInput = core.CreateRetryRunRecord

type FinalizeAgentRunInput = core.FinalizeRunRecord
type InterruptAgentRunInput = core.InterruptRunRecord

func (s *SQLiteStore) withTx(
	ctx context.Context,
	fn func(*sql.Tx) error,
) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin agent transaction: %w", err)
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit agent transaction: %w", err)
	}
	return nil
}

func (s *SQLiteStore) CreateAgentSession(
	ctx context.Context,
	input core.CreateSessionRecord,
) (domain.Session, error) {
	var (
		session     domain.Session
		reusedRunID string
	)
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		sessionID, runID, found, err := lookupIdempotency(
			ctx,
			tx,
			idempotencySessionCreate,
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
			session, err = getSessionRecord(ctx, tx, sessionID)
			reusedRunID = runID
			return err
		}

		id, err := newID()
		if err != nil {
			return fmt.Errorf("create session id: %w", err)
		}
		now := timestamp()
		var taskID *string
		if input.TaskID != "" {
			if _, err := getTaskRecord(ctx, tx, input.TaskID); err != nil {
				return err
			}
			taskID = &input.TaskID
		}
		session = domain.Session{
			ID:        id,
			Title:     "新会话",
			TaskID:    taskID,
			CreatedAt: now,
			UpdatedAt: now,
		}
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_sessions (
			  id, title, task_id, client_request_id, activity_seq, created_at,
			  updated_at
			) VALUES (?, ?, ?, ?, 0, ?, ?)`,
			session.ID,
			session.Title,
			nullableString(input.TaskID),
			input.ClientRequestID,
			now,
			now,
		); err != nil {
			return fmt.Errorf("insert agent session: %w", err)
		}
		if input.TaskID != "" {
			if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_tasks
				 SET primary_session_id = COALESCE(primary_session_id, ?),
				     updated_at = ?
				 WHERE id = ?`,
				session.ID,
				now,
				input.TaskID,
			); err != nil {
				return fmt.Errorf("bind primary task session: %w", err)
			}
		}
		return insertIdempotency(
			ctx,
			tx,
			idempotencySessionCreate,
			input.ClientRequestID,
			input.RequestHash,
			session.ID,
			"",
		)
	})
	_ = reusedRunID
	return session, err
}

func (s *SQLiteStore) ListAgentSessions(
	ctx context.Context,
) ([]domain.Session, error) {
	rows, err := s.db.QueryContext(
		ctx,
		`SELECT id, title, task_id, created_at, updated_at
		 FROM agent_sessions
		 ORDER BY activity_seq DESC, updated_at DESC`,
	)
	if err != nil {
		return nil, fmt.Errorf("list agent sessions: %w", err)
	}
	defer rows.Close()

	sessions := make([]domain.Session, 0)
	for rows.Next() {
		var (
			session domain.Session
			taskID  sql.NullString
		)
		if err := rows.Scan(
			&session.ID,
			&session.Title,
			&taskID,
			&session.CreatedAt,
			&session.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan agent session: %w", err)
		}
		session.TaskID = stringPointer(taskID)
		sessions = append(sessions, session)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate agent sessions: %w", err)
	}
	return sessions, nil
}

func (s *SQLiteStore) GetAgentSession(
	ctx context.Context,
	sessionID string,
) (domain.SessionDetail, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return domain.SessionDetail{}, fmt.Errorf(
			"begin agent session read transaction: %w",
			err,
		)
	}
	defer tx.Rollback()

	session, err := getSessionRecord(ctx, tx, sessionID)
	if err != nil {
		return domain.SessionDetail{}, err
	}

	messages, err := listMessages(ctx, tx, sessionID)
	if err != nil {
		return domain.SessionDetail{}, err
	}
	parts, err := listVisibleParts(ctx, tx, sessionID)
	if err != nil {
		return domain.SessionDetail{}, err
	}
	toolInvocations, err := listToolInvocations(ctx, tx, sessionID)
	if err != nil {
		return domain.SessionDetail{}, err
	}
	activeRun, err := getActiveRun(ctx, tx, sessionID)
	if err != nil {
		return domain.SessionDetail{}, err
	}
	return domain.SessionDetail{
		Session:           session,
		Messages:          messages,
		MessageParts:      parts,
		ToolInvocations:   toolInvocations,
		ActiveRun:         activeRun,
		NextMessageCursor: nil,
	}, nil
}

func (s *SQLiteStore) CreateAgentSendRun(
	ctx context.Context,
	input core.CreateSendRunRecord,
) (domain.RunExecution, error) {
	var (
		runID    string
		replayed bool
	)
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		existingSessionID, existingRunID, found, err := lookupIdempotency(
			ctx,
			tx,
			idempotencyMessageSend,
			input.ClientRequestID,
			input.RequestHash,
		)
		if err != nil {
			return err
		}
		if found {
			if existingSessionID != input.SessionID || existingRunID == "" {
				return requestIDConflict(input.ClientRequestID)
			}
			runID = existingRunID
			replayed = true
			return nil
		}

		now := timestamp()
		if err := ensureSessionExists(ctx, tx, input.SessionID); err != nil {
			return err
		}
		if err := ensureSessionIdle(ctx, tx, input.SessionID); err != nil {
			return err
		}
		taskID, err := sessionTaskID(ctx, tx, input.SessionID)
		if err != nil {
			return err
		}

		userSeq, err := nextMessageSequence(ctx, tx, input.SessionID)
		if err != nil {
			return err
		}
		assistantMessageID, err := newID()
		if err != nil {
			return fmt.Errorf("create assistant message id: %w", err)
		}
		runID, err = newID()
		if err != nil {
			return fmt.Errorf("create run id: %w", err)
		}
		reasoningPartID, err := newID()
		if err != nil {
			return fmt.Errorf("create reasoning part id: %w", err)
		}
		assistantPartID, err := newID()
		if err != nil {
			return fmt.Errorf("create assistant part id: %w", err)
		}
		userText := strings.Join(input.UserParts, "\n")

		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_messages (
			  id, session_id, seq, role, status, created_at, updated_at
			) VALUES (?, ?, ?, 'user', 'complete', ?, ?)`,
			input.UserMessageID,
			input.SessionID,
			userSeq,
			now,
			now,
		); err != nil {
			return fmt.Errorf("insert user message: %w", err)
		}
		for index, text := range input.UserParts {
			partID, err := newID()
			if err != nil {
				return fmt.Errorf("create user part id: %w", err)
			}
			if _, err := tx.ExecContext(
				ctx,
				`INSERT INTO agent_message_parts (
				  id, message_id, part_index, type, status, text_content,
				  created_at, updated_at
				) VALUES (?, ?, ?, 'text', 'complete', ?, ?, ?)`,
				partID,
				input.UserMessageID,
				index,
				text,
				now,
				now,
			); err != nil {
				return fmt.Errorf("insert user message part: %w", err)
			}
		}
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_messages (
			  id, session_id, seq, role, status, user_message_id,
			  created_at, updated_at
			) VALUES (?, ?, ?, 'assistant', 'streaming', ?, ?, ?)`,
			assistantMessageID,
			input.SessionID,
			userSeq+1,
			input.UserMessageID,
			now,
			now,
		); err != nil {
			return fmt.Errorf("insert assistant message: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_runs (
			  id, session_id, task_id, user_message_id, assistant_message_id,
			  status, client_request_id, next_event_sequence, started_at,
			  created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, 'running', ?, 1, ?, ?, ?)`,
			runID,
			input.SessionID,
			nullableString(taskID.String),
			input.UserMessageID,
			assistantMessageID,
			input.ClientRequestID,
			now,
			now,
			now,
		); err != nil {
			return fmt.Errorf("insert agent run: %w", err)
		}
		for _, part := range []struct {
			id    string
			index int
			kind  domain.PartType
		}{
			{reasoningPartID, 0, domain.PartReasoning},
			{assistantPartID, 1, domain.PartText},
		} {
			if _, err := tx.ExecContext(
				ctx,
				`INSERT INTO agent_message_parts (
				  id, message_id, run_id, part_index, type, status, text_content,
				  created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, 'streaming', '', ?, ?)`,
				part.id,
				assistantMessageID,
				runID,
				part.index,
				part.kind,
				now,
				now,
			); err != nil {
				return fmt.Errorf("insert assistant message part: %w", err)
			}
		}
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_steps (
			  id, run_id, step_index, status, created_at
			) VALUES (?, ?, 0, 'running', ?)`,
			assistantPartID+"-step-0",
			runID,
			now,
		); err != nil {
			return fmt.Errorf("insert agent step: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_messages SET active_run_id = ?, updated_at = ?
			 WHERE id = ?`,
			runID,
			now,
			assistantMessageID,
		); err != nil {
			return fmt.Errorf("activate assistant run: %w", err)
		}
		for _, eventType := range []string{
			"run.started",
			"step.started",
			"message.part.started",
		} {
			if err := appendRunEvent(ctx, tx, runID, eventType, map[string]string{
				"runId":  runID,
				"status": "running",
			}, now); err != nil {
				return err
			}
		}
		if taskID.Valid {
			if err := startTaskRunTx(
				ctx,
				tx,
				taskID.String,
				input.SessionID,
				runID,
				now,
			); err != nil {
				return err
			}
		}
		if err := insertIdempotency(
			ctx,
			tx,
			idempotencyMessageSend,
			input.ClientRequestID,
			input.RequestHash,
			input.SessionID,
			runID,
		); err != nil {
			return err
		}
		return touchSession(ctx, tx, input.SessionID, userText, now)
	})
	if err != nil {
		return domain.RunExecution{}, err
	}
	execution, err := s.getRunExecution(ctx, runID)
	if err != nil {
		return domain.RunExecution{}, err
	}
	execution.Replayed = replayed
	return execution, nil
}

func (s *SQLiteStore) CreateAgentRetryRun(
	ctx context.Context,
	input core.CreateRetryRunRecord,
) (domain.RunExecution, error) {
	var (
		runID    string
		replayed bool
	)
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		existingSessionID, existingRunID, found, err := lookupIdempotency(
			ctx,
			tx,
			idempotencyMessageRetry,
			input.ClientRequestID,
			input.RequestHash,
		)
		if err != nil {
			return err
		}
		if found {
			if existingSessionID != input.SessionID || existingRunID == "" {
				return requestIDConflict(input.ClientRequestID)
			}
			runID = existingRunID
			replayed = true
			return nil
		}

		if err := ensureSessionIdle(ctx, tx, input.SessionID); err != nil {
			return err
		}
		taskID, err := sessionTaskID(ctx, tx, input.SessionID)
		if err != nil {
			return err
		}
		var (
			userMessageID string
			status        domain.MessageStatus
			role          domain.MessageRole
		)
		err = tx.QueryRowContext(
			ctx,
			`SELECT user_message_id, status, role
			 FROM agent_messages
			 WHERE id = ? AND session_id = ?`,
			input.AssistantMessageID,
			input.SessionID,
		).Scan(&userMessageID, &status, &role)
		if errors.Is(err, sql.ErrNoRows) {
			return core.ErrMessageNotRetryable
		}
		if err != nil {
			return fmt.Errorf("load retry target: %w", err)
		}
		if role != domain.MessageAssistant ||
			(status != domain.MessageFailed &&
				status != domain.MessageCancelled &&
				status != domain.MessageInterrupted) {
			return core.ErrMessageNotRetryable
		}

		runID, err = newID()
		if err != nil {
			return fmt.Errorf("create retry run id: %w", err)
		}
		reasoningPartID, err := newID()
		if err != nil {
			return fmt.Errorf("create retry reasoning part id: %w", err)
		}
		partID, err := newID()
		if err != nil {
			return fmt.Errorf("create retry part id: %w", err)
		}
		now := timestamp()
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_runs (
			  id, session_id, task_id, user_message_id, assistant_message_id,
			  status, client_request_id, next_event_sequence, started_at,
			  created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, 'running', ?, 1, ?, ?, ?)`,
			runID,
			input.SessionID,
			nullableString(taskID.String),
			userMessageID,
			input.AssistantMessageID,
			input.ClientRequestID,
			now,
			now,
			now,
		); err != nil {
			return fmt.Errorf("insert retry run: %w", err)
		}
		for _, part := range []struct {
			id    string
			index int
			kind  domain.PartType
		}{
			{reasoningPartID, 0, domain.PartReasoning},
			{partID, 1, domain.PartText},
		} {
			if _, err := tx.ExecContext(
				ctx,
				`INSERT INTO agent_message_parts (
				  id, message_id, run_id, part_index, type, status, text_content,
				  created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, 'streaming', '', ?, ?)`,
				part.id,
				input.AssistantMessageID,
				runID,
				part.index,
				part.kind,
				now,
				now,
			); err != nil {
				return fmt.Errorf("insert retry part: %w", err)
			}
		}
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_steps (
			  id, run_id, step_index, status, created_at
			) VALUES (?, ?, 0, 'running', ?)`,
			partID+"-step-0",
			runID,
			now,
		); err != nil {
			return fmt.Errorf("insert retry step: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_messages
			 SET status = 'streaming', active_run_id = ?, updated_at = ?
			 WHERE id = ?`,
			runID,
			now,
			input.AssistantMessageID,
		); err != nil {
			return fmt.Errorf("activate retry run: %w", err)
		}
		for _, eventType := range []string{
			"run.started",
			"step.started",
			"message.part.started",
		} {
			if err := appendRunEvent(ctx, tx, runID, eventType, map[string]string{
				"runId":  runID,
				"status": "running",
			}, now); err != nil {
				return err
			}
		}
		if taskID.Valid {
			if err := startTaskRunTx(
				ctx,
				tx,
				taskID.String,
				input.SessionID,
				runID,
				now,
			); err != nil {
				return err
			}
		}
		if err := insertIdempotency(
			ctx,
			tx,
			idempotencyMessageRetry,
			input.ClientRequestID,
			input.RequestHash,
			input.SessionID,
			runID,
		); err != nil {
			return err
		}
		return touchSession(ctx, tx, input.SessionID, "", now)
	})
	if err != nil {
		return domain.RunExecution{}, err
	}
	execution, err := s.getRunExecution(ctx, runID)
	if err != nil {
		return domain.RunExecution{}, err
	}
	execution.Replayed = replayed
	return execution, nil
}

func (s *SQLiteStore) FinalizeAgentRun(
	ctx context.Context,
	input core.FinalizeRunRecord,
) error {
	terminalEventType := input.TerminalEventType
	if terminalEventType == "" {
		terminalEventType = input.CompletedEventType
	}
	return s.withTx(ctx, func(tx *sql.Tx) error {
		var (
			sessionID          string
			taskID             sql.NullString
			assistantMessageID string
			status             domain.RunStatus
			nextSequence       int
			partMessageID      string
		)
		err := tx.QueryRowContext(
			ctx,
			`SELECT session_id, task_id, assistant_message_id, status,
			        next_event_sequence
			 FROM agent_runs WHERE id = ?`,
			input.RunID,
		).Scan(
			&sessionID,
			&taskID,
			&assistantMessageID,
			&status,
			&nextSequence,
		)
		if errors.Is(err, sql.ErrNoRows) {
			return core.ErrRunNotFound
		}
		if err != nil {
			return fmt.Errorf("load run for finalize: %w", err)
		}
		if status != domain.RunRunning {
			return nil
		}
		err = tx.QueryRowContext(
			ctx,
			`SELECT message_id FROM agent_message_parts WHERE id = ? AND run_id = ?`,
			input.AssistantPartID,
			input.RunID,
		).Scan(&partMessageID)
		if errors.Is(err, sql.ErrNoRows) {
			return core.ErrRunNotFound
		}
		if err != nil {
			return fmt.Errorf("load assistant part: %w", err)
		}
		if partMessageID != assistantMessageID {
			return core.ErrRunNotFound
		}

		now := timestamp()
		errorJSON, err := encodeAgentError(input.AgentError)
		if err != nil {
			return err
		}
		var populatedTextParts int
		if err := tx.QueryRowContext(
			ctx,
			`SELECT COUNT(*) FROM agent_message_parts
			 WHERE run_id = ? AND type = 'text'
			   AND TRIM(text_content) <> ''`,
			input.RunID,
		).Scan(&populatedTextParts); err != nil {
			return fmt.Errorf("count finalized assistant parts: %w", err)
		}
		if populatedTextParts == 0 {
			if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_message_parts
				 SET text_content = ?, updated_at = ?
				 WHERE id = ?`,
				input.AssistantText,
				now,
				input.AssistantPartID,
			); err != nil {
				return fmt.Errorf("finalize fallback assistant part: %w", err)
			}
		} else if populatedTextParts == 1 && input.AssistantText != "" {
			if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_message_parts
				 SET text_content = ?, updated_at = ?
				 WHERE run_id = ? AND type = 'text'
				   AND TRIM(text_content) <> ''`,
				input.AssistantText,
				now,
				input.RunID,
			); err != nil {
				return fmt.Errorf("finalize single assistant part: %w", err)
			}
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET status = ?, error_json = CASE WHEN id = ? THEN ? ELSE error_json END,
			     updated_at = ?
			 WHERE run_id = ? AND type = 'text'`,
			input.PartStatus,
			input.AssistantPartID,
			errorJSON,
			now,
			input.RunID,
		); err != nil {
			return fmt.Errorf("finalize assistant parts: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET status = ?, updated_at = ?
			 WHERE run_id = ? AND type = 'plan'`,
			input.PartStatus,
			now,
			input.RunID,
		); err != nil {
			return fmt.Errorf("finalize plan part: %w", err)
		}
		if input.ReasoningPartID != "" {
			var reasoningMessageID string
			err = tx.QueryRowContext(
				ctx,
				`SELECT message_id FROM agent_message_parts
				 WHERE id = ? AND run_id = ? AND type = 'reasoning'`,
				input.ReasoningPartID,
				input.RunID,
			).Scan(&reasoningMessageID)
			if errors.Is(err, sql.ErrNoRows) {
				return core.ErrRunNotFound
			}
			if err != nil {
				return fmt.Errorf("load reasoning part: %w", err)
			}
			if reasoningMessageID != assistantMessageID {
				return core.ErrRunNotFound
			}
		}
		if strings.TrimSpace(input.ReasoningText) == "" {
			if _, err := tx.ExecContext(
				ctx,
				`DELETE FROM agent_message_parts
				 WHERE run_id = ? AND type = 'reasoning'`,
				input.RunID,
			); err != nil {
				return fmt.Errorf("delete empty reasoning part: %w", err)
			}
		} else if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET text_content = ?, status = ?, updated_at = ?
			 WHERE run_id = ? AND type = 'reasoning'`,
			input.ReasoningText,
			input.PartStatus,
			now,
			input.RunID,
		); err != nil {
			return fmt.Errorf("finalize reasoning part: %w", err)
		}
		if input.AgentError != nil {
			if err := ensureErrorPart(
				ctx,
				tx,
				assistantMessageID,
				input.RunID,
				*input.AgentError,
				now,
			); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_messages SET status = ?, updated_at = ? WHERE id = ?`,
			input.MessageStatus,
			now,
			assistantMessageID,
		); err != nil {
			return fmt.Errorf("finalize assistant message: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_runs
			 SET status = ?, error_json = ?, finished_at = ?, updated_at = ?
			 WHERE id = ?`,
			input.Status,
			errorJSON,
			now,
			now,
			input.RunID,
		); err != nil {
			return fmt.Errorf("finalize agent run: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_steps
			 SET status = ?, finished_at = ?
			 WHERE run_id = ? AND status = 'running'`,
			string(input.Status),
			now,
			input.RunID,
		); err != nil {
			return fmt.Errorf("finalize agent steps: %w", err)
		}
		if terminalEventType == "" {
			terminalEventType = terminalEventForStatus(input.Status)
		}
		textHash := sha256.Sum256([]byte(input.AssistantText))
		finishedPayload := map[string]any{
			"status":     input.PartStatus,
			"textLength": utf8.RuneCountInString(input.AssistantText),
			"textSha256": hex.EncodeToString(textHash[:]),
		}
		if err := appendRunEventAt(
			ctx,
			tx,
			input.RunID,
			nextSequence,
			"message.part.finished",
			finishedPayload,
			now,
		); err != nil {
			return err
		}
		stepPayload := map[string]any{"status": input.Status}
		if input.AgentError != nil {
			stepPayload["errorCode"] = input.AgentError.Code
		}
		if err := appendRunEventAt(
			ctx,
			tx,
			input.RunID,
			nextSequence+1,
			"step.finished",
			stepPayload,
			now,
		); err != nil {
			return err
		}
		if err := appendRunEventAt(
			ctx,
			tx,
			input.RunID,
			nextSequence+2,
			terminalEventType,
			map[string]any{
				"runId":  input.RunID,
				"status": input.Status,
			},
			now,
		); err != nil {
			return err
		}
		if taskID.Valid {
			if err := finishTaskRunTx(
				ctx,
				tx,
				taskID.String,
				sessionID,
				input.RunID,
				input.Status,
				now,
			); err != nil {
				return err
			}
		}
		return touchSession(ctx, tx, sessionID, "", now)
	})
}

func (s *SQLiteStore) InterruptAgentRun(
	ctx context.Context,
	input core.InterruptRunRecord,
) error {
	return s.withTx(ctx, func(tx *sql.Tx) error {
		var (
			sessionID          string
			taskID             sql.NullString
			assistantMessageID string
			status             domain.RunStatus
			nextSequence       int
		)
		err := tx.QueryRowContext(
			ctx,
			`SELECT session_id, task_id, assistant_message_id, status,
			        next_event_sequence
			 FROM agent_runs WHERE id = ?`,
			input.RunID,
		).Scan(
			&sessionID,
			&taskID,
			&assistantMessageID,
			&status,
			&nextSequence,
		)
		if errors.Is(err, sql.ErrNoRows) {
			return core.ErrRunNotFound
		}
		if err != nil {
			return fmt.Errorf("load run for interruption: %w", err)
		}
		if status != domain.RunRunning {
			return nil
		}

		now := timestamp()
		errorJSON, err := encodeAgentError(&input.AgentError)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET text_content = ?, status = 'interrupted', error_json = ?,
			     updated_at = ?
			 WHERE id = ? AND run_id = ?`,
			input.AssistantText,
			errorJSON,
			now,
			input.AssistantPartID,
			input.RunID,
		); err != nil {
			return fmt.Errorf("interrupt assistant part: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET status = 'interrupted', updated_at = ?
			 WHERE run_id = ? AND type = 'plan'`,
			now,
			input.RunID,
		); err != nil {
			return fmt.Errorf("interrupt plan part: %w", err)
		}
		if strings.TrimSpace(input.ReasoningText) == "" {
			if _, err := tx.ExecContext(
				ctx,
				`DELETE FROM agent_message_parts
				 WHERE run_id = ? AND type = 'reasoning'`,
				input.RunID,
			); err != nil {
				return fmt.Errorf("delete empty reasoning part: %w", err)
			}
		} else if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET text_content = ?, status = 'interrupted', updated_at = ?
			 WHERE run_id = ? AND type = 'reasoning'`,
			input.ReasoningText,
			now,
			input.RunID,
		); err != nil {
			return fmt.Errorf("interrupt reasoning part: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_messages SET status = 'interrupted', updated_at = ?
			 WHERE id = ?`,
			now,
			assistantMessageID,
		); err != nil {
			return fmt.Errorf("interrupt assistant message: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_runs
			 SET status = 'interrupted', error_json = ?, finished_at = ?,
			     updated_at = ?
			 WHERE id = ?`,
			errorJSON,
			now,
			now,
			input.RunID,
		); err != nil {
			return fmt.Errorf("interrupt agent run: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_steps
			 SET status = 'interrupted', finished_at = ?
			 WHERE run_id = ? AND status = 'running'`,
			now,
			input.RunID,
		); err != nil {
			return fmt.Errorf("interrupt agent step: %w", err)
		}

		textHash := sha256.Sum256([]byte(input.AssistantText))
		for offset, event := range []struct {
			eventType string
			payload   map[string]any
		}{
			{
				eventType: "message.part.finished",
				payload: map[string]any{
					"status":     domain.PartInterrupted,
					"textLength": utf8.RuneCountInString(input.AssistantText),
					"textSha256": hex.EncodeToString(textHash[:]),
				},
			},
			{
				eventType: "step.finished",
				payload: map[string]any{
					"status":    domain.RunInterrupted,
					"errorCode": input.AgentError.Code,
				},
			},
			{
				eventType: "run.interrupted",
				payload: map[string]any{
					"runId":  input.RunID,
					"status": domain.RunInterrupted,
				},
			},
		} {
			if err := appendRunEventAt(
				ctx,
				tx,
				input.RunID,
				nextSequence+offset,
				event.eventType,
				event.payload,
				now,
			); err != nil {
				return err
			}
		}
		if taskID.Valid {
			if err := finishTaskRunTx(
				ctx,
				tx,
				taskID.String,
				sessionID,
				input.RunID,
				domain.RunInterrupted,
				now,
			); err != nil {
				return err
			}
		}
		return touchSession(ctx, tx, sessionID, "", now)
	})
}

func (s *SQLiteStore) GetAgentRun(
	ctx context.Context,
	runID string,
) (domain.Run, error) {
	return getRunRecord(ctx, s.db, runID)
}

func (s *SQLiteStore) GetAgentRunExecution(
	ctx context.Context,
	runID string,
) (domain.RunExecution, error) {
	return s.getRunExecution(ctx, runID)
}

func (s *SQLiteStore) UpdateAgentRunParts(
	ctx context.Context,
	input core.UpdateAgentRunPartsRecord,
) error {
	return s.withTx(ctx, func(tx *sql.Tx) error {
		var (
			assistantMessageID string
			status             domain.RunStatus
		)
		err := tx.QueryRowContext(
			ctx,
			`SELECT assistant_message_id, status
			 FROM agent_runs WHERE id = ?`,
			input.RunID,
		).Scan(&assistantMessageID, &status)
		if errors.Is(err, sql.ErrNoRows) {
			return core.ErrRunNotFound
		}
		if err != nil {
			return fmt.Errorf("load run for part update: %w", err)
		}
		if status != domain.RunRunning {
			return &core.RunStateError{
				Err:    core.ErrRunNotFound,
				RunID:  input.RunID,
				Status: status,
			}
		}

		var assistantPartID string
		err = tx.QueryRowContext(
			ctx,
			`SELECT id FROM agent_message_parts
			 WHERE run_id = ? AND message_id = ? AND type = 'text'`,
			input.RunID,
			assistantMessageID,
		).Scan(&assistantPartID)
		if errors.Is(err, sql.ErrNoRows) {
			return core.ErrRunNotFound
		}
		if err != nil {
			return fmt.Errorf("load assistant part for update: %w", err)
		}

		now := timestamp()
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET text_content = ?, updated_at = ?
			 WHERE id = ? AND run_id = ? AND type = 'text'`,
			input.AssistantText,
			now,
			assistantPartID,
			input.RunID,
		); err != nil {
			return fmt.Errorf("update assistant part: %w", err)
		}

		var reasoningPartID string
		err = tx.QueryRowContext(
			ctx,
			`SELECT id FROM agent_message_parts
			 WHERE run_id = ? AND message_id = ? AND type = 'reasoning'`,
			input.RunID,
			assistantMessageID,
		).Scan(&reasoningPartID)
		if errors.Is(err, sql.ErrNoRows) {
			if strings.TrimSpace(input.ReasoningText) != "" {
				return core.ErrRunNotFound
			}
			return nil
		}
		if err != nil {
			return fmt.Errorf("load reasoning part for update: %w", err)
		}
		if strings.TrimSpace(input.ReasoningText) == "" {
			if _, err := tx.ExecContext(
				ctx,
				`DELETE FROM agent_message_parts
				 WHERE id = ? AND run_id = ? AND type = 'reasoning'`,
				reasoningPartID,
				input.RunID,
			); err != nil {
				return fmt.Errorf("delete empty reasoning part: %w", err)
			}
			return nil
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET text_content = ?, updated_at = ?
			 WHERE id = ? AND run_id = ? AND type = 'reasoning'`,
			input.ReasoningText,
			now,
			reasoningPartID,
			input.RunID,
		); err != nil {
			return fmt.Errorf("update reasoning part: %w", err)
		}
		return nil
	})
}

func (s *SQLiteStore) ListAgentRunEvents(
	ctx context.Context,
	runID string,
) ([]domain.RunEvent, error) {
	rows, err := s.db.QueryContext(
		ctx,
		`SELECT sequence, event_type, payload_json
		 FROM agent_run_events
		 WHERE run_id = ?
		 ORDER BY sequence`,
		runID,
	)
	if err != nil {
		return nil, fmt.Errorf("list agent run events: %w", err)
	}
	defer rows.Close()

	events := make([]domain.RunEvent, 0)
	for rows.Next() {
		var (
			event       domain.RunEvent
			payloadJSON string
		)
		if err := rows.Scan(
			&event.Sequence,
			&event.Type,
			&payloadJSON,
		); err != nil {
			return nil, fmt.Errorf("scan agent run event: %w", err)
		}
		if err := json.Unmarshal(
			[]byte(payloadJSON),
			&event.Payload,
		); err != nil {
			return nil, fmt.Errorf("decode agent run event: %w", err)
		}
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate agent run events: %w", err)
	}
	return events, nil
}

func (s *SQLiteStore) RecoverInterruptedAgentRuns(
	ctx context.Context,
) (int, error) {
	count := 0
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(
			ctx,
			`SELECT id, session_id, task_id, assistant_message_id,
			        next_event_sequence
			 FROM agent_runs WHERE status = 'running'`,
		)
		if err != nil {
			return fmt.Errorf("list running agent runs: %w", err)
		}
		type runningRun struct {
			id                 string
			sessionID          string
			taskID             sql.NullString
			assistantMessageID string
			nextSequence       int
		}
		runs := make([]runningRun, 0)
		for rows.Next() {
			var run runningRun
			if err := rows.Scan(
				&run.id,
				&run.sessionID,
				&run.taskID,
				&run.assistantMessageID,
				&run.nextSequence,
			); err != nil {
				_ = rows.Close()
				return fmt.Errorf("scan running agent run: %w", err)
			}
			runs = append(runs, run)
		}
		if err := rows.Err(); err != nil {
			_ = rows.Close()
			return fmt.Errorf("iterate running agent runs: %w", err)
		}
		if err := rows.Close(); err != nil {
			return fmt.Errorf("close running agent runs: %w", err)
		}

		now := timestamp()
		for _, run := range runs {
			runError := domain.NewError(
				"AGENT_RUN_INTERRUPTED",
				"server",
				"Agent 运行在服务重启时中断",
				true,
			)
			errorJSON, err := encodeAgentError(&runError)
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_runs
				 SET status = 'interrupted', error_json = ?, finished_at = ?,
				     updated_at = ?
				 WHERE id = ? AND status = 'running'`,
				errorJSON,
				now,
				now,
				run.id,
			); err != nil {
				return fmt.Errorf("interrupt agent run: %w", err)
			}
			if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_messages SET status = 'interrupted', updated_at = ?
				 WHERE id = ?`,
				now,
				run.assistantMessageID,
			); err != nil {
				return fmt.Errorf("interrupt assistant message: %w", err)
			}
			if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_message_parts SET status = 'interrupted', updated_at = ?
				 WHERE run_id = ? AND status = 'streaming'`,
				now,
				run.id,
			); err != nil {
				return fmt.Errorf("interrupt assistant part: %w", err)
			}
			if _, err := tx.ExecContext(
				ctx,
				`DELETE FROM agent_message_parts
				 WHERE run_id = ? AND type = 'reasoning' AND text_content = ''`,
				run.id,
			); err != nil {
				return fmt.Errorf("delete empty reasoning part: %w", err)
			}
			if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_steps SET status = 'interrupted', finished_at = ?
				 WHERE run_id = ? AND status = 'running'`,
				now,
				run.id,
			); err != nil {
				return fmt.Errorf("interrupt agent step: %w", err)
			}
			var assistantText string
			if err := tx.QueryRowContext(
				ctx,
				`SELECT text_content
				 FROM agent_message_parts
				 WHERE run_id = ? AND type = 'text'`,
				run.id,
			).Scan(&assistantText); err != nil {
				return fmt.Errorf("load interrupted assistant text: %w", err)
			}
			textHash := sha256.Sum256([]byte(assistantText))
			if err := appendRunEventAt(
				ctx,
				tx,
				run.id,
				run.nextSequence,
				"message.part.finished",
				map[string]any{
					"status":     domain.PartInterrupted,
					"textLength": utf8.RuneCountInString(assistantText),
					"textSha256": hex.EncodeToString(textHash[:]),
				},
				now,
			); err != nil {
				return err
			}
			if err := appendRunEventAt(
				ctx,
				tx,
				run.id,
				run.nextSequence+1,
				"step.finished",
				map[string]any{
					"status":    domain.RunInterrupted,
					"errorCode": runError.Code,
				},
				now,
			); err != nil {
				return err
			}
			if err := appendRunEventAt(
				ctx,
				tx,
				run.id,
				run.nextSequence+2,
				"run.interrupted",
				map[string]any{
					"runId":  run.id,
					"status": domain.RunInterrupted,
				},
				now,
			); err != nil {
				return err
			}
			if run.taskID.Valid {
				if err := finishTaskRunTx(
					ctx,
					tx,
					run.taskID.String,
					run.sessionID,
					run.id,
					domain.RunInterrupted,
					now,
				); err != nil {
					return err
				}
			}
			if err := touchSession(ctx, tx, run.sessionID, "", now); err != nil {
				return err
			}
			count++
		}
		return nil
	})
	return count, err
}

func (s *SQLiteStore) getRunExecution(
	ctx context.Context,
	runID string,
) (domain.RunExecution, error) {
	run, err := getRunRecord(ctx, s.db, runID)
	if err != nil {
		return domain.RunExecution{}, err
	}
	var (
		assistantPartID string
		reasoningPartID string
	)
	err = s.db.QueryRowContext(
		ctx,
		`SELECT id FROM agent_message_parts
		 WHERE message_id = ? AND run_id = ? AND type = 'text'
		 ORDER BY part_index
		 LIMIT 1`,
		run.AssistantMessageID,
		run.ID,
	).Scan(&assistantPartID)
	if err != nil {
		return domain.RunExecution{}, fmt.Errorf("load run assistant part: %w", err)
	}
	err = s.db.QueryRowContext(
		ctx,
		`SELECT id FROM agent_message_parts
		 WHERE message_id = ? AND run_id = ? AND type = 'reasoning'`,
		run.AssistantMessageID,
		run.ID,
	).Scan(&reasoningPartID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return domain.RunExecution{}, fmt.Errorf("load run reasoning part: %w", err)
	}
	var modelStepID string
	if err := s.db.QueryRowContext(
		ctx,
		`SELECT id FROM agent_steps
		 WHERE run_id = ? AND step_index = 0 AND kind = 'model'`,
		run.ID,
	).Scan(&modelStepID); err != nil {
		return domain.RunExecution{}, fmt.Errorf("load run model step: %w", err)
	}
	detail, err := s.GetAgentSession(ctx, run.SessionID)
	if err != nil {
		return domain.RunExecution{}, err
	}
	return domain.RunExecution{
		Run:             run,
		ModelStepID:     modelStepID,
		AssistantPartID: assistantPartID,
		ReasoningPartID: reasoningPartID,
		Messages: contextMessages(
			run,
			detail.Messages,
			detail.MessageParts,
		),
	}, nil
}

func getSessionRecord(
	ctx context.Context,
	queryer interface {
		QueryRowContext(context.Context, string, ...any) *sql.Row
	},
	sessionID string,
) (domain.Session, error) {
	var (
		session       domain.Session
		sessionTaskID sql.NullString
	)
	err := queryer.QueryRowContext(
		ctx,
		`SELECT id, title, task_id, created_at, updated_at
		 FROM agent_sessions WHERE id = ?`,
		sessionID,
	).Scan(
		&session.ID,
		&session.Title,
		&sessionTaskID,
		&session.CreatedAt,
		&session.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.Session{}, core.ErrSessionNotFound
	}
	if err != nil {
		return domain.Session{}, fmt.Errorf("load agent session: %w", err)
	}
	session.TaskID = stringPointer(sessionTaskID)
	return session, nil
}

func listMessages(
	ctx context.Context,
	queryer interface {
		QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	},
	sessionID string,
) ([]domain.Message, error) {
	rows, err := queryer.QueryContext(
		ctx,
		`SELECT id, session_id, seq, role, status, active_run_id,
		        user_message_id, created_at, updated_at
		 FROM agent_messages
		 WHERE session_id = ?
		 ORDER BY seq`,
		sessionID,
	)
	if err != nil {
		return nil, fmt.Errorf("list agent messages: %w", err)
	}
	defer rows.Close()

	messages := make([]domain.Message, 0)
	for rows.Next() {
		var (
			message       domain.Message
			role          string
			status        string
			activeRunID   sql.NullString
			userMessageID sql.NullString
		)
		if err := rows.Scan(
			&message.ID,
			&message.SessionID,
			&message.Seq,
			&role,
			&status,
			&activeRunID,
			&userMessageID,
			&message.CreatedAt,
			&message.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan agent message: %w", err)
		}
		message.Role = domain.MessageRole(role)
		message.Status = domain.MessageStatus(status)
		message.ActiveRunID = stringPointer(activeRunID)
		message.UserMessageID = stringPointer(userMessageID)
		messages = append(messages, message)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate agent messages: %w", err)
	}
	return messages, nil
}

func listVisibleParts(
	ctx context.Context,
	queryer interface {
		QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	},
	sessionID string,
) ([]domain.MessagePart, error) {
	rows, err := queryer.QueryContext(
		ctx,
		`SELECT p.id, p.message_id, p.run_id, p.part_index, p.type,
		        p.status, p.text_content, p.error_json, p.plan_json, p.created_at,
		        p.updated_at
		 FROM agent_message_parts p
		 JOIN agent_messages m ON m.id = p.message_id
		 WHERE m.session_id = ?
		   AND (
		     (m.role = 'user' AND p.run_id IS NULL)
		     OR (m.role = 'assistant' AND p.run_id = m.active_run_id)
		   )
		 ORDER BY m.seq, p.part_index`,
		sessionID,
	)
	if err != nil {
		return nil, fmt.Errorf("list visible agent parts: %w", err)
	}
	defer rows.Close()

	parts := make([]domain.MessagePart, 0)
	for rows.Next() {
		part, err := scanMessagePart(rows)
		if err != nil {
			return nil, err
		}
		parts = append(parts, part)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate visible agent parts: %w", err)
	}
	return parts, nil
}

func scanMessagePart(scanner rowScanner) (domain.MessagePart, error) {
	var (
		part      domain.MessagePart
		runID     sql.NullString
		partType  string
		status    string
		errorJSON sql.NullString
		planJSON  sql.NullString
	)
	err := scanner.Scan(
		&part.ID,
		&part.MessageID,
		&runID,
		&part.Index,
		&partType,
		&status,
		&part.Text,
		&errorJSON,
		&planJSON,
		&part.CreatedAt,
		&part.UpdatedAt,
	)
	if err != nil {
		return domain.MessagePart{}, fmt.Errorf("scan agent message part: %w", err)
	}
	part.RunID = stringPointer(runID)
	part.Type = domain.PartType(partType)
	part.Status = domain.PartStatus(status)
	if errorJSON.Valid {
		var agentError domain.Error
		if err := json.Unmarshal([]byte(errorJSON.String), &agentError); err != nil {
			return domain.MessagePart{}, fmt.Errorf("decode agent part error: %w", err)
		}
		part.Error = &agentError
	}
	if planJSON.Valid {
		var plan domain.AgentPlanSnapshot
		if err := json.Unmarshal([]byte(planJSON.String), &plan); err != nil {
			return domain.MessagePart{}, fmt.Errorf("decode agent part plan: %w", err)
		}
		if err := plan.Validate(); err != nil {
			return domain.MessagePart{}, fmt.Errorf("validate agent part plan: %w", err)
		}
		part.Plan = &plan
	}
	return part, nil
}

func getActiveRun(
	ctx context.Context,
	queryer interface {
		QueryRowContext(context.Context, string, ...any) *sql.Row
	},
	sessionID string,
) (*domain.ActiveRun, error) {
	var (
		active domain.ActiveRun
		status string
	)
	err := queryer.QueryRowContext(
		ctx,
		`SELECT id, user_message_id, assistant_message_id, status
		 FROM agent_runs
		 WHERE session_id = ? AND status = 'running'`,
		sessionID,
	).Scan(
		&active.RunID,
		&active.UserMessageID,
		&active.AssistantMessageID,
		&status,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load active agent run: %w", err)
	}
	// 持久化 RunEvent 序号与进程内实时 SSE 游标相互独立；只有本进程拥有 Run 时才叠加 journal 游标。
	active.Status = domain.RunStatus(status)
	active.LastSequence = 0
	return &active, nil
}

func getRunRecord(
	ctx context.Context,
	queryer interface {
		QueryRowContext(context.Context, string, ...any) *sql.Row
	},
	runID string,
) (domain.Run, error) {
	var (
		run    domain.Run
		status string
		taskID sql.NullString
	)
	err := queryer.QueryRowContext(
		ctx,
		`SELECT id, session_id, task_id, user_message_id, assistant_message_id,
		        status, next_event_sequence, created_at, updated_at
		 FROM agent_runs WHERE id = ?`,
		runID,
	).Scan(
		&run.ID,
		&run.SessionID,
		&taskID,
		&run.UserMessageID,
		&run.AssistantMessageID,
		&status,
		&run.NextEventSequence,
		&run.CreatedAt,
		&run.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.Run{}, core.ErrRunNotFound
	}
	if err != nil {
		return domain.Run{}, fmt.Errorf("load agent run: %w", err)
	}
	run.TaskID = stringPointer(taskID)
	run.Status = domain.RunStatus(status)
	return run, nil
}

func ensureSessionExists(
	ctx context.Context,
	tx *sql.Tx,
	sessionID string,
) error {
	var exists int
	err := tx.QueryRowContext(
		ctx,
		`SELECT 1 FROM agent_sessions WHERE id = ?`,
		sessionID,
	).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return core.ErrSessionNotFound
	}
	if err != nil {
		return fmt.Errorf("check agent session: %w", err)
	}
	return nil
}

func ensureSessionIdle(
	ctx context.Context,
	tx *sql.Tx,
	sessionID string,
) error {
	var exists int
	err := tx.QueryRowContext(
		ctx,
		`SELECT 1 FROM agent_runs
		 WHERE session_id = ? AND status = 'running'`,
		sessionID,
	).Scan(&exists)
	if err == nil {
		return core.ErrSessionBusy
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("check running agent run: %w", err)
	}
	return nil
}

func nextMessageSequence(
	ctx context.Context,
	tx *sql.Tx,
	sessionID string,
) (int, error) {
	var maximum sql.NullInt64
	if err := tx.QueryRowContext(
		ctx,
		`SELECT MAX(seq) FROM agent_messages WHERE session_id = ?`,
		sessionID,
	).Scan(&maximum); err != nil {
		return 0, fmt.Errorf("load message sequence: %w", err)
	}
	if !maximum.Valid {
		return 1, nil
	}
	return int(maximum.Int64) + 1, nil
}

func lookupIdempotency(
	ctx context.Context,
	tx *sql.Tx,
	operation string,
	clientRequestID string,
	requestHash string,
) (string, string, bool, error) {
	var (
		storedHash string
		sessionID  sql.NullString
		runID      sql.NullString
	)
	err := tx.QueryRowContext(
		ctx,
		`SELECT request_hash, session_id, run_id
		 FROM agent_idempotency_keys
		 WHERE operation = ? AND client_request_id = ?`,
		operation,
		clientRequestID,
	).Scan(&storedHash, &sessionID, &runID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, fmt.Errorf("load agent idempotency key: %w", err)
	}
	if storedHash != requestHash {
		return "", "", false, requestIDConflict(clientRequestID)
	}
	return sessionID.String, runID.String, true, nil
}

func requestIDConflict(clientRequestID string) error {
	return &core.RequestIDConflictError{ClientRequestID: clientRequestID}
}

func insertIdempotency(
	ctx context.Context,
	tx *sql.Tx,
	operation string,
	clientRequestID string,
	requestHash string,
	sessionID string,
	runID string,
) error {
	_, err := tx.ExecContext(
		ctx,
		`INSERT INTO agent_idempotency_keys (
		  operation, client_request_id, request_hash, session_id, run_id,
		  created_at
		) VALUES (?, ?, ?, ?, ?, ?)`,
		operation,
		clientRequestID,
		requestHash,
		nullableString(sessionID),
		nullableString(runID),
		timestamp(),
	)
	if err != nil {
		return fmt.Errorf("insert agent idempotency key: %w", err)
	}
	return nil
}

func appendRunEvent(
	ctx context.Context,
	tx *sql.Tx,
	runID string,
	eventType string,
	payload any,
	now string,
) error {
	var sequence int
	err := tx.QueryRowContext(
		ctx,
		`SELECT next_event_sequence FROM agent_runs WHERE id = ?`,
		runID,
	).Scan(&sequence)
	if errors.Is(err, sql.ErrNoRows) {
		return core.ErrRunNotFound
	}
	if err != nil {
		return fmt.Errorf("load next run event sequence: %w", err)
	}
	if err := insertRunEvent(ctx, tx, runID, sequence, eventType, payload, now); err != nil {
		return err
	}
	if _, err := tx.ExecContext(
		ctx,
		`UPDATE agent_runs SET next_event_sequence = ? WHERE id = ?`,
		sequence+1,
		runID,
	); err != nil {
		return fmt.Errorf("advance run event sequence: %w", err)
	}
	return nil
}

func appendRunEventAt(
	ctx context.Context,
	tx *sql.Tx,
	runID string,
	sequence int,
	eventType string,
	payload any,
	now string,
) error {
	if err := insertRunEvent(ctx, tx, runID, sequence, eventType, payload, now); err != nil {
		return err
	}
	if _, err := tx.ExecContext(
		ctx,
		`UPDATE agent_runs SET next_event_sequence = ? WHERE id = ?`,
		sequence+1,
		runID,
	); err != nil {
		return fmt.Errorf("advance terminal run event sequence: %w", err)
	}
	return nil
}

func insertRunEvent(
	ctx context.Context,
	tx *sql.Tx,
	runID string,
	sequence int,
	eventType string,
	payload any,
	now string,
) error {
	id, err := newID()
	if err != nil {
		return fmt.Errorf("create run event id: %w", err)
	}
	payloadJSON, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("encode run event payload: %w", err)
	}
	if _, err := tx.ExecContext(
		ctx,
		`INSERT INTO agent_run_events (
		  id, run_id, sequence, event_type, payload_json, created_at
		) VALUES (?, ?, ?, ?, ?, ?)`,
		id,
		runID,
		sequence,
		eventType,
		string(payloadJSON),
		now,
	); err != nil {
		return fmt.Errorf("insert agent run event: %w", err)
	}
	return nil
}

func touchSession(
	ctx context.Context,
	tx *sql.Tx,
	sessionID string,
	titleSeed string,
	now string,
) error {
	title := truncateTitle(strings.TrimSpace(titleSeed))
	if title == "" {
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_sessions
			 SET activity_seq = activity_seq + 1, updated_at = ?
			 WHERE id = ?`,
			now,
			sessionID,
		); err != nil {
			return fmt.Errorf("touch agent session: %w", err)
		}
		return nil
	}
	if _, err := tx.ExecContext(
		ctx,
		`UPDATE agent_sessions
		 SET title = CASE
		       WHEN activity_seq = 0 OR title = '新会话' THEN ?
		       ELSE title
		     END,
		     activity_seq = activity_seq + 1,
		     updated_at = ?
		 WHERE id = ?`,
		title,
		now,
		sessionID,
	); err != nil {
		return fmt.Errorf("update agent session activity: %w", err)
	}
	return nil
}

func truncateTitle(value string) string {
	const limit = 32
	if utf8.RuneCountInString(value) <= limit {
		return value
	}
	runes := []rune(value)
	return string(runes[:limit])
}

func ensureErrorPart(
	ctx context.Context,
	tx *sql.Tx,
	messageID string,
	runID string,
	agentError domain.Error,
	now string,
) error {
	var existing int
	err := tx.QueryRowContext(
		ctx,
		`SELECT 1 FROM agent_message_parts
		 WHERE message_id = ? AND run_id = ? AND type = 'error'`,
		messageID,
		runID,
	).Scan(&existing)
	if err == nil {
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("check agent error part: %w", err)
	}
	var nextIndex int
	if err := tx.QueryRowContext(
		ctx,
		`SELECT COALESCE(MAX(part_index), -1) + 1
		 FROM agent_message_parts WHERE message_id = ? AND run_id = ?`,
		messageID,
		runID,
	).Scan(&nextIndex); err != nil {
		return fmt.Errorf("load next error part index: %w", err)
	}
	id, err := newID()
	if err != nil {
		return fmt.Errorf("create error part id: %w", err)
	}
	errorJSON, err := encodeAgentError(&agentError)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(
		ctx,
		`INSERT INTO agent_message_parts (
		  id, message_id, run_id, part_index, type, status, text_content,
		  error_json, created_at, updated_at
		) VALUES (?, ?, ?, ?, 'error', 'failed', '', ?, ?, ?)`,
		id,
		messageID,
		runID,
		nextIndex,
		errorJSON,
		now,
		now,
	); err != nil {
		return fmt.Errorf("insert agent error part: %w", err)
	}
	return nil
}

func encodeAgentError(agentError *domain.Error) (any, error) {
	if agentError == nil {
		return nil, nil
	}
	body, err := json.Marshal(agentError)
	if err != nil {
		return nil, fmt.Errorf("encode agent error: %w", err)
	}
	return string(body), nil
}

func contextMessages(
	currentRun domain.Run,
	messages []domain.Message,
	parts []domain.MessagePart,
) []domain.ContextMessage {
	const (
		maxMessages = 40
		maxRunes    = 20_000
	)
	messageByID := make(map[string]domain.Message, len(messages))
	partsByMessageID := make(map[string][]domain.MessagePart, len(messages))
	for _, message := range messages {
		messageByID[message.ID] = message
	}
	for _, part := range parts {
		partsByMessageID[part.MessageID] = append(
			partsByMessageID[part.MessageID],
			part,
		)
	}
	textFor := func(messageID string, separator string) string {
		messageParts := partsByMessageID[messageID]
		sort.SliceStable(messageParts, func(i, j int) bool {
			return messageParts[i].Index < messageParts[j].Index
		})
		texts := make([]string, 0, len(messageParts))
		for _, part := range messageParts {
			if part.Type == domain.PartText {
				texts = append(texts, part.Text)
			}
		}
		return strings.Join(texts, separator)
	}

	type completeTurn struct {
		user      domain.ContextMessage
		assistant domain.ContextMessage
		runes     int
	}
	completeTurns := make([]completeTurn, 0)
	for _, assistant := range messages {
		if assistant.Role != domain.MessageAssistant ||
			assistant.Status != domain.MessageComplete ||
			assistant.UserMessageID == nil {
			continue
		}
		user, found := messageByID[*assistant.UserMessageID]
		if !found ||
			user.Role != domain.MessageUser ||
			user.Status != domain.MessageComplete {
			continue
		}
		userText := textFor(user.ID, "\n")
		assistantText := textFor(assistant.ID, "\n\n")
		if strings.TrimSpace(userText) == "" ||
			strings.TrimSpace(assistantText) == "" {
			continue
		}
		completeTurns = append(completeTurns, completeTurn{
			user: domain.ContextMessage{
				Role:    string(domain.MessageUser),
				Content: userText,
			},
			assistant: domain.ContextMessage{
				Role:    string(domain.MessageAssistant),
				Content: assistantText,
			},
			runes: utf8.RuneCountInString(userText) +
				utf8.RuneCountInString(assistantText),
		})
	}

	currentUser, found := messageByID[currentRun.UserMessageID]
	result := make([]domain.ContextMessage, 0, maxMessages)
	totalRunes := 0
	if found {
		currentText := textFor(currentUser.ID, "\n")
		if strings.TrimSpace(currentText) != "" {
			result = append(result, domain.ContextMessage{
				Role:    string(domain.MessageUser),
				Content: currentText,
			})
			totalRunes = utf8.RuneCountInString(currentText)
		}
	}

	selected := make([]completeTurn, 0, len(completeTurns))
	for index := len(completeTurns) - 1; index >= 0; index-- {
		turn := completeTurns[index]
		if len(result)+len(selected)*2+2 > maxMessages {
			break
		}
		if totalRunes+turn.runes > maxRunes {
			break
		}
		selected = append(selected, turn)
		totalRunes += turn.runes
	}
	prefix := make([]domain.ContextMessage, 0, len(selected)*2)
	for index := len(selected) - 1; index >= 0; index-- {
		prefix = append(prefix, selected[index].user, selected[index].assistant)
	}
	return append(prefix, result...)
}

func nullableString(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func terminalEventForStatus(status domain.RunStatus) string {
	switch status {
	case domain.RunCompleted:
		return "run.completed"
	case domain.RunFailed:
		return "run.failed"
	case domain.RunCancelled:
		return "run.cancelled"
	case domain.RunInterrupted:
		return "run.interrupted"
	default:
		return "run.updated"
	}
}

func timestamp() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}
