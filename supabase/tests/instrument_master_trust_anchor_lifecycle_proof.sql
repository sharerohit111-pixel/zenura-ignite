-- Disposable trust-anchor lifecycle proof only.
-- Synthetic keys/fingerprints below are test fixtures, never publisher trust material.
BEGIN;

CREATE SCHEMA instrument_master_trust_proof;

CREATE TABLE instrument_master_trust_proof.anchors (
  authority_id text NOT NULL,
  key_id text NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  provider_id text NOT NULL,
  exchange_code text NOT NULL,
  segment_code text NOT NULL,
  artifact_kind text NOT NULL,
  valid_from timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('PENDING','ACTIVE','RETIRED','REVOKED')),
  predecessor_key_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(authority_id,key_id),
  CHECK (valid_until > valid_from)
);

CREATE TABLE instrument_master_trust_proof.events (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  authority_id text NOT NULL,
  key_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('REGISTERED','APPROVED','ROTATED','RETIRED','REVOKED')),
  event_at timestamptz NOT NULL,
  reason text NOT NULL
);

CREATE FUNCTION instrument_master_trust_proof.can_verify(
  p_authority text,p_key text,p_fingerprint text,p_provider text,
  p_exchange text,p_segment text,p_kind text,p_signed_at timestamptz,
  p_historical boolean DEFAULT false
) RETURNS boolean
LANGUAGE sql STABLE SET search_path=''
AS $fn$
  SELECT EXISTS (
    SELECT 1
    FROM instrument_master_trust_proof.anchors a
    WHERE a.authority_id=p_authority
      AND a.key_id=p_key
      AND a.fingerprint=p_fingerprint
      AND a.provider_id=p_provider
      AND a.exchange_code=p_exchange
      AND a.segment_code=p_segment
      AND a.artifact_kind=p_kind
      AND p_signed_at >= a.valid_from
      AND p_signed_at < a.valid_until
      AND (
        a.state='ACTIVE'
        OR (p_historical AND a.state='RETIRED')
      )
  )
$fn$;

DO $proof$
DECLARE
  v_old text := repeat('a',64);
  v_new text := repeat('b',64);
  v_t0 timestamptz := '2026-01-01 00:00:00+00';
  v_t1 timestamptz := '2026-06-01 00:00:00+00';
  v_t2 timestamptz := '2026-07-01 00:00:00+00';
