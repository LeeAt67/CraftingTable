CREATE TABLE agent_memories (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (
    kind IN ('preference', 'fact', 'profile', 'behavior', 'experience')
  ),
  memory_key TEXT,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  source_run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(session_id, memory_key)
);

CREATE UNIQUE INDEX idx_agent_memories_unkeyed_hash
  ON agent_memories(session_id, content_hash)
  WHERE memory_key IS NULL;

CREATE INDEX idx_agent_memories_session_updated
  ON agent_memories(session_id, updated_at DESC);

CREATE INDEX idx_agent_memories_session_kind
  ON agent_memories(session_id, kind);
