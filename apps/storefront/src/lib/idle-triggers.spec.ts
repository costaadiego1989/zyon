import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
function load(relative: string, dependencies: Record<string, unknown>) {
  const source = ts.transpileModule(fs.readFileSync(new URL(relative, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} as any };
  new Function("require", "module", "exports", source)((name: string) => {
    if (!(name in dependencies)) throw Error("Unexpected dependency " + name);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}

test("buyer activity does not reset the intervention limit for an ongoing conversation", t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    get length() { return values.size; }, key: (index: number) => [...values.keys()][index],
    getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "sessionStorage", previous); else Reflect.deleteProperty(globalThis, "sessionStorage"); });
  const tracker = load("./intervention-tracker.ts", {});
  const canFire = (id: string) => tracker.canFireTrigger("shop", "idle_30_seconds", 0, id, 2);
  assert.equal(canFire("a"), true);
  tracker.recordTriggerFired("shop", "idle_30_seconds", "a");
  tracker.noteActivity("shop");
  assert.equal(canFire("a"), true);
  tracker.recordTriggerFired("shop", "idle_30_seconds", "a");
  tracker.noteActivity("shop");
  assert.equal(canFire("a"), false);
  assert.equal(canFire("b"), true);
});

test("pointer drift and a background tab never consume an idle message while a reply is pending", t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  const doc = Object.assign(new EventTarget(), { hidden: false });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  const events: unknown[] = [];
  const { setupIdleTrigger } = load("./triggers.ts", {
    "@/lib/conversation-access": { conversationFetch: (...args: unknown[]) => { events.push(args); return Promise.resolve(); } },
    "@/lib/buyer-auth": { getValidBuyer: () => null },
  });
  let calls = 0;
  const cleanup = setupIdleTrigger({ idleSeconds: 10, sessionId: "session", merchantId: "shop" },
    () => ++calls === 1 ? "busy" : undefined);
  t.after(() => { cleanup(); if (previous) Object.defineProperty(globalThis, "document", previous); else Reflect.deleteProperty(globalThis, "document"); });
  t.mock.timers.tick(9000); doc.dispatchEvent(new Event("mousemove"));
  doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange")); t.mock.timers.tick(1001);
  assert.equal(calls, 0);
  doc.hidden = false; doc.dispatchEvent(new Event("visibilitychange")); t.mock.timers.tick(0);
  assert.equal(calls, 1); assert.equal(events.length, 0);
  t.mock.timers.tick(2000); t.mock.timers.tick(20000);
  assert.equal(calls, 2); assert.equal(events.length, 1);
});

for (const idleSeconds of [600, undefined]) test(idleSeconds ? "configured idle duration resets on buyer activity" : "idle default is180 seconds and cleanup cancels the timer", t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const priorDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const document = new EventTarget();
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  let cleanup = () => {};
  t.after(() => { cleanup(); if (priorDocument) Object.defineProperty(globalThis, "document", priorDocument); else Reflect.deleteProperty(globalThis, "document"); });
  const events: any[] = [], nudges: string[] = [];
  const triggers = load("./triggers.ts", { "@/lib/conversation-access": { conversationFetch: (...args: unknown[]) => {
    events.push(args); return Promise.resolve();
  } }, "@/lib/buyer-auth": { getValidBuyer: () => null } });
  const effects = load("./viewmodels/useConversationViewModel/effects.ts", { react: {
    useRef: (current: unknown) => ({ current }), useEffect: (effect: () => () => void) => { cleanup = effect(); },
  }, "@/lib/triggers": triggers, "@/lib/analytics": { trackPurchase: () => {} } });
  const session = { current: "conversation-a" };
  effects.useNudgeTriggers("athom", session, (name: string) => nudges.push(name), idleSeconds);
  if (idleSeconds) { t.mock.timers.tick(180000); document.dispatchEvent(new Event("keydown")); }
  const duration = (idleSeconds ?? 180) * 1000;
  t.mock.timers.tick(duration - 1);
  assert.deepEqual(nudges, []);
  session.current = "conversation-current";
  t.mock.timers.tick(1);
  assert.deepEqual(nudges, ["idle_30_seconds"]);
  assert.equal(events.length, 1);
  assert.match(events[0][1], /conversations\/conversation-current\/events$/);
  assert.equal(JSON.parse(events[0][2].body).merchant_id, "athom");
  assert.equal(JSON.parse(events[0][2].body).event, "idle_30_seconds");
  document.dispatchEvent(new Event("click")); cleanup();
  t.mock.timers.tick(duration);
  assert.equal(events.length, 1);
});