BEGIN
  INSERT INTO instrument_master_trust_proof.anchors
    (authority_id,key_id,fingerprint,provider_id,exchange_code,segment_code,artifact_kind,valid_from,valid_until,state)
  VALUES
    ('TEST-AUTHORITY','test-key-v_t1',v_old,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t0,v_t2,'PENDING');
  INSERT INTO instrument_master_trust_proof.events(authority_id,key_id,event_type,event_at,reason)
  VALUES ('TEST-AUTHORITY','test-key-v_t1','REGISTERED',v_t0,'synthetic fixture registration');

  IF instrument_master_trust_proof.can_verify('TEST-AUTHORITY','test-key-v_t1',v_old,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t1) THEN
    RAISE EXCEPTION 'PENDING key unexpectedly verified';
  END IF;

  UPDATE instrument_master_trust_proof.anchors SET state='ACTIVE'
  WHERE authority_id='TEST-AUTHORITY' AND key_id='test-key-v_t1';
  INSERT INTO instrument_master_trust_proof.events(authority_id,key_id,event_type,event_at,reason)
  VALUES ('TEST-AUTHORITY','test-key-v_t1','APPROVED',v_t0,'synthetic test-only approval');

  IF NOT instrument_master_trust_proof.can_verify('TEST-AUTHORITY','test-key-v_t1',v_old,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t1) THEN
    RAISE EXCEPTION 'Correct ACTIVE in-scope key did not verify';
  END IF;
  IF instrument_master_trust_proof.can_verify('TEST-AUTHORITY','test-key-v_t1',repeat('c',64),'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t1) THEN
    RAISE EXCEPTION 'Fingerprint mismatch was accepted';
  END IF;
  IF instrument_master_trust_proof.can_verify('TEST-AUTHORITY','test-key-v_t1',v_old,'TEST_PROVIDER','BSE','BSE_EQ','INSTRUMENT_MASTER',v_t1) THEN
    RAISE EXCEPTION 'Out-of-scope exchange was accepted';
  END IF;
  IF instrument_master_trust_proof.can_verify('UNKNOWN','test-key-v_t1',v_old,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t1) THEN
    RAISE EXCEPTION 'Unknown authority was accepted';
  END IF;
  IF instrument_master_trust_proof.can_verify('TEST-AUTHORITY','test-key-v_t1',v_old,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t2) THEN
    RAISE EXCEPTION 'Expired key was accepted';
  END IF;

  INSERT INTO instrument_master_trust_proof.anchors
    (authority_id,key_id,fingerprint,provider_id,exchange_code,segment_code,artifact_kind,valid_from,valid_until,state,predecessor_key_id)
  VALUES
    ('TEST-AUTHORITY','test-key-v_t2',v_new,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t1,v_t2,'PENDING','test-key-v_t1');
  INSERT INTO instrument_master_trust_proof.events(authority_id,key_id,event_type,event_at,reason)
  VALUES ('TEST-AUTHORITY','test-key-v_t2','REGISTERED',v_t1,'synthetic rotation fixture');

  UPDATE instrument_master_trust_proof.anchors SET state='ACTIVE'
  WHERE authority_id='TEST-AUTHORITY' AND key_id='test-key-v_t2';
  UPDATE instrument_master_trust_proof.anchors SET state='RETIRED'
  WHERE authority_id='TEST-AUTHORITY' AND key_id='test-key-v_t1';
  INSERT INTO instrument_master_trust_proof.events(authority_id,key_id,event_type,event_at,reason)
  VALUES
    ('TEST-AUTHORITY','test-key-v_t2','APPROVED',v_t1,'synthetic test-only rotation approval'),
    ('TEST-AUTHORITY','test-key-v_t1','ROTATED',v_t1,'successor test-key-v_t2 activated'),
    ('TEST-AUTHORITY','test-key-v_t1','RETIRED',v_t1,'synthetic rotation retirement');

  IF instrument_master_trust_proof.can_verify('TEST-AUTHORITY','test-key-v_t1',v_old,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t1) THEN
    RAISE EXCEPTION 'RETIRED key authorized a new publication';
  END IF;
  IF NOT instrument_master_trust_proof.can_verify('TEST-AUTHORITY','test-key-v_t1',v_old,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t1,true) THEN
    RAISE EXCEPTION 'Explicit historical verification policy did not retain retired-key evidence';
  END IF;
  IF NOT instrument_master_trust_proof.can_verify('TEST-AUTHORITY','test-key-v_t2',v_new,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t1) THEN
    RAISE EXCEPTION 'New ACTIVE successor key did not verify within its validity window';
  END IF;

  UPDATE instrument_master_trust_proof.anchors SET state='REVOKED'
  WHERE authority_id='TEST-AUTHORITY' AND key_id='test-key-v_t2';
  INSERT INTO instrument_master_trust_proof.events(authority_id,key_id,event_type,event_at,reason)
  VALUES ('TEST-AUTHORITY','test-key-v_t2','REVOKED',v_t2,'synthetic test-only revocation');

  IF instrument_master_trust_proof.can_verify('TEST-AUTHORITY','test-key-v_t2',v_new,'TEST_PROVIDER','NSE','NSE_EQ','INSTRUMENT_MASTER',v_t1,true) THEN
    RAISE EXCEPTION 'REVOKED key remained eligible even for historical verifier path';
  END IF;
  IF (SELECT count(*) FROM instrument_master_trust_proof.events WHERE event_type IN ('REGISTERED','APPROVED','ROTATED','RETIRED','REVOKED')) <> 6 THEN
    RAISE EXCEPTION 'Trust lifecycle event history is incomplete';
  END IF;
END
$proof$;

ROLLBACK;
