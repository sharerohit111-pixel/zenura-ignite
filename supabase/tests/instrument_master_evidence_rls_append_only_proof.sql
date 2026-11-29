-- Disposable RLS and append-only proof for future instrument-master evidence.
-- Runs only in CI's disposable PostgreSQL database; all objects roll back.
-- This is not a production schema or a migration.
BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
    RAISE EXCEPTION 'Expected Supabase test roles are not available';
  END IF;
END
$roles$;

CREATE SCHEMA instrument_master_evidence_security_proof;
REVOKE ALL ON SCHEMA instrument_master_evidence_security_proof FROM PUBLIC;
-- Permit namespace resolution only; table privileges and RLS still deny client access.
GRANT USAGE ON SCHEMA instrument_master_evidence_security_proof TO anon, authenticated, service_role;

CREATE TABLE instrument_master_evidence_security_proof.audit_events (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type text NOT NULL,
  evidence_id text NOT NULL,
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE instrument_master_evidence_security_proof.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE instrument_master_evidence_security_proof.audit_events FORCE ROW LEVEL SECURITY;

CREATE POLICY service_role_select_audit
  ON instrument_master_evidence_security_proof.audit_events
  FOR SELECT TO service_role USING (true);
CREATE POLICY service_role_insert_audit
  ON instrument_master_evidence_security_proof.audit_events
  FOR INSERT TO service_role WITH CHECK (true);
CREATE POLICY service_role_mutation_probe
  ON instrument_master_evidence_security_proof.audit_events
  FOR ALL TO service_role USING (true) WITH CHECK (true);

REVOKE ALL ON instrument_master_evidence_security_proof.audit_events FROM PUBLIC, anon, authenticated;
-- SELECT is granted so RLS, rather than a table ACL error, proves rows stay invisible.
GRANT SELECT ON instrument_master_evidence_security_proof.audit_events TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON instrument_master_evidence_security_proof.audit_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE instrument_master_evidence_security_proof.audit_events_event_id_seq TO service_role;

CREATE FUNCTION instrument_master_evidence_security_proof.reject_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=''
AS $fn$
BEGIN
  RAISE EXCEPTION 'instrument-master audit events are append-only'
    USING ERRCODE='55000';
END
$fn$;

CREATE TRIGGER audit_events_no_update
  BEFORE UPDATE OR DELETE ON instrument_master_evidence_security_proof.audit_events
  FOR EACH ROW EXECUTE FUNCTION instrument_master_evidence_security_proof.reject_audit_mutation();
CREATE TRIGGER audit_events_no_truncate
  BEFORE TRUNCATE ON instrument_master_evidence_security_proof.audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION instrument_master_evidence_security_proof.reject_audit_mutation();

DO $proof$
DECLARE
  v_count integer;
BEGIN
  SET LOCAL ROLE anon;
  SELECT count(*) INTO v_count FROM instrument_master_evidence_security_proof.audit_events;
  IF v_count <> 0 THEN RAISE EXCEPTION 'anon unexpectedly read audit rows'; END IF;
  BEGIN
    INSERT INTO instrument_master_evidence_security_proof.audit_events(event_type,evidence_id,payload_digest)
    VALUES ('FORGED','anon-event',repeat('a',64));
    RAISE EXCEPTION 'anon unexpectedly inserted an audit event';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_count FROM instrument_master_evidence_security_proof.audit_events;
  IF v_count <> 0 THEN RAISE EXCEPTION 'authenticated unexpectedly read audit rows'; END IF;
  BEGIN
    INSERT INTO instrument_master_evidence_security_proof.audit_events(event_type,evidence_id,payload_digest)
    VALUES ('FORGED','authenticated-event',repeat('b',64));
    RAISE EXCEPTION 'authenticated unexpectedly inserted an audit event';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  SET LOCAL ROLE service_role;
  INSERT INTO instrument_master_evidence_security_proof.audit_events(event_type,evidence_id,payload_digest)
  VALUES ('INGESTION_ACCEPTED','synthetic-evidence-001',repeat('c',64));
  SELECT count(*) INTO v_count FROM instrument_master_evidence_security_proof.audit_events;
  IF v_count <> 1 THEN RAISE EXCEPTION 'service_role could not read its permitted audit event'; END IF;
  BEGIN
    UPDATE instrument_master_evidence_security_proof.audit_events SET event_type='REWRITTEN';
    RAISE EXCEPTION 'audit UPDATE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  BEGIN
    DELETE FROM instrument_master_evidence_security_proof.audit_events;
    RAISE EXCEPTION 'audit DELETE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  BEGIN
    TRUNCATE instrument_master_evidence_security_proof.audit_events;
    RAISE EXCEPTION 'audit TRUNCATE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  RESET ROLE;

  IF (SELECT count(*) FROM instrument_master_evidence_security_proof.audit_events) <> 1
     OR (SELECT event_type FROM instrument_master_evidence_security_proof.audit_events
          WHERE evidence_id='synthetic-evidence-001') <> 'INGESTION_ACCEPTED' THEN
    RAISE EXCEPTION 'append-only audit row was altered or removed';
  END IF;
END
$proof$;

ROLLBACK;