for (const scenario of [{ initial: undefined, next: 240, changedAt: 70000 }, { initial: 600, next: 120, changedAt: 150000 }]) {
  test(`configured idle duration preserves activity when policy changes to${scenario.next} seconds`, t => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
    const priorDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    const document = new EventTarget();
    Object.defineProperty(globalThis, "document", { configurable: true, value: document });
    let cleanup = () => {}, index = 0, previousDeps: unknown[] = [];
    const refs: Array<{ current: any }> = [], events: any[] = [], nudges: string[] = [];
    t.after(() => { cleanup(); if (priorDocument) Object.defineProperty(globalThis, "document", priorDocument); else Reflect.deleteProperty(globalThis, "document"); });
    const triggers = load("./triggers.ts", { "@/lib/conversation-access": { conversationFetch: (...args: unknown[]) => {
      events.push(args); return Promise.resolve();
    } }, "@/lib/buyer-auth": { getValidBuyer: () => null } });
    const effects = load("./viewmodels/useConversationViewModel/effects.ts", { react: {
      useRef: (current: unknown) => refs[index++] ?? (refs[index - 1] = { current }),
      useEffect: (effect: () => () => void, deps: unknown[]) => {
        if (deps.length === previousDeps.length && deps.every((value, i) => Object.is(value, previousDeps[i]))) return;
        cleanup(); cleanup = effect(); previousDeps = deps;
      },
    }, "@/lib/triggers": triggers, "@/lib/analytics": { trackPurchase: () => {} } });
    const session = { current: "owned-conversation" };
    const render = (seconds: number | undefined, merchant = "athom") => {
      index = 0; effects.useNudgeTriggers(merchant, session, (name: string) => nudges.push(name), seconds);
    };
    render(scenario.initial); t.mock.timers.tick(10000); document.dispatchEvent(new Event("keydown"));
    t.mock.timers.tick(scenario.changedAt - 10000); assert.deepEqual(nudges, []); render(scenario.next);
    const remaining = Math.max(0, 10000 + scenario.next * 1000 - scenario.changedAt);
    if (remaining) { t.mock.timers.tick(remaining - 1); assert.deepEqual(nudges, []); t.mock.timers.tick(1); }
    else t.mock.timers.tick(0);
    assert.deepEqual(nudges, ["idle_30_seconds"]); assert.equal(events.length, 1);
    assert.equal(JSON.parse(events[0][2].body).metadata.timestamp, new Date(Math.max(scenario.changedAt, 10000 + scenario.next * 1000)).toISOString());
    render(scenario.next + 60); t.mock.timers.tick((scenario.next + 60) * 1000);
    assert.equal(events.length, 1, "a configuration update is not a new period of buyer activity");
    document.dispatchEvent(new Event("click")); t.mock.timers.tick((scenario.next + 60) * 1000 - 1);
    assert.equal(events.length, 1); t.mock.timers.tick(1); assert.equal(events.length, 2);
    render(scenario.next + 60, "other"); t.mock.timers.tick((scenario.next + 60) * 1000 - 1);
    assert.equal(events.length, 2); t.mock.timers.tick(1); assert.equal(events.length, 3);
    assert.equal(JSON.parse(events[2][2].body).merchant_id, "other");
  });
}
