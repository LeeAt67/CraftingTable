package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
)

func (s *SQLiteStore) CreateAgentModelStep(
	ctx context.Context,
	input core.CreateAgentModelStepRecord,
) (domain.AgentStep, error) {
	var step domain.AgentStep
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		if err := ensureAgentRunRunning(ctx, tx, input.RunID); err != nil {
			return err
		}
		index, err := nextAgentStepIndex(ctx, tx, input.RunID)
		if err != nil {
			return err
		}
		id, err := newID()
		if err != nil {
			return fmt.Errorf("create model step id: %w", err)
		}
		now := timestamp()
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_steps (
			  id, run_id, step_index, kind, status, created_at
			) VALUES (?, ?, ?, 'model', 'running', ?)`,
			id,
			input.RunID,
			index,
			now,
		); err != nil {
			return fmt.Errorf("insert model step: %w", err)
		}
		step = domain.AgentStep{
			ID:        id,
			RunID:     input.RunID,
			Kind:      domain.StepModel,
			Index:     index,
			Status:    "running",
			CreatedAt: now,
		}
		return nil
	})
	return step, err
}

func (s *SQLiteStore) CompleteAgentModelStep(
	ctx context.Context,
	input core.CompleteAgentModelStepRecord,
) error {
	status := strings.TrimSpace(input.Status)
	if status == "" {
		status = "completed"
	}
	contextSnapshot, err := nullableJSONObject(input.ContextSnapshot)
	if err != nil {
		return err
	}
	return s.withTx(ctx, func(tx *sql.Tx) error {
		var (
			assistantMessageID string
			stepIndex          int
		)
		if err := tx.QueryRowContext(
			ctx,
			`SELECT ar.assistant_message_id, step.step_index
			 FROM agent_steps step
			 JOIN agent_runs ar ON ar.id = step.run_id
			 WHERE step.id = ? AND step.run_id = ? AND step.kind = 'model'`,
			input.StepID,
			input.RunID,
		).Scan(&assistantMessageID, &stepIndex); errors.Is(err, sql.ErrNoRows) {
			return core.ErrRunNotFound
		} else if err != nil {
			return fmt.Errorf("load model step text target: %w", err)
		}
		result, err := tx.ExecContext(
			ctx,
			`UPDATE agent_steps
			 SET status = ?, error_code = ?, context_snapshot_json = ?,
			     finished_at = ?
			 WHERE id = ? AND run_id = ? AND kind = 'model'`,
			status,
			nullableString(input.ErrorCode),
			contextSnapshot,
			timestamp(),
			input.StepID,
			input.RunID,
		)
		if err != nil {
			return fmt.Errorf("complete model step: %w", err)
		}
		affected, err := result.RowsAffected()
		if err != nil {
			return fmt.Errorf("complete model step rows: %w", err)
		}
		if affected != 1 {
			return core.ErrRunNotFound
		}
		if input.Text != "" {
			var planPartCount int
			if err := tx.QueryRowContext(
				ctx,
				`SELECT COUNT(*) FROM agent_message_parts
				 WHERE message_id = ? AND run_id = ? AND type = 'plan'`,
				assistantMessageID,
				input.RunID,
			).Scan(&planPartCount); err != nil {
				return fmt.Errorf("count model step plan parts: %w", err)
			}
			partIndex := stepIndex + planPartCount + 1
			var existingPartID string
			err := tx.QueryRowContext(
				ctx,
				`SELECT id FROM agent_message_parts
				 WHERE message_id = ? AND run_id = ? AND part_index = ?
				   AND type = 'text'`,
				assistantMessageID,
				input.RunID,
				partIndex,
			).Scan(&existingPartID)
			if errors.Is(err, sql.ErrNoRows) {
				partID, idErr := newID()
				if idErr != nil {
					return fmt.Errorf("create model step text part id: %w", idErr)
				}
				now := timestamp()
				if _, err := tx.ExecContext(
					ctx,
					`INSERT INTO agent_message_parts (
					  id, message_id, run_id, part_index, type, status,
					  text_content, created_at, updated_at
					) VALUES (?, ?, ?, ?, 'text', 'streaming', ?, ?, ?)`,
					partID,
					assistantMessageID,
					input.RunID,
					partIndex,
					input.Text,
					now,
					now,
				); err != nil {
					return fmt.Errorf("insert model step text part: %w", err)
				}
			} else if err != nil {
				return fmt.Errorf("load model step text part: %w", err)
			} else if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_message_parts
				 SET text_content = ?, updated_at = ?
				 WHERE id = ?`,
				input.Text,
				timestamp(),
				existingPartID,
			); err != nil {
				return fmt.Errorf("update model step text part: %w", err)
			}
		}
		return nil
	})
}

