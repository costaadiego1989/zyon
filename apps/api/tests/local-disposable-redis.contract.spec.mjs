import assert from "node:assert/strict";
import test from "node:test";
import { assertOwnedRedisContainer, assertSyntheticRedisIdentity, createDisposableRedis, localRedisPidsLimit } from "./local-disposable-redis.mjs";
import { legacyPrismaSelection, legacyPrismaTestEnvironment } from "./legacy-prisma-disposable-guards.mjs";

const runId = "12345678-1234-1234-1234-123456789abc";
const id = "a".repeat(64);
const info = {
  Id: id, Name: `/aacp-auth-redis-${runId}`,
  Config: { Labels: { "com.zyon.auth-redis-test": runId } },
  HostConfig: { NetworkMode: "none", ReadonlyRootfs: true, PortBindings: {} },
  Mounts: [{ Type: "tmpfs" }],
};

test("only the fixed auth-me suite is admitted with the synthetic auth fixture", () => {
  const selected = legacyPrismaSelection(["--local-disposable", "--prisma-loopback-exec", "--suite=auth-me"]);
  assert.equal(selected.spec, "../src/modules/auth/presentation/auth-me.prisma-e2e-spec.ts");
  assert.equal(selected.fixture, "./fixtures/legacy-prisma/auth.sql");
  assert.equal(legacyPrismaTestEnvironment({ REDIS_URL: "redis://external", NODE_OPTIONS: "external" }).REDIS_URL, undefined);
});

test("Redis ownership requires exact ID, name, label and isolated storage/network", () => {
  assert.doesNotThrow(() => assertOwnedRedisContainer(info, id, runId));
  for (const invalid of [
    { ...info, Id: "b".repeat(64) }, { ...info, Name: "/foreign" },
    { ...info, Config: { Labels: { "com.zyon.auth-redis-test": "foreign" } } },
    { ...info, HostConfig: { ...info.HostConfig, NetworkMode: "bridge" } },
    { ...info, HostConfig: { ...info.HostConfig, ReadonlyRootfs: false } },
    { ...info, HostConfig: { ...info.HostConfig, PortBindings: { "6379/tcp": [{}] } } },
    { ...info, Mounts: [{ Type: "volume" }] },
  ]) assert.throws(() => assertOwnedRedisContainer(invalid, id, runId));
  assert.throws(() => assertOwnedRedisContainer(info, "a", runId));
});

const url = "redis://127.0.0.1:54321/0";
test("Redis process allowances retain the legacy default and admit only a bounded explicit service profile", async () => {
  assert.equal(localRedisPidsLimit(), 64);assert.equal(localRedisPidsLimit(64), 64);assert.equal(localRedisPidsLimit(256), 256);
  for (const value of [0, -1, 63, 65, 127, 128, 129, 255, 257, NaN, "128", null]) {
    assert.throws(() => localRedisPidsLimit(value), {message:"owned_redis_pids_limit_unsupported"});
    await assert.rejects(createDisposableRedis({pidsLimit:value}), {message:"owned_redis_pids_limit_unsupported"});
  }
  await assert.rejects(createDisposableRedis({unknown:true}), {message:"unknown_disposable_redis_option"});
  for (const limit of [64,256]) {
    const bounded={...info,HostConfig:{...info.HostConfig,PidsLimit:limit}};
    assert.doesNotThrow(() => assertOwnedRedisContainer(bounded,id,runId,limit));
    assert.throws(() => assertOwnedRedisContainer(bounded,id,runId,limit===64?256:64), error=>error instanceof assert.AssertionError&&error.message.startsWith("owned_redis_pids_limit_mismatch"));
  }
});

test("Redis admission requires exact loopback URL and persisted run marker", () => {
  assert.doesNotThrow(() => assertSyntheticRedisIdentity(url, runId, runId));
  for (const invalid of ["redis://localhost:54321/0", "redis://external:54321/0",
    "redis://127.0.0.1:6379/0", "redis://127.0.0.1:54321/1", url + "?x=1", url + "#x",
    "redis://user:pass@127.0.0.1:54321/0", "rediss://127.0.0.1:54321/0"])
    assert.throws(() => assertSyntheticRedisIdentity(invalid, runId, runId));
  for (const marker of [null, "", "foreign"]) assert.throws(() => assertSyntheticRedisIdentity(url, runId, marker));
  assert.throws(() => assertSyntheticRedisIdentity(url, "foreign", "foreign"));
});
