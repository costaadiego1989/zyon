import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { TestContext } from "node:test";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

export async function fixture(t: TestContext, before?: (client: Client) => Promise<void>) {
  const schema = "test_scheduler_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.SCHEDULER_TEST_URL ?? "postgresql://postgres@127.0.0.1:15565/recovery_schedule_1221");
  if (url.hostname !== "127.0.0.1" || !/^\/recovery_schedule_[a-z0-9_]+$/.test(url.pathname) || url.search)
    throw new Error("Dedicated local scheduler database required");
  const client = new Client({ connectionString: url.href });
  await client.connect();
  await client.query("CREATE SCHEMA " + schema);
  url.searchParams.set("options", "-c search_path=" + schema);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href, max: 4 },
    { schema, disposeExternalPool: true }) });
  t.after(async () => {
    await db.$disconnect();
    await client.query("DROP SCHEMA " + schema + " CASCADE");
    await client.end();
  });
  await client.query("SET search_path TO " + schema);
  // LIKE retains enum column types in public. Prisma binds parameters using
  // the scratch schema, so use local domains over those same enum types.
  for (const type of ["MerchantBusinessMode","MerchantPlan","WhatsAppAssistanceMode"]) {
    await client.query(`CREATE DOMAIN "${type}" AS public."${type}"`);
  }
  for (const name of ["checkout_sessions","whatsapp_sessions","storefront_carts","checkout_settings","completed_orders",
    "payment_intents","recovery_attempts","recovery_follow_ups","whatsapp_channel_configs","post_sale_message_templates","recovery_template_versions",
    "merchants","whatsapp_webhook_inbox","whatsapp_handoff_bindings","whatsapp_deliveries","checkout_events"]) {
    await client.query(`CREATE TABLE ${name} (LIKE public.${name} INCLUDING DEFAULTS INCLUDING INDEXES)`);
  }
  await before?.(client);
  await client.query(await readFile(new URL("../prisma/migrations/20261221235000_recovery_schedule/migration.sql", import.meta.url),"utf8"));
  return { client, db };
}

export const cart = `INSERT INTO checkout_sessions
  (merchant_id,session_id,id,conversation_id,cart,global_user_id,created_at,updated_at,trigger_agent,abandonment_score)
  VALUES ('a','s','id','s','{"items":[{"quantity":1}]}','buyer',now(),timezone('UTC',now()) - interval '6 minutes',true,0.6)`;
