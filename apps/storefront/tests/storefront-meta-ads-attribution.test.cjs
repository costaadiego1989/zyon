const { test } = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");
const path = require("node:path");
const source = require("node:fs").readFileSync(path.resolve(__dirname, "../src/lib/meta-ads-attribution.ts"), "utf8");
const api = {};
new Function("exports", ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
}}).outputText)(api);

const token = "v2.340cce75-d194-4bd7-8ee0-50d8dca0dcf1";
function fixture() {
  const storage = new Map();
  const calls = [];
  const state = {granted: false, fail: false, url: "https://store.test/store/a?zyon_ad="+token};
  const options = {
    merchantId: "a", storeKey: "a", consentVersion: "v3", consent: () => state.granted,
    cookies: () => "", now: Date.now, sourceUrl: () => state.url,
    storage: {getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k)},
    send: async (id, action, body, meta) => {
      calls.push({id, action, body, meta});
      if (state.fail) throw Error("network");
      return action === "revoke" ? {revoked: true} : {receiptId: "accepted"};
    },
  };
  return {calls, state, options, storage, reload: () => new api.MetaAdsAttributionClient(options)};
}

test("the conversation proxy forwards only a consented entry reference", async () => {
  const {runInNewContext} = require("node:vm");
  const src = require("node:fs").readFileSync(path.resolve(__dirname, "../src/app/api/storefront-conversations/route.ts"), "utf8");
  const calls = [];
  const route = {};
  runInNewContext(ts.transpileModule(src, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS}}).outputText, {
    exports: route, URL, AbortSignal, process: {env: {INTERNAL_SERVICE_TOKEN: "local"}},
    require: id => id === "next/server" ? {NextResponse: Response} : {normalizedLoopbackRequestOrigin: () => "https://store.test"},
    fetch: async (_, options) => { calls.push(JSON.parse(options.body)); return Response.json({conversation_id: "s1", conversation_token: "signed"}); },
  });
  for (const ad_consent of [false,true]) {
    const result = await route.POST(new Request("https://store.test/api/storefront-conversations", {
      method: "POST", headers: {origin: "https://store.test"}, body: JSON.stringify({merchant_id: "a", ad_consent, entry_reference: token}),
    }));
    assert.equal(result.status, 200);
  }
  assert.deepEqual(calls, [{merchant_id: "a"}, {merchant_id: "a", entry_reference: token}]);
});

test("Zyon_SAFE_03", async () => {
  const {calls, state, reload, storage} = fixture();
  const client = reload();
  await client.capture("s1");
  assert.deepEqual(calls, []);
  state.granted = true;
  state.fail = true;
  await client.capture("s1");
  assert.deepEqual(calls[0].body, {token, consent: true, consentVersion: "v3"});
  state.granted = false;
  await client.revoke();
  assert.equal(client.pendingRevocations(), 1);
  state.fail = false;
  const restored = reload();
  await restored.revoke();
  await restored.capture("s1");
  assert.deepEqual(calls.map(c => [c.id,c.action]), [["s1","attribution"],["s1","revoke"],["s1","revoke"]]);
  assert.equal(storage.size, 0);
});

test("an opaque URL remains scoped to its original conversation across rotations and reloads", async () => {
  const {calls, state, reload, storage} = fixture();
  state.granted = true;
  const client = reload();
  await client.capture("s1");
  await client.capture("s2");
  await reload().capture("s2");
  assert.deepEqual(calls.map(c => c.id), ["s1"]);
  assert.equal(JSON.stringify([...storage.values()]).includes(token), false);
  state.url += "&fbclid=another";
  await reload().capture("s2");
  assert.deepEqual(calls.map(c => c.id), ["s1", "s2"]);
});

test("withdraw while a request is pending, even if the server receipt is lost", async () => {
  const {state, reload, options, calls} = fixture();
  state.granted = true;
  const request = Promise.withResolvers();
  const started = Promise.withResolvers();
  const send = options.send;
  options.send = async (...args) => {
    if (args[1] !== "attribution") return send(...args);
    started.resolve();
    return request.promise;
  };
  const client = reload();
  const capture = client.capture("s1");
  await started.promise;
  state.granted = false;
  await client.revoke();
  request.reject(Error("late"));
  await capture;
  assert.deepEqual(calls.map(c => [c.id,c.action]), [["s1","revoke"]]);
});
