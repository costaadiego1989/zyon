-- Content is immutable. Only the provider's state and lease advance in place.
CREATE TABLE recovery_template_versions (
  id text PRIMARY KEY,
  merchant_id text NOT NULL REFERENCES merchants(id) ON DELETE CASCADE ON UPDATE CASCADE,
  step integer NOT NULL CHECK (step IN (0, 1, 2)),
  channel text NOT NULL CHECK (channel IN ('email','whatsapp')),
  revision integer NOT NULL CHECK (revision > 0),
  author_id text NOT NULL,
  tone text NOT NULL,
  custom_tone text,
  subject text,
  body text NOT NULL,
  variable_map jsonb NOT NULL,
  content_hash text NOT NULL,
  meta_body text,
  language text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  waba_id text,
  content_sid text,
  status text NOT NULL DEFAULT 'draft',
  reason text,
  claim_token text,
  last_checked_at timestamp(3),
  next_check_at timestamp(3),
  CONSTRAINT recovery_template_versions_scope_key UNIQUE (merchant_id, step, channel, revision)
);
CREATE INDEX recovery_template_versions_poll_idx ON recovery_template_versions(next_check_at, status, waba_id);

CREATE FUNCTION reject_recovery_template_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'recovery_template_content_immutable';
END;
$$;
CREATE TRIGGER recovery_template_immutable
  BEFORE UPDATE OF id, merchant_id, step, channel, revision, author_id, tone, custom_tone, subject,
    body, variable_map, content_hash, meta_body, language, created_at
  ON recovery_template_versions FOR EACH ROW EXECUTE FUNCTION reject_recovery_template_edit();

CREATE TABLE recovery_template_selections (
  merchant_id text NOT NULL REFERENCES merchants(id) ON DELETE CASCADE ON UPDATE CASCADE,
  step integer NOT NULL CHECK (step IN (0, 1, 2)),
  channel text NOT NULL CHECK (channel IN ('email','whatsapp')),
  revision integer NOT NULL CHECK (revision > 0),
  active_revision integer CHECK (active_revision <= revision),
  candidate_revision integer CHECK (candidate_revision = revision),
  PRIMARY KEY (merchant_id, step, channel),
  CONSTRAINT recovery_template_active_fkey FOREIGN KEY (merchant_id, step, channel, active_revision)
    REFERENCES recovery_template_versions(merchant_id, step, channel, revision),
  CONSTRAINT recovery_template_candidate_fkey FOREIGN KEY (merchant_id, step, channel, candidate_revision)
    REFERENCES recovery_template_versions(merchant_id, step, channel, revision)
);

-- Optional, all-or-nothing references keep existing attempts unversioned.
-- SET NULL clears the reference only, never the dispatch's tenant or channel.
ALTER TABLE recovery_attempts
  ADD COLUMN template_merchant_id text,
  ADD COLUMN template_step integer,
  ADD COLUMN template_channel text,
  ADD COLUMN template_revision integer,
  ADD CONSTRAINT recovery_attempts_template_fkey
    FOREIGN KEY (template_merchant_id, template_step, template_channel, template_revision)
    REFERENCES recovery_template_versions(merchant_id, step, channel, revision) MATCH FULL ON DELETE SET NULL,
  ADD CONSTRAINT recovery_attempts_template_check CHECK (template_revision IS NULL OR
    (template_merchant_id = merchant_id AND template_step = 0 AND channel IS NOT NULL AND
     ((channel = 'email' AND template_channel = 'email') OR
      (channel IN ('whatsapp','whatsapp_template') AND template_channel = 'whatsapp'))));

ALTER TABLE recovery_follow_ups
  ADD COLUMN template_merchant_id text,
  ADD COLUMN template_step integer,
  ADD COLUMN template_channel text,
  ADD COLUMN template_revision integer,
  ADD CONSTRAINT recovery_follow_ups_template_fkey
    FOREIGN KEY (template_merchant_id, template_step, template_channel, template_revision)
    REFERENCES recovery_template_versions(merchant_id, step, channel, revision) MATCH FULL ON DELETE SET NULL,
  ADD CONSTRAINT recovery_follow_ups_template_check CHECK (template_revision IS NULL OR
    (template_merchant_id = merchant_id AND template_step = step AND channel IS NOT NULL AND
     ((channel = 'email' AND template_channel = 'email') OR
      (channel IN ('whatsapp','whatsapp_template') AND template_channel = 'whatsapp'))));
