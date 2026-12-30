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
	"github.com/leeat/craftingtable/server/internal/today"
)

const selectAgentAction = `
SELECT
  id, task_id, session_id, run_id, tool_invocation_id, kind, target_type,
  target_id, expected_version, input_json, preview_json, risk_level, status,
  idempotency_key, result_json, undo_json, undo_result_json, error_json,
  decided_at, executed_at, undone_at, created_at, updated_at
FROM agent_actions`

type actionItemSnapshot struct {
	ID          string  `json:"id,omitempty"`
	Kind        string  `json:"kind"`
	Title       string  `json:"title"`
	Description *string `json:"description,omitempty"`
	Status      string  `json:"status"`
	CategoryID  *string `json:"categoryId,omitempty"`
	StartAt     *string `json:"startAt,omitempty"`
	EndAt       *string `json:"endAt,omitempty"`
	CompletedAt *string `json:"completedAt,omitempty"`
	CreatedAt   string  `json:"createdAt,omitempty"`
	UpdatedAt   string  `json:"updatedAt,omitempty"`
	DeletedAt   *string `json:"deletedAt,omitempty"`
}

type actionDocSnapshot struct {
	ID        string  `json:"id,omitempty"`
	ParentID  *string `json:"parentId,omitempty"`
	Kind      string  `json:"kind"`
	Title     string  `json:"title"`
	Content   string  `json:"content"`
	SortOrder int     `json:"sortOrder"`
	CreatedAt string  `json:"createdAt,omitempty"`
	UpdatedAt string  `json:"updatedAt,omitempty"`
	DeletedAt *string `json:"deletedAt,omitempty"`
}

type actionUndoPayload struct {
	Undoable     bool                `json:"undoable"`
	TargetType   string              `json:"targetType"`
	TargetID     string              `json:"targetId"`
	Version      string              `json:"version"`
	BeforeItem   *actionItemSnapshot `json:"beforeItem,omitempty"`
	BeforeDoc    *actionDocSnapshot  `json:"beforeDoc,omitempty"`
	AfterContent *string             `json:"afterContent,omitempty"`
}

type actionExecutionResult struct {
	TargetType string              `json:"targetType"`
	TargetID   string              `json:"targetId"`
	Version    string              `json:"version"`
	Summary    string              `json:"summary"`
	Item       *actionItemSnapshot `json:"item,omitempty"`
	Content    *string             `json:"content,omitempty"`
}

type actionUndoResult struct {
	TargetType string `json:"targetType"`
	TargetID   string `json:"targetId"`
	Version    string `json:"version"`
	Summary    string `json:"summary"`
}

type actionPlan struct {
	Input           domain.ActionInput
	Preview         domain.ActionPreview
	TargetType      *domain.ActionTargetType
	TargetID        *string
	ExpectedVersion *string
}

type actionDomainError struct {
	Message string
}

func (e *actionDomainError) Error() string {
	return e.Message
}

type actionVersionConflictError struct {
	Message string
}

func (e *actionVersionConflictError) Error() string {
	return e.Message
}

