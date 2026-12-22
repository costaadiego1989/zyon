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

function productionIdle(t, policy = { mode: 'ai', revision: 4 }) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const calls = [], effects = [], messages = [];
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const transcript = { current: true, allowed: true };
  const conversationFetch = (session, url, request) => new Promise((resolve, reject) => {
    calls.push({ session, url, body: JSON.parse(request().body), reject,
      respond: (value, status = 201) => resolve(Response.json(value, { status })) });
  });
  const load = (file, deps = {}) => {
    const module = { exports: {} };
    const source = fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8');
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    vm.runInNewContext(js.outputText, { module, exports: module.exports, Date, setTimeout, clearTimeout, process: { env: {} },
      crypto: { randomUUID: () => 'one-id' }, require: id => deps[id] ?? {} });
    return module.exports;
  };
  const client = load('api/api-client.ts', { '../conversation-access': { conversationFetch } });
  const handler = load('handlers/conversation-nudge.handlers.ts', {
    '@/lib/trigger-messages': { getTriggerMessage: () => 'legacy', TRIGGER_MESSAGES: {} },
    '@/lib/api/api-client': client,
  });
  const params = { merchantId: 'merchant', conversationId: 'session', stage: 'cart', triggerEvent: 'idle_30_seconds',
    widgetConfig: { idlePolicy: policy, triggerMessages: { idle_30_seconds: { message: 'legacy', couponCode: 'untrusted' } } },
    isCurrent: () => transcript.current, canFireTrigger: () => transcript.allowed, recordTriggerFired: () => effects.push('record'),
    setMode: mode => effects.push(mode), setIsLoading: value => effects.push(value),
    setMessages: update => { const next = update(messages); messages.splice(0, messages.length, ...next); },
  };
  return { fire: () => handler.handleFireNudge(params), calls, transcript, messages, effects, params, settle,
    tick: async ms => { t.mock.timers.tick(ms); await settle(); } };
}

test('Zyon_IDL_10', async t => {
  const f = productionIdle(t);
  const delivered = f.fire();
  assert.equal(f.calls.length, 1);
  const call = f.calls[0];
  assert.equal(call.session, 'session');
  assert.match(call.url, /\/storefront\/nudge$/);
  assert.deepEqual(call.body, { conversation_id: 'session', merchant_id: 'merchant', trigger: 'idle_30_seconds', revision: 4 });
  await f.tick(5999);
  assert.deepEqual(f.messages, []);
  assert.deepEqual(f.effects, []);
  await f.tick(1);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[1].body, { ...call.body, fallback_only: true });
  call.respond({ revision: 4, message: 'Tarde', stage: 'cart' });
  await f.settle();
  assert.deepEqual(f.messages, []);
  f.calls[1].respond({ revision: 4, message: 'Posso ajudar você a revisar a compra?', stage: 'cart' });
  assert.equal(await delivered, true);
  assert.deepEqual(f.messages.map(m => m.text), ['Posso ajudar você a revisar a compra?']);
  assert.equal(f.effects.filter(x => x === 'record').length, 1);
});

function renderSurfaces(messages, open) {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const root = path.resolve(__dirname, '../../..');
  const load = file => {
    const source = fs.readFileSync(file, 'utf8');
    const module = { exports: {} };
    const js = ts.transpileModule(source, { fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
    vm.runInNewContext(js.outputText, { module, exports: module.exports,
      require: id => id.startsWith('.') ? load(path.resolve(path.dirname(file), id + '.ts')) : require(id) });
    return module.exports;
  };
  const { IdleMessage, cartAssistance } = load(path.resolve(root, 'apps/storefront/src/components/conversation/IdleMessage.tsx'));
  const { CartSheet } = load(path.resolve(root, 'packages/checkout-ui/src/CartSheet.tsx'));
  const chat = renderToStaticMarkup(React.createElement(IdleMessage, { message: messages.at(-1) }));
  const cart = renderToStaticMarkup(React.createElement(CartSheet, { open, assistance: cartAssistance(messages.at(-1)),
    cart: { items: [{ name: 'Item', variantId: 'v', quantity: 1, unitPrice: 500 }], itemCount: 1, total: 500, subtotal: 500 } }));
  return { chat, cart };
}

test('Zyon_TIM_03', async t => {
  const text = 'Quer revisar **comigo**?';
  const f = productionIdle(t, { mode: 'fixed', revision: 2, text });
  const delivered = f.fire();
  f.fire();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].body.revision, 2);
  assert.equal(f.calls[0].body.fallback, undefined);
  f.calls[0].respond({ message: text, revision: 2, stage: 'cart' });
  assert.equal(await delivered, true);
  assert.deepEqual(f.messages.map(m => [m.role, m.text, m.ephemeral]), [['agent', text, true]]);
  assert.equal(f.effects.filter(x => x === 'record').length, 1);
  assert.equal(f.effects.filter(x => x === 'chat').length, 1);
  const { chat, cart } = renderSurfaces(f.messages, true);
  assert.ok(chat.includes(text));
  assert.ok(cart.includes('aria-label="Carrinho"'));
  assert.ok(cart.includes('role="status"'));
  assert.ok(cart.includes(text));
  assert.equal(renderSurfaces(f.messages, false).cart, '');
});

