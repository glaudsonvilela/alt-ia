// One decoded stream shared by every visible surface in this document. The
// server receives credit only after display, so slow links cannot queue seconds
// of obsolete screenshots. A reconnect never replays input.
export class AgentLive {
  constructor(onError = () => {}) {
    this.surfaces = [];
    this.onError = onError;
    this.generation = 0;
    this.frames = 0;
    this.requests = new Map(); this.requestId = 0;
  }
  setSurfaces(surfaces) {
    for (const image of this.surfaces) if (!surfaces.includes(image)) {
      image.removeAttribute('src'); delete image.dataset.liveReady;
    }
    this.surfaces = surfaces;
    this.resize?.disconnect();
    if (!surfaces.length) { this.stop(); return; }
    this.resize ||= new ResizeObserver(() => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.reportSize(), 150);
    });
    for (const image of surfaces) this.resize.observe(image);
    this.reportSize();
    if (this.url) for (const image of surfaces) if (image.src !== this.url) image.src = this.url;
    if (!this.socket && !this.retry) this.connect();
  }
  reportSize() {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const width = Math.max(640, ...this.surfaces.map(image => {
      const rect = image.getBoundingClientRect();
      return Math.min(rect.width, rect.height * 16 / 9) * Math.min(image.ownerDocument.defaultView.devicePixelRatio || 1, 1.5);
    }));
    this.socket.send(JSON.stringify({ type: 'view', width }));
  }
  connect() {
    const generation = ++this.generation;
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/agent/live`);
    this.socket = socket; socket.binaryType = 'arraybuffer';
    socket.onopen = () => this.reportSize();
    socket.onmessage = event => {
      if (generation !== this.generation) return;
      if (typeof event.data === 'string') {
        try {
          const message = JSON.parse(event.data);
          const request = this.requests.get(message.id);
          if (message.type === 'input-result' && request) {
            this.requests.delete(message.id); clearTimeout(request.timer);
            if (message.error) request.reject(Error(message.error)); else request.resolve(message);
          }
        } catch { socket.close(); }
        return;
      }
      if (!(event.data instanceof ArrayBuffer) || event.data.byteLength < 13) return;
      this.pending = event.data;
      void this.paint(generation, socket);
    };
    socket.onclose = () => {
      if (generation !== this.generation) return;
      ++this.generation;
      this.socket = null; this.pending = null;
      this.cancelInput();
      for (const image of this.surfaces) delete image.dataset.liveReady;
      if (this.surfaces.length) this.retry = setTimeout(() => { this.retry = null; this.connect(); }, 700);
    };
    socket.onerror = () => this.onError('Reconectando a tela…');
  }
  input(actions) {
    if (this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(Error('A tela está reconectando. Aguarde um instante.'));
    const id = ++this.requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.requests.delete(id); reject(Error('O comando demorou para responder. Confira a tela antes de repetir.'));
        this.socket?.close();
      }, 15000);
      this.requests.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ type: 'input', id, actions }));
    });
  }
  cancelInput() {
    for (const request of this.requests.values()) {
      clearTimeout(request.timer); request.reject(Error('A conexão mudou. Confira a tela antes de repetir o comando.'));
    }
    this.requests.clear();
  }
  async paint(generation, socket) {
    if (this.painting) return;
    this.painting = true;
    try {
      while (this.pending && generation === this.generation) {
        const packet = this.pending; this.pending = null;
        const view = new DataView(packet);
        const id = view.getUint32(0);
        const url = URL.createObjectURL(new Blob([packet.slice(12)], { type: 'image/jpeg' }));
        try {
          const decoder = new Image(); decoder.src = url;
          await decoder.decode();
          if (generation !== this.generation || !this.surfaces.length) { URL.revokeObjectURL(url); break; }
          const previous = this.url; this.url = url;
          for (const image of this.surfaces) {
            image.src = url;
            image.dataset.liveReady = 'true';
            image.dataset.frameId = String(id);
            image.dataset.frameCapturedAt = String(view.getFloat64(4));
          }
          // Use the visible PiP's animation clock when the main tab is hidden.
          const win = this.surfaces.find(image => !image.ownerDocument.hidden)?.ownerDocument.defaultView || window;
          await new Promise(resolve => {
            // Occluded windows can suspend rAF even before visibilitychange.
            // Never strand the decoder or its credits when reopening a pane.
            const timer = setTimeout(() => { win.cancelAnimationFrame(frame); resolve(); }, 80);
            const frame = win.requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
          });
          if (previous) URL.revokeObjectURL(previous);
          this.frames++;
          if (generation === this.generation && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ack', id }));
        } catch {
          URL.revokeObjectURL(url);
          if (generation === this.generation) socket.close();
        }
      }
    } finally {
      this.painting = false;
      if (this.pending && this.socket) void this.paint(this.generation, this.socket);
    }
  }
  stop() {
    ++this.generation;
    clearTimeout(this.retry); this.retry = null;
    clearTimeout(this.resizeTimer);this.resize?.disconnect();
    this.socket?.close(); this.socket = null; this.pending = null;
    this.cancelInput();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }
}