func (s *SQLiteStore) ProposeAgentAction(
	ctx context.Context,
	input core.ProposeAgentActionRecord,
) (domain.Action, error) {
	if !validActionIdentifier(input.SessionID) ||
		!validActionIdentifier(input.IdempotencyKey) ||
		(input.RunID != "" && !validActionIdentifier(input.RunID)) ||
		(input.TaskID != "" && !validActionIdentifier(input.TaskID)) ||
		(input.ToolInvocationID != "" && !validActionIdentifier(input.ToolInvocationID)) {
		return domain.Action{}, fmt.Errorf(
			"%w: action request identifiers are invalid",
			core.ErrActionInvalid,
		)
	}
	if err := input.Input.Validate(); err != nil {
		return domain.Action{}, fmt.Errorf("%w: %v", core.ErrActionInvalid, err)
	}

	var proposed domain.Action
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		existing, err := getActionByIdempotencyKeyTx(
			ctx,
			tx,
			input.IdempotencyKey,
		)
		if err == nil {
			if existing.SessionID != input.SessionID {
				return core.ErrActionOwnershipInvalid
			}
			proposed = existing
			return nil
		}
		if !errors.Is(err, core.ErrActionNotFound) {
			return err
		}

		if err := validateActionOwnershipTx(ctx, tx, input); err != nil {
			return err
		}
		plan, err := prepareActionTx(ctx, tx, input.Input)
		if err != nil {
			return err
		}
		riskLevel, ok := domain.ActionRiskForKind(plan.Input.ActionKind)
		if !ok {
			return core.ErrActionInvalid
		}
		normalizedInput, err := json.Marshal(plan.Input)
		if err != nil {
			return fmt.Errorf("encode action input: %w", err)
		}
		previewJSON, err := json.Marshal(plan.Preview)
		if err != nil {
			return fmt.Errorf("encode action preview: %w", err)
		}
		id, err := newID()
		if err != nil {
			return fmt.Errorf("create action id: %w", err)
		}
		now := timestamp()
		var taskID any
		var resolvedTaskID string
		if input.TaskID != "" {
			resolvedTaskID = input.TaskID
		}
		if resolvedTaskID == "" {
			sessionTaskID, err := sessionTaskID(ctx, tx, input.SessionID)
			if err != nil {
				return err
			}
			if sessionTaskID.Valid && sessionTaskID.String != "" {
				resolvedTaskID = sessionTaskID.String
			}
		}
		if resolvedTaskID != "" {
			taskID = resolvedTaskID
		}
		action := domain.Action{
			ID:              id,
			SessionID:       input.SessionID,
			Kind:            plan.Input.ActionKind,
			TargetType:      plan.TargetType,
			TargetID:        plan.TargetID,
			ExpectedVersion: plan.ExpectedVersion,
			Input:           normalizedInput,
			Preview:         previewJSON,
			RiskLevel:       riskLevel,
			Status:          domain.ActionPending,
			IdempotencyKey:  input.IdempotencyKey,
			CreatedAt:       now,
			UpdatedAt:       now,
		}
		if resolvedTaskID != "" {
			action.TaskID = &resolvedTaskID
		}
		if input.RunID != "" {
			runID := input.RunID
			action.RunID = &runID
		}
		if input.ToolInvocationID != "" {
			toolID := input.ToolInvocationID
			action.ToolInvocationID = &toolID
		}
		if _, err := tx.ExecContext(
			ctx,
			`INSERT INTO agent_actions (
			  id, task_id, session_id, run_id, tool_invocation_id, kind,
			  target_type, target_id, expected_version, input_json,
			  preview_json, risk_level, status, idempotency_key, created_at,
			  updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			action.ID,
			taskID,
			action.SessionID,
			nullableStringPointer(action.RunID),
			nullableStringPointer(action.ToolInvocationID),
			string(action.Kind),
			nullableActionTargetType(action.TargetType),
			nullableStringPointer(action.TargetID),
			nullableStringPointer(action.ExpectedVersion),
			string(action.Input),
			string(action.Preview),
			string(action.RiskLevel),
			string(action.Status),
			action.IdempotencyKey,
			action.CreatedAt,
			action.UpdatedAt,
		); err != nil {
			if existing, lookupErr := getActionByIdempotencyKeyTx(
				ctx,
				tx,
				input.IdempotencyKey,
			); lookupErr == nil {
				proposed = existing
				return nil
			}
			return fmt.Errorf("insert agent action: %w", err)
		}
		if resolvedTaskID != "" {
			if err := appendTaskEventTx(
				ctx,
				tx,
				resolvedTaskID,
				action.SessionID,
				input.RunID,
				action.ID,
				"action_proposed",
				actionEventPayload(action),
				now,
			); err != nil {
				return err
			}
			if err := recomputeTaskAfterActionTx(
				ctx,
				tx,
				resolvedTaskID,
				now,
			); err != nil {
				return err
			}
		}
		saved, err := getActionRecordTx(ctx, tx, action.ID)
		if err != nil {
			return err
		}
		proposed = saved
		return nil
	})
	if err != nil {
		return domain.Action{}, err
	}
	return proposed, nil
}

func validateActionOwnershipTx(
	ctx context.Context,
	tx *sql.Tx,
	input core.ProposeAgentActionRecord,
) error {
	session, err := getSessionRecord(ctx, tx, input.SessionID)
	if err != nil {
		return err
	}
	if input.RunID != "" {
		var sessionID string
		err := tx.QueryRowContext(
			ctx,
			`SELECT session_id FROM agent_runs WHERE id = ?`,
			input.RunID,
		).Scan(&sessionID)
		if errors.Is(err, sql.ErrNoRows) ||
			(sessionID != "" && sessionID != input.SessionID) {
			return core.ErrActionOwnershipInvalid
		}
		if err != nil {
			return fmt.Errorf("validate action run: %w", err)
		}
	}
	sessionTask := ""
	if session.TaskID != nil {
		sessionTask = *session.TaskID
	}
	if input.TaskID != "" && input.TaskID != sessionTask {
		return core.ErrActionOwnershipInvalid
	}
	if input.TaskID == "" && sessionTask == "" {
		return nil
	}
	return nil
}

func prepareActionTx(
	ctx context.Context,
	tx *sql.Tx,
	input domain.ActionInput,
) (actionPlan, error) {
	input.Reason = strings.TrimSpace(input.Reason)
	if err := input.Validate(); err != nil {
		return actionPlan{}, fmt.Errorf("%w: %v", core.ErrActionInvalid, err)
	}
	if err := validateActionKindFields(input); err != nil {
		return actionPlan{}, fmt.Errorf("%w: %v", core.ErrActionInvalid, err)
	}
	switch input.ActionKind {
	case domain.ActionTodayCreateItem:
		return prepareCreateItemTx(ctx, tx, input)
	case domain.ActionTodayUpdateItem:
		return prepareUpdateItemTx(ctx, tx, input)
	case domain.ActionTodayCompleteItem,
		domain.ActionTodayUncompleteItem,
		domain.ActionTodayDeleteItem,
		domain.ActionTodayRestoreItem:
		return prepareItemStateActionTx(ctx, tx, input)
	case domain.ActionDocsCreateDocument:
		return prepareCreateDocTx(ctx, tx, input)
	case domain.ActionDocsAppendContent:
		return prepareAppendDocTx(ctx, tx, input)
	default:
		return actionPlan{}, core.ErrActionInvalid
	}
}

func validateActionKindFields(input domain.ActionInput) error {
	hasTodayItemFields := input.ItemKind != "" ||
		input.Description != nil ||
		input.CategoryID != nil ||
		input.StartAt != nil ||
		input.EndAt != nil
	hasTodayMetadata := input.Date != "" || input.Timezone != ""
	hasDocFields := input.ParentID != nil || input.Content != nil
	switch input.ActionKind {
	case domain.ActionTodayCreateItem:
		if input.TargetID != "" {
			return fmt.Errorf("create action must not declare a target")
		}
		if input.ParentID != nil || input.Content != nil {
			return fmt.Errorf("today action must not include docs fields")
		}
		return validateTodayMetadata(input.Date, input.Timezone)
	case domain.ActionTodayUpdateItem:
		if strings.TrimSpace(input.TargetID) == "" {
			return fmt.Errorf("update action requires a target id")
		}
		if input.ParentID != nil || input.Content != nil {
			return fmt.Errorf("today action must not include docs fields")
		}
		if input.Title == nil &&
			input.Description == nil &&
			input.CategoryID == nil &&
			input.StartAt == nil &&
			input.EndAt == nil {
			return fmt.Errorf("update action requires at least one field")
		}
		return validateTodayMetadata(input.Date, input.Timezone)
	case domain.ActionTodayCompleteItem,
		domain.ActionTodayUncompleteItem,
		domain.ActionTodayDeleteItem,
		domain.ActionTodayRestoreItem:
		if strings.TrimSpace(input.TargetID) == "" {
			return fmt.Errorf("item action requires a target id")
		}
		if input.ItemKind != "" ||
			input.Title != nil ||
			hasTodayItemFields ||
			hasTodayMetadata ||
			hasDocFields {
			return fmt.Errorf("item state action must not include field changes")
		}
		return nil
	case domain.ActionDocsCreateDocument:
		if input.TargetID != "" {
			return fmt.Errorf("create document must not declare a target id")
		}
		if hasTodayItemFields || hasTodayMetadata {
			return fmt.Errorf("docs action must not include today fields")
		}
		return nil
	case domain.ActionDocsAppendContent:
		if strings.TrimSpace(input.TargetID) == "" {
			return fmt.Errorf("append action requires a target id")
		}
		if input.Title != nil ||
			input.ParentID != nil ||
			hasTodayItemFields ||
			hasTodayMetadata {
			return fmt.Errorf("append action must not include other fields")
		}
		return nil
	default:
		return fmt.Errorf("action kind is not allowed")
	}
}

func validateTodayMetadata(dateValue, timezoneValue string) error {
	if value := strings.TrimSpace(dateValue); value != "" {
		if _, err := time.Parse("2006-01-02", value); err != nil {
			return fmt.Errorf("date must be YYYY-MM-DD")
		}
	}
	if value := strings.TrimSpace(timezoneValue); value != "" {
		if _, err := time.LoadLocation(value); err != nil {
			return fmt.Errorf("timezone must be an IANA timezone")
		}
	}
	return nil
}

func prepareCreateItemTx(
	ctx context.Context,
	tx *sql.Tx,
	input domain.ActionInput,
) (actionPlan, error) {
	itemKind := strings.TrimSpace(input.ItemKind)
	if itemKind == "" {
		itemKind = string(today.ItemKindTask)
	}
	if itemKind != string(today.ItemKindTask) && itemKind != string(today.ItemKindEvent) {
		return actionPlan{}, fmt.Errorf("%w: itemKind must be task or event", core.ErrActionInvalid)
	}
	if input.Title == nil {
		return actionPlan{}, fmt.Errorf("%w: title is required", core.ErrActionInvalid)
	}
	title := strings.TrimSpace(*input.Title)
	if title == "" || utf8.RuneCountInString(title) > 200 {
		return actionPlan{}, fmt.Errorf("%w: title must be 1 to 200 characters", core.ErrActionInvalid)
	}
	input.Title = &title
	input.ItemKind = itemKind
	if input.Description != nil && utf8.RuneCountInString(*input.Description) > 2000 {
		return actionPlan{}, fmt.Errorf("%w: description is too long", core.ErrActionInvalid)
	}
	if err := normalizeActionCategoryTx(ctx, tx, &input); err != nil {
		return actionPlan{}, err
	}
	startAt, endAt, err := normalizeActionSchedule(input.StartAt, input.EndAt)
	if err != nil {
		return actionPlan{}, err
	}
	input.StartAt = startAt
	input.EndAt = endAt
	input.ExpectedUpdatedAt = ""
	status := today.StatusForStart(startAt)
	snapshot := actionItemSnapshot{
		Kind:        itemKind,
		Title:       title,
		Description: cloneStringPointer(input.Description),
		Status:      string(status),
		CategoryID:  cloneStringPointer(input.CategoryID),
		StartAt:     cloneStringPointer(startAt),
		EndAt:       cloneStringPointer(endAt),
	}
	rawSnapshot, err := json.Marshal(snapshot)
	if err != nil {
		return actionPlan{}, fmt.Errorf("encode item preview snapshot: %w", err)
	}
	changes := []domain.ActionChange{
		{Field: "kind", Label: "类型", Before: "—", After: itemKindLabel(itemKind)},
		{Field: "title", Label: "标题", Before: "—", After: title},
		{Field: "status", Label: "状态", Before: "—", After: itemStatusLabel(status)},
	}
	if input.CategoryID != nil {
		label, err := actionCategoryLabelTx(ctx, tx, *input.CategoryID)
		if err != nil {
			return actionPlan{}, err
		}
		changes = append(changes, domain.ActionChange{
			Field: "categoryId", Label: "分类", Before: "—", After: label,
		})
	}
	if startAt != nil || endAt != nil {
		changes = append(changes, domain.ActionChange{
			Field: "schedule", Label: "时间", Before: "未安排", After: itemSchedule(startAt, endAt),
		})
	}
	if input.Description != nil && *input.Description != "" {
		changes = append(changes, domain.ActionChange{
			Field: "description", Label: "描述", Before: "—", After: *input.Description,
		})
	}
	targetType := domain.ActionTargetNone
	return actionPlan{
		Input: input,
		Preview: domain.ActionPreview{
			Title:       "新建事项：" + title,
			TargetLabel: title,
			Changes:     changes,
			Impact:      "批准后会在 Today 新增这个事项；撤销将软删除该事项。",
			Snapshot:    rawSnapshot,
		},
		TargetType: &targetType,
	}, nil
}

func prepareUpdateItemTx(
	ctx context.Context,
	tx *sql.Tx,
	input domain.ActionInput,
) (actionPlan, error) {
	input.TargetID = strings.TrimSpace(input.TargetID)
	current, found, err := loadActionItemTx(ctx, tx, input.TargetID)
	if err != nil {
		return actionPlan{}, err
	}
	if !found || current.DeletedAt != nil {
		return actionPlan{}, fmt.Errorf("%w: target item not found", core.ErrActionInvalid)
	}
	if err := validateExpectedVersion(input.ExpectedUpdatedAt, current.UpdatedAt); err != nil {
		return actionPlan{}, err
	}
	input.ExpectedUpdatedAt = ""

	next := current
	changes := make([]domain.ActionChange, 0, 6)
	if input.Title != nil {
		title := strings.TrimSpace(*input.Title)
		if title == "" || utf8.RuneCountInString(title) > 200 {
			return actionPlan{}, fmt.Errorf("%w: title must be 1 to 200 characters", core.ErrActionInvalid)
		}
		input.Title = &title
		if title != current.Title {
			changes = append(changes, domain.ActionChange{
				Field: "title", Label: "标题", Before: current.Title, After: title,
			})
			next.Title = title
		}
	}
	if input.Description != nil {
		if utf8.RuneCountInString(*input.Description) > 2000 {
			return actionPlan{}, fmt.Errorf("%w: description is too long", core.ErrActionInvalid)
		}
		before := stringPointerValue(current.Description)
		if before != *input.Description {
			changes = append(changes, domain.ActionChange{
				Field: "description", Label: "描述", Before: before, After: *input.Description,
			})
			next.Description = cloneStringPointer(input.Description)
		}
	}
	if input.CategoryID != nil {
		categoryID := strings.TrimSpace(*input.CategoryID)
		if categoryID == "" {
			return actionPlan{}, fmt.Errorf("%w: categoryId must not be empty", core.ErrActionInvalid)
		}
		input.CategoryID = &categoryID
		next.CategoryID = &categoryID
		if err := actionCategoryExistsTx(ctx, tx, categoryID); err != nil {
			return actionPlan{}, err
		}
		beforeID := stringPointerValue(current.CategoryID)
		if beforeID != categoryID {
			beforeLabel, err := actionCategoryLabelTx(ctx, tx, beforeID)
			if err != nil {
				return actionPlan{}, err
			}
			afterLabel, err := actionCategoryLabelTx(ctx, tx, categoryID)
			if err != nil {
				return actionPlan{}, err
			}
			changes = append(changes, domain.ActionChange{
				Field: "categoryId", Label: "分类", Before: beforeLabel, After: afterLabel,
			})
		}
	}
	if input.StartAt != nil {
		normalized, message := today.NormalizeOptionalTimestamp(input.StartAt)
		if message != "" {
			return actionPlan{}, fmt.Errorf("%w: startAt %s", core.ErrActionInvalid, message)
		}
		input.StartAt = normalized
		startAt := normalizedOptionalPointer(normalized)
		beforeStart := current.StartAt
		if !sameOptionalValue(beforeStart, startAt) {
			changes = append(changes, domain.ActionChange{
				Field: "startAt", Label: "开始时间",
				Before: displayOptionalTime(beforeStart),
				After:  displayOptionalTime(startAt),
			})
			next.StartAt = cloneStringPointer(startAt)
		}
	}
	if input.EndAt != nil {
		normalized, message := today.NormalizeOptionalTimestamp(input.EndAt)
		if message != "" {
			return actionPlan{}, fmt.Errorf("%w: endAt %s", core.ErrActionInvalid, message)
		}
		input.EndAt = normalized
		endAt := normalizedOptionalPointer(normalized)
		beforeEnd := current.EndAt
		if !sameOptionalValue(beforeEnd, endAt) {
			changes = append(changes, domain.ActionChange{
				Field: "endAt", Label: "结束时间",
				Before: displayOptionalTime(beforeEnd),
				After:  displayOptionalTime(endAt),
			})
			next.EndAt = cloneStringPointer(endAt)
		}
	}
	if problem := today.TimeRangeProblem(next.StartAt, next.EndAt); problem != "" {
		return actionPlan{}, fmt.Errorf("%w: %s", core.ErrActionInvalid, problem)
	}
	if current.Status != string(today.ItemStatusDone) {
		nextStatus := today.StatusForStart(next.StartAt)
		if string(nextStatus) != current.Status {
			changes = append(changes, domain.ActionChange{
				Field: "status", Label: "状态",
				Before: itemStatusLabel(today.ItemStatus(current.Status)),
				After:  itemStatusLabel(nextStatus),
			})
		}
	}
	if len(changes) == 0 {
		return actionPlan{}, fmt.Errorf("%w: update does not change any field", core.ErrActionInvalid)
	}
	rawSnapshot, err := json.Marshal(current)
	if err != nil {
		return actionPlan{}, fmt.Errorf("encode item preview snapshot: %w", err)
	}
	targetType := domain.ActionTargetTodayItem
	targetID := current.ID
	expected := current.UpdatedAt
	return actionPlan{
		Input: input,
		Preview: domain.ActionPreview{
			Title:       "更新事项：" + current.Title,
			TargetLabel: current.Title,
			Changes:     changes,
			Impact:      "批准后会更新这些字段；撤销会恢复修改前的值。",
			Snapshot:    rawSnapshot,
		},
		TargetType:      &targetType,
		TargetID:        &targetID,
		ExpectedVersion: &expected,
	}, nil
}

func prepareItemStateActionTx(
	ctx context.Context,
	tx *sql.Tx,
	input domain.ActionInput,
) (actionPlan, error) {
	input.TargetID = strings.TrimSpace(input.TargetID)
	current, found, err := loadActionItemTx(ctx, tx, input.TargetID)
	if err != nil {
		return actionPlan{}, err
	}
	if !found {
		return actionPlan{}, fmt.Errorf("%w: target item not found", core.ErrActionInvalid)
	}
	if input.ActionKind == domain.ActionTodayRestoreItem {
		if current.DeletedAt == nil {
			return actionPlan{}, fmt.Errorf("%w: item is not deleted", core.ErrActionInvalid)
		}
	} else if current.DeletedAt != nil {
		return actionPlan{}, fmt.Errorf("%w: target item is deleted", core.ErrActionInvalid)
	}
	if err := validateExpectedVersion(input.ExpectedUpdatedAt, current.UpdatedAt); err != nil {
		return actionPlan{}, err
	}
	input.ExpectedUpdatedAt = ""
	rawSnapshot, err := json.Marshal(current)
	if err != nil {
		return actionPlan{}, fmt.Errorf("encode item preview snapshot: %w", err)
	}
	beforeStatus := itemStatusLabel(today.ItemStatus(current.Status))
	afterStatus := beforeStatus
	title := ""
	impact := ""
	switch input.ActionKind {
	case domain.ActionTodayCompleteItem:
		if current.Status == string(today.ItemStatusDone) {
			return actionPlan{}, fmt.Errorf("%w: item is already complete", core.ErrActionInvalid)
		}
		afterStatus = itemStatusLabel(today.ItemStatusDone)
		title = "完成事项：" + current.Title
		impact = "批准后会将事项标记为已完成；撤销会恢复完成前的状态。"
	case domain.ActionTodayUncompleteItem:
		if current.Status != string(today.ItemStatusDone) {
			return actionPlan{}, fmt.Errorf("%w: item is not complete", core.ErrActionInvalid)
		}
		status := today.RestoredStatus(current.StartAt)
		afterStatus = itemStatusLabel(status)
		title = "取消完成：" + current.Title
		impact = "批准后会按时间重新计算事项状态；撤销会恢复为已完成。"
	case domain.ActionTodayDeleteItem:
		afterStatus = "已删除"
		title = "删除事项：" + current.Title
		impact = "批准后会将事项移入删除状态；撤销会恢复该事项。"
	case domain.ActionTodayRestoreItem:
		beforeStatus = "已删除"
		title = "恢复事项：" + current.Title
		impact = "批准后会恢复事项到删除前的数据；撤销会再次软删除。"
	}
	changes := []domain.ActionChange{
		{Field: "status", Label: "状态", Before: beforeStatus, After: afterStatus},
		{Field: "title", Label: "标题", Before: current.Title, After: current.Title},
		{Field: "schedule", Label: "时间", Before: itemSchedule(current.StartAt, current.EndAt), After: itemSchedule(current.StartAt, current.EndAt)},
	}
	if current.Description != nil && *current.Description != "" {
		changes = append(changes, domain.ActionChange{
			Field: "description", Label: "描述摘要",
			Before: *current.Description, After: *current.Description,
		})
	}
	targetType := domain.ActionTargetTodayItem
	targetID := current.ID
	expected := current.UpdatedAt
	return actionPlan{
		Input: input,
		Preview: domain.ActionPreview{
			Title:       title,
			TargetLabel: current.Title,
			Changes:     changes,
			Impact:      impact,
			Snapshot:    rawSnapshot,
		},
		TargetType:      &targetType,
		TargetID:        &targetID,
		ExpectedVersion: &expected,
	}, nil
}

func prepareCreateDocTx(
	ctx context.Context,
	tx *sql.Tx,
	input domain.ActionInput,
) (actionPlan, error) {
	title := docs.NormalizeTitle(docs.NodeKindDocument, stringPointerValue(input.Title))
	if utf8.RuneCountInString(title) > docs.MaxTitleRunes {
		return actionPlan{}, fmt.Errorf("%w: document title is too long", core.ErrActionInvalid)
	}
	content := stringPointerValue(input.Content)
	if utf8.RuneCountInString(content) > docs.MaxContentRunes {
		return actionPlan{}, fmt.Errorf("%w: document content is too long", core.ErrActionInvalid)
	}
	input.Title = &title
	input.Content = &content
	var parent *actionDocSnapshot
	if input.ParentID != nil {
		parentID := strings.TrimSpace(*input.ParentID)
		if parentID == "" {
			input.ParentID = nil
		} else {
			input.ParentID = &parentID
			node, found, err := loadActionDocTx(ctx, tx, parentID)
			if err != nil {
				return actionPlan{}, err
			}
			if !found || node.DeletedAt != nil {
				return actionPlan{}, fmt.Errorf("%w: parent folder not found", core.ErrActionInvalid)
			}
			if node.Kind != string(docs.NodeKindFolder) {
				return actionPlan{}, fmt.Errorf("%w: parent must be a folder", core.ErrActionInvalid)
			}
			parent = &node
		}
	}
	input.ExpectedUpdatedAt = ""
	draft := actionDocSnapshot{
		Kind:     string(docs.NodeKindDocument),
		Title:    title,
		Content:  content,
		ParentID: cloneStringPointer(input.ParentID),
	}
	rawSnapshot, err := json.Marshal(draft)
	if err != nil {
		return actionPlan{}, fmt.Errorf("encode doc preview snapshot: %w", err)
	}
	parentLabel := "根目录"
	if parent != nil {
		parentLabel = parent.Title
	}
	changes := []domain.ActionChange{
		{Field: "title", Label: "标题", Before: "—", After: title},
		{Field: "parentId", Label: "父目录", Before: "—", After: parentLabel},
		{Field: "content", Label: "初始正文", Before: "—", After: content},
	}
	targetType := domain.ActionTargetNone
	var targetID *string
	var expected *string
	if parent != nil {
		targetType = domain.ActionTargetDocNode
		parentID := parent.ID
		targetID = &parentID
		parentVersion := parent.UpdatedAt
		expected = &parentVersion
	}
	return actionPlan{
		Input: input,
		Preview: domain.ActionPreview{
			Title:       "创建文档：" + title,
			TargetLabel: title,
			Changes:     changes,
			Diff:        appendContentDiff("", content),
			Impact:      "批准后会创建新文档；撤销会软删除该文档。",
			Snapshot:    rawSnapshot,
		},
		TargetType:      &targetType,
		TargetID:        targetID,
		ExpectedVersion: expected,
	}, nil
}

func prepareAppendDocTx(
	ctx context.Context,
	tx *sql.Tx,
	input domain.ActionInput,
) (actionPlan, error) {
	input.TargetID = strings.TrimSpace(input.TargetID)
	current, found, err := loadActionDocTx(ctx, tx, input.TargetID)
	if err != nil {
		return actionPlan{}, err
	}
	if !found || current.DeletedAt != nil {
		return actionPlan{}, fmt.Errorf("%w: target document not found", core.ErrActionInvalid)
	}
	if current.Kind != string(docs.NodeKindDocument) {
		return actionPlan{}, fmt.Errorf("%w: target is not a document", core.ErrActionInvalid)
	}
	if input.Content == nil || *input.Content == "" {
		return actionPlan{}, fmt.Errorf("%w: append content is required", core.ErrActionInvalid)
	}
	if utf8.RuneCountInString(current.Content)+utf8.RuneCountInString(*input.Content) >
		docs.MaxContentRunes {
		return actionPlan{}, fmt.Errorf("%w: document content is too long", core.ErrActionInvalid)
	}
	if err := validateExpectedVersion(input.ExpectedUpdatedAt, current.UpdatedAt); err != nil {
		return actionPlan{}, err
	}
	input.ExpectedUpdatedAt = ""
	rawSnapshot, err := json.Marshal(current)
	if err != nil {
		return actionPlan{}, fmt.Errorf("encode doc preview snapshot: %w", err)
	}
	afterContent := current.Content + *input.Content
	targetType := domain.ActionTargetDocNode
	targetID := current.ID
	expected := current.UpdatedAt
	return actionPlan{
		Input: input,
		Preview: domain.ActionPreview{
			Title:       "追加到文档：" + current.Title,
			TargetLabel: current.Title,
			Diff:        appendContentDiff(current.Content, afterContent),
			Impact:      "批准后会精确追加内容；撤销会恢复追加前的正文。",
			Snapshot:    rawSnapshot,
		},
		TargetType:      &targetType,
		TargetID:        &targetID,
		ExpectedVersion: &expected,
	}, nil
}

func (s *SQLiteStore) ListAgentActions(
	ctx context.Context,
	filter core.AgentActionListFilter,
) ([]domain.Action, error) {
	limit := filter.Limit
	if limit <= 0 {
		limit = 100
	}
	if limit > 500 {
		limit = 500
	}
	where := make([]string, 0, 3)
	args := make([]any, 0, 4)
	if filter.TaskID != "" {
		where = append(where, "task_id = ?")
		args = append(args, filter.TaskID)
	}
	if filter.SessionID != "" {
		where = append(where, "session_id = ?")
		args = append(args, filter.SessionID)
	}
	if filter.Status != "" {
		where = append(where, "status = ?")
		args = append(args, string(filter.Status))
	}
	query := selectAgentAction
	if len(where) > 0 {
		query += " WHERE " + strings.Join(where, " AND ")
	}
	query += " ORDER BY created_at DESC, id DESC LIMIT ?"
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list agent actions: %w", err)
	}
	defer rows.Close()
	actions := make([]domain.Action, 0)
	for rows.Next() {
		action, err := scanAction(rows)
		if err != nil {
			return nil, err
		}
		actions = append(actions, action)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate agent actions: %w", err)
	}
	return actions, nil
}

func (s *SQLiteStore) GetAgentAction(
	ctx context.Context,
	actionID string,
) (domain.Action, error) {
	action, err := getActionRecordTx(ctx, s.db, actionID)
	if err != nil {
		return domain.Action{}, err
	}
	return action, nil
}

func (s *SQLiteStore) DecideAgentAction(
	ctx context.Context,
	input core.DecideAgentActionRecord,
) (domain.Action, error) {
	if !validActionIdentifier(input.ActionID) {
		return domain.Action{}, core.ErrActionNotFound
	}
	if input.Decision != domain.ActionDecisionApprove &&
		input.Decision != domain.ActionDecisionReject {
		return domain.Action{}, fmt.Errorf("%w: invalid action decision", core.ErrActionInvalid)
	}
	var decided domain.Action
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		action, err := getActionRecordTx(ctx, tx, input.ActionID)
		if err != nil {
			return err
		}
		if action.Status != domain.ActionPending {
			decided = action
			return nil
		}
		now := timestamp()
		action.DecidedAt = &now
		action.UpdatedAt = now
		if input.Decision == domain.ActionDecisionReject {
			action.Status = domain.ActionRejected
			if err := updateActionTx(ctx, tx, action); err != nil {
				return err
			}
			if err := recordActionTaskChangeTx(
				ctx,
				tx,
				action,
				"action_rejected",
				map[string]any{"status": action.Status},
				now,
			); err != nil {
				return err
			}
			decided, err = getActionRecordTx(ctx, tx, action.ID)
			return err
		}

		execution, err := executeAgentActionTx(ctx, tx, action)
		if err != nil {
			var conflict *actionVersionConflictError
			var domainErr *actionDomainError
			switch {
			case errors.As(err, &conflict):
				action.Status = domain.ActionConflict
				action.Error = actionErrorJSON("VERSION_CONFLICT", conflict.Message)
			case errors.As(err, &domainErr):
				action.Status = domain.ActionFailed
				action.Error = actionErrorJSON("ACTION_EXECUTION_FAILED", domainErr.Message)
			default:
				return err
			}
			if err := updateActionTx(ctx, tx, action); err != nil {
				return err
			}
			eventType := "action_conflict"
			if action.Status == domain.ActionFailed {
				eventType = "action_failed"
			}
			if err := recordActionTaskChangeTx(
				ctx,
				tx,
				action,
				eventType,
				map[string]any{"status": action.Status},
				now,
			); err != nil {
				return err
			}
			decided, err = getActionRecordTx(ctx, tx, action.ID)
			return err
		}
		action.Status = domain.ActionExecuted
		action.ExecutedAt = &now
		action.TargetType = execution.TargetType
		action.TargetID = execution.TargetID
		action.Result = execution.Result
		action.Undo = execution.Undo
		action.Error = nil
		if err := updateActionTx(ctx, tx, action); err != nil {
			return err
		}
		if err := recordActionTaskChangeTx(
			ctx,
			tx,
			action,
			"action_executed",
			map[string]any{
				"status":   action.Status,
				"targetId": stringPointerValue(action.TargetID),
			},
			now,
		); err != nil {
			return err
		}
		decided, err = getActionRecordTx(ctx, tx, action.ID)
		return err
	})
	if err != nil {
		return domain.Action{}, err
	}
	return decided, nil
}

func (s *SQLiteStore) UndoAgentAction(
	ctx context.Context,
	actionID string,
) (domain.Action, error) {
	if !validActionIdentifier(actionID) {
		return domain.Action{}, core.ErrActionNotFound
	}
	var result domain.Action
	err := s.withTx(ctx, func(tx *sql.Tx) error {
		action, err := getActionRecordTx(ctx, tx, actionID)
		if err != nil {
			return err
		}
		if action.Status == domain.ActionUndone {
			result = action
			return nil
		}
		if action.Status != domain.ActionExecuted &&
			action.Status != domain.ActionUndoFailed {
			return core.ErrActionNotUndoable
		}
		var undo actionUndoPayload
		if len(action.Undo) == 0 || json.Unmarshal(action.Undo, &undo) != nil ||
			!undo.Undoable {
			return core.ErrActionNotUndoable
		}
		now := timestamp()
		undoResult, undoErr := executeUndoActionTx(ctx, tx, action, undo, now)
		if undoErr != nil {
			var conflict *actionVersionConflictError
			if !errors.As(undoErr, &conflict) {
				return undoErr
			}
			action.Status = domain.ActionUndoFailed
			action.Error = actionErrorJSON("VERSION_CONFLICT", conflict.Message)
			action.UpdatedAt = now
			if err := updateActionTx(ctx, tx, action); err != nil {
				return err
			}
			if err := recordActionTaskChangeTx(
				ctx,
				tx,
				action,
				"action_undo_failed",
				map[string]any{"status": action.Status},
				now,
			); err != nil {
				return err
			}
			result, err = getActionRecordTx(ctx, tx, action.ID)
			return err
		}
		encodedUndoResult, err := json.Marshal(undoResult)
		if err != nil {
			return fmt.Errorf("encode action undo result: %w", err)
		}
		action.Status = domain.ActionUndone
		action.UndoneAt = &now
		action.UndoResult = encodedUndoResult
		action.Error = nil
		action.UpdatedAt = now
		if err := updateActionTx(ctx, tx, action); err != nil {
			return err
		}
		if err := recordActionTaskChangeTx(
			ctx,
			tx,
			action,
			"action_undone",
			map[string]any{"status": action.Status},
			now,
		); err != nil {
			return err
		}
		result, err = getActionRecordTx(ctx, tx, action.ID)
		return err
	})
	if err != nil {
		return domain.Action{}, err
	}
	return result, nil
}

type actionExecution struct {
	TargetType *domain.ActionTargetType
	TargetID   *string
	Result     json.RawMessage
	Undo       json.RawMessage
}

func executeAgentActionTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
) (actionExecution, error) {
	var input domain.ActionInput
	if err := json.Unmarshal(action.Input, &input); err != nil {
		return actionExecution{}, &actionDomainError{Message: "动作参数无法读取"}
	}
	switch action.Kind {
	case domain.ActionTodayCreateItem:
		return executeCreateItemTx(ctx, tx, action, input)
	case domain.ActionTodayUpdateItem:
		return executeUpdateItemTx(ctx, tx, action, input)
	case domain.ActionTodayCompleteItem:
		return executeCompleteItemTx(ctx, tx, action, input)
	case domain.ActionTodayUncompleteItem:
		return executeUncompleteItemTx(ctx, tx, action, input)
	case domain.ActionTodayDeleteItem:
		return executeDeleteItemTx(ctx, tx, action, input)
	case domain.ActionTodayRestoreItem:
		return executeRestoreItemTx(ctx, tx, action, input)
	case domain.ActionDocsCreateDocument:
		return executeCreateDocTx(ctx, tx, action, input)
	case domain.ActionDocsAppendContent:
		return executeAppendDocTx(ctx, tx, action, input)
	default:
		return actionExecution{}, &actionDomainError{Message: "动作类型不在白名单中"}
	}
}

func executeCreateItemTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	input domain.ActionInput,
) (actionExecution, error) {
	title := strings.TrimSpace(stringPointerValue(input.Title))
	if title == "" {
		return actionExecution{}, &actionDomainError{Message: "事项标题不能为空"}
	}
	itemKind := input.ItemKind
	if itemKind == "" {
		itemKind = string(today.ItemKindTask)
	}
	if problem := today.TimeRangeProblem(input.StartAt, input.EndAt); problem != "" {
		return actionExecution{}, &actionDomainError{Message: problem}
	}
	id, err := newID()
	if err != nil {
		return actionExecution{}, err
	}
	now := today.FormatTimestamp(time.Now())
	status := today.StatusForStart(input.StartAt)
	if _, err := tx.ExecContext(
		ctx,
		`INSERT INTO items (
		  id, kind, title, description, status, category_id, start_at, end_at,
		  created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id,
		itemKind,
		title,
		nullableValue(input.Description),
		string(status),
		nullableValue(input.CategoryID),
		nullableTimestamp(input.StartAt),
		nullableTimestamp(input.EndAt),
		now,
		now,
	); err != nil {
		return actionExecution{}, fmt.Errorf("execute create item: %w", err)
	}
	snapshot, found, err := loadActionItemTx(ctx, tx, id)
	if err != nil {
		return actionExecution{}, err
	}
	if !found {
		return actionExecution{}, fmt.Errorf("load created item %s after insert", id)
	}
	execResult := actionExecutionResult{
		TargetType: string(domain.ActionTargetTodayItem),
		TargetID:   id,
		Version:    now,
		Summary:    "已创建事项：" + title,
		Item:       &snapshot,
	}
	resultJSON, err := json.Marshal(execResult)
	if err != nil {
		return actionExecution{}, err
	}
	undoJSON, err := encodeUndoPayload(actionUndoPayload{
		Undoable:   true,
		TargetType: string(domain.ActionTargetTodayItem),
		TargetID:   id,
		Version:    now,
	})
	if err != nil {
		return actionExecution{}, err
	}
	targetType := domain.ActionTargetTodayItem
	targetID := id
	return actionExecution{
		TargetType: &targetType,
		TargetID:   &targetID,
		Result:     resultJSON,
		Undo:       undoJSON,
	}, nil
}

func executeUpdateItemTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	input domain.ActionInput,
) (actionExecution, error) {
	current, err := loadCurrentActionItem(ctx, tx, action)
	if err != nil {
		return actionExecution{}, err
	}
	next := current
	if input.Title != nil {
		next.Title = strings.TrimSpace(*input.Title)
	}
	if input.Description != nil {
		next.Description = cloneStringPointer(input.Description)
	}
	if input.CategoryID != nil {
		next.CategoryID = cloneStringPointer(input.CategoryID)
	}
	if input.StartAt != nil {
		next.StartAt = normalizedOptionalPointer(input.StartAt)
	}
	if input.EndAt != nil {
		next.EndAt = normalizedOptionalPointer(input.EndAt)
	}
	if problem := today.TimeRangeProblem(next.StartAt, next.EndAt); problem != "" {
		return actionExecution{}, &actionDomainError{Message: problem}
	}
	if next.Status != string(today.ItemStatusDone) {
		next.Status = string(today.StatusForStart(next.StartAt))
	}
	next.UpdatedAt = nextVersionTimestamp(current.UpdatedAt)
	if err := updateItemSnapshotTx(ctx, tx, next, current.UpdatedAt, false); err != nil {
		return actionExecution{}, err
	}
	return itemExecutionFromSnapshot(
		ctx,
		tx,
		&current,
		"已更新事项："+next.Title,
	)
}

func executeCompleteItemTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	input domain.ActionInput,
) (actionExecution, error) {
	current, err := loadCurrentActionItem(ctx, tx, action)
	if err != nil {
		return actionExecution{}, err
	}
	if current.Status == string(today.ItemStatusDone) {
		return actionExecution{}, &actionDomainError{Message: "事项已经完成"}
	}
	next := current
	next.UpdatedAt = nextVersionTimestamp(current.UpdatedAt)
	next.Status = string(today.ItemStatusDone)
	next.CompletedAt = &next.UpdatedAt
	if err := updateItemSnapshotTx(ctx, tx, next, current.UpdatedAt, false); err != nil {
		return actionExecution{}, err
	}
	return itemExecutionFromSnapshot(
		ctx,
		tx,
		&current,
		"已完成事项："+next.Title,
	)
}

func executeUncompleteItemTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	input domain.ActionInput,
) (actionExecution, error) {
	current, err := loadCurrentActionItem(ctx, tx, action)
	if err != nil {
		return actionExecution{}, err
	}
	if current.Status != string(today.ItemStatusDone) {
		return actionExecution{}, &actionDomainError{Message: "事项尚未完成"}
	}
	next := current
	next.UpdatedAt = nextVersionTimestamp(current.UpdatedAt)
	next.Status = string(today.RestoredStatus(current.StartAt))
	next.CompletedAt = nil
	if err := updateItemSnapshotTx(ctx, tx, next, current.UpdatedAt, false); err != nil {
		return actionExecution{}, err
	}
	return itemExecutionFromSnapshot(
		ctx,
		tx,
		&current,
		"已取消完成："+next.Title,
	)
}

func executeDeleteItemTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	input domain.ActionInput,
) (actionExecution, error) {
	current, err := loadCurrentActionItem(ctx, tx, action)
	if err != nil {
		return actionExecution{}, err
	}
	next := current
	next.UpdatedAt = nextVersionTimestamp(current.UpdatedAt)
	next.DeletedAt = &next.UpdatedAt
	if err := updateItemSnapshotTx(ctx, tx, next, current.UpdatedAt, false); err != nil {
		return actionExecution{}, err
	}
	return itemExecutionFromSnapshot(
		ctx,
		tx,
		&current,
		"已删除事项："+current.Title,
	)
}

func executeRestoreItemTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	input domain.ActionInput,
) (actionExecution, error) {
	current, err := loadCurrentActionItem(ctx, tx, action)
	if err != nil {
		return actionExecution{}, err
	}
	if current.DeletedAt == nil {
		return actionExecution{}, &actionDomainError{Message: "事项当前不在删除状态"}
	}
	next := current
	next.UpdatedAt = nextVersionTimestamp(current.UpdatedAt)
	next.DeletedAt = nil
	if err := updateItemSnapshotTx(ctx, tx, next, current.UpdatedAt, true); err != nil {
		return actionExecution{}, err
	}
	return itemExecutionFromSnapshot(
		ctx,
		tx,
		&current,
		"已恢复事项："+current.Title,
	)
}

