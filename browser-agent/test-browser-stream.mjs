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
class Socket extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.bufferedAmount = 0; this.frames = []; }
  send(frame) { this.frames.push(frame); }
  close() { this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
}
test('slow viewer has only two outstanding frames and resumes with the newest image', async () => {
  const { stream } = fixture(); const slow = new Socket(); const fast = new Socket();
  stream.addSocket(slow); stream.addSocket(fast);
  await new Promise(resolve => setTimeout(resolve, 5));
  for (let i = 1; i <= 120; i++) {
    stream.publish(Buffer.from(`frame-${i}`));
    fast.emit('message', Buffer.from(JSON.stringify({ type: 'ack', id: i })), false);
  }
  assert.equal(slow.frames.length, 2); assert.equal(fast.frames.length, 120);
  slow.emit('message', Buffer.from('{"type":"ack","id":999}'), false);
  assert.equal(slow.frames.length, 2); // Forged future ACKs cannot grant credits.
  slow.emit('message', Buffer.from('{"type":"ack","id":2}'), false);
  assert.equal(slow.frames.length, 3);
  assert.equal(slow.frames[2].readUInt32BE(0), 120);
  assert.equal(slow.frames[2].subarray(12).toString(), 'frame-120');
  await stream.close();
});
test('live input preserves agent control lock and returns only a receipt', async () => {
  const { stream, session } = fixture(); const viewer = new Socket();
  const typed = []; session.page.keyboard = { insertText: async value => typed.push(value) };
  stream.addSocket(viewer); await new Promise(resolve => setTimeout(resolve, 5));
  const send = id => viewer.emit('message', Buffer.from(JSON.stringify({type:'input',id,actions:[{path:'type',payload:{value:'USDC'}}]})), false);
  session.manualBlockedUntil = Date.now() + 5000;
  send(1); await stream.inputTail;
  assert.deepEqual(typed, []); assert.match(JSON.parse(viewer.frames.at(-1)).error, /agente ainda/);
  session.manualBlockedUntil = 0;
  send(2); await stream.inputTail;
  assert.deepEqual(typed, ['USDC']);
  assert.deepEqual(Object.keys(JSON.parse(viewer.frames.at(-1))).sort(), ['id','type','updated']);
  await stream.close();
});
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
