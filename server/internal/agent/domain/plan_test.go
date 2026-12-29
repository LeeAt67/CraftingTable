package domain

import "testing"

func TestAgentPlanSnapshotValidate(t *testing.T) {
	valid := AgentPlanSnapshot{
		PlanID:      "plan-1",
		Revision:    1,
		Explanation: "按顺序执行",
		Steps: []AgentPlanStep{
			{ID: "step-1", Title: "确认", Status: PlanStepInProgress},
			{ID: "step-2", Title: "整理", Status: PlanStepPending},
		},
	}
	if err := valid.Validate(); err != nil {
		t.Fatalf("valid plan rejected: %v", err)
	}

	tests := map[string]AgentPlanSnapshot{
		"missing plan id": {
			Revision: 1,
			Steps: []AgentPlanStep{
				{ID: "step-1", Title: "确认", Status: PlanStepPending},
			},
		},
		"negative revision": {
			PlanID:   "plan-1",
			Revision: -1,
			Steps: []AgentPlanStep{
				{ID: "step-1", Title: "确认", Status: PlanStepPending},
			},
		},
		"empty steps": {
			PlanID:   "plan-1",
			Revision: 1,
		},
		"too many steps": {
			PlanID:   "plan-1",
			Revision: 1,
			Steps: []AgentPlanStep{
				{ID: "1", Title: "1", Status: PlanStepPending},
				{ID: "2", Title: "2", Status: PlanStepPending},
				{ID: "3", Title: "3", Status: PlanStepPending},
				{ID: "4", Title: "4", Status: PlanStepPending},
				{ID: "5", Title: "5", Status: PlanStepPending},
				{ID: "6", Title: "6", Status: PlanStepPending},
				{ID: "7", Title: "7", Status: PlanStepPending},
				{ID: "8", Title: "8", Status: PlanStepPending},
				{ID: "9", Title: "9", Status: PlanStepPending},
			},
		},
		"duplicate step id": {
			PlanID:   "plan-1",
			Revision: 1,
			Steps: []AgentPlanStep{
				{ID: "step-1", Title: "确认", Status: PlanStepPending},
				{ID: "step-1", Title: "整理", Status: PlanStepPending},
			},
		},
		"invalid status": {
			PlanID:   "plan-1",
			Revision: 1,
			Steps: []AgentPlanStep{
				{ID: "step-1", Title: "确认", Status: "unknown"},
			},
		},
	}
	for name, plan := range tests {
		t.Run(name, func(t *testing.T) {
			if err := plan.Validate(); err == nil {
				t.Fatal("invalid plan was accepted")
			}
		})
	}
}
