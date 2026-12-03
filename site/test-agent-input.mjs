import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentInput, remotePoint, wheelPixels } from './agent-input.js';

test('slow network preserves every wheel delta while combining bursts', async () => {
  const sent = []; let release;
  const gate = new Promise(resolve => { release = resolve; });
  const input = new AgentInput(async (path, payload) => { sent.push([path, payload]); if (sent.length === 1) await gate; });
  input.push('scroll', { x: 100, y: 200, dx: 0, dy: 12 });
  const done = input.flush();
  for (let i = 0; i < 40; i++) input.push('scroll', { x: 100, y: 200, dx: 2, dy: 12 });
  release(); await done; input.clear();
  assert.equal(sent.length, 2);
  assert.equal(sent.reduce((sum, [, p]) => sum + p.dy, 0), 41 * 12);
  assert.equal(sent[1][1].dx, 80);
});

test('typing, click and key order survives batching; paste stays bounded', async () => {
  const sent = []; const input = new AgentInput(async (path, payload) => sent.push([path, payload]));
  input.push('manual-click', { x: 10, y: 10 });
  for (const value of 'USDC') input.push('type', { value });
  input.push('key', { key: 'Enter' });
  input.push('type', { value: 'x'.repeat(500) });
  input.push('type', { value: 'y' });
  await input.flush(); input.clear();
  assert.deepEqual(sent.map(([path]) => path), ['manual-click', 'type', 'key', 'type', 'type']);
  assert.equal(sent[1][1].value, 'USDC');
});

test('an expired session discards queued actions instead of replaying later', async () => {
  const sent = []; const errors = [];
  const input = new AgentInput(async path => { sent.push(path); throw Error('expired'); }, error => errors.push(error));
  input.push('manual-click', { x: 10, y: 10 }); input.push('type', { value: 'secret' });
  await input.flush(); input.clear();
  assert.deepEqual(sent, ['manual-click']); assert.equal(errors.length, 1); assert.equal(input.pending.length, 0);
});

test('wheel units and letterboxed click coordinates match the remote viewport', () => {
  assert.deepEqual(wheelPixels({ deltaMode: 1, deltaX: 0, deltaY: 3 }), { dx: 0, dy: 48 });
  assert.deepEqual(wheelPixels({ deltaMode: 2, deltaX: 0, deltaY: -1 }), { dx: 0, dy: -720 });
  const rect = { left: 0, top: 0, width: 640, height: 500 };
  assert.equal(remotePoint(rect, 200, 10), null);
  assert.deepEqual(remotePoint(rect, 320, 250), { x: 640, y: 360 });
});
