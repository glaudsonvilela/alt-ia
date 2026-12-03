// One compositor capture per session, shared by all visible surfaces. Slow
// viewers drop frames instead of building a queue of increasingly stale images.
export class BrowserStream {
  constructor(session) {
    this.session = session;
    this.clients = new Set();
    this.page = null;
    this.cdp = null;
    this.lastFrame = null;
    this.generation = 0;
    this.syncing = false;
    this.lastSentAt = 0;
  }
  add(response) {
    if (this.clients.size >= 3) throw Error('Há muitas visualizações desta sessão.');
    response.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=altiaframe',
      'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', 'Connection': 'close' });
    response.flushHeaders?.();
    this.clients.add(response);
    response.on('close', () => {
      this.clients.delete(response);
      if (!this.clients.size) void this.stop();
    });
    if (this.lastFrame) this.send(response, this.lastFrame);
    if (!this.timer) this.timer = setInterval(() => {
      void this.sync();
      // Keep a static page's transport alive without forcing new screenshots.
      if (this.lastFrame && Date.now() - this.lastSentAt > 10000) this.publish(this.lastFrame);
    }, 200);
    this.timer.unref?.();
    void this.sync();
  }
  send(response, frame) {
    if (response.destroyed || response.writableLength > 128 * 1024 || response.writableNeedDrain) return;
    response.write(Buffer.concat([Buffer.from(`--altiaframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`), frame, Buffer.from('\r\n')]));
  }
  publish(frame) {
    this.lastFrame = frame;
    this.lastSentAt = Date.now();
    for (const response of this.clients) this.send(response, frame);
  }
  async sync() {
    if (this.session.page.isClosed()) { await this.close(); return; }
    if (this.syncing || !this.clients.size || this.page === this.session.page) return;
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
      if (generation !== this.generation || !this.clients.size) { await cdp.detach(); return; }
      this.cdp = cdp;
      this.page = page;
      await page.bringToFront();
      cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
        // Ack immediately; an off-screen/slow client must not stall Chromium.
        void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        if (generation === this.generation && page === this.session.page) this.publish(Buffer.from(data, 'base64'));
      });
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 65,
        maxWidth: 1280, maxHeight: 720, everyNthFrame: 1 });
    } catch {
      this.page = null;
      for (const response of this.clients) response.end();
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
    this.clients.clear();await this.stop();
  }
}