for (const scenario of ['stale reply', 'policy edited', 'buyer returned', 'human', 'cooldown', 'timeout conflict']) {
  test('abandon without consuming the intervention when ' + scenario, async t => {
    const f = productionIdle(t);
    const delivered = f.fire();
    if (scenario === 'policy edited') f.params.widgetConfig.idlePolicy.revision++;
    if (scenario === 'buyer returned') f.transcript.current = false;
    if (scenario === 'cooldown') f.transcript.allowed = false;
    if (scenario === 'timeout conflict') {
      await f.tick(6000);
      f.calls[1].respond({ message: 'idle_revision_conflict' }, 409);
    }
    f.calls[0].respond({ revision: scenario === 'stale reply' ? 3 : 4, stage: 'cart', message: 'Tarde!' },
      scenario === 'human' ? 409 : 201);
    assert.equal(await delivered, false);
    await f.tick(6000);
    assert.deepEqual(f.messages, []);
    assert.deepEqual(f.effects, []);
    assert.equal(f.calls.length, scenario === 'timeout conflict' ? 2 : 1);
  });
}

test('unavailable generation checks eligibility before presenting one browsing fallback', async t => {
  const f = productionIdle(t);
  f.params.stage = 'browsing';
  const delivered = f.fire();
  f.calls[0].reject(new Error('offline'));
  await f.settle();
  assert.equal(f.calls[1].body.fallback_only, true);
  f.calls[1].respond({ message: 'Posso ajudar você a escolher?', stage: 'browsing', revision: 4 });
  assert.equal(await delivered, true);
  await f.tick(6000);
  assert.deepEqual(f.messages.map(m => m.text), ['Posso ajudar você a escolher?']);
  assert.equal(f.calls.length, 2);
});

test('expired access never replays the request as a timeout fallback', async t => {
  const f = productionIdle(t);
  const delivered = f.fire();
  f.calls[0].reject(new Error('conversation_session_expired'));
  await f.settle();
  assert.equal(f.calls.length, 1);
  assert.equal(await delivered, false);
  assert.deepEqual(f.effects, []);
});

test('a version conflict refreshes settings without consuming an intervention', async t => {
  const f = productionIdle(t);
  let refreshes = 0;
  f.params.refreshPolicy = () => { refreshes++; };
  const delivered = f.fire();
  f.calls[0].respond({ message: 'idle_revision_conflict' }, 409);
  assert.equal(await delivered, false);
  assert.equal(refreshes, 1);
  assert.deepEqual(f.effects, []);
});

test('a manual handoff or disabled channel while awaiting a reply invalidates it', async t => {
  const f = productionIdle(t);
  for (const change of [{ mode: 'manual_only' }, { mode: 'proactive', enabledTriggers: [] }]) {
    const delivered = f.fire();
    Object.assign(f.params.widgetConfig, change);
    f.calls.at(-1).respond({ revision: 4, stage: 'cart', message: 'Quer ajuda?' });
    assert.equal(await delivered, false);
    f.params.widgetConfig.mode = 'proactive';
  }
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.effects, []);
});

test('the preexisting customized template still avoids generation and keeps its suffix', async t => {
  const f = productionIdle(t, { mode: 'legacy', revision: 0 });
  const delivered = f.fire();
  assert.equal(f.calls[0].body.fallback_only, true);
  f.calls[0].respond({ revision: 0, stage: 'cart', message: 'Reserva' });
  assert.equal(await delivered, true);
  assert.equal(f.messages[0].text, 'legacy 🎁 Use o cupom **untrusted** para conferir as condições do seu carrinho.');
  assert.equal(f.messages[0].idleRevision, undefined);
  assert.equal(f.calls.length, 1);
});

test('opening the native cart forwards the exact fixed message to the sheet', () => {
  let sheetOpen = false;
  const cart = { cartId: 'conversation', itemCount: 1, total: 5, items: [{ name: 'Item', quantity: 1, unitPrice: 5 }] };
  const text = 'Quer revisar **comigo**?';
  const render = (filename, deps) => {
    const source = fs.readFileSync(path.resolve(__dirname, filename), 'utf8');
    const module = { exports: {} };
    const js = ts.transpileModule(source, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
    vm.runInNewContext(js.outputText, { module, exports: module.exports, require: name => deps[name] ?? require(name) });
    return module.exports;
  };
  const hooks = { useRef: current => ({ current }), useState: initial => [initial, () => {}], useEffect: () => {} };
  const { CartFAB } = render('../../../packages/checkout-ui/src/CartFAB.tsx', { react: hooks });
  const CartSheet = () => null;
  const Panel = render('../src/components/CheckoutWidgetPanel.tsx', {
    react: { ...hooks, useState: () => [sheetOpen, value => { sheetOpen = value; }] },
    '@/lib/cart-store': { useCart: () => ({ cart }) }, '@/lib/api/api-client': {}, '@zyon/checkout-ui': { CartFAB, CartSheet },
    '@/lib/widget-config': { useWidgetConfig: () => ({ config: {} }) },
  }).default;
  const panel = () => Panel({ assistance: text }).props.children;
  const [fab, closedSheet] = panel();
  assert.equal(closedSheet.props.open, false);
  const button = fab.type(fab.props).props.children.find(child => child.type === 'button');
  button.props.onClick();
  const opened = panel().find(child => child.type === CartSheet);
  assert.equal(opened.props.open, true);
  assert.equal(opened.props.assistance, text);
});
