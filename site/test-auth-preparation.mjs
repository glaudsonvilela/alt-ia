import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('./auth-bootstrap.js', import.meta.url), 'utf8');
async function bootstrap({ desktop = true, demo = true, fail = false } = {}) {
  const calls = [], scripts = [];
  let resolvePreparation;
  const preparation = fail ? Promise.reject(Error('unavailable')) : new Promise(resolve => { resolvePreparation = resolve; });
  // Attach a handler before a microtask can report the deliberate failure.
  preparation.catch(() => {});
  const element = () => ({ hidden: true, textContent: '', style: {}, dataset: {},
    addEventListener() {}, removeAttribute() {}, setAttribute() {},
    classList: { add() {}, remove() {}, contains() { return false; } } });
  const elements = new Map();
  const document = { querySelector(selector) { if (!elements.has(selector)) elements.set(selector, element()); return elements.get(selector); },
    createElement: element, addEventListener() {}, head: { append(node) { scripts.push(node); } },
    body: { classList: { remove() {} }, append() { assert.fail('Login must not display an error'); } } };
  const storage = { getItem() { return null; }, setItem() {}, removeItem() {} };
  const context = vm.createContext({ document, window: {}, sessionStorage: storage, localStorage: storage,
    crypto: { subtle: { async digest() { return new Uint8Array(32).buffer; } } }, TextEncoder, AbortSignal, setTimeout,
    matchMedia: () => ({ matches: desktop }), fetch: async (url, options) => {
      calls.push({ url, options });
      if (url === '/api/me') return { ok: true, json: async () => ({ email: 'demo@example.com',
        demo_wallet: demo ? { address: '0x'+'1'.repeat(40), simulated: true } : null }) };
      if (url === '/api/agent/prepare') return preparation;
      if (url === '/api/history') return { ok: true, json: async () => ({ conversations: [] }) };
      throw Error(`Unexpected request ${url}`);
    } });
  await vm.runInContext(source, context);
  return { context, calls, scripts, resolvePreparation };
}

test('login loads chat while the connected dApp prepares off-screen', async () => {
  const { context, calls, scripts, resolvePreparation } = await bootstrap();
  assert.equal(context.window.altIaAuthenticated, true);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0].src, /^\/app\.js/);
  assert.deepEqual(calls.map(call => call.url), ['/api/me', '/api/agent/prepare', '/api/history']);
  assert.equal(calls[1].options.body, '{}'); // Account identity only comes from the authenticated server.
  resolvePreparation({ ok: true });
  assert.equal(await context.window.altIaAgentPreparation, true);
});

test('unavailable preparation cannot prevent login or chat', async () => {
  const { context, scripts } = await bootstrap({ fail: true });
  assert.equal(scripts.length, 1);
  assert.equal(context.window.altIaAuthenticated, true);
  assert.equal(await context.window.altIaAgentPreparation, false);
});

test('mobile and disabled demo do not reserve a browser', async () => {
  for (const options of [{ desktop: false }, { demo: false }]) {
    const { calls, scripts } = await bootstrap(options);
    assert.equal(scripts.length, 1);
    assert.equal(calls.some(call => call.url === '/api/agent/prepare'), false);
  }
});
