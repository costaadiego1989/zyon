-- Domain changes and their deadlines commit together. All business timestamps
-- are Prisma UTC timestamps without time zone, even on a non-UTC server.
CREATE TABLE recovery_schedule (
  kind text NOT NULL, merchant_id text NOT NULL, source_id text NOT NULL,
  due_at timestamp(3) NOT NULL, available_at timestamp(3) NOT NULL,
  lease text, failures integer NOT NULL DEFAULT 0,
  PRIMARY KEY(kind, merchant_id, source_id)
);
CREATE INDEX recovery_schedule_due_idx ON recovery_schedule(kind, merchant_id, available_at, source_id);
-- A distinct turn orders tenants even if a whole batch shares the same millisecond.
CREATE SEQUENCE recovery_turn_seq;
CREATE TABLE recovery_lanes (
  kind text NOT NULL, merchant_id text NOT NULL, next_at timestamp(3) NOT NULL,
  served_at timestamp(3), turn bigint NOT NULL DEFAULT 0, PRIMARY KEY(kind, merchant_id)
);
CREATE INDEX recovery_lanes_turn_idx ON recovery_lanes(kind, greatest(next_at, served_at), turn, merchant_id);
CREATE INDEX recovery_wa_checkout_idx ON whatsapp_sessions(merchant_id, checkout_session_id, last_activity_at);
CREATE INDEX recovery_wa_conversation_idx ON whatsapp_sessions(merchant_id, (conversation_state->>'conversationId'), last_activity_at);
CREATE INDEX recovery_cart_ref_idx ON checkout_sessions(merchant_id, (cart->>'cart_ref'), created_at);

CREATE FUNCTION recovery_wake(k text, m text, deadline timestamp) RETURNS void
LANGUAGE sql SET search_path FROM CURRENT AS $$
  INSERT INTO recovery_lanes(kind, merchant_id, next_at) VALUES(k, m, deadline)
  ON CONFLICT (kind, merchant_id) DO UPDATE SET next_at = excluded.next_at
    WHERE recovery_lanes.next_at > excluded.next_at;
$$;

CREATE FUNCTION recovery_plan(k text, m text, src text, deadline timestamp) RETURNS void
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF src IS NULL OR m IS NULL THEN RETURN; END IF;
  IF deadline IS NULL THEN
    DELETE FROM recovery_schedule WHERE kind=k AND merchant_id=m AND source_id=src;
    RETURN;
  END IF;
  INSERT INTO recovery_schedule(kind, merchant_id, source_id, due_at, available_at)
    VALUES(k, m, src, deadline, deadline)
    ON CONFLICT (kind, merchant_id, source_id) DO UPDATE
      SET due_at=excluded.due_at, available_at=excluded.due_at, lease=NULL, failures=0;
  PERFORM recovery_wake(k,m,deadline);
END $$;

-- One indexed tenant head per turn. A deleted or postponed head can only
-- wake its lane early. Recompute it under lock without waiting for producers.
CREATE FUNCTION recovery_take(k text, at_time timestamp, token text) RETURNS SETOF recovery_schedule
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE lane recovery_lanes; task recovery_schedule; upcoming timestamp; inspected integer := 0;
BEGIN
  FOR lane IN
    SELECT * FROM recovery_lanes WHERE kind=k AND greatest(next_at,served_at)<=at_time
      ORDER BY greatest(next_at,served_at), turn, merchant_id LIMIT 16 FOR UPDATE SKIP LOCKED
  LOOP
    inspected := inspected + 1;
    SELECT * INTO task FROM recovery_schedule
      WHERE kind=k AND merchant_id=lane.merchant_id AND available_at<=at_time
      ORDER BY available_at,source_id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF FOUND THEN
      UPDATE recovery_schedule SET lease=token,
        available_at=at_time + CASE WHEN k='idle' THEN interval '30 seconds' ELSE interval '2 minutes' END
        WHERE kind=k AND merchant_id=lane.merchant_id AND source_id=task.source_id RETURNING * INTO task;
    END IF;
    SELECT min(available_at) INTO upcoming FROM recovery_schedule WHERE kind=k AND merchant_id=lane.merchant_id;
    IF upcoming IS NULL THEN
      DELETE FROM recovery_lanes WHERE kind=k AND merchant_id=lane.merchant_id;
    ELSE
      UPDATE recovery_lanes SET next_at=upcoming, turn=nextval('recovery_turn_seq'),
        served_at=CASE WHEN task.source_id IS NULL AND upcoming<=at_time
          THEN at_time+interval '1 second' ELSE at_time END
        WHERE kind=k AND merchant_id=lane.merchant_id;
    END IF;
    IF task.source_id IS NOT NULL THEN RETURN NEXT task; RETURN; END IF;
  END LOOP;
  -- A null record tells the caller to release these locks and read another
  -- page immediately. Zero records means there is no more ready work.
  IF inspected=16 THEN RETURN NEXT NULL::recovery_schedule; END IF;
