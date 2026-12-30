package domain

import "testing"

func TestActionWhitelistAndRiskMapping(t *testing.T) {
	kinds := []ActionKind{
		ActionTodayCreateItem,
		ActionTodayUpdateItem,
		ActionTodayCompleteItem,
		ActionTodayUncompleteItem,
		ActionTodayDeleteItem,
		ActionTodayRestoreItem,
		ActionDocsCreateDocument,
		ActionDocsAppendContent,
	}
	for _, kind := range kinds {
		if !ValidActionKind(kind) {
			t.Fatalf("kind %q should be allowed", kind)
		}
		if _, ok := ActionRiskForKind(kind); !ok {
			t.Fatalf("kind %q should have a risk level", kind)
		}
	}
	if ValidActionKind("memory.create") {
		t.Fatal("memory.create belongs to AG-32, not the AG-31 whitelist")
	}
	risk, _ := ActionRiskForKind(ActionTodayDeleteItem)
	if risk != ActionRiskHigh {
		t.Fatalf("delete risk = %q, want high", risk)
	}
}

func TestActionStatusAndInputValidation(t *testing.T) {
	for _, status := range []ActionStatus{
		ActionPending,
		ActionExecuted,
		ActionRejected,
		ActionConflict,
		ActionFailed,
		ActionCancelled,
		ActionUndone,
		ActionUndoFailed,
	} {
		if !ValidActionStatus(status) {
			t.Fatalf("status %q should be allowed", status)
		}
	}
	if ValidActionStatus("executing") {
		t.Fatal("executing must not be a persisted status")
	}
	if err := (ActionInput{
		ActionKind: ActionTodayDeleteItem,
		Reason:     "",
	}).Validate(); err == nil {
		t.Fatal("empty reason should fail validation")
	}
	if err := (ActionInput{
		ActionKind: ActionTodayDeleteItem,
		Reason:     "删除已完成的任务",
	}).Validate(); err != nil {
		t.Fatalf("valid action input failed: %v", err)
	}
}
