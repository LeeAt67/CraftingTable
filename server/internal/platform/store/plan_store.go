package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/leeat/craftingtable/server/internal/agent/core"
)

func (s *SQLiteStore) SaveAgentPlan(
	ctx context.Context,
	input core.SaveAgentPlanRecord,
) error {
	if err := input.Plan.Validate(); err != nil {
		return err
	}
	planJSON, err := json.Marshal(input.Plan)
	if err != nil {
		return fmt.Errorf("encode agent plan: %w", err)
	}
	return s.withTx(ctx, func(tx *sql.Tx) error {
		if err := ensureAgentRunRunning(ctx, tx, input.RunID); err != nil {
			return err
		}
		var (
			assistantMessageID string
			taskID             sql.NullString
		)
		if err := tx.QueryRowContext(
			ctx,
			`SELECT assistant_message_id, task_id
			 FROM agent_runs WHERE id = ?`,
			input.RunID,
		).Scan(&assistantMessageID, &taskID); err != nil {
			return fmt.Errorf("load plan run target: %w", err)
		}

		var (
			existingID   string
			existingPlan sql.NullString
		)
		err := tx.QueryRowContext(
			ctx,
			`SELECT id, plan_json FROM agent_message_parts
			 WHERE run_id = ? AND message_id = ? AND type = 'plan'`,
			input.RunID,
			assistantMessageID,
		).Scan(&existingID, &existingPlan)
		if err == nil {
			var previous corePlan
			if !existingPlan.Valid ||
				json.Unmarshal([]byte(existingPlan.String), &previous) != nil {
				return fmt.Errorf("decode existing agent plan")
			}
			if previous.PlanID != input.Plan.PlanID {
				return core.ErrAgentPlanConflict
			}
			if input.Plan.Revision < previous.Revision {
				return nil
			}
			now := timestamp()
			if _, err := tx.ExecContext(
				ctx,
				`UPDATE agent_message_parts
				 SET plan_json = ?, updated_at = ?
				 WHERE id = ? AND run_id = ? AND type = 'plan'`,
				string(planJSON),
				now,
				existingID,
				input.RunID,
			); err != nil {
				return fmt.Errorf("update agent plan: %w", err)
			}
			if taskID.Valid {
				return syncTaskPlanTx(
					ctx,
					tx,
					taskID.String,
					input.Plan,
					planJSON,
					now,
				)
			}
			return nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("load existing agent plan: %w", err)
		}

		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET part_index = -(part_index + 1)
			 WHERE message_id = ? AND run_id = ?`,
			assistantMessageID,
			input.RunID,
		); err != nil {
			return fmt.Errorf("offset agent plan target parts: %w", err)
		}
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE agent_message_parts
			 SET part_index = -part_index
			 WHERE message_id = ? AND run_id = ?`,
			assistantMessageID,
			input.RunID,
		); err != nil {
			return fmt.Errorf("shift agent plan target parts: %w", err)
		}
		planPartID, err := newID()
		if err != nil {
			return fmt.Errorf("create plan part id: %w", err)
		}
		now := timestamp()
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_message_parts (
			   id, message_id, run_id, part_index, type, status,
			   text_content, plan_json, created_at, updated_at
			 ) VALUES (?, ?, ?, 0, 'plan', 'streaming', '', ?, ?, ?)`,
			planPartID,
			assistantMessageID,
			input.RunID,
			string(planJSON),
			now,
			now,
		); err != nil {
			return fmt.Errorf("insert agent plan part: %w", err)
		}
		if taskID.Valid {
			return syncTaskPlanTx(
				ctx,
				tx,
				taskID.String,
				input.Plan,
				planJSON,
				now,
			)
		}
		return nil
	})
}

type corePlan struct {
	PlanID   string `json:"planId"`
	Revision int    `json:"revision"`
}
