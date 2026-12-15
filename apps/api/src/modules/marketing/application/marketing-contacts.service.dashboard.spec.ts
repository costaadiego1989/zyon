import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { marketingTestFixture } from "../marketing-test-fixture.js";
import { customerContacts } from "../customers.public-api.js";

const phone = "5511999900011";
const identityKey = "phone:" + createHash("sha256").update(phone).digest("hex");

test("CLI-04 verified WhatsApp contact without account or opt-in belongs only to its store", async t => {
  const f = marketingTestFixture();
  t.after(f.cleanup);
  const contact = f.contact({ phone, identityKey });
  await f.repository.transaction(f.merchantId, "save", tx => tx.saveContact(contact));
  const rows = await f.db.$queryRaw<Record<string, unknown>[]>(customerContacts(f.merchantId, true));
  assert.deepEqual(rows, [{contact_id: contact.id, account_id:null, phone, name:null, email:null,
    first_seen:new Date(f.now), last_seen:new Date(f.now)}]);
  assert.deepEqual(await f.db.$queryRaw(customerContacts("other-"+f.merchantId,true)), []);
  const denied = await f.db.$queryRaw<{phone:string|null}[]>(customerContacts(f.merchantId,false));
  assert.equal(denied[0].phone,null);
});

test("CLI-06 conflicting identity and merged records provide no phone", async t => {
  const f = marketingTestFixture();
  t.after(f.cleanup);
  const account = f.contact({accountId:"buyer",identityKey:"account:other",phone});
  await f.repository.transaction(f.merchantId, "save", async tx => {
    await tx.saveContact(account);
    await tx.saveContact(f.contact({mergedInto:account.id,identityKey,phone:"5511999900012"}));
  });
  assert.deepEqual(await f.db.$queryRaw(customerContacts(f.merchantId,true)), []);
});
