import { manualBatch } from './browser-input.js';
// One compositor capture per session, shared by all visible surfaces. Slow
// viewers drop frames instead of building a queue of increasingly stale images.
export class BrowserStream {
  constructor(session) {
    this.session = session;
    this.clients = new Set();
    this.sockets = new Map();
    this.sequence = 0;
    this.frameTime = 0;
    this.inputTail = Promise.resolve();
    this.page = null;
    this.cdp = null;
    this.lastFrame = null;
    this.generation = 0;
    this.syncing = false;
    this.lastSentAt = 0;
  }
  get viewers() { return this.clients.size + this.sockets.size; }
  addSocket(ws) {
    const viewer = { outstanding: new Map(), sent: 0, ackAt: Date.now(), credits: 2, minRtt: Infinity, controlling: 0, width: 1280 };
    this.sockets.set(ws, viewer);
    ws.on('error', () => {});
    ws.on('close', () => { this.sockets.delete(ws); if (!this.viewers) void this.stop(); });
    ws.on('message', (raw, binary) => {
      try {
        const message = !binary && JSON.parse(raw.toString());
        if (message?.type === 'view' && Number.isFinite(message.width)) {
          viewer.width = Math.max(640, Math.min(1280, Math.ceil(message.width / 64) * 64));
          void this.sync(); return;
        }
        if (message?.type === 'input' && Number.isInteger(message.id)) {
          const motion = Array.isArray(message.actions) && message.actions.every(action => ['scroll', 'manual-move'].includes(action.path));
          if (viewer.controlling >= (motion ? 8 : 1)) return ws.close(1008, 'Entrada ocupada.');
          ++viewer.controlling;
          const page = this.session.page;
          const run = this.inputTail.then(async () => {
            if (ws.readyState !== 1 || page !== this.session.page) throw Error('A página mudou. Tente novamente.');
            if (this.session.manualBlockedUntil > Date.now()) throw Error('O agente ainda está navegando.');
            await manualBatch(this.session, message.actions);
            this.session.updated = Math.max(Date.now(), (this.session.updated || 0) + 1);
            this.session.lastAccess = Date.now(); this.session.image = null;
            // Control receipts contain no document text, titles or identities.
            ws.send(JSON.stringify({ type: 'input-result', id: message.id, updated: this.session.updated }));
          });
          this.inputTail = run.catch(error => {
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'input-result', id: message.id, error: error.message === 'O agente ainda está navegando.' ? error.message : 'Não consegui aplicar esse comando. Tente novamente.' }));
          }).finally(() => { --viewer.controlling; });
          return;
        }
        if (message?.type !== 'ack' || !Number.isInteger(message.id) || !viewer.outstanding.has(message.id)) return;
        const rtt = Date.now() - viewer.outstanding.get(message.id);
        viewer.minRtt = Math.min(viewer.minRtt, rtt);
        // Two fixed credits cap a 90 ms connection at ~22 fps. Fill only the
        // measured link delay, bounded to six frames. A growing delay must
        // reduce this window, never authorize a larger backlog.
        viewer.credits = rtt > viewer.minRtt + 100 ? 2 : Math.min(6, Math.max(2, Math.ceil(viewer.minRtt / 16.67) + 1));
        for (const id of viewer.outstanding.keys()) if (id <= message.id) viewer.outstanding.delete(id);
        viewer.ackAt = Date.now();
        this.sendSocket(ws, viewer);
      } catch { ws.close(1008, 'Mensagem inválida.'); }
    });
    this.sendSocket(ws, viewer);
    this.startTimer();
    void this.sync();
  }
  sendSocket(ws, viewer) {
    // Credits are returned only after the actual viewer decodes/displays a
    // frame. This bounds queues through Python, nginx and the public network.
    if (!this.lastFrame || viewer.sent === this.sequence || viewer.outstanding.size >= viewer.credits || ws.readyState !== 1 || ws.bufferedAmount > 128 * 1024) return;
    const header = Buffer.alloc(12);
    header.writeUInt32BE(this.sequence); header.writeDoubleBE(this.frameTime, 4);
    viewer.sent = this.sequence;
    viewer.outstanding.set(this.sequence, Date.now());
    ws.send(Buffer.concat([header, this.lastFrame]), { binary: true, compress: false });
  }
  startTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.sync();
      if (this.lastFrame && Date.now() - this.lastSentAt > 10000) this.publish(this.lastFrame);
      for (const [ws, viewer] of this.sockets) {
        if (viewer.outstanding.size && Date.now() - viewer.ackAt > 20000) ws.terminate();
      }
    }, 200);
    this.timer.unref?.();
  }
  add(response) {
    if (this.viewers >= 3) throw Error('Há muitas visualizações desta sessão.');
    response.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=altiaframe',
      'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', 'Connection': 'close' });
    response.flushHeaders?.();
    this.clients.add(response);
    response.on('close', () => {
      this.clients.delete(response);
      if (!this.viewers) void this.stop();
    });
    if (this.lastFrame) this.send(response, this.lastFrame);
    this.startTimer();
    void this.sync();
  }
  send(response, frame) {
    if (response.destroyed || response.writableLength > 128 * 1024 || response.writableNeedDrain) return;
    response.write(Buffer.concat([Buffer.from(`--altiaframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`), frame, Buffer.from('\r\n')]));
  }
  publish(frame) {
    this.lastFrame = frame;
    this.lastSentAt = Date.now();
    this.frameTime = this.lastSentAt;
    ++this.sequence;
    for (const response of this.clients) this.send(response, frame);
    for (const [ws, viewer] of this.sockets) this.sendSocket(ws, viewer);
  }
  async sync() {
    if (this.session.page.isClosed()) { await this.close(); return; }
    const width = this.clients.size ? 1280 : Math.max(640, ...[...this.sockets.values()].map(viewer => viewer.width));
    if (this.syncing || !this.viewers || (this.page === this.session.page && this.width === width)) return;
    this.syncing = true;
    const generation = ++this.generation;
    const old = this.cdp;
    this.cdp = null;
    try {
      if (old) await old.detach().catch(() => {});
      this.lastFrame = null;
      const page = this.session.page;
      if (page.isClosed()) throw Error('Página encerrada.');
      const cdp = await this.session.context.newCDPSession(page);
      if (generation !== this.generation || !this.viewers) { await cdp.detach(); return; }
      this.cdp = cdp;
      this.page = page;
      this.width = width;
      await page.bringToFront();
      cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
        // Ack immediately; an off-screen/slow client must not stall Chromium.
        void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        if (generation === this.generation && page === this.session.page) this.publish(Buffer.from(data, 'base64'));
      });
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 65,
        maxWidth: width, maxHeight: Math.round(width * 9 / 16), everyNthFrame: 1 });
    } catch {
      this.page = null;
      for (const response of this.clients) response.end();
      for (const ws of this.sockets.keys()) ws.close(1011, 'Captura indisponível.');
    } finally { this.syncing = false; }
  }
  async stop() {
    ++this.generation;
    clearInterval(this.timer);this.timer = null;
    const cdp = this.cdp;this.cdp = null;this.page = null;this.lastFrame = null;
    if (cdp) await cdp.detach().catch(() => {});
  }
  async close() {
    for (const response of this.clients) response.end();
    for (const ws of this.sockets.keys()) ws.close(1000, 'Sessão encerrada.');
    this.sockets.clear();
    this.clients.clear();await this.stop();
  }
}
