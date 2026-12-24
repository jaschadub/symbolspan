-- SpannerCG graph schema for YugabyteDB (YSQL). One database per repository.
-- Mirrors ../schema.spanner.sql: same tables, columns and keys. Differences:
--   * INTERLEAVE IN PARENT ... ON DELETE CASCADE is a cascading foreign key.
--     Databases are colocated by default, which gives the same locality.
--   * TOKENLIST columns and the search index are one weighted tsvector with a
--     GIN index.
--   * There is no property graph; queries.ts traverses edges directly.
-- Every statement must be idempotent (see create() in client.ts).
-- NONCONCURRENTLY: the tables are empty, so an online backfill is wasted time.

CREATE TABLE IF NOT EXISTS schema_versions (
  version int8 PRIMARY KEY,
  applied_at int8 NOT NULL,
  description text
);

CREATE TABLE IF NOT EXISTS files (
  path text PRIMARY KEY,
  content_hash text NOT NULL,
  scip_doc_hash text,
  extractor_version text,
  language text NOT NULL,
  size int8 NOT NULL,
  modified_at int8 NOT NULL,
  indexed_at int8 NOT NULL,
  node_count int8,
  errors text
);

CREATE TABLE IF NOT EXISTS file_contents (
  path text PRIMARY KEY REFERENCES files (path) ON DELETE CASCADE,
  content text,
  content_hash text NOT NULL
);

-- search_tsv: to_tsvector's own parser would read "a.b" as a host name and
-- "src/x.ts" as a path, so punctuation is folded to spaces first. left() keeps
-- a huge docstring under the 1 MB tsvector limit.
CREATE TABLE IF NOT EXISTS nodes (
  id text PRIMARY KEY,
  kind text NOT NULL,
  name text NOT NULL,
  name_lower text GENERATED ALWAYS AS (lower(name)) STORED,
  qualified_name text NOT NULL,
  file_path text NOT NULL,
  language text NOT NULL,
  start_line int8 NOT NULL,
  end_line int8 NOT NULL,
  start_column int8 NOT NULL,
  end_column int8 NOT NULL,
  docstring text,
  signature text,
  visibility text,
  is_exported bool,
  is_async bool,
  is_static bool,
  is_abstract bool,
  decorators text,
  type_parameters text,
  return_type text,
  file_seq int8 NOT NULL,
  updated_at int8 NOT NULL,
  search_tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, regexp_replace(name, '[^[:alnum:]]+', ' ', 'g')), 'A') ||
    setweight(to_tsvector('simple'::regconfig, regexp_replace(qualified_name, '[^[:alnum:]]+', ' ', 'g')), 'B') ||
    setweight(to_tsvector('simple'::regconfig, regexp_replace(left(coalesce(signature, ''), 20000), '[^[:alnum:]]+', ' ', 'g')), 'C') ||
    setweight(to_tsvector('simple'::regconfig, regexp_replace(left(coalesce(docstring, ''), 20000), '[^[:alnum:]]+', ' ', 'g')), 'D')
  ) STORED
);

CREATE TABLE IF NOT EXISTS edges (
  id text NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  target text NOT NULL,
  kind text NOT NULL,
  line_key int8 NOT NULL,
  col_key int8 NOT NULL,
  line int8,
  col int8,
  provenance text,
  metadata text,
  source_file_path text NOT NULL,
  PRIMARY KEY (id, target, kind, line_key, col_key)
);

CREATE TABLE IF NOT EXISTS unresolved_refs (
  ref_id text PRIMARY KEY,
  seq int8 NOT NULL,
  from_node_id text NOT NULL,
  reference_name text NOT NULL,
  reference_kind text NOT NULL,
  line int8 NOT NULL,
  col int8 NOT NULL,
  candidates text,
  file_path text NOT NULL,
  language text NOT NULL,
  status text NOT NULL,
  name_tail text NOT NULL,
  failed_tail text GENERATED ALWAYS AS (CASE WHEN status = 'failed' THEN name_tail END) STORED
);

CREATE TABLE IF NOT EXISTS name_segment_vocab (
  segment text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (segment, name)
);

CREATE TABLE IF NOT EXISTS project_metadata (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at int8 NOT NULL
);

CREATE INDEX NONCONCURRENTLY IF NOT EXISTS idx_nodes_name ON nodes (name ASC);
CREATE INDEX NONCONCURRENTLY IF NOT EXISTS idx_nodes_qualified_name ON nodes (qualified_name ASC);
CREATE INDEX NONCONCURRENTLY IF NOT EXISTS idx_nodes_file_line ON nodes (file_path ASC, start_line ASC);
CREATE INDEX NONCONCURRENTLY IF NOT EXISTS idx_nodes_lower_name ON nodes (name_lower ASC);
CREATE INDEX NONCONCURRENTLY IF NOT EXISTS idx_edges_target_kind ON edges (target ASC, kind ASC);
CREATE INDEX NONCONCURRENTLY IF NOT EXISTS idx_unresolved_file_path ON unresolved_refs (file_path ASC);
CREATE INDEX NONCONCURRENTLY IF NOT EXISTS nodes_search ON nodes USING ybgin (search_tsv);
