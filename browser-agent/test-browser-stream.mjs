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
test('measured round trip fills a bounded frame window and congestion shrinks it', async () => {
  const { stream } = fixture(); const socket = new Socket();stream.addSocket(socket);
  await new Promise(resolve => setTimeout(resolve, 5));
  stream.publish(Buffer.from('first'));
  const viewer = stream.sockets.get(socket);viewer.outstanding.set(1,Date.now()-80);
  socket.emit('message',Buffer.from('{"type":"ack","id":1}'),false);
  assert.equal(viewer.credits,6);
  for(let i=0;i<100;i++) stream.publish(Buffer.from('newest'));
  assert.equal(viewer.outstanding.size,6);
  const id=viewer.sent;viewer.outstanding.set(id,Date.now()-250);
  socket.emit('message',Buffer.from(JSON.stringify({type:'ack',id})),false);
  assert.equal(viewer.credits,2);
  assert.equal(socket.frames.at(-1).readUInt32BE(0),stream.sequence);
  await stream.close();
});
test('four pipelined motion commands execute in arrival order', async () => {
  const { stream,session } = fixture();const socket = new Socket();const seen=[];
  session.page.mouse={move:async(x)=>{await new Promise(r=>setTimeout(r,5));seen.push(x);}};
  stream.addSocket(socket);await new Promise(r=>setTimeout(r,5));
  for(let id=1;id<=4;id++)socket.emit('message',Buffer.from(JSON.stringify({type:'input',id,actions:[{path:'manual-move',payload:{x:id,y:10}}]})),false);
  await stream.inputTail;
  assert.deepEqual(seen,[1,2,3,4]);assert.equal(socket.readyState,1);
  assert.deepEqual(socket.frames.map(frame=>JSON.parse(frame).id),[1,2,3,4]);
  await stream.close();
});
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

test('small panes keep a 720p source without restarting capture or changing dApp coordinates', async () => {
  const {stream,cds,session}=fixture();const page=session.page;
  const socket=new Socket();stream.addSocket(socket);
  await new Promise(r=>setTimeout(r,5));
  socket.emit('message',Buffer.from('{"type":"view","width":720}'),false);
  await new Promise(r=>setTimeout(r,5));
  const call=cds.at(-1).calls.find(([method])=>method==='Page.startScreencast');
  assert.equal(call[1].maxWidth,1280);assert.equal(call[1].maxHeight,720);
  assert.equal(call[1].quality,80);assert.equal(cds.length,1);
  assert.equal(session.page,page);
  const big=new Socket();stream.addSocket(big);await new Promise(r=>setTimeout(r,5));
  assert.equal(cds.at(-1).calls.find(([m])=>m==='Page.startScreencast')[1].maxWidth,1280);
  assert.equal(cds.length,1);
  await stream.close();
});
