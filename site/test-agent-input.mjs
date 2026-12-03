import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentInput, remotePoint, wheelPixels } from './agent-input.js';

test('wheel input streams ahead of network receipts, bounded, with a click barrier', async () => {
  const batches = []; const releases = [];
  const input = new AgentInput(null, assert.fail, actions => {
    batches.push(actions); return new Promise(resolve => releases.push(resolve));
  });
  input.push('scroll', { x: 100, y: 200, dx: 0, dy: 10 });
  const done = input.flush();
  for (let i = 0; i < 8; i++) {
    await new Promise(resolve => setTimeout(resolve, 18));
    input.push('scroll', { x: 100, y: 200, dx: 0, dy: 10 });
  }
  assert.equal(batches.length, 8); // The previous transport stopped at one.
  input.push('manual-click', { x: 100, y: 200 });
  releases.splice(0).forEach(release => release());
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(batches.every(batch => batch.every(item => item.path === 'scroll')));
  releases.splice(0).forEach(release => release());
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(batches.at(-1)[0].path, 'manual-click');
  releases.splice(0).forEach(release => release());
  await done; input.clear();
  assert.equal(batches.flat().filter(a => a.path === 'scroll').reduce((sum, a) => sum + a.payload.dy, 0), 90);
});

test('failed pipelined movement prevents a later click from being sent', async () => {
  const batches = []; let reject;
  const errors = [];
  const input = new AgentInput(null, error => errors.push(error), actions => {
    batches.push(actions); return new Promise((_, fail) => { reject = fail; });
  });
  input.push('scroll', { x: 10, y: 10, dx: 0, dy: 10 });
  const done = input.flush();
  input.push('manual-click', { x: 10, y: 10 });
  reject(Error('disconnected')); await done; input.clear();
  assert.equal(batches.length, 1); assert.equal(errors.length, 1);
});

test('interleaved hover and wheel jitter cannot create seconds of queued requests', async () => {
  const sent = []; let release;
  const gate = new Promise(resolve => { release = resolve; });
  const input = new AgentInput(async (path, payload) => { sent.push([path, payload]); if (sent.length === 1) await gate; });
  input.push('manual-move', { x: 100, y: 200 });
  const done = input.flush();
  for (let i = 0; i < 80; i++) {
    input.push('manual-move', { x: 100 + i % 3, y: 200 });
    input.push('scroll', { x: 100 + i % 3, y: 200, dx: 0, dy: 4 });
  }
  input.push('manual-click', { x: 100, y: 220 });
  assert.equal(input.pending.length, 2);
  release(); await done; input.clear();
  assert.equal(sent.length, 3); assert.equal(sent[1][1].dy, 320);
});

test('one round trip carries mixed input while clicks and keystrokes keep order', async () => {
  const batches = [];
  const input = new AgentInput(() => assert.fail('single transport'), undefined, async actions => batches.push(actions));
  input.push('manual-click', { x: 10, y: 10 });
  input.push('type', { value: 'USDC' });
  input.push('key', { key: 'Enter' });
  input.push('scroll', { x: 100, y: 200, dx: 0, dy: 20 });
  await input.flush(); input.clear();
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].map(item => item.path), ['manual-click', 'type', 'key', 'scroll']);
});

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
