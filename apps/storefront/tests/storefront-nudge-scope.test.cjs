const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function fixture({ deferredUpdater = false } = {}) {
  let current = true, resolve, reject;
  const effects = [], timers = new Map(), updaters = [], calls = [];
  const pending = new Promise((yes, no) => { resolve = yes; reject = no; });
  const module = { exports: {} };
  const source = fs.readFileSync(path.join(__dirname, '../src/lib/handlers/conversation-nudge.handlers.ts'), 'utf8');
  const stubs = { '@/lib/trigger-messages': { getTriggerMessage: () => 'Fallback', TRIGGER_MESSAGES: {} },
    '@/lib/api/api-client': { checkoutApi: { generateNudge: (...args) => { calls.push(args); return pending; } } } };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020 } }).outputText,
    { module, exports: module.exports, require: name => { assert.ok(Object.hasOwn(stubs, name), name); return stubs[name]; },
      crypto: { randomUUID: () => 'synthetic-id' }, setTimeout: fn => { const key = {}; timers.set(key, fn); return key; },
      clearTimeout: key => timers.delete(key) });
  const params = { triggerEvent: 'idle_30_seconds', stage: 'browsing', merchantId: 'merchant', conversationId: 'conversation',
    agentMode: 'proactive', widgetConfig: {}, isCurrent: () => current,
    setMode: value => effects.push(['mode', value]), setIsLoading: value => effects.push(['loading', value]),
    setMessages: updater => deferredUpdater ? updaters.push(updater) : effects.push(['messages', updater([])]),
    canFireTrigger: () => true, recordTriggerFired: (...args) => effects.push(['record', ...args]) };
  return { params, effects, timers, updaters, calls, resolve, reject,
    fire: () => module.exports.handleFireNudge(params), invalidate: () => { current = false; },
    settle: async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); } };
}
test('an enabled custom idle message appears once in the cart even when generation is unavailable', () => {
  const f = fixture();
  f.params.stage = 'cart';
  f.params.widgetConfig = { enabledTriggers: ['idle_30_seconds'], triggerMessages: { idle_30_seconds: { message: 'Quer ajuda?' } } };
  f.fire();
  assert.equal(f.calls.length, 0);
  assert.equal(f.effects.find(e => e[0] === 'messages')[1][0].text, 'Quer ajuda?');
  const disabled = fixture();
  disabled.params.widgetConfig = { enabledTriggers: [] }; disabled.fire();
  assert.deepEqual(disabled.effects, []);
});

for (const outcome of ['success', 'error', 'timer']) test(`stale ${outcome} nudge cannot append a message or clear another scope loading`, async () => {
  const f = fixture(); f.fire(); assert.equal(f.calls.length, 1);
  f.invalidate(); f.effects.length = 0;
  if (outcome === 'success') f.resolve({ message: 'Late' });
  if (outcome === 'error') f.reject(new Error('synthetic'));
  if (outcome === 'timer') [...f.timers.values()][0]();
  await f.settle(); assert.deepEqual(f.effects, []);
});
test('initially stale nudge never records trigger, sends or projects', () => {
  const f = fixture(); f.invalidate(); f.fire();
  assert.deepEqual(f.effects, []); assert.deepEqual(f.calls, []); assert.equal(f.timers.size, 0);
});
test('deferred message updater checks scope at React application time', async () => {
  const f = fixture({ deferredUpdater: true }); f.fire(); f.resolve({ message: 'Own reply' }); await f.settle();
  assert.equal(f.updaters.length, 1); f.invalidate();
  const replacement = [{ id: 'new', text: 'New merchant' }];
  assert.strictEqual(f.updaters[0](replacement), replacement);
});
test('current nudge still reveals once and a late server response cannot duplicate timer fallback', async () => {
  const f = fixture(); f.fire(); [...f.timers.values()][0](); f.resolve({ message: 'Later' }); await f.settle();
  assert.equal(f.effects.filter(effect => effect[0] === 'messages').length, 1);
  assert.equal(f.effects.filter(effect => effect[0] === 'loading' && effect[1] === false).length, 1);
});
test('current nudge preserves synthetic server response and legacy missing-conversation fallback', async () => {
  const f = fixture(); f.fire(); f.resolve({ message: 'Current' }); await f.settle();
  assert.equal(f.effects.find(effect => effect[0] === 'messages')[1][0].text, 'Current');
  const g = fixture(); g.params.conversationId = null; g.fire();
  assert.equal(g.calls.length, 0); assert.equal(g.effects.find(effect => effect[0] === 'messages')[1][0].text, 'Fallback');
});
test('admission callback runs once before effects, never on cooldown or manual rejection', () => {
  const f = fixture(); let admitted = 0;
  f.params.onAdmitted = () => { assert.equal(f.effects.length, 0); admitted++; };
  f.fire(); assert.equal(admitted, 1);
  for (const reason of ['manual', 'cooldown']) {
    const g = fixture(); g.params.onAdmitted = () => assert.fail('rejected nudge must not acquire generation');
    if (reason === 'manual') g.params.agentMode = 'manual_only'; else g.params.canFireTrigger = () => false;
    g.fire(); assert.equal(g.effects.length, 0); assert.equal(g.calls.length, 0);
  }
});

