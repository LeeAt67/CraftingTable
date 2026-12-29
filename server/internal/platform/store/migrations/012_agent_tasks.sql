CREATE TABLE agent_tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN (
      'open', 'in_progress', 'waiting_for_approval', 'completed',
      'cancelled', 'archived'
    )
  ),
  source_type TEXT NOT NULL CHECK (
    source_type IN ('today_item', 'doc', 'manual')
  ),
  source_id TEXT,
  source_version TEXT,
  source_label TEXT,
  source_excerpt TEXT,
  source_snapshot_json TEXT,
  primary_session_id TEXT REFERENCES agent_sessions(id) ON DELETE SET NULL,
  plan_json TEXT,
  plan_revision INTEGER NOT NULL DEFAULT 0,
  progress_summary TEXT NOT NULL DEFAULT '',
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  archived_at TEXT,
  CHECK (
    (source_type = 'manual' AND source_id IS NULL)
    OR (source_type <> 'manual' AND source_id IS NOT NULL)
  )
);

CREATE TABLE agent_task_events (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES agent_sessions(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
  action_id TEXT,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

ALTER TABLE agent_sessions
  ADD COLUMN task_id TEXT REFERENCES agent_tasks(id) ON DELETE SET NULL;
ALTER TABLE agent_runs
  ADD COLUMN task_id TEXT REFERENCES agent_tasks(id) ON DELETE SET NULL;

CREATE INDEX idx_agent_tasks_status_updated
  ON agent_tasks(status, updated_at DESC);
CREATE INDEX idx_agent_sessions_task_updated
  ON agent_sessions(task_id, updated_at DESC);
CREATE INDEX idx_agent_runs_task_status
  ON agent_runs(task_id, status);
CREATE INDEX idx_agent_task_events_task_created
  ON agent_task_events(task_id, created_at, id);
