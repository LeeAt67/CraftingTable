CREATE TABLE agent_actions (
  id TEXT PRIMARY KEY,
  task_id TEXT REFERENCES agent_tasks(id) ON DELETE SET NULL,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
  tool_invocation_id TEXT,
  kind TEXT NOT NULL,
  target_type TEXT CHECK (
    target_type IS NULL OR
    target_type IN ('today_item', 'doc_node', 'memory', 'none')
  ),
  target_id TEXT,
  expected_version TEXT,
  input_json TEXT NOT NULL,
  preview_json TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'medium', 'high')),
  status TEXT NOT NULL CHECK (
    status IN (
      'pending', 'executed', 'rejected', 'conflict', 'failed',
      'cancelled', 'undone', 'undo_failed'
    )
  ),
  idempotency_key TEXT NOT NULL UNIQUE,
  result_json TEXT,
  undo_json TEXT,
  undo_result_json TEXT,
  error_json TEXT,
  decided_at TEXT,
  executed_at TEXT,
  undone_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_agent_actions_task_created
  ON agent_actions(task_id, created_at DESC);
CREATE INDEX idx_agent_actions_session_created
  ON agent_actions(session_id, created_at DESC);
CREATE INDEX idx_agent_actions_status_updated
  ON agent_actions(status, updated_at DESC);
CREATE INDEX idx_agent_actions_target
  ON agent_actions(target_type, target_id);