func itemExecutionFromSnapshot(
	ctx context.Context,
	tx *sql.Tx,
	before *actionItemSnapshot,
	summary string,
) (actionExecution, error) {
	after, found, err := loadActionItemTx(ctx, tx, before.ID)
	if err != nil {
		return actionExecution{}, err
	}
	if !found {
		return actionExecution{}, fmt.Errorf("load item %s after write", before.ID)
	}
	execResult := actionExecutionResult{
		TargetType: string(domain.ActionTargetTodayItem),
		TargetID:   after.ID,
		Version:    after.UpdatedAt,
		Summary:    summary,
		Item:       &after,
	}
	resultJSON, err := json.Marshal(execResult)
	if err != nil {
		return actionExecution{}, err
	}
	undoJSON, err := encodeUndoPayload(actionUndoPayload{
		Undoable:   true,
		TargetType: string(domain.ActionTargetTodayItem),
		TargetID:   after.ID,
		Version:    after.UpdatedAt,
		BeforeItem: before,
	})
	if err != nil {
		return actionExecution{}, err
	}
	targetType := domain.ActionTargetTodayItem
	targetID := after.ID
	return actionExecution{
		TargetType: &targetType,
		TargetID:   &targetID,
		Result:     resultJSON,
		Undo:       undoJSON,
	}, nil
}

func executeCreateDocTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	input domain.ActionInput,
) (actionExecution, error) {
	if input.ParentID != nil {
		parent, found, err := loadActionDocTx(ctx, tx, *input.ParentID)
		if err != nil {
			return actionExecution{}, err
		}
		if !found || parent.DeletedAt != nil || parent.Kind != string(docs.NodeKindFolder) {
			return actionExecution{}, &actionVersionConflictError{
				Message: "父目录已变化，请重新预览",
			}
		}
		if action.ExpectedVersion != nil &&
			parent.UpdatedAt != *action.ExpectedVersion {
			return actionExecution{}, &actionVersionConflictError{
				Message: "父目录已变化，请重新预览",
			}
		}
	}
	title := docs.NormalizeTitle(
		docs.NodeKindDocument,
		stringPointerValue(input.Title),
	)
	content := stringPointerValue(input.Content)
	if utf8.RuneCountInString(content) > docs.MaxContentRunes {
		return actionExecution{}, &actionDomainError{Message: "文档正文超出长度限制"}
	}
	id, err := newID()
	if err != nil {
		return actionExecution{}, err
	}
	now := today.FormatTimestamp(time.Now())
	if _, err := tx.ExecContext(
		ctx,
		`INSERT INTO doc_nodes (
		  id, parent_id, kind, title, content, sort_order, created_at, updated_at
		) VALUES (?, ?, 'document', ?, ?, 0, ?, ?)`,
		id,
		nullableValue(input.ParentID),
		title,
		content,
		now,
		now,
	); err != nil {
		return actionExecution{}, fmt.Errorf("execute create document: %w", err)
	}
	created, found, err := loadActionDocTx(ctx, tx, id)
	if err != nil {
		return actionExecution{}, err
	}
	if !found {
		return actionExecution{}, fmt.Errorf("load created document %s after insert", id)
	}
	execResult := actionExecutionResult{
		TargetType: string(domain.ActionTargetDocNode),
		TargetID:   id,
		Version:    now,
		Summary:    "已创建文档：" + title,
	}
	resultJSON, err := json.Marshal(execResult)
	if err != nil {
		return actionExecution{}, err
	}
	undoJSON, err := encodeUndoPayload(actionUndoPayload{
		Undoable:   true,
		TargetType: string(domain.ActionTargetDocNode),
		TargetID:   id,
		Version:    now,
		BeforeDoc:  nil,
	})
	if err != nil {
		return actionExecution{}, err
	}
	targetType := domain.ActionTargetDocNode
	targetID := id
	_ = created
	return actionExecution{
		TargetType: &targetType,
		TargetID:   &targetID,
		Result:     resultJSON,
		Undo:       undoJSON,
	}, nil
}

func executeAppendDocTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	input domain.ActionInput,
) (actionExecution, error) {
	current, err := loadCurrentActionDoc(ctx, tx, action)
	if err != nil {
		return actionExecution{}, err
	}
	if current.Kind != string(docs.NodeKindDocument) {
		return actionExecution{}, &actionDomainError{Message: "目标不是文档"}
	}
	if input.Content == nil {
		return actionExecution{}, &actionDomainError{Message: "追加内容为空"}
	}
	afterContent := current.Content + *input.Content
	if utf8.RuneCountInString(afterContent) > docs.MaxContentRunes {
		return actionExecution{}, &actionDomainError{Message: "文档正文超出长度限制"}
	}
	next := nextVersionTimestamp(current.UpdatedAt)
	result, err := tx.ExecContext(
		ctx,
		`UPDATE doc_nodes
		 SET content = ?, updated_at = ?
		 WHERE id = ? AND kind = 'document' AND deleted_at IS NULL
		   AND updated_at = ?`,
		afterContent,
		next,
		current.ID,
		current.UpdatedAt,
	)
	if err != nil {
		return actionExecution{}, fmt.Errorf("execute append document: %w", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return actionExecution{}, err
	}
	if affected != 1 {
		return actionExecution{}, &actionVersionConflictError{Message: "文档已变化，请重新预览"}
	}
	execResult := actionExecutionResult{
		TargetType: string(domain.ActionTargetDocNode),
		TargetID:   current.ID,
		Version:    next,
		Summary:    "已追加到文档：" + current.Title,
		Content:    &afterContent,
	}
	resultJSON, err := json.Marshal(execResult)
	if err != nil {
		return actionExecution{}, err
	}
	undoJSON, err := encodeUndoPayload(actionUndoPayload{
		Undoable:     true,
		TargetType:   string(domain.ActionTargetDocNode),
		TargetID:     current.ID,
		Version:      next,
		BeforeDoc:    &current,
		AfterContent: &afterContent,
	})
	if err != nil {
		return actionExecution{}, err
	}
	targetType := domain.ActionTargetDocNode
	targetID := current.ID
	return actionExecution{
		TargetType: &targetType,
		TargetID:   &targetID,
		Result:     resultJSON,
		Undo:       undoJSON,
	}, nil
}

func executeUndoActionTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	undo actionUndoPayload,
	now string,
) (actionUndoResult, error) {
	switch action.Kind {
	case domain.ActionTodayCreateItem:
		current, found, err := loadActionItemTx(ctx, tx, undo.TargetID)
		if err != nil {
			return actionUndoResult{}, err
		}
		if !found || current.DeletedAt != nil || current.UpdatedAt != undo.Version {
			return actionUndoResult{}, &actionVersionConflictError{
				Message: "事项已变化，无法撤销",
			}
		}
		next := nextVersionTimestamp(current.UpdatedAt)
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE items SET deleted_at = ?, updated_at = ?
			 WHERE id = ? AND deleted_at IS NULL AND updated_at = ?`,
			next,
			next,
			current.ID,
			current.UpdatedAt,
		); err != nil {
			return actionUndoResult{}, fmt.Errorf("undo create item: %w", err)
		}
		return actionUndoResult{
			TargetType: string(domain.ActionTargetTodayItem),
			TargetID:   current.ID,
			Version:    next,
			Summary:    "已撤销新建事项",
		}, nil
	case domain.ActionTodayUpdateItem,
		domain.ActionTodayCompleteItem,
		domain.ActionTodayUncompleteItem,
		domain.ActionTodayDeleteItem,
		domain.ActionTodayRestoreItem:
		if undo.BeforeItem == nil {
			return actionUndoResult{}, core.ErrActionNotUndoable
		}
		current, found, err := loadActionItemTx(ctx, tx, undo.TargetID)
		if err != nil {
			return actionUndoResult{}, err
		}
		if !found || current.UpdatedAt != undo.Version {
			return actionUndoResult{}, &actionVersionConflictError{
				Message: "事项已变化，无法撤销",
			}
		}
		restored := *undo.BeforeItem
		restored.ID = current.ID
		restored.UpdatedAt = nextVersionTimestamp(current.UpdatedAt)
		if err := updateItemSnapshotTx(ctx, tx, restored, current.UpdatedAt, true); err != nil {
			return actionUndoResult{}, err
		}
		return actionUndoResult{
			TargetType: string(domain.ActionTargetTodayItem),
			TargetID:   current.ID,
			Version:    restored.UpdatedAt,
			Summary:    "已撤销事项变更",
		}, nil
	case domain.ActionDocsCreateDocument:
		current, found, err := loadActionDocTx(ctx, tx, undo.TargetID)
		if err != nil {
			return actionUndoResult{}, err
		}
		if !found || current.DeletedAt != nil || current.UpdatedAt != undo.Version {
			return actionUndoResult{}, &actionVersionConflictError{
				Message: "文档已变化，无法撤销",
			}
		}
		next := nextVersionTimestamp(current.UpdatedAt)
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE doc_nodes SET deleted_at = ?, updated_at = ?
			 WHERE id = ? AND deleted_at IS NULL AND updated_at = ?`,
			next,
			next,
			current.ID,
			current.UpdatedAt,
		); err != nil {
			return actionUndoResult{}, fmt.Errorf("undo create document: %w", err)
		}
		return actionUndoResult{
			TargetType: string(domain.ActionTargetDocNode),
			TargetID:   current.ID,
			Version:    next,
			Summary:    "已撤销创建文档",
		}, nil
	case domain.ActionDocsAppendContent:
		if undo.BeforeDoc == nil || undo.AfterContent == nil {
			return actionUndoResult{}, core.ErrActionNotUndoable
		}
		current, found, err := loadActionDocTx(ctx, tx, undo.TargetID)
		if err != nil {
			return actionUndoResult{}, err
		}
		if !found || current.DeletedAt != nil ||
			current.UpdatedAt != undo.Version ||
			current.Content != *undo.AfterContent {
			return actionUndoResult{}, &actionVersionConflictError{
				Message: "文档已变化，无法撤销",
			}
		}
		next := nextVersionTimestamp(current.UpdatedAt)
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE doc_nodes SET content = ?, updated_at = ?
			 WHERE id = ? AND updated_at = ? AND deleted_at IS NULL`,
			undo.BeforeDoc.Content,
			next,
			current.ID,
			current.UpdatedAt,
		); err != nil {
			return actionUndoResult{}, fmt.Errorf("undo append document: %w", err)
		}
		return actionUndoResult{
			TargetType: string(domain.ActionTargetDocNode),
			TargetID:   current.ID,
			Version:    next,
			Summary:    "已撤销文档追加",
		}, nil
	default:
		return actionUndoResult{}, core.ErrActionNotUndoable
	}
}

func loadCurrentActionItem(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
) (actionItemSnapshot, error) {
	if action.TargetID == nil || *action.TargetID == "" {
		return actionItemSnapshot{}, &actionDomainError{Message: "动作缺少目标事项"}
	}
	current, found, err := loadActionItemTx(ctx, tx, *action.TargetID)
	if err != nil {
		return actionItemSnapshot{}, err
	}
	if !found {
		return actionItemSnapshot{}, &actionVersionConflictError{Message: "事项不存在，请重新预览"}
	}
	if action.ExpectedVersion == nil || current.UpdatedAt != *action.ExpectedVersion {
		return actionItemSnapshot{}, &actionVersionConflictError{Message: "事项已变化，请重新预览"}
	}
	needsDeleted := action.Kind == domain.ActionTodayRestoreItem
	if needsDeleted {
		if current.DeletedAt == nil {
			return actionItemSnapshot{}, &actionVersionConflictError{Message: "事项当前不在删除状态"}
		}
	} else if current.DeletedAt != nil {
		return actionItemSnapshot{}, &actionVersionConflictError{Message: "事项已被删除"}
	}
	return current, nil
}

func loadCurrentActionDoc(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
) (actionDocSnapshot, error) {
	if action.TargetID == nil || *action.TargetID == "" {
		return actionDocSnapshot{}, &actionDomainError{Message: "动作缺少目标文档"}
	}
	current, found, err := loadActionDocTx(ctx, tx, *action.TargetID)
	if err != nil {
		return actionDocSnapshot{}, err
	}
	if !found || current.DeletedAt != nil {
		return actionDocSnapshot{}, &actionVersionConflictError{Message: "文档不存在，请重新预览"}
	}
	if action.ExpectedVersion == nil || current.UpdatedAt != *action.ExpectedVersion {
		return actionDocSnapshot{}, &actionVersionConflictError{Message: "文档已变化，请重新预览"}
	}
	return current, nil
}

func updateItemSnapshotTx(
	ctx context.Context,
	tx *sql.Tx,
	item actionItemSnapshot,
	expectedVersion string,
	includeDeleted bool,
) error {
	query := `UPDATE items
		SET title = ?, description = ?, status = ?, category_id = ?,
		    start_at = ?, end_at = ?, completed_at = ?, updated_at = ?,
		    deleted_at = ?
		WHERE id = ? AND updated_at = ?`
	if !includeDeleted {
		query += ` AND deleted_at IS NULL`
	}
	result, err := tx.ExecContext(
		ctx,
		query,
		item.Title,
		nullableValue(item.Description),
		item.Status,
		nullableValue(item.CategoryID),
		nullableTimestamp(item.StartAt),
		nullableTimestamp(item.EndAt),
		nullableValue(item.CompletedAt),
		item.UpdatedAt,
		nullableValue(item.DeletedAt),
		item.ID,
		expectedVersion,
	)
	if err != nil {
		return fmt.Errorf("update item for action: %w", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if affected != 1 {
		return &actionVersionConflictError{Message: "事项已变化，请重新预览"}
	}
	return nil
}

func loadActionItemTx(
	ctx context.Context,
	tx *sql.Tx,
	id string,
) (actionItemSnapshot, bool, error) {
	var snapshot actionItemSnapshot
	var description, categoryID, startAt, endAt, completedAt, deletedAt sql.NullString
	err := tx.QueryRowContext(
		ctx,
		`SELECT id, kind, title, description, status, category_id, start_at,
		        end_at, completed_at, created_at, updated_at, deleted_at
		 FROM items WHERE id = ?`,
		id,
	).Scan(
		&snapshot.ID,
		&snapshot.Kind,
		&snapshot.Title,
		&description,
		&snapshot.Status,
		&categoryID,
		&startAt,
		&endAt,
		&completedAt,
		&snapshot.CreatedAt,
		&snapshot.UpdatedAt,
		&deletedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return actionItemSnapshot{}, false, nil
	}
	if err != nil {
		return actionItemSnapshot{}, false, fmt.Errorf("load action item: %w", err)
	}
	snapshot.Description = stringPointer(description)
	snapshot.CategoryID = stringPointer(categoryID)
	snapshot.StartAt = stringPointer(startAt)
	snapshot.EndAt = stringPointer(endAt)
	snapshot.CompletedAt = stringPointer(completedAt)
	snapshot.DeletedAt = stringPointer(deletedAt)
	return snapshot, true, nil
}

func todayItemFromActionSnapshot(snapshot actionItemSnapshot) today.Item {
	return today.Item{
		ID:          snapshot.ID,
		Kind:        today.ItemKind(snapshot.Kind),
		Title:       snapshot.Title,
		Description: snapshot.Description,
		Status:      today.ItemStatus(snapshot.Status),
		CategoryID:  snapshot.CategoryID,
		StartAt:     snapshot.StartAt,
		EndAt:       snapshot.EndAt,
		CompletedAt: snapshot.CompletedAt,
		CreatedAt:   snapshot.CreatedAt,
		UpdatedAt:   snapshot.UpdatedAt,
	}
}

func loadActionDocTx(
	ctx context.Context,
	tx *sql.Tx,
	id string,
) (actionDocSnapshot, bool, error) {
	var snapshot actionDocSnapshot
	var parentID, deletedAt sql.NullString
	err := tx.QueryRowContext(
		ctx,
		`SELECT id, parent_id, kind, title, content, sort_order, created_at,
		        updated_at, deleted_at
		 FROM doc_nodes WHERE id = ?`,
		id,
	).Scan(
		&snapshot.ID,
		&parentID,
		&snapshot.Kind,
		&snapshot.Title,
		&snapshot.Content,
		&snapshot.SortOrder,
		&snapshot.CreatedAt,
		&snapshot.UpdatedAt,
		&deletedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return actionDocSnapshot{}, false, nil
	}
	if err != nil {
		return actionDocSnapshot{}, false, fmt.Errorf("load action document: %w", err)
	}
	snapshot.ParentID = stringPointer(parentID)
	snapshot.DeletedAt = stringPointer(deletedAt)
	return snapshot, true, nil
}

func normalizeActionCategoryTx(
	ctx context.Context,
	tx *sql.Tx,
	input *domain.ActionInput,
) error {
	if input.CategoryID == nil {
		return nil
	}
	categoryID := strings.TrimSpace(*input.CategoryID)
	if categoryID == "" {
		return fmt.Errorf("%w: categoryId must not be empty", core.ErrActionInvalid)
	}
	if err := actionCategoryExistsTx(ctx, tx, categoryID); err != nil {
		return err
	}
	input.CategoryID = &categoryID
	return nil
}

func actionCategoryExistsTx(
	ctx context.Context,
	tx *sql.Tx,
	categoryID string,
) error {
	var exists int
	err := tx.QueryRowContext(
		ctx,
		`SELECT 1 FROM categories WHERE id = ?`,
		categoryID,
	).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: category does not exist", core.ErrActionInvalid)
	}
	if err != nil {
		return fmt.Errorf("check action category: %w", err)
	}
	return nil
}

func actionCategoryLabelTx(
	ctx context.Context,
	tx *sql.Tx,
	categoryID string,
) (string, error) {
	if categoryID == "" {
		return "未分类", nil
	}
	var name string
	err := tx.QueryRowContext(
		ctx,
		`SELECT name FROM categories WHERE id = ?`,
		categoryID,
	).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return categoryID, nil
	}
	if err != nil {
		return "", fmt.Errorf("load action category: %w", err)
	}
	return name, nil
}

func normalizeActionSchedule(
	startInput *string,
	endInput *string,
) (*string, *string, error) {
	startAt, message := today.NormalizeOptionalTimestamp(startInput)
	if startInput == nil {
		startAt = nil
	} else if message != "" {
		return nil, nil, fmt.Errorf("%w: startAt %s", core.ErrActionInvalid, message)
	}
	endAt, message := today.NormalizeOptionalTimestamp(endInput)
	if endInput == nil {
		endAt = nil
	} else if message != "" {
		return nil, nil, fmt.Errorf("%w: endAt %s", core.ErrActionInvalid, message)
	}
	startAt = normalizedOptionalPointer(startAt)
	endAt = normalizedOptionalPointer(endAt)
	if problem := today.TimeRangeProblem(startAt, endAt); problem != "" {
		return nil, nil, fmt.Errorf("%w: %s", core.ErrActionInvalid, problem)
	}
	return startAt, endAt, nil
}

func normalizedOptionalPointer(value *string) *string {
	if value == nil || strings.TrimSpace(*value) == "" {
		return nil
	}
	normalized := strings.TrimSpace(*value)
	return &normalized
}

func stringPointerValue(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func cloneStringPointer(value *string) *string {
	if value == nil {
		return nil
	}
	cloned := *value
	return &cloned
}

func sameOptionalValue(left, right *string) bool {
	return strings.TrimSpace(stringPointerValue(left)) ==
		strings.TrimSpace(stringPointerValue(right))
}

func displayOptionalTime(value *string) string {
	trimmed := strings.TrimSpace(stringPointerValue(value))
	if trimmed == "" {
		return "未安排"
	}
	return trimmed
}

func itemSchedule(startAt, endAt *string) string {
	start := displayOptionalTime(startAt)
	end := displayOptionalTime(endAt)
	if start == "未安排" {
		return start
	}
	if end == "未安排" {
		return start
	}
	return start + " → " + end
}

func itemKindLabel(kind string) string {
	if kind == string(today.ItemKindEvent) {
		return "日程"
	}
	return "任务"
}

func itemStatusLabel(status today.ItemStatus) string {
	switch status {
	case today.ItemStatusDone:
		return "已完成"
	case today.ItemStatusPlanned:
		return "已安排"
	case today.ItemStatusUnplanned:
		return "未安排"
	default:
		return string(status)
	}
}

func appendContentDiff(before, after string) []domain.ActionDiffLine {
	beforeLines := splitContentLines(before)
	afterLines := splitContentLines(after)
	prefix := 0
	for prefix < len(beforeLines) &&
		prefix < len(afterLines) &&
		beforeLines[prefix] == afterLines[prefix] {
		prefix++
	}
	lines := make([]domain.ActionDiffLine, 0, len(afterLines)-prefix+len(beforeLines)-prefix)
	for _, line := range beforeLines[prefix:] {
		text := strings.TrimSuffix(line, "\n")
		if strings.TrimSpace(text) == "" {
			continue
		}
		lines = append(lines, domain.ActionDiffLine{
			Kind: "removed",
			Text: text,
		})
	}
	for _, line := range afterLines[prefix:] {
		text := strings.TrimSuffix(line, "\n")
		if strings.TrimSpace(text) == "" {
			continue
		}
		lines = append(lines, domain.ActionDiffLine{
			Kind: "added",
			Text: text,
		})
	}
	return lines
}

func splitContentLines(content string) []string {
	if content == "" {
		return []string{}
	}
	lines := make([]string, 0, strings.Count(content, "\n")+1)
	for len(content) > 0 {
		index := strings.IndexByte(content, '\n')
		if index < 0 {
			lines = append(lines, content)
			break
		}
		lines = append(lines, content[:index+1])
		content = content[index+1:]
	}
	return lines
}

func validateExpectedVersion(expected, current string) error {
	expected = strings.TrimSpace(expected)
	if expected != "" && expected != current {
		return core.ErrActionVersionConflict
	}
	return nil
}

func nextVersionTimestamp(previous string) string {
	now := time.Now().UTC()
	if parsed, err := time.Parse(time.RFC3339Nano, previous); err == nil {
		if !now.After(parsed) {
			now = parsed.Add(time.Millisecond)
		}
	}
	candidate := today.FormatTimestamp(now)
	if previous != "" &&
		len(previous) == len("2006-01-02T15:04:05.000Z") &&
		candidate <= previous {
		if parsed, err := time.Parse(time.RFC3339Nano, previous); err == nil {
			candidate = today.FormatTimestamp(parsed.Add(time.Millisecond))
		}
	}
	return candidate
}

func encodeUndoPayload(payload actionUndoPayload) (json.RawMessage, error) {
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("encode action undo payload: %w", err)
	}
	return encoded, nil
}

func actionErrorJSON(code, message string) json.RawMessage {
	encoded, _ := json.Marshal(map[string]string{
		"code":    code,
		"message": message,
	})
	return encoded
}

func updateActionTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
) error {
	_, err := tx.ExecContext(
		ctx,
		`UPDATE agent_actions
		 SET task_id = ?, target_type = ?, target_id = ?, expected_version = ?,
		     status = ?, result_json = ?, undo_json = ?, undo_result_json = ?,
		     error_json = ?, decided_at = ?, executed_at = ?, undone_at = ?,
		     updated_at = ?
		 WHERE id = ?`,
		nullableStringPointer(action.TaskID),
		nullableActionTargetType(action.TargetType),
		nullableStringPointer(action.TargetID),
		nullableStringPointer(action.ExpectedVersion),
		string(action.Status),
		nullableRawJSON(action.Result),
		nullableRawJSON(action.Undo),
		nullableRawJSON(action.UndoResult),
		nullableRawJSON(action.Error),
		nullableStringPointer(action.DecidedAt),
		nullableStringPointer(action.ExecutedAt),
		nullableStringPointer(action.UndoneAt),
		action.UpdatedAt,
		action.ID,
	)
	if err != nil {
		return fmt.Errorf("update agent action: %w", err)
	}
	return nil
}

func recordActionTaskChangeTx(
	ctx context.Context,
	tx *sql.Tx,
	action domain.Action,
	eventType string,
	extra map[string]any,
	now string,
) error {
	if action.TaskID == nil || *action.TaskID == "" {
		return nil
	}
	payload := actionEventPayload(action)
	for key, value := range extra {
		payload[key] = value
	}
	if err := appendTaskEventTx(
		ctx,
		tx,
		*action.TaskID,
		action.SessionID,
		stringPointerValue(action.RunID),
		action.ID,
		eventType,
		payload,
		now,
	); err != nil {
		return err
	}
	return recomputeTaskAfterActionTx(ctx, tx, *action.TaskID, now)
}

func recomputeTaskAfterActionTx(
	ctx context.Context,
	tx *sql.Tx,
	taskID string,
	now string,
) error {
	if _, err := recomputeTaskStatusTx(ctx, tx, taskID, false, now); err != nil {
		return err
	}
	if _, err := tx.ExecContext(
		ctx,
		`UPDATE agent_tasks
		 SET updated_at = CASE
		   WHEN updated_at IS NULL OR updated_at < ? THEN ?
		   ELSE updated_at
		 END
		 WHERE id = ?`,
		now,
		now,
		taskID,
	); err != nil {
		return fmt.Errorf("touch task after action: %w", err)
	}
	return nil
}

func actionEventPayload(action domain.Action) map[string]any {
	return map[string]any{
		"actionId":   action.ID,
		"kind":       action.Kind,
		"status":     action.Status,
		"riskLevel":  action.RiskLevel,
		"targetType": stringPointerValueNullable(action.TargetType),
		"targetId":   stringPointerValue(action.TargetID),
		"expected":   stringPointerValue(action.ExpectedVersion),
		"summary":    actionPreviewTitle(action.Preview),
	}
}

func actionPreviewTitle(raw json.RawMessage) string {
	var preview domain.ActionPreview
	if json.Unmarshal(raw, &preview) == nil {
		return preview.Title
	}
	return ""
}

func stringPointerValueNullable(value *domain.ActionTargetType) string {
	if value == nil {
		return ""
	}
	return string(*value)
}

func nullableActionTargetType(value *domain.ActionTargetType) any {
	if value == nil || *value == "" {
		return nil
	}
	return string(*value)
}

func getActionRecordTx(
	ctx context.Context,
	queryer interface {
		QueryRowContext(context.Context, string, ...any) *sql.Row
	},
	actionID string,
) (domain.Action, error) {
	row := queryer.QueryRowContext(ctx, selectAgentAction+` WHERE id = ?`, actionID)
	action, err := scanAction(row)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.Action{}, core.ErrActionNotFound
	}
	if err != nil {
		return domain.Action{}, err
	}
	return action, nil
}

func getActionByIdempotencyKeyTx(
	ctx context.Context,
	queryer interface {
		QueryRowContext(context.Context, string, ...any) *sql.Row
	},
	key string,
) (domain.Action, error) {
	row := queryer.QueryRowContext(
		ctx,
		selectAgentAction+` WHERE idempotency_key = ?`,
		key,
	)
	action, err := scanAction(row)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.Action{}, core.ErrActionNotFound
	}
	if err != nil {
		return domain.Action{}, err
	}
	return action, nil
}

func scanAction(scanner rowScanner) (domain.Action, error) {
	var (
		action      domain.Action
		taskID      sql.NullString
		runID       sql.NullString
		toolID      sql.NullString
		kind        string
		targetType  sql.NullString
		targetID    sql.NullString
		expected    sql.NullString
		inputJSON   string
		previewJSON string
		riskLevel   string
		status      string
		resultJSON  sql.NullString
		undoJSON    sql.NullString
		undoResult  sql.NullString
		errorJSON   sql.NullString
		decidedAt   sql.NullString
		executedAt  sql.NullString
		undoneAt    sql.NullString
	)
	if err := scanner.Scan(
		&action.ID,
		&taskID,
		&action.SessionID,
		&runID,
		&toolID,
		&kind,
		&targetType,
		&targetID,
		&expected,
		&inputJSON,
		&previewJSON,
		&riskLevel,
		&status,
		&action.IdempotencyKey,
		&resultJSON,
		&undoJSON,
		&undoResult,
		&errorJSON,
		&decidedAt,
		&executedAt,
		&undoneAt,
		&action.CreatedAt,
		&action.UpdatedAt,
	); err != nil {
		return domain.Action{}, err
	}
	action.TaskID = stringPointer(taskID)
	action.RunID = stringPointer(runID)
	action.ToolInvocationID = stringPointer(toolID)
	action.Kind = domain.ActionKind(kind)
	if targetType.Valid {
		value := domain.ActionTargetType(targetType.String)
		action.TargetType = &value
	}
	action.TargetID = stringPointer(targetID)
	action.ExpectedVersion = stringPointer(expected)
	action.Input = json.RawMessage(inputJSON)
	action.Preview = json.RawMessage(previewJSON)
	action.RiskLevel = domain.ActionRiskLevel(riskLevel)
	action.Status = domain.ActionStatus(status)
	action.Result = nullableRawMessage(resultJSON)
	action.Undo = nullableRawMessage(undoJSON)
	action.UndoResult = nullableRawMessage(undoResult)
	action.Error = nullableRawMessage(errorJSON)
	action.DecidedAt = stringPointer(decidedAt)
	action.ExecutedAt = stringPointer(executedAt)
	action.UndoneAt = stringPointer(undoneAt)
	if !domain.ValidActionKind(action.Kind) ||
		!domain.ValidActionStatus(action.Status) {
		return domain.Action{}, fmt.Errorf(
			"validate stored action: invalid kind or status",
		)
	}
	return action, nil
}

func nullableRawMessage(value sql.NullString) json.RawMessage {
	if !value.Valid || value.String == "" {
		return nil
	}
	return json.RawMessage(value.String)
}

func validActionIdentifier(value string) bool {
	trimmed := strings.TrimSpace(value)
	return trimmed != "" && utf8.RuneCountInString(trimmed) <= 200
}
