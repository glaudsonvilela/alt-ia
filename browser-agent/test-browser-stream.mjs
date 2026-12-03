import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BrowserStream } from './browser-stream.js';

class Response extends EventEmitter {
  constructor() { super();this.frames = [];this.writableLength = 0; }
  writeHead(code, headers) { this.code = code;this.headers = headers; }
  write(data) { this.frames.push(data); }
  end() { this.destroyed = true;this.emit('close'); }
}
function fixture() {
  const cds = [];
  const page = () => ({ isClosed: () => false, bringToFront: async () => {} });
  const session = { page: page(), context: { async newCDPSession() {
    const cdp = new EventEmitter();cdp.calls = [];cdp.send = async (...args) => cdp.calls.push(args);
    cdp.detach = async () => { cdp.detached = true; };cds.push(cdp);return cdp;
  } } };
  return { session, cds, page, stream: new BrowserStream(session) };
}
test('shares capture, drops backpressure and acknowledges every compositor frame', async () => {
  const { stream, cds } = fixture();const fast = new Response();const slow = new Response();
  stream.add(fast);stream.add(slow);await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(cds.length, 1);slow.writableLength = 200000;
  cds[0].emit('Page.screencastFrame', { data: Buffer.from('jpeg').toString('base64'), sessionId: 7 });
  assert.equal(fast.frames.length, 1);assert.equal(slow.frames.length, 0);
  assert.ok(cds[0].calls.some(([name]) => name === 'Page.screencastFrameAck'));
  fast.end();assert.ok(!cds[0].detached);slow.end();await stream.stop();assert.ok(cds[0].detached);
});
test('switches capture target and rejects stale frames from the previous tab', async () => {
  const { stream, cds, session, page } = fixture();const viewer = new Response();stream.add(viewer);
  await new Promise(resolve => setTimeout(resolve, 5));session.page = page();await stream.sync();
  cds[0].emit('Page.screencastFrame', { data: 'b2xk', sessionId: 1 });assert.equal(viewer.frames.length, 0);
  cds[1].emit('Page.screencastFrame', { data: 'bmV3', sessionId: 2 });assert.equal(viewer.frames.length, 1);
  assert.ok(cds[0].detached);await stream.close();assert.ok(viewer.destroyed);
});
