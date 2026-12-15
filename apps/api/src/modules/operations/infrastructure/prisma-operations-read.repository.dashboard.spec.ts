import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { marketingTestFixture } from "../../marketing/marketing-test-fixture.js";
import { customerPage } from "./customer-page.js";

async function fixture(t: TestContext) {
  const f = marketingTestFixture();
  const { db, merchantId, now } = f;
  t.after(async () => {
    await db.checkoutSession.deleteMany({ where: { merchantId } });
    await f.cleanup();
  });
  for (const buyer of ["a", "b", "b", "c"]) {
    const id = randomUUID();
    const customer = JSON.stringify({
      fullName: "Nome " + buyer,
      email: buyer + "@example.test",
      phone: "5511988881111",
      phone_verified: buyer === "a",
    });
    await db.$executeRaw`INSERT INTO checkout_sessions
      (id,merchant_id,session_id,global_user_id,conversation_id,cart,customer,created_at,updated_at)
      VALUES (${id},${merchantId},${id},${buyer},${id},'{}',${customer}::jsonb,${new Date(
      now
    )},${new Date(now)})`;
  }
  await f.repository.transaction(merchantId, "save", (tx) =>
    tx.saveContact(
      f.contact({
        accountId: "a",
        identityKey: "account:a",
        phone: "5511988881111",
      })
    )
  );
  return {
    db,
    query: {
      merchantId,
      allowPhone: true,
      offset: 0,
      limit: 2,
      sort: "name" as const,
      dir: "asc" as const,
      term: "",
    },
  };
}
test("CLI-01 search across pages by name, email and verified phone within dates", async (t) => {
  const { db, query } = await fixture(t);
  for (const [term, name] of [
    ["NOME C", "Nome c"],
    ["b@", "Nome b"],
    ["(11) 98888-1111", "Nome a"],
  ]) {
    const result = await customerPage(db, { ...query, term });
    assert.equal(result.total, 1);
    assert.equal(result.rows[0].profile.full_name, name);
  }
  assert.equal(
    (await customerPage(db, { ...query, from: new Date("2027-01-01") })).total,
    0
  );
  assert.equal(
    (await customerPage(db, { ...query, term: "8888", allowPhone: false }))
      .total,
    0
  );
});
test("CLI-02 merge accounts and page stably at equal timestamps, including empty pages", async (t) => {
  const { db, query } = await fixture(t);
  const input = { ...query, sort: "lastSeen" as const };
  const first = await customerPage(db, input);
  const second = await customerPage(db, { ...input, offset: 2 });
  assert.equal(first.total, 3);
  assert.equal(first.rows.length, 2);
  assert.equal(second.rows.length, 1);
  assert.equal(
    new Set([...first.rows, ...second.rows].map((r) => r.id)).size,
    3
  );
  assert.deepEqual(await customerPage(db, input), first);
  assert.deepEqual(await customerPage(db, { ...input, offset: 4 }), {
    total: 3,
    rows: [],
  });
});
