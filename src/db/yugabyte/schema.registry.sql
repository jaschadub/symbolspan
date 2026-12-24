-- SpannerCG registry schema for YugabyteDB (YSQL). One database per cluster.
-- Mirrors ../../registry/schema.registry.sql. Interleaving is a cascading
-- foreign key, STORING is INCLUDE, and the 90-day row deletion policy on
-- index_jobs is applied by the client (PRUNE_EXPIRED_JOBS_SQL in queries.ts).
-- Every statement must be idempotent (see create() in client.ts).

CREATE TABLE IF NOT EXISTS repos (
  repo_id text PRIMARY KEY,
  git_remote text,
  default_branch text,
  graph_database text NOT NULL,
  languages text[],
  head_sha text,
  extractor_version text,
  artifact_policy text NOT NULL DEFAULT 'optional',
  writer_epoch int8 NOT NULL,
  active_job_id text,
  updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS registry_files (
  repo_id text NOT NULL REFERENCES repos (repo_id) ON DELETE CASCADE,
  file_path text NOT NULL,
  fingerprint text NOT NULL,
  PRIMARY KEY (repo_id, file_path)
);

CREATE TABLE IF NOT EXISTS symbol_defs (
  repo_id text NOT NULL REFERENCES repos (repo_id) ON DELETE CASCADE,
  file_path text NOT NULL,
  symbol_hash bytea NOT NULL,
  symbol_norm text NOT NULL,
  symbol_full text NOT NULL,
  node_id text NOT NULL,
  kind text,
  PRIMARY KEY (repo_id, file_path, symbol_hash)
);

CREATE INDEX NONCONCURRENTLY IF NOT EXISTS defs_by_symbol ON symbol_defs (symbol_hash ASC)
  INCLUDE (symbol_norm, node_id, kind);

CREATE TABLE IF NOT EXISTS symbol_refs (
  repo_id text NOT NULL REFERENCES repos (repo_id) ON DELETE CASCADE,
  file_path text NOT NULL,
  symbol_hash bytea NOT NULL,
  edge_kind text NOT NULL,
  symbol_norm text NOT NULL,
  version_ref text,
  node_id text NOT NULL,
  occ_count int8 NOT NULL,
  first_line int8,
  PRIMARY KEY (repo_id, file_path, symbol_hash, edge_kind)
);

CREATE INDEX NONCONCURRENTLY IF NOT EXISTS refs_by_symbol ON symbol_refs (symbol_hash ASC)
  INCLUDE (symbol_norm, node_id, occ_count, first_line);

CREATE TABLE IF NOT EXISTS index_jobs (
  repo_id text NOT NULL REFERENCES repos (repo_id) ON DELETE CASCADE,
  job_id text NOT NULL,
  epoch int8 NOT NULL,
  kind text NOT NULL,
  target_sha text NOT NULL,
  corpus_hash text,
  state text NOT NULL,
  stage_detail text,
  artifact_uri text,
  error_stage text,
  error_message text,
  log_uri text,
  worker text,
  heartbeat_at timestamptz,
  created_at timestamptz NOT NULL,
  finished_at timestamptz,
  PRIMARY KEY (repo_id, job_id)
);

CREATE TABLE IF NOT EXISTS job_planned_files (
  repo_id text NOT NULL,
  job_id text NOT NULL,
  seq int8 NOT NULL,
  file_path text NOT NULL,
  PRIMARY KEY (repo_id, job_id, seq),
  FOREIGN KEY (repo_id, job_id) REFERENCES index_jobs (repo_id, job_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS job_events (
  repo_id text NOT NULL,
  job_id text NOT NULL,
  seq int8 NOT NULL,
  at_time timestamptz NOT NULL,
  from_state text,
  to_state text NOT NULL,
  detail text,
  PRIMARY KEY (repo_id, job_id, seq),
  FOREIGN KEY (repo_id, job_id) REFERENCES index_jobs (repo_id, job_id) ON DELETE CASCADE
);
