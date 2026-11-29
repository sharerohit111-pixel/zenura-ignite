-- Disposable PostgreSQL proof for instrument-master replay identities.
-- This is deliberately test-only: no public schema, migration, hosted DB, or provider trust claim.
BEGIN;

CREATE SCHEMA instrument_master_replay_proof;

CREATE TABLE instrument_master_replay_proof.artifacts (
  artifact_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider_id text NOT NULL,
  ingestion_id text NOT NULL,
  publisher_id text NOT NULL,
  exchange_code text NOT NULL,
  segment_code text NOT NULL,
  artifact_kind text NOT NULL,
  publication_reference text NOT NULL,
  sha256_hex text NOT NULL CHECK (sha256_hex ~ '^[0-9a-f]{64}$'),
  first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (provider_id, ingestion_id),
  UNIQUE (provider_id, publisher_id, exchange_code, segment_code, artifact_kind, publication_reference)
);

CREATE TABLE instrument_master_replay_proof.attempts (
  attempt_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider_id text NOT NULL,
  ingestion_id text NOT NULL,
  publication_reference text NOT NULL,
  sha256_hex text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('ACCEPTED','IDEMPOTENT_REPLAY','CONFLICT_REJECTED')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION instrument_master_replay_proof.register_artifact(
  p_provider_id text,
  p_ingestion_id text,
  p_publisher_id text,
  p_exchange_code text,
  p_segment_code text,
  p_artifact_kind text,
  p_publication_reference text,
  p_sha256_hex text
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_artifact_id bigint;
  v_inserted boolean := false;
BEGIN
  INSERT INTO instrument_master_replay_proof.artifacts (
    provider_id, ingestion_id, publisher_id, exchange_code, segment_code,
    artifact_kind, publication_reference, sha256_hex
  ) VALUES (
    p_provider_id, p_ingestion_id, p_publisher_id, p_exchange_code, p_segment_code,
    p_artifact_kind, p_publication_reference, p_sha256_hex
  )
  ON CONFLICT (provider_id, ingestion_id) DO UPDATE
    SET last_seen_at = clock_timestamp()
    WHERE instrument_master_replay_proof.artifacts.publisher_id = EXCLUDED.publisher_id
      AND instrument_master_replay_proof.artifacts.exchange_code = EXCLUDED.exchange_code
      AND instrument_master_replay_proof.artifacts.segment_code = EXCLUDED.segment_code
      AND instrument_master_replay_proof.artifacts.artifact_kind = EXCLUDED.artifact_kind
      AND instrument_master_replay_proof.artifacts.publication_reference = EXCLUDED.publication_reference
      AND instrument_master_replay_proof.artifacts.sha256_hex = EXCLUDED.sha256_hex
  RETURNING artifact_id INTO v_artifact_id;

  IF v_artifact_id IS NULL THEN
    INSERT INTO instrument_master_replay_proof.attempts (
      provider_id, ingestion_id, publication_reference, sha256_hex, outcome, reason
    ) VALUES (
      p_provider_id, p_ingestion_id, p_publication_reference, p_sha256_hex,
      'CONFLICT_REJECTED', 'ingestion identity reused with different artifact metadata or digest'
    );
    RETURN 'CONFLICT_REJECTED';
  END IF;

  SELECT NOT EXISTS (
    SELECT 1 FROM instrument_master_replay_proof.attempts
    WHERE provider_id = p_provider_id AND ingestion_id = p_ingestion_id
  ) INTO v_inserted;

  INSERT INTO instrument_master_replay_proof.attempts (
    provider_id, ingestion_id, publication_reference, sha256_hex, outcome
  ) VALUES (
    p_provider_id, p_ingestion_id, p_publication_reference, p_sha256_hex,
    CASE WHEN v_inserted THEN 'ACCEPTED' ELSE 'IDEMPOTENT_REPLAY' END
  );

  RETURN CASE WHEN v_inserted THEN 'ACCEPTED' ELSE 'IDEMPOTENT_REPLAY' END;
EXCEPTION WHEN unique_violation THEN
  INSERT INTO instrument_master_replay_proof.attempts (
    provider_id, ingestion_id, publication_reference, sha256_hex, outcome, reason
  ) VALUES (
    p_provider_id, p_ingestion_id, p_publication_reference, p_sha256_hex,
    'CONFLICT_REJECTED', 'publisher publication identity already bound to another ingestion'
  );
  RETURN 'CONFLICT_REJECTED';
END
$fn$;

DO $proof$
DECLARE
  v_digest_a text := repeat('a',64);
  v_digest_b text := repeat('b',64);
  v_result text;
BEGIN
  v_result := instrument_master_replay_proof.register_artifact(
    'UPSTOX','ingest-001','UPSTOX','NSE','NSE_EQ','INSTRUMENT_MASTER','pub-2026-11-29',v_digest_a
  );
  IF v_result <> 'ACCEPTED' THEN RAISE EXCEPTION 'First artifact was not accepted: %',v_result; END IF;

  v_result := instrument_master_replay_proof.register_artifact(
    'UPSTOX','ingest-001','UPSTOX','NSE','NSE_EQ','INSTRUMENT_MASTER','pub-2026-11-29',v_digest_a
  );
  IF v_result <> 'IDEMPOTENT_REPLAY' THEN RAISE EXCEPTION 'Exact replay was not idempotent: %',v_result; END IF;

  v_result := instrument_master_replay_proof.register_artifact(
    'UPSTOX','ingest-001','UPSTOX','NSE','NSE_EQ','INSTRUMENT_MASTER','pub-2026-11-29',v_digest_b
  );
  IF v_result <> 'CONFLICT_REJECTED' THEN RAISE EXCEPTION 'Conflicting ingestion reuse was not rejected: %',v_result; END IF;

  v_result := instrument_master_replay_proof.register_artifact(
    'UPSTOX','ingest-002','UPSTOX','NSE','NSE_EQ','INSTRUMENT_MASTER','pub-2026-11-29',v_digest_a
  );
  IF v_result <> 'CONFLICT_REJECTED' THEN RAISE EXCEPTION 'Publication identity replay across ingestion IDs was not rejected: %',v_result; END IF;

  v_result := instrument_master_replay_proof.register_artifact(
    'UPSTOX','ingest-003','UPSTOX','BSE','BSE_EQ','INSTRUMENT_MASTER','pub-2026-11-29-bse',v_digest_b
  );
  IF v_result <> 'ACCEPTED' THEN RAISE EXCEPTION 'Independent publication was not accepted: %',v_result; END IF;

  IF (SELECT count(*) FROM instrument_master_replay_proof.artifacts) <> 2 THEN
    RAISE EXCEPTION 'Unexpected canonical artifact row count';
  END IF;
  IF (SELECT count(*) FROM instrument_master_replay_proof.attempts WHERE outcome='IDEMPOTENT_REPLAY') <> 1 THEN
    RAISE EXCEPTION 'Exact replay attempt was not recorded exactly once';
  END IF;
  IF (SELECT count(*) FROM instrument_master_replay_proof.attempts WHERE outcome='CONFLICT_REJECTED') <> 2 THEN
    RAISE EXCEPTION 'Conflicting attempts were not both recorded';
  END IF;
END
$proof$;

ROLLBACK;