END $$;

CREATE FUNCTION recovery_idle_delay(m text) RETURNS interval
LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
  SELECT coalesce((SELECT CASE WHEN seconds BETWEEN 10 AND 3600 AND seconds = trunc(seconds)
    THEN seconds * interval '1 second' END FROM (
      SELECT CASE WHEN jsonb_typeof(intervention_policy->'idleSeconds')='number'
        THEN (intervention_policy->>'idleSeconds')::numeric END AS seconds
        FROM checkout_settings WHERE merchant_id=m) s), interval '180 seconds');
$$;

-- Keep eligibility in sync with shared/commerce/cart-items.ts. Legacy
-- snapshots may have a SKU but no quantity. Explicit zero always means empty.
CREATE FUNCTION recovery_has_items(items jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (
    SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(items)='array' THEN items ELSE '[]'::jsonb END) item
    WHERE jsonb_typeof(item)='object' AND CASE
      WHEN NOT (item ? 'quantity') THEN jsonb_typeof(item->'sku')='string' AND item->>'sku' ~ '[^[:space:]]'
      WHEN jsonb_typeof(item->'quantity')='number' THEN
        (item->>'quantity')::numeric BETWEEN 1 AND 9007199254740991
        AND trunc((item->>'quantity')::numeric)=(item->>'quantity')::numeric
      ELSE false END
  );
$$;

CREATE FUNCTION recovery_cancel_cart(m text, sid text) RETURNS void
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  DELETE FROM recovery_schedule WHERE kind IN ('cart','qualify') AND merchant_id=m AND source_id=sid;
  UPDATE recovery_follow_ups SET status='cancelled',reason='recovery_no_longer_eligible',updated_at=timezone('UTC',now())
    WHERE merchant_id=m AND session_id=sid AND status='pending';
END $$;

CREATE FUNCTION recovery_refresh_cart(m text, sid text) RETURNS void
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE c checkout_sessions; wa timestamp; activity timestamp; delay interval; ref text;
BEGIN
  IF sid IS NULL THEN RETURN; END IF;
  SELECT * INTO c FROM checkout_sessions WHERE merchant_id=m AND session_id=sid;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT recovery_has_items(c.cart->'items')
     OR EXISTS(SELECT FROM completed_orders WHERE merchant_id=m AND session_id=sid)
     OR EXISTS(SELECT FROM payment_intents WHERE merchant_id=m AND session_id=sid AND status='approved') THEN
    PERFORM recovery_cancel_cart(m,sid);
    RETURN;
  END IF;
  ref := coalesce(nullif(c.cart->>'cart_ref',''),sid);
  IF EXISTS(SELECT FROM storefront_carts WHERE merchant_id=m AND session_id=ref AND
    (NOT recovery_has_items(items) OR expires_at<=timezone('UTC',now()))) THEN
    PERFORM recovery_cancel_cart(m,sid);
    RETURN;
  END IF;
  SELECT max(last_activity_at) INTO wa FROM whatsapp_sessions
    WHERE merchant_id=m AND status='active' AND left(device_id,11)='META_CLOUD:'
      AND (checkout_session_id=sid OR (checkout_session_id IS NULL AND conversation_state->>'conversationId'=sid));
  activity := greatest(c.updated_at,wa);
  IF EXISTS(SELECT FROM recovery_attempts WHERE merchant_id=m AND session_id=sid) THEN
    UPDATE recovery_follow_ups f SET status='cancelled',reason='recovery_no_longer_eligible',updated_at=timezone('UTC',now())
      FROM recovery_attempts a WHERE f.merchant_id=m AND f.session_id=sid AND f.status='pending'
        AND a.id=f.attempt_id AND a.merchant_id=m AND a.last_buyer_activity_at < activity;
    DELETE FROM recovery_schedule WHERE kind IN ('cart','qualify') AND merchant_id=m AND source_id=sid;
    RETURN;
  END IF;
  delay := CASE WHEN wa IS NOT NULL THEN recovery_idle_delay(m) ELSE interval '0' END;
  PERFORM recovery_plan('qualify',m,sid,CASE WHEN wa IS NOT NULL AND NOT c.trigger_agent THEN activity+delay END);
  PERFORM recovery_plan('cart',m,sid,CASE WHEN c.trigger_agent AND c.abandonment_score>=0.55
    THEN activity + greatest(delay,interval '5 minutes') END);