func (s *SQLiteStore) CreateAgentToolCall(
	ctx context.Context,
	input core.BeginAgentToolCallRecord,
) (domain.AgentStep, error) {
	var step domain.AgentStep
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		if err := ensureAgentRunRunning(ctx, tx, input.RunID); err != nil {
			return err
		}
		var parentKind string
		if err := tx.QueryRowContext(
			ctx,
			`SELECT kind FROM agent_steps
			 WHERE id = ? AND run_id = ?`,
			input.ParentStepID,
			input.RunID,
		).Scan(&parentKind); errors.Is(err, sql.ErrNoRows) {
			return core.ErrRunNotFound
		} else if err != nil {
			return fmt.Errorf("load parent tool step: %w", err)
		}
		if parentKind != string(domain.StepModel) {
			return fmt.Errorf("tool parent step must be a model step")
		}
		index, err := nextAgentStepIndex(ctx, tx, input.RunID)
		if err != nil {
			return err
		}
		stepID, err := newID()
		if err != nil {
			return fmt.Errorf("create tool step id: %w", err)
		}
		invocationID := strings.TrimSpace(input.InvocationID)
		if invocationID == "" {
			var err error
			invocationID, err = newID()
			if err != nil {
				return fmt.Errorf("create tool invocation id: %w", err)
			}
		}
		argumentsHash := strings.TrimSpace(input.ArgumentsHash)
		if argumentsHash == "" {
			hash := sha256.Sum256(input.Arguments)
			argumentsHash = hex.EncodeToString(hash[:])
		}
		now := timestamp()
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_steps (
			  id, run_id, step_index, kind, parent_step_id, status, created_at
			) VALUES (?, ?, ?, 'tool', ?, 'running', ?)`,
			stepID,
			input.RunID,
			index,
			input.ParentStepID,
			now,
		); err != nil {
			return fmt.Errorf("insert tool step: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_tool_invocations (
			  id, step_id, run_id, provider_call_id, tool_name, tool_version,
			  skill_name, skill_version, arguments_json, arguments_hash,
			  created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			invocationID,
			stepID,
			input.RunID,
			input.ProviderCallID,
			input.ToolName,
			input.ToolVersion,
			input.SkillName,
			input.SkillVersion,
			string(input.Arguments),
			argumentsHash,
			now,
			now,
		); err != nil {
			return fmt.Errorf("insert tool invocation: %w", err)
		}
		step = domain.AgentStep{
			ID:           stepID,
			RunID:        input.RunID,
			Kind:         domain.StepTool,
			ParentStepID: stringPointerFromValue(input.ParentStepID),
			Index:        index,
			Status:       "running",
			CreatedAt:    now,
		}
		return nil
	})
	return step, err
}

func (s *SQLiteStore) CompleteAgentToolCall(
	ctx context.Context,
	input core.CompleteAgentToolCallRecord,
) error {
	resultJSON, err := json.Marshal(input.Result)
	if err != nil {
		return fmt.Errorf("encode tool result: %w", err)
	}
	if !validToolTerminalStatus(input.Status) {
		return fmt.Errorf("invalid tool terminal status %q", input.Status)
	}
	encodedBytes := input.EncodedBytes
	if encodedBytes <= 0 {
		encodedBytes = len(resultJSON)
	}
	status := toolTerminalStatus(input.Status, input.Result.IsError)
	errorCode := ""
	if input.Result.IsError {
		if input.Result.Error != nil {
			errorCode = input.Result.Error.Code
		}
	}
	return s.withTx(ctx, func(tx *sql.Tx) error {
		result, err := tx.ExecContext(
			ctx,
			`UPDATE agent_tool_invocations
			 SET result_json = ?, result_is_error = ?, result_truncated = ?,
			     encoded_bytes = ?, updated_at = ?
			 WHERE step_id = ? AND run_id = ?`,
			string(resultJSON),
			boolInt(input.Result.IsError),
			boolInt(input.Result.Truncated),
			encodedBytes,
			timestamp(),
			input.StepID,
			input.RunID,
		)
		if err != nil {
			return fmt.Errorf("complete tool invocation: %w", err)
		}
		affected, err := result.RowsAffected()
		if err != nil {
			return fmt.Errorf("complete tool invocation rows: %w", err)
		}
		if affected != 1 {
			return core.ErrRunNotFound
		}
		result, err = tx.ExecContext(
			ctx,
			`UPDATE agent_steps
			 SET status = ?, error_code = ?, finished_at = ?
			 WHERE id = ? AND run_id = ? AND kind = 'tool'`,
			status,
			nullableString(errorCode),
			timestamp(),
			input.StepID,
			input.RunID,
		)
		if err != nil {
			return fmt.Errorf("complete tool step: %w", err)
		}
		affected, err = result.RowsAffected()
		if err != nil {
			return fmt.Errorf("complete tool step rows: %w", err)
		}
		if affected != 1 {
			return core.ErrRunNotFound
		}
		return nil
	})
}

// 兼容旧调用方允许省略 status；提供时只接受已知终态。
func validToolTerminalStatus(requested string) bool {
	switch requested {
	case "", "completed", "failed", "cancelled", "interrupted":
		return true
	}
	return false
}

// 显式 status 优先；省略时根据结果是否出错推导。
func toolTerminalStatus(requested string, isError bool) string {
	if requested != "" {
		return requested
	}
	if isError {
		return "failed"
	}
	return "completed"
}

func listToolInvocations(
	ctx context.Context,
	tx *sql.Tx,
	sessionID string,
) ([]domain.ToolInvocation, error) {
	rows, err := tx.QueryContext(
		ctx,
		`SELECT
		   ti.id,
		   ti.run_id,
		   ti.step_id,
		   step.step_index,
		   ar.assistant_message_id,
		   ti.provider_call_id,
		   ti.tool_name,
		   ti.tool_version,
		   ti.skill_name,
		   ti.skill_version,
		   ti.arguments_json,
		   ti.result_json,
		   ti.result_is_error,
		   ti.result_truncated,
		   ti.encoded_bytes,
		   step.status,
		   step.error_code,
		   ti.created_at,
		   ti.updated_at,
		   step.finished_at
		 FROM agent_tool_invocations ti
		 JOIN agent_steps step ON step.id = ti.step_id
		 JOIN agent_runs ar ON ar.id = ti.run_id
		 WHERE ar.session_id = ?
		 ORDER BY ar.started_at, step.step_index`,
		sessionID,
	)
	if err != nil {
		return nil, fmt.Errorf("list session tool invocations: %w", err)
	}
	defer rows.Close()

	invocations := make([]domain.ToolInvocation, 0)
	for rows.Next() {
		var (
			invocation domain.ToolInvocation
			arguments  string
			result     string
			errorCode  sql.NullString
			finishedAt sql.NullString
		)
		if err := rows.Scan(
			&invocation.ID,
			&invocation.RunID,
			&invocation.StepID,
			&invocation.StepIndex,
			&invocation.AssistantMessageID,
			&invocation.ProviderCallID,
			&invocation.ToolName,
			&invocation.ToolVersion,
			&invocation.SkillName,
			&invocation.SkillVersion,
			&arguments,
			&result,
			&invocation.IsError,
			&invocation.Truncated,
			&invocation.EncodedBytes,
			&invocation.Status,
			&errorCode,
			&invocation.CreatedAt,
			&invocation.UpdatedAt,
			&finishedAt,
		); err != nil {
			return nil, fmt.Errorf("scan session tool invocation: %w", err)
		}
		invocation.Arguments = json.RawMessage(arguments)
		if result != "" {
			invocation.Result = json.RawMessage(result)
		}
		if errorCode.Valid {
			value := errorCode.String
			invocation.ErrorCode = &value
		}
		if finishedAt.Valid {
			value := finishedAt.String
			invocation.FinishedAt = &value
		}
		invocations = append(invocations, invocation)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate session tool invocations: %w", err)
	}
	return invocations, nil
}

func ensureAgentRunRunning(
	ctx context.Context,
	tx *sql.Tx,
	runID string,
) error {
	var exists int
	err := tx.QueryRowContext(
		ctx,
		`SELECT 1 FROM agent_runs WHERE id = ? AND status = 'running'`,
		runID,
	).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return core.ErrRunNotFound
	}
	if err != nil {
		return fmt.Errorf("check running agent run: %w", err)
	}
	return nil
}

func nextAgentStepIndex(
	ctx context.Context,
	tx *sql.Tx,
	runID string,
) (int, error) {
	var maximum sql.NullInt64
	if err := tx.QueryRowContext(
		ctx,
		`SELECT MAX(step_index) FROM agent_steps WHERE run_id = ?`,
		runID,
	).Scan(&maximum); err != nil {
		return 0, fmt.Errorf("load next agent step index: %w", err)
	}
	if !maximum.Valid {
		return 0, nil
	}
	return int(maximum.Int64) + 1, nil
}

func boolInt(value bool) int {
	if value {
		return 1
	}
	return 0
}

func stringPointerFromValue(value string) *string {
	if value == "" {
		return nil
	}
	result := value
	return &result
}

func nullableJSONObject(value json.RawMessage) (any, error) {
	trimmed := strings.TrimSpace(string(value))
	if trimmed == "" {
		return nil, nil
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &object); err != nil || object == nil {
		return nil, fmt.Errorf("context snapshot must be a JSON object")
	}
	return trimmed, nil
}
