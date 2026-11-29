#!/usr/bin/env bash
set -euo pipefail

# Runs only in the disposable PostgreSQL service used by paper-trading CI.
# The test schema is created here and always dropped by the EXIT trap.
schema="instrument_master_replay_race"
cleanup() {
  psql -v ON_ERROR_STOP=1 -c "DROP SCHEMA IF EXISTS ${schema} CASCADE" >/dev/null
}
trap cleanup EXIT

psql -v ON_ERROR_STOP=1 <<'SQL'
DROP SCHEMA IF EXISTS instrument_master_replay_race CASCADE;
CREATE SCHEMA instrument_master_replay_race;
CREATE TABLE instrument_master_replay_race.artifacts (
  provider_id text NOT NULL,
  ingestion_id text NOT NULL,
  publication_reference text NOT NULL,
  sha256_hex text NOT NULL,
  PRIMARY KEY(provider_id, ingestion_id),
  UNIQUE(provider_id, publication_reference)
);
CREATE TABLE instrument_master_replay_race.attempts (
  attempt_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider_id text NOT NULL,
  ingestion_id text NOT NULL,
  outcome text NOT NULL
);
CREATE FUNCTION instrument_master_replay_race.register(p_provider text,p_ingestion text,p_publication text,p_digest text)
RETURNS text LANGUAGE plpgsql SET search_path=''
AS $fn$
DECLARE
  v_digest text;
  v_new boolean;
BEGIN
  INSERT INTO instrument_master_replay_race.artifacts(provider_id,ingestion_id,publication_reference,sha256_hex)
  VALUES(p_provider,p_ingestion,p_publication,p_digest)
  ON CONFLICT(provider_id,ingestion_id) DO UPDATE
    SET sha256_hex=EXCLUDED.sha256_hex
    WHERE instrument_master_replay_race.artifacts.publication_reference=EXCLUDED.publication_reference
      AND instrument_master_replay_race.artifacts.sha256_hex=EXCLUDED.sha256_hex
  RETURNING sha256_hex INTO v_digest;

  IF v_digest IS NULL THEN
    INSERT INTO instrument_master_replay_race.attempts(provider_id,ingestion_id,outcome)
    VALUES(p_provider,p_ingestion,'CONFLICT_REJECTED');
    RETURN 'CONFLICT_REJECTED';
  END IF;

  SELECT NOT EXISTS (
    SELECT 1 FROM instrument_master_replay_race.attempts
    WHERE provider_id=p_provider AND ingestion_id=p_ingestion
  ) INTO v_new;

  INSERT INTO instrument_master_replay_race.attempts(provider_id,ingestion_id,outcome)
  VALUES(p_provider,p_ingestion,CASE WHEN v_new THEN 'ACCEPTED' ELSE 'IDEMPOTENT_REPLAY' END);

  RETURN CASE WHEN v_new THEN 'ACCEPTED' ELSE 'IDEMPOTENT_REPLAY' END;
EXCEPTION WHEN unique_violation THEN
  INSERT INTO instrument_master_replay_race.attempts(provider_id,ingestion_id,outcome)
  VALUES(p_provider,p_ingestion,'CONFLICT_REJECTED');
  RETURN 'CONFLICT_REJECTED';
END
$fn$;
SQL

tmp_dir="$(mktemp -d)"
cleanup_all() {
  psql -v ON_ERROR_STOP=1 -c "DROP SCHEMA IF EXISTS ${schema} CASCADE" >/dev/null
  rm -rf "$tmp_dir"
}
trap cleanup_all EXIT

for i in $(seq 1 16); do
  (
    psql -v ON_ERROR_STOP=1 -Atqc "SELECT instrument_master_replay_race.register('UPSTOX','race-ingestion-1','publication-race-1',repeat('a',64))" > "$tmp_dir/$i"
  ) &
done
wait

accepted="$(grep -hxc 'ACCEPTED' "$tmp_dir"/* | awk '{s+=$1} END {print s+0}')"
replayed="$(grep -hxc 'IDEMPOTENT_REPLAY' "$tmp_dir"/* | awk '{s+=$1} END {print s+0}')"
if [[ "$accepted" -ne 1 || "$replayed" -ne 15 ]]; then
  echo "Expected one accepted write and fifteen idempotent replays; got accepted=$accepted replayed=$replayed"
  exit 1
fi

psql -v ON_ERROR_STOP=1 <<'SQL'
DO $assert$
BEGIN
  IF (SELECT count(*) FROM instrument_master_replay_race.artifacts) <> 1 THEN
    RAISE EXCEPTION 'Concurrent exact replay created more than one artifact row';
  END IF;
  IF (SELECT count(*) FROM instrument_master_replay_race.attempts WHERE outcome='ACCEPTED') <> 1
     OR (SELECT count(*) FROM instrument_master_replay_race.attempts WHERE outcome='IDEMPOTENT_REPLAY') <> 15 THEN
    RAISE EXCEPTION 'Concurrent replay audit outcomes are incorrect';
  END IF;
END
$assert$;
SQL

echo "Instrument-master replay race passed: one accepted write, fifteen idempotent replays."
