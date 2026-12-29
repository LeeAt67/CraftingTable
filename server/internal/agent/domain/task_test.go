package domain

import "testing"

func TestTaskValidate(t *testing.T) {
	valid := Task{
		ID:     "task-1",
		Title:  "准备评审",
		Goal:   "整理评审材料",
		Status: TaskOpen,
		Source: TaskSource{Type: TaskSourceManual},
		Plan: &AgentPlanSnapshot{
			PlanID:   "plan-1",
			Revision: 1,
			Steps: []AgentPlanStep{
				{ID: "step-1", Title: "确认范围", Status: PlanStepPending},
			},
		},
	}
	if err := valid.Validate(); err != nil {
		t.Fatalf("valid task rejected: %v", err)
	}

	if _, ok := ParseTaskStatus("waiting_for_approval"); !ok {
		t.Fatal("waiting_for_approval should be a valid status")
	}
	if _, ok := ParseTaskStatus("executing"); ok {
		t.Fatal("unknown status should be rejected")
	}

	sourceID := "item-1"
	nonManual := valid
	nonManual.Source = TaskSource{Type: TaskSourceTodayItem, ID: &sourceID}
	if err := nonManual.Validate(); err != nil {
		t.Fatalf("non-manual source rejected: %v", err)
	}

	tests := map[string]Task{
		"empty title": {
			Title:  " ",
			Goal:   "goal",
			Status: TaskOpen,
			Source: TaskSource{Type: TaskSourceManual},
		},
		"empty goal": {
			Title:  "title",
			Goal:   " ",
			Status: TaskOpen,
			Source: TaskSource{Type: TaskSourceManual},
		},
		"invalid status": {
			Title:  "title",
			Goal:   "goal",
			Status: "running",
			Source: TaskSource{Type: TaskSourceManual},
		},
		"invalid source type": {
			Title:  "title",
			Goal:   "goal",
			Status: TaskOpen,
			Source: TaskSource{Type: "email"},
		},
		"manual with source id": {
			Title:  "title",
			Goal:   "goal",
			Status: TaskOpen,
			Source: TaskSource{Type: TaskSourceManual, ID: &sourceID},
		},
		"doc without source id": {
			Title:  "title",
			Goal:   "goal",
			Status: TaskOpen,
			Source: TaskSource{Type: TaskSourceDoc},
		},
		"negative plan revision": {
			Title:        "title",
			Goal:         "goal",
			Status:       TaskOpen,
			Source:       TaskSource{Type: TaskSourceManual},
			PlanRevision: -1,
		},
	}
	for name, task := range tests {
		t.Run(name, func(t *testing.T) {
			if err := task.Validate(); err == nil {
				t.Fatal("invalid task was accepted")
			}
		})
	}
}