END $$;

CREATE FUNCTION recovery_refresh_wa(w whatsapp_sessions) RETURNS void
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE deadline timestamp;
BEGIN
  IF w.status='active' AND left(w.device_id,11)='META_CLOUD:' THEN
    deadline := w.last_activity_at + recovery_idle_delay(w.merchant_id);
    IF deadline + interval '90 seconds' < timezone('UTC',now()) THEN deadline := NULL; END IF;
  END IF;
  PERFORM recovery_plan('idle',w.merchant_id,w.id,deadline);
  PERFORM recovery_refresh_cart(w.merchant_id,coalesce(w.checkout_session_id,w.conversation_state->>'conversationId'));
END $$;

CREATE FUNCTION recovery_activity_event() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE w whatsapp_sessions; m text; sid text; s text;
BEGIN
  m := CASE WHEN TG_OP='DELETE' THEN OLD.merchant_id ELSE NEW.merchant_id END;
  IF TG_TABLE_NAME='checkout_settings' THEN
    FOR w IN SELECT * FROM whatsapp_sessions WHERE merchant_id=m AND status='active'
      AND last_activity_at>=timezone('UTC',now()) - interval '72 hours' ORDER BY id
    LOOP PERFORM recovery_refresh_wa(w); END LOOP;
  ELSIF TG_TABLE_NAME='whatsapp_sessions' THEN
    IF TG_OP='DELETE' THEN
      PERFORM recovery_plan('idle',m,OLD.id,NULL);
      PERFORM recovery_cancel_cart(m,coalesce(OLD.checkout_session_id,OLD.conversation_state->>'conversationId'));
    ELSE
      PERFORM recovery_refresh_wa(NEW);
    END IF;
  ELSIF TG_TABLE_NAME='storefront_carts' THEN
    sid := CASE WHEN TG_OP='DELETE' THEN OLD.session_id ELSE NEW.session_id END;
    FOR s IN SELECT session_id FROM checkout_sessions WHERE merchant_id=m AND
      (session_id=sid OR cart->>'cart_ref'=sid) ORDER BY session_id
    LOOP
      IF TG_OP='DELETE' THEN PERFORM recovery_cancel_cart(m,s);
      ELSE PERFORM recovery_refresh_cart(m,s); END IF;
    END LOOP;
  ELSIF TG_OP='DELETE' THEN PERFORM recovery_cancel_cart(m,OLD.session_id);
  ELSIF TG_TABLE_NAME='checkout_sessions' THEN PERFORM recovery_refresh_cart(m,NEW.session_id);
  ELSIF TG_TABLE_NAME='recovery_attempts' THEN
    DELETE FROM recovery_schedule WHERE kind IN ('cart','qualify') AND merchant_id=m AND source_id=NEW.session_id;
  ELSE PERFORM recovery_cancel_cart(m,NEW.session_id);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER recovery_checkout_event AFTER INSERT OR UPDATE OF cart,updated_at,trigger_agent,abandonment_score OR DELETE
  ON checkout_sessions FOR EACH ROW EXECUTE FUNCTION recovery_activity_event();
CREATE TRIGGER recovery_wa_event AFTER INSERT OR UPDATE OF last_activity_at,status,device_id,checkout_session_id,conversation_state OR DELETE
  ON whatsapp_sessions FOR EACH ROW EXECUTE FUNCTION recovery_activity_event();
CREATE TRIGGER recovery_settings_event AFTER INSERT OR UPDATE OF intervention_policy OR DELETE
  ON checkout_settings FOR EACH ROW EXECUTE FUNCTION recovery_activity_event();
CREATE TRIGGER recovery_storefront_event AFTER INSERT OR UPDATE OF items,expires_at OR DELETE
  ON storefront_carts FOR EACH ROW EXECUTE FUNCTION recovery_activity_event();
CREATE TRIGGER recovery_order_event AFTER INSERT ON completed_orders FOR EACH ROW EXECUTE FUNCTION recovery_activity_event();
CREATE TRIGGER recovery_paid_event AFTER INSERT OR UPDATE OF status ON payment_intents
  FOR EACH ROW WHEN (NEW.status='approved') EXECUTE FUNCTION recovery_activity_event();
