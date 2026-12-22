import type { TestContext } from "node:test";
import { journeyDatabase } from "./journey-database.js";

export async function journeyFunnelDatabase(t: TestContext) {
  const db = await journeyDatabase(t);
  await db.sql.query(`
    CREATE TABLE recovery_attempts(merchant_id text, session_id text);
    CREATE TABLE payment_intents(merchant_id text, session_id text, status text);
    CREATE TABLE checkout_settings(merchant_id text, intervention_policy jsonb);
    ALTER TABLE whatsapp_sessions ADD COLUMN checkout_session_id text, ADD COLUMN conversation_state jsonb,
      ADD COLUMN status text, ADD COLUMN device_id text, ADD COLUMN buyer_phone text, ADD COLUMN last_activity_at timestamp;
    CREATE TABLE whatsapp_webhook_inbox(merchant_id text, status text, stream_key text);
  `);
  return db;
}
