import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

interface MigrationClient {
  connect(): Promise<void>;
  query(text: string, values?: unknown[]): Promise<{rowCount: number | null; rows: Array<{present: string | null}>}>;
  end(): Promise<void>;
}
const pg = createRequire(import.meta.url)("pg") as {
  Client: new (options: {connectionString: string}) => MigrationClient;
};
const migration = new URL(
  "../../../../prisma/migrations/20261215180000_knowledge_test_quota/migration.sql",
  import.meta.url
);
for (const check of ["RAG-05", "RAG-06", "RAG-07"])
  test(check + " additive schema rollback and slot constraints", async () => {
    const url = process.env.DASHBOARD_TEST_DATABASE_URL;
    if (
      !url ||
      new URL(url).hostname !== "127.0.0.1" ||
      new URL(url).pathname !== "/dashboard_test"
    )
      throw Error("local_postgres_required");
    const db = new pg.Client({ connectionString: url });
    await db.connect();
    const schema = "quota_" + randomUUID().replaceAll("-", "");
    try {
      await db.query("BEGIN");
      await db.query("CREATE SCHEMA " + schema);
      await db.query("SET LOCAL search_path TO " + schema);
      await db.query(await readFile(migration, "utf8"));
      const request = randomUUID();
      const save = (slot: number, id = request, cycle = "2026-12-01") =>
        db.query(
          "INSERT INTO knowledge_test_questions(merchant_id,cycle,request_id,slot,status) VALUES ('test',$1,$2,$3,'reserved')",
          [cycle, id, slot]
        );
      await save(1);
      if (check === "RAG-05")
        await assert.rejects(save(21, randomUUID()), { code: "23514" });
      if (check === "RAG-06") await assert.rejects(save(2), { code: "23505" });
      if (check === "RAG-07") {
        await save(1, request, "2027-01-01");
        assert.equal(
          (await db.query("SELECT * FROM knowledge_test_questions")).rowCount,
          2
        );
      }
      await db.query("ROLLBACK");
      assert.equal(
        (
          await db.query("SELECT to_regclass($1) AS present", [
            schema + ".knowledge_test_questions",
          ])
        ).rows[0]!.present,
        null
      );
    } finally {
      await db.end();
    }
  });
