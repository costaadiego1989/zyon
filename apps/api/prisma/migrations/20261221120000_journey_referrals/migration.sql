-- A WhatsApp session row may survive multiple independent native conversations.
ALTER TABLE sales_journey_events
  ADD COLUMN referral_ad_id text,
  ADD COLUMN whatsapp_session_id text;
CREATE INDEX sales_journey_events_wa_idx ON sales_journey_events(merchant_id, whatsapp_session_id);

CREATE FUNCTION purge_whatsapp_journey_conversations() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  conversation text;
BEGIN
  FOR conversation IN SELECT DISTINCT session_id FROM sales_journey_events
    WHERE merchant_id = OLD.merchant_id AND whatsapp_session_id = OLD.id AND session_kind = 'conversation'
  LOOP
    PERFORM forget_sales_journey_source(OLD.merchant_id, 'conversation', conversation, NULL);
  END LOOP;
  RETURN OLD;
END;
$$;

CREATE TRIGGER journey_whatsapp_conversations_deleted AFTER DELETE ON whatsapp_sessions
  FOR EACH ROW EXECUTE FUNCTION purge_whatsapp_journey_conversations();
