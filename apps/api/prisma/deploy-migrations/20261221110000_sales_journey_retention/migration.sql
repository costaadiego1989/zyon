-- Apply the same transaction fence as the writer and projector. Only opaque
-- source digests survive deletion. Child facts can be replayed without a parent.
CREATE FUNCTION forget_sales_journey_source(
  tenant text, kind text, source_id text, source_revision integer
) RETURNS integer LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  scope_key text := format('["sales-journey",%s]', to_json(tenant));
  source_key text;
  deleted_hash text;
  affected_id text;
  removed integer := 0;
  rev integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(scope_key, 0));
  IF NOT EXISTS (SELECT 1 FROM merchants WHERE id = tenant) THEN RETURN 0; END IF;
  FOR rev IN
    SELECT source_revision WHERE source_revision IS NOT NULL
    UNION SELECT revision FROM sales_journey_events WHERE source_revision IS NULL
      AND merchant_id = tenant AND session_kind = kind AND session_id = source_id
    UNION SELECT parent_revision FROM sales_journey_events WHERE source_revision IS NULL
      AND merchant_id = tenant AND parent_kind = kind AND parent_session_id = source_id
    UNION SELECT revision FROM sales_journey_bindings WHERE source_revision IS NULL
      AND merchant_id = tenant AND session_kind = kind AND session_id = source_id
  LOOP
    source_key := format('[%s,%s,%s,%s]', to_json(tenant), to_json(kind), to_json(source_id), rev);
    deleted_hash := encode(sha256(convert_to(source_key, 'UTF8')), 'hex');
    INSERT INTO sales_journey_exclusions(merchant_id, source_hash) VALUES (tenant, deleted_hash)
      ON CONFLICT DO NOTHING;
    IF FOUND THEN removed := removed + 1; END IF;

    DELETE FROM sales_journey_events WHERE merchant_id = tenant
      AND session_kind = kind AND session_id = source_id AND revision = rev;
    UPDATE sales_journey_events SET parent_kind = NULL, parent_session_id = NULL, parent_revision = NULL
      WHERE merchant_id = tenant AND parent_kind = kind AND parent_session_id = source_id AND parent_revision = rev;
    SELECT journey_id INTO affected_id FROM sales_journey_bindings WHERE merchant_id = tenant
      AND session_kind = kind AND session_id = source_id AND revision = rev;
    IF affected_id IS NULL THEN CONTINUE; END IF;

    -- New delivery IDs are required because the old ones have been acknowledged.
    WITH retained AS (
      UPDATE sales_journey_events e SET applied_at = NULL FROM sales_journey_bindings b
      WHERE e.merchant_id = tenant AND e.applied_at IS NOT NULL
        AND b.merchant_id = tenant AND b.journey_id = affected_id
        AND e.session_kind = b.session_kind AND e.session_id = b.session_id AND e.revision = b.revision
      RETURNING e.event_id, e.occurred_at
    ), deliveries AS (
      SELECT 'journey_replay_' || encode(sha256(convert_to(deleted_hash || event_id, 'UTF8')), 'hex') AS id,
        occurred_at FROM retained
    )
    INSERT INTO outbox_messages(event_id, event_type, schema_version, merchant_id, occurred_at,
      correlation_id, causation_id, producer, payload)
    SELECT id, 'checkout.journey.recorded', 1, tenant, occurred_at AT TIME ZONE 'UTC',
      id, id, 'checkout', '{}'::jsonb FROM deliveries ON CONFLICT DO NOTHING;

    DELETE FROM sales_journeys WHERE merchant_id = tenant AND id = affected_id;
  END LOOP;
  RETURN removed;
END;
$$;

CREATE FUNCTION purge_deleted_journey_source() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_ARGV[0] = 'conversation' THEN
    PERFORM forget_sales_journey_source(OLD.merchant_id, 'conversation', OLD.id, NULL);
  ELSE
    PERFORM forget_sales_journey_source(OLD.merchant_id, TG_ARGV[0], OLD.session_id, NULL);
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER journey_checkout_deleted AFTER DELETE ON checkout_sessions
  FOR EACH ROW EXECUTE FUNCTION purge_deleted_journey_source('checkout');
CREATE TRIGGER journey_cart_deleted AFTER DELETE ON storefront_carts
  FOR EACH ROW EXECUTE FUNCTION purge_deleted_journey_source('cart');
CREATE TRIGGER journey_conversation_deleted AFTER DELETE ON whatsapp_sessions
  FOR EACH ROW EXECUTE FUNCTION purge_deleted_journey_source('conversation');