function timedIdle(t, onTrigger, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const reports = [], triggered = [];
  const activity = options.activity ?? { lastActivityAt: 0, triggered: false };
  const load = (file, deps = {}) => {
    const module = { exports: {} };
    const source = fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8');
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
    const values = new Map();
    vm.runInNewContext(js.outputText, { module, exports: module.exports, Date, document: doc, setTimeout, clearTimeout,
      sessionStorage: { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) },
      require: name => { assert.ok(Object.hasOwn(deps, name), name); return deps[name]; } });
    return module.exports;
  };
  const triggers = load('triggers.ts', {
    '@/lib/conversation-access': { conversationFetch: async (...args) => { reports.push(args); } },
    '@/lib/buyer-auth': { getValidBuyer: () => null },
  });
  const start = () => {
    const cleanup = triggers.setupIdleTrigger({ idleSeconds: 180, merchantId: 'merchant', sessionId: 'conversation' },
      (name, episode) => { triggered.push([name, Date.now()]); return onTrigger?.(episode); }, activity);
    t.after(cleanup);
  };
  start();
  const emit = name => doc.dispatchEvent(new Event(name));
  return { activity, triggered, reports, start, emit, load, tick: ms => t.mock.timers.tick(ms),
    hide: value => { doc.hidden = value; emit('visibilitychange'); } };
}

test('Zyon_TIM_01', t => {
  const f = timedIdle(t);
  f.tick(179_000);
  f.emit('keydown');
  f.tick(179_999);
  assert.equal(f.activity.lastActivityAt, 179_000);
  assert.deepEqual(f.triggered, []);
  f.tick(1);
  assert.deepEqual(f.triggered, [['idle_30_seconds', 359_000]]);
  assert.equal(f.reports.length, 1);
});

test('Zyon_TIM_02', t => {
  const f = timedIdle(t);
  f.tick(179_000);
  f.hide(true);
  f.tick(100_000);
  assert.deepEqual(f.triggered, []);
  assert.equal(f.activity.triggered, false);
  f.hide(false);
  f.tick(0);
  assert.deepEqual(f.triggered, [['idle_30_seconds', 279_000]]);
  f.hide(true);
  f.hide(false);
  f.tick(200_000);
  assert.equal(f.reports.length, 1);
});

test('Zyon_TIM_04', t => {
  const f = timedIdle(t);
  f.tick(179_000);
  for (const event of ['scroll', 'mousemove', 'pointermove']) f.emit(event);
  assert.equal(f.activity.lastActivityAt, 0);
  f.tick(1000);
  assert.deepEqual(f.triggered, [['idle_30_seconds', 180_000]]);
});

test('Zyon_TIM_05', t => {
  let busy = true;
  const f = timedIdle(t, () => busy ? 'busy' : true);
  f.tick(180_000);
  assert.equal(f.activity.triggered, false);
  assert.equal(f.reports.length, 0);
  busy = false;
  f.tick(2000);
  assert.equal(f.reports.length, 1);
  assert.equal(f.activity.triggered, true);
  f.tick(200_000);
  assert.equal(f.reports.length, 1);
});

test('one reservation survives simultaneous callbacks and only a current presentation counts', async t => {
  const pending = [];
  const f = timedIdle(t, episode => new Promise(resolve => pending.push({ episode, resolve })));
  f.start();
  f.tick(180_000);
  assert.equal(pending.length, 1);
  assert.equal(f.reports.length, 0);
  assert.equal(pending[0].episode.isCurrent(), true);
  f.emit('input');
  assert.equal(pending[0].episode.isCurrent(), false);
  pending[0].resolve(true);
  await Promise.resolve();
  assert.equal(f.reports.length, 0);
  f.tick(180_000);
  assert.equal(pending.length, 2);
  pending[1].resolve(true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(f.reports.length, 1);
});

test('cooldown and configured maximum belong to the conversation even when the clock starts at zero', t => {
  const f = timedIdle(t);
  const tracker = f.load('intervention-tracker.ts');
  const can = (session = 'a') => tracker.canFireTrigger('shop', 'idle_30_seconds', 120_000, session, 5);
  for (let count = 0; count < 5; count++) {
    assert.equal(can(), true);
    tracker.recordTriggerFired('shop', 'idle_30_seconds', 'a');
    f.tick(119_999);
    assert.equal(can(), false);
    assert.equal(can('b'), true);
    f.tick(1);
  }
  assert.equal(can(), false);
  assert.equal(can('b'), true);
});
