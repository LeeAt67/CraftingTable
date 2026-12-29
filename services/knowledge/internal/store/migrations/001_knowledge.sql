CREATE TABLE knowledge_meta (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE knowledge_connectors (
  id text PRIMARY KEY,
  kind text NOT NULL,
  display_name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  status text NOT NULL,
  scan_cursor text NOT NULL DEFAULT '',
  last_scan_started_at timestamptz,
  last_scan_completed_at timestamptz,
  last_error_code text NOT NULL DEFAULT '',
  last_error_message text NOT NULL DEFAULT ''
);

CREATE TABLE knowledge_sources (
  id text PRIMARY KEY,
  connector_id text NOT NULL REFERENCES knowledge_connectors(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  source_kind text NOT NULL,
  title text NOT NULL,
  path_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  mime_type text NOT NULL,
  source_updated_at timestamptz NOT NULL,
  source_revision text NOT NULL,
  metadata_version text NOT NULL,
  desired_version text NOT NULL,
  indexed_revision text NOT NULL DEFAULT '',
  indexed_content_hash text NOT NULL DEFAULT '',
  indexed_version text NOT NULL DEFAULT '',
  indexed_at timestamptz,
  index_version text NOT NULL DEFAULT '',
  chunker_version text NOT NULL DEFAULT '',
  state text NOT NULL,
  embedding_state text NOT NULL,
  index_error_code text NOT NULL DEFAULT '',
  index_error_message text NOT NULL DEFAULT '',
  embedding_error_code text NOT NULL DEFAULT '',
  embedding_error_message text NOT NULL DEFAULT '',
  UNIQUE (connector_id, external_id)
);

CREATE INDEX knowledge_sources_state_idx
  ON knowledge_sources(connector_id, state);

CREATE TABLE knowledge_jobs (
  id text PRIMARY KEY,
  source_id text NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('index', 'embed')),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  target_version text NOT NULL,
  embedding_profile text NOT NULL DEFAULT '',
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  last_error_code text NOT NULL DEFAULT '',
  last_error_message text NOT NULL DEFAULT ''
);

CREATE UNIQUE INDEX knowledge_jobs_one_active
  ON knowledge_jobs(source_id, kind)
  WHERE status IN ('queued', 'running');

CREATE INDEX knowledge_jobs_claim_idx
  ON knowledge_jobs(status, available_at, created_at);

CREATE TABLE knowledge_chunks (
  id text PRIMARY KEY,
  source_id text NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  version text NOT NULL,
  ordinal integer NOT NULL,
  heading_path jsonb NOT NULL DEFAULT '[]'::jsonb,
  content text NOT NULL,
  start_offset integer NOT NULL,
  end_offset integer NOT NULL,
  content_hash text NOT NULL,
  embedding_input_hash text NOT NULL,
  search_tsv tsvector NOT NULL,
  UNIQUE (source_id, version, ordinal)
);

CREATE INDEX knowledge_chunks_search_tsv_gin
  ON knowledge_chunks USING gin(search_tsv);

CREATE INDEX knowledge_chunks_source_idx
  ON knowledge_chunks(source_id, ordinal);

CREATE INDEX knowledge_chunks_embedding_hash_idx
  ON knowledge_chunks(embedding_input_hash);

CREATE TABLE knowledge_embeddings (
  embedding_profile text NOT NULL,
  embedding_input_hash text NOT NULL,
  dimensions integer NOT NULL,
  embedding vector NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (embedding_profile, embedding_input_hash)
);

CREATE INDEX knowledge_embeddings_profile_idx
  ON knowledge_embeddings(embedding_profile, dimensions);