CREATE TRIGGER recovery_attempt_event AFTER INSERT ON recovery_attempts FOR EACH ROW EXECUTE FUNCTION recovery_activity_event();

CREATE FUNCTION recovery_deadline_event() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE deadline timestamp; m text; src text;
BEGIN
  IF TG_OP='DELETE' THEN
    PERFORM recovery_plan(TG_ARGV[0],OLD.merchant_id,OLD.id,NULL);
    RETURN NULL;
  END IF;
  m := NEW.merchant_id;
  src := NEW.id;
  CASE TG_ARGV[0]
    WHEN 'reminder' THEN
      IF NEW.status='pending' THEN deadline:=NEW.due_at; END IF;
    WHEN 'shared' THEN
      IF NEW.channel='whatsapp' AND NEW.is_active THEN deadline:=NEW.meta_next_check_at; END IF;
    WHEN 'version' THEN
      IF NEW.channel='whatsapp' THEN deadline:=NEW.next_check_at; END IF;
    WHEN 'seed' THEN
      IF NEW.enabled AND NEW.status='ACTIVE' AND NEW.provider='META_CLOUD' THEN
        deadline:=timezone('UTC',now());
        -- Resume templates skipped while the connection was offline.
        PERFORM recovery_plan('shared',m,id,meta_next_check_at) FROM post_sale_message_templates
          WHERE merchant_id=m AND channel='whatsapp' AND is_active AND meta_next_check_at IS NOT NULL;
        PERFORM recovery_plan('version',m,id,next_check_at) FROM recovery_template_versions
          WHERE merchant_id=m AND channel='whatsapp' AND next_check_at IS NOT NULL;
      END IF;
  END CASE;
  PERFORM recovery_plan(TG_ARGV[0],m,src,deadline);
  RETURN NULL;
END $$;

CREATE TRIGGER recovery_reminder_event AFTER INSERT OR UPDATE OF status,due_at OR DELETE
  ON recovery_follow_ups FOR EACH ROW EXECUTE FUNCTION recovery_deadline_event('reminder');
CREATE TRIGGER recovery_shared_event AFTER INSERT OR UPDATE OF meta_next_check_at,is_active,channel OR DELETE
  ON post_sale_message_templates FOR EACH ROW EXECUTE FUNCTION recovery_deadline_event('shared');
CREATE TRIGGER recovery_version_event AFTER INSERT OR UPDATE OF next_check_at,channel OR DELETE
  ON recovery_template_versions FOR EACH ROW EXECUTE FUNCTION recovery_deadline_event('version');
CREATE TRIGGER recovery_seed_event AFTER INSERT OR UPDATE OF enabled,status,provider OR DELETE
  ON whatsapp_channel_configs FOR EACH ROW EXECUTE FUNCTION recovery_deadline_event('seed');

-- Initial load only. Do not reserve or dispatch anything here.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT merchant_id,session_id FROM checkout_sessions s
    WHERE updated_at>=timezone('UTC',now())-interval '72 hours'
      AND recovery_has_items(cart->'items')
      AND NOT EXISTS(SELECT FROM recovery_attempts a WHERE a.merchant_id=s.merchant_id AND a.session_id=s.session_id)
  LOOP PERFORM recovery_refresh_cart(c.merchant_id,c.session_id); END LOOP;
  PERFORM recovery_plan('idle',merchant_id,id,last_activity_at+recovery_idle_delay(merchant_id))
    FROM whatsapp_sessions WHERE status='active' AND left(device_id,11)='META_CLOUD:'
      AND last_activity_at>=timezone('UTC',now())-interval '62 minutes'
      AND last_activity_at+recovery_idle_delay(merchant_id)+interval '90 seconds'>=timezone('UTC',now());
  PERFORM recovery_plan('reminder',merchant_id,id,due_at) FROM recovery_follow_ups WHERE status='pending';
  PERFORM recovery_plan('seed',merchant_id,id,timezone('UTC',now())) FROM whatsapp_channel_configs
    WHERE enabled AND status='ACTIVE' AND provider='META_CLOUD';
  PERFORM recovery_plan('shared',merchant_id,id,meta_next_check_at) FROM post_sale_message_templates
    WHERE channel='whatsapp' AND is_active AND meta_next_check_at IS NOT NULL;
  PERFORM recovery_plan('version',merchant_id,id,next_check_at) FROM recovery_template_versions
    WHERE channel='whatsapp' AND next_check_at IS NOT NULL;
END $$;
