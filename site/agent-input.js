// Combine input produced during a network round trip, preserving action order.
// Wheel events accumulate instead of being discarded; text is sent in bursts.
export class AgentInput {
  constructor(send, onError = () => {}, sendBatch = null) {
    this.send = send;
    this.onError = onError;
    this.sendBatch = sendBatch;
    this.pending = [];
    this.sending = false;
  }
  push(path, payload) {
    // Hover is replaceable. It must never sit between two wheel events and
    // turn one gesture into dozens of network round trips.
    if (['manual-move', 'manual-click', 'scroll'].includes(path) && this.pending.at(-1)?.path === 'manual-move') this.pending.pop();
    const last = this.pending.at(-1);
    if (path === 'scroll' && last?.path === path && Math.hypot(last.payload.x - payload.x, last.payload.y - payload.y) < 48
        && Math.abs(last.payload.dy + payload.dy) <= 20000 && Math.abs(last.payload.dx + payload.dx) <= 20000) {
      last.payload.dx += payload.dx;
      last.payload.dy += payload.dy;
      last.payload.x = payload.x; last.payload.y = payload.y;
    } else if (path === 'type' && last?.path === path && last.payload.value.length + payload.value.length <= 500) {
      last.payload.value += payload.value;
    } else if (path === 'manual-move' && last?.path === path) {
      last.payload = payload;
    } else this.pending.push({ path, payload: { ...payload } });
    if (!this.sending && !this.timer) this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, 16);
  }
  async flush() {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.pending.length) {
        if (this.sendBatch) await this.sendBatch(this.pending.splice(0, 12));
        else {
          const { path, payload } = this.pending.shift();
          await this.send(path, payload);
        }
      }
    } catch (error) {
      // Never replay delayed clicks/keystrokes against an expired/replaced page.
      this.pending.length = 0;
      this.onError(error);
    } finally { this.sending = false; }
  }
  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    this.pending.length = 0;
  }
}

export function remotePoint(rect, clientX, clientY, width = 1280, height = 720) {
  const scale = Math.min(rect.width / width, rect.height / height);
  if (!scale) return null;
  const x = (clientX - rect.left - (rect.width - width * scale) / 2) / scale;
  const y = (clientY - rect.top - (rect.height - height * scale) / 2) / scale;
  return x >= 0 && y >= 0 && x < width && y < height ? { x: Math.round(x), y: Math.round(y) } : null;
}

export function wheelPixels(event, height = 720) {
  const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
  return { dx: Math.max(-20000, Math.min(20000, event.deltaX * factor)),
    dy: Math.max(-20000, Math.min(20000, event.deltaY * factor)) };
}
