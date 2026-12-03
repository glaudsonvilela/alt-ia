// Combine input produced during a network round trip, preserving action order.
// Wheel events accumulate instead of being discarded; text is sent in bursts.
export class AgentInput {
  constructor(send, onError = () => {}, sendBatch = null) {
    this.send = send;
    this.onError = onError;
    this.sendBatch = sendBatch;
    this.pending = [];
    this.sending = false;
    this.motion = new Set();
    this.generation = 0;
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
    const generation = this.generation;
    let motionError;
    try {
      while ((this.pending.length || this.motion.size || motionError) && generation === this.generation) {
        if (motionError) throw motionError;
        if (!this.pending.length) {
          await Promise.race([Promise.all(this.motion), new Promise(resolve => setTimeout(resolve, 16))]);
          continue;
        }
        if (this.sendBatch) {
          const isMotion = item => ['scroll', 'manual-move'].includes(item.path);
          if (isMotion(this.pending[0])) {
            // Keep movement flowing during network round trips. Only continuous
            // motion may overlap; clicks/typing are barriers and never replay.
            if (this.motion.size >= 8) await Promise.race(this.motion);
            if (motionError) throw motionError;
            if (generation !== this.generation) break;
            const end = this.pending.findIndex(item => !isMotion(item));
            const actions = this.pending.splice(0, Math.min(end < 0 ? this.pending.length : end, 12));
            const request = this.sendBatch(actions).catch(error => { motionError ||= error; });
            this.motion.add(request);
            request.finally(() => this.motion.delete(request)).catch(() => {});
            // Let new events form the next frame-sized batch instead of
            // waiting for a receipt from the other side of the internet.
            if (!this.pending.length) await Promise.race([
              request, new Promise(resolve => setTimeout(resolve, 16)),
            ]);
          } else {
            await Promise.all(this.motion);
            if (motionError) throw motionError;
            if (generation !== this.generation) break;
            await this.sendBatch(this.pending.splice(0, 12));
          }
        }
        else {
          const { path, payload } = this.pending.shift();
          await this.send(path, payload);
        }
      }
    } catch (error) {
      // Never replay delayed clicks/keystrokes against an expired/replaced page.
      this.pending.length = 0;
      this.onError(error);
    } finally {
      this.sending = false;
      if (this.pending.length && !this.timer) this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, 16);
    }
  }
  clear() {
    ++this.generation;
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
