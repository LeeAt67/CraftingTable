package domain

import (
	"fmt"
	"strings"
)

type PlanStepStatus string

const (
	PlanStepPending    PlanStepStatus = "pending"
	PlanStepInProgress PlanStepStatus = "in_progress"
	PlanStepCompleted  PlanStepStatus = "completed"
	PlanStepFailed     PlanStepStatus = "failed"
	PlanStepSkipped    PlanStepStatus = "skipped"
)

type AgentPlanStep struct {
	ID     string         `json:"id"`
	Title  string         `json:"title"`
	Status PlanStepStatus `json:"status"`
}

type AgentPlanSnapshot struct {
	PlanID      string          `json:"planId"`
	Revision    int             `json:"revision"`
	Explanation string          `json:"explanation"`
	Steps       []AgentPlanStep `json:"steps"`
}

func (p AgentPlanSnapshot) Validate() error {
	if strings.TrimSpace(p.PlanID) == "" {
		return fmt.Errorf("planId must not be empty")
	}
	if p.Revision < 0 {
		return fmt.Errorf("plan revision must not be negative")
	}
	if len(p.Steps) < 1 || len(p.Steps) > 8 {
		return fmt.Errorf("plan must contain 1 to 8 steps")
	}
	seen := make(map[string]struct{}, len(p.Steps))
	for index, step := range p.Steps {
		if strings.TrimSpace(step.ID) == "" {
			return fmt.Errorf("plan step %d id must not be empty", index)
		}
		if strings.TrimSpace(step.Title) == "" {
			return fmt.Errorf("plan step %d title must not be empty", index)
		}
		if _, exists := seen[step.ID]; exists {
			return fmt.Errorf("plan step id %q must be unique", step.ID)
		}
		seen[step.ID] = struct{}{}
		if !validPlanStepStatus(step.Status) {
			return fmt.Errorf("plan step %d status is invalid", index)
		}
	}
	return nil
}

func validPlanStepStatus(status PlanStepStatus) bool {
	switch status {
	case PlanStepPending,
		PlanStepInProgress,
		PlanStepCompleted,
		PlanStepFailed,
		PlanStepSkipped:
		return true
	}
	return false
}
