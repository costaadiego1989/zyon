import test from "node:test";
import assert from "node:assert/strict";
import { applicationFixture } from "./__tests__/fixture.js";
import {
  approveImage,
  requireApprovedImages,
} from "./media-approval.service.js";
async function fixture(balance: number) {
  const f = await applicationFixture();
  await f.repo.mutate("store-a", [], (s) => {
    s.credits.monthlyAvailable = balance;
    s.credits.pendingApprovals = { image: true };
    s.media.image = {
      id: "image",
      campaignId: "campaign",
      productId: "p",
      variantId: "v",
      productVersion: "1",
      url: "https://example.test/a",
      createdAt: f.clock().toISOString(),
    };
    s.media.legacy = { ...s.media.image, id: "legacy" };
    return { result: null };
  });
  return {
    ...f,
    approve: (id = "image") =>
      approveImage(f.repo, f.commerce, f.clock, "store-a", "owner", id),
  };
}
test("ADS-05 ADS-06 approval consumes exactly three quarters once and never publishes", async (t) => {
  const f = await fixture(0.75);
  t.after(f.close);
  const before = await f.repo.read("store-a");
  assert.throws(() => requireApprovedImages(before, [before.media.image]), {
    code: "media_approval_required",
  });
  await Promise.all([f.approve(), f.approve()]);
  const after = await f.repo.read("store-a");
  requireApprovedImages(after, [after.media.image]);
  assert.equal(after.credits.monthlyAvailable, 0);
  assert.equal(
    Object.values(after.credits.reservations).filter((r) => r.used === 0.75)
      .length,
    1
  );
  assert.deepEqual(after.executions, before.executions);
  assert.equal(
    (await f.repo.listRecords("store-a", "audit")).filter((r) =>
      r.key.startsWith("media-approval:")
    ).length,
    1
  );
});
test("ADS-07 approval remains pending after insufficient balance", async (t) => {
  const f = await fixture(0.5);
  t.after(f.close);
  await assert.rejects(f.approve(), { code: "image_credits_insufficient" });
  const after = await f.repo.read("store-a");
  assert.equal(after.credits.pendingApprovals?.image, true);
  assert.equal(after.credits.monthlyAvailable, 0.5);
});
test("ADS-05 legacy media and unrelated stores never incur new charges", async (t) => {
  const f = await fixture(1);
  t.after(f.close);
  assert.equal((await f.approve("legacy")).monthlyAvailable, 1);
  await assert.rejects(f.approve("missing"), { code: "media_not_found" });
  assert.equal((await f.repo.read("store-b")).credits.monthlyAvailable, 0);
});
