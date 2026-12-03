import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { BrowserManager, bounded } from './browser-lifecycle.js';
import { registerTab, selectTab, tabStates, openTabs } from './browser-tabs.js';
import { demoStatus, routeDemo, runDemo } from './demo-aave.js';
import { BrowserStream } from './browser-stream.js';

const token = readFileSync('/run/secrets/browser-token', 'utf8').trim();
const sessions = new Map();
const MAX_SESSIONS = 4;
const IDLE_MS = 12 * 60 * 1000;
const PORT = 8822;
const dnsCache = new Map();
const DNS_CACHE_MS = 30000;

function publicIPv4(ip) {
  if (net.isIP(ip) !== 4) return false;
  const [a, b, c] = ip.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 ||
    a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0 && c === 0 || b === 0 && c === 2) ||
    a === 100 && b >= 64 && b <= 127 || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) ||
    a === 203 && b === 0 && c === 113);
}

async function resolvePublic(host) {
  if (!host || host.length > 253 || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw Error('Endereço privado bloqueado.');
  const now = Date.now();
  const cached = dnsCache.get(host);
  if (cached && cached.expires > now) return cached.lookup;
  if (dnsCache.size >= 256) dnsCache.delete(dnsCache.keys().next().value);
  const lookup = dns.lookup(host, { family: 4 }).then(({ address }) => {
    if (!publicIPv4(address)) throw Error('Endereço privado bloqueado.');
    return address;
  });
  dnsCache.set(host, { lookup, expires: now + DNS_CACHE_MS });
  lookup.catch(() => { if (dnsCache.get(host)?.lookup === lookup) dnsCache.delete(host); });
  return lookup;
}

function allowedUrl(raw) {
  const url = new URL(raw);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !url.hostname || raw.length > 1600) throw Error('URL inválida.');
  return url;
}

async function safeUrl(raw) {
  const url = allowedUrl(raw);
  await resolvePublic(url.hostname);
  return url.href;
}

// All browser traffic passes through this proxy. It resolves once and connects to the vetted IP.
const proxy = http.createServer(async (req, res) => {
  try {
    const target = new URL(req.url);
    const ip = await resolvePublic(target.hostname);
    const upstream = http.request({ host: ip, port: Number(target.port) || 80, path: target.pathname + target.search,
      method: req.method, headers: { ...req.headers, host: target.host }, timeout: 15000 }, response => {
      res.writeHead(response.statusCode, response.headers); response.pipe(res);
    });
    upstream.on('error', () => res.writeHead(502).end());
    req.pipe(upstream);
  } catch { res.writeHead(403).end(); }
});
proxy.on('connect', async (req, socket, head) => {
  try {
    const [host, portText] = req.url.split(':');
    const port = Number(portText);
    if (![80, 443].includes(port)) throw Error('Porta bloqueada.');
    const ip = await resolvePublic(host);
    const upstream = net.connect(port, ip, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      socket.pipe(upstream); upstream.pipe(socket);
    });
    upstream.setTimeout(20000);
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  } catch { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); }
});
await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
const proxyPort = proxy.address().port;
// Launch through Playwright so it owns Chromium and can recover a stuck process.
// Keep a rendered browser: some public apps reject headless navigation.
const browserManager = new BrowserManager(() => chromium.launch({
  headless: false, timeout: 8000,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    `--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>'],
}), () => { for (const session of sessions.values()) void session.stream?.close(); sessions.clear(); });

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}
async function sessionStatus(session) {
  if (session.page.isClosed() || !session.context.browser()?.isConnected()) throw Error('Sessão encerrada.');
  return { url: session.page.url(), title: session.title || '',
    status: session.status, updated: session.updated, cursor: session.cursor || null, tabs: tabStates(session), demo: demoStatus(session) };
}
async function input(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 12000) throw Error('Entrada muito longa.'); }
  return raw ? JSON.parse(raw) : {};
}
async function snapshot(session) {
  const page = session.page;
  session.title = (await bounded(page.title(), 2000, 'page_title_timeout').catch(() => '')).slice(0, 200);
  return { url: page.url(), title: session.title,
    text: (await page.locator('body').innerText({ timeout: 5000 }).catch(() => '')).slice(0, 11000),
    elements: await page.locator('a,button,input,textarea,[role="button"]').evaluateAll(nodes => nodes.slice(0, 100).map((el, index) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (box.width < 4 || box.height < 4 || style.visibility === 'hidden' || style.display === 'none' || box.bottom < 0 || box.top > innerHeight) return null;
      const kind = el.tagName.toLowerCase();
      const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 100);
      const inputType = el.getAttribute('type') || '';
      const safeButton = /^(menu|buscar|pesquisar|search|próximo|next|voltar|back|abrir|open|filtro|filter|mais|more)$/i.test(label);
      const risky = (kind === 'button' || el.getAttribute('role') === 'button') &&
        (inputType === 'submit' || !!el.closest('form') || !safeButton) ||
        /enviar|comprar|vender|confirmar|apagar|excluir|transferir|pagar|publicar|salvar|send|buy|sell|delete|transfer|pay|publish|save/i.test(label);
      return { index, kind, label, inputType, x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), risky, url: kind === 'a' ? el.href : '' };
    }).filter(Boolean)).catch(() => []),
    status: session.status, updated: session.updated, cursor: session.cursor || null, tabs: tabStates(session), demo: demoStatus(session) };
}
function ocrImage(image) {
  return new Promise(resolve => {
    const process = spawn('tesseract', ['stdin', 'stdout', '-l', 'por+eng', '--psm', '11'],
      { stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(output.trim().slice(0, 6000));
    };
    const timer = setTimeout(() => { process.kill('SIGKILL'); finish(); }, 5000);
    process.stdout.on('data', chunk => { if (output.length < 6000) output += chunk.toString('utf8'); });
    process.on('error', finish);
    process.on('close', finish);
    process.stdin.on('error', () => {});
    process.stdin.end(image);
  });
}
async function readPage(session, visual = false) {
  const page = session.page;
  const base = await snapshot(session);
  const dom = await page.evaluate(() => {
    const text = document.body?.innerText || '';
    return { text: text.slice(0, 60000), totalChars: text.length,
      height: Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0, innerHeight) };
  }).catch(() => ({ text: base.text, totalChars: base.text.length, height: 720 }));
  const useOcr = visual || dom.text.length < 1600;
  const pageHeight = Math.min(12000, dom.height);
  const last = Math.max(0, pageHeight - 720);
  const positions = dom.text.length < 1600 ? [0, last / 2, last] : [0, last];
  const ocrParts = [];
  if (useOcr && page.url().startsWith('http')) {
    if (!session.cdp) session.cdp = await session.context.newCDPSession(page);
    for (const y of [...new Set(positions.map(value => Math.round(value)))]) {
      try {
        const frame = await session.cdp.send('Page.captureScreenshot', {
          format: 'jpeg', quality: 55, captureBeyondViewport: true, fromSurface: true,
          clip: { x: 0, y, width: 1280, height: 720, scale: .75 },
        });
        const recognized = await ocrImage(Buffer.from(frame.data, 'base64'));
        if (recognized) ocrParts.push(recognized);
      } catch { /* DOM text remains available when a visual region cannot be read. */ }
    }
  }
  return { ...base, text: dom.text, ocr: ocrParts.join('\n'), full_read: true, visual_read: useOcr,
    truncated: dom.totalChars > 60000 || dom.height > 12000 };
}
async function moveCursor(page, x, y) {
  await page.evaluate(({ x, y }) => {
    let cursor = document.getElementById('alt-ia-agent-cursor');
    if (!cursor) {
      cursor = document.createElement('span'); cursor.id = 'alt-ia-agent-cursor';
      cursor.style.cssText = 'position:fixed;width:17px;height:17px;border:2px solid #fff;background:#ff8647;border-radius:50%;box-shadow:0 0 0 3px #ff864766;z-index:2147483647;pointer-events:none;transition:left .16s,top .16s;';
      document.documentElement.append(cursor);
    }
    cursor.style.left = `${x}px`; cursor.style.top = `${y}px`;
  }, { x, y }).catch(() => {});
  await page.mouse.move(x, y, { steps: 6 });
}
async function closeSession(id) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  await session.stream?.close();
  await bounded(session.context.close(), 2000, 'context_close_timeout').catch(() => {});
}
function touch(session) {
  session.updated = Math.max(Date.now(), session.updated + 1);
  session.image = null;
}
setInterval(() => { for (const [id, session] of sessions) if (Date.now() - session.lastAccess > IDLE_MS) void closeSession(id); }, 30000).unref();

http.createServer(async (req, res) => {
  if (req.headers['x-browser-token'] !== token) return json(res, 403, { error: 'Acesso negado.' });
  const parts = new URL(req.url, 'http://worker').pathname.split('/').filter(Boolean);
  try {
    if (req.method === 'POST' && parts.length === 1 && parts[0] === 'sessions') {
      if (sessions.size >= MAX_SESSIONS) return json(res, 429, { error: 'Navegadores ocupados. Tente novamente em instantes.' });
      let browserSession;
      const id = await browserManager.create(async context => {
        await context.route('**/*', async route => {
          if (await routeDemo(route, browserSession, token)) return;
          const url = route.request().url();
          if (url === 'about:blank' || url.startsWith('data:') && route.request().resourceType() === 'image') return route.continue();
          // The remote viewport is a still-image preview; media plays in the user's
          // browser. Avoid decoding background video/audio in the VM.
          if (route.request().resourceType() === 'media') return route.abort();
          // The pinned-IP proxy checks every network request. Keep this browser hook
          // synchronous so each image/script does not wait for a second DNS lookup.
          try { allowedUrl(url); await route.continue(); } catch { await route.abort(); }
        });
      }, ({ context, page }) => {
        if (sessions.size >= MAX_SESSIONS) {
          const error = Error('Navegadores ocupados. Tente novamente em instantes.');
          error.code = 'SESSION_CAPACITY';
          throw error;
        }
        page.setDefaultTimeout(12000);
        page.on('download', download => download.cancel());
        const id = crypto.randomBytes(24).toString('hex');
        const session = { context, page, status: 'Pronto para abrir um site.', updated: Date.now(), lastAccess: Date.now(), cursor: null,
          image: null, cdp: null };
        browserSession = session;
        registerTab(session, page);
        page.on('load', () => touch(session));
        context.on('page', popup => {
          if (popup === session.page) return;
          if ((session.tabs || []).filter(tab => !tab.page.isClosed()).length >= 8) { void popup.close(); return; }
          const tab = registerTab(session, popup);
          popup.on('load', () => touch(session));
          popup.setDefaultTimeout(12000);
          popup.on('download', download => download.cancel());
          if (!session.creatingTabs) { selectTab(session, tab.id); session.status = 'Abrindo nova página'; }
        });
        sessions.set(id, session);
        return id;
      });
      return json(res, 200, { id });
    }
    const session = sessions.get(parts[1]);
    if (parts[0] !== 'sessions' || !session) return json(res, 404, { error: 'Sessão encerrada.' });
    session.lastAccess = Date.now();
    if (req.method === 'DELETE' && parts.length === 2) { await closeSession(parts[1]); return json(res, 200, { closed: true }); }
    if (req.method === 'GET' && parts[2] === 'status') return json(res, 200, await sessionStatus(session));
    if (req.method === 'GET' && parts[2] === 'stream') {
      session.stream ||= new BrowserStream(session);
      session.stream.add(res);return;
    }
    if (req.method === 'GET' && parts[2] === 'snapshot') return json(res, 200, await snapshot(session));
    if (req.method === 'GET' && parts[2] === 'read') return json(res, 200,
      await readPage(session, new URL(req.url, 'http://worker').searchParams.has('visual')));
    if (req.method === 'GET' && parts[2] === 'image') {
      if (!session.image || session.image.updated !== session.updated || session.image.page !== session.page) {
        const page = session.page;
        const updated = session.updated;
        const promise = (async () => {
          if (!session.cdp) session.cdp = await session.context.newCDPSession(page);
          const frame = await session.cdp.send('Page.captureScreenshot', {
            format: 'jpeg', quality: 48, captureBeyondViewport: false, fromSurface: true,
          });
          return Buffer.from(frame.data, 'base64');
        })();
        session.image = { page, updated, promise };
      }
      let image;
      try { image = await session.image.promise; }
      catch (error) { session.image = null; throw error; }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'Content-Length': image.length });
      return res.end(image);
    }
    if (req.method !== 'POST') return json(res, 404, { error: 'Ação desconhecida.' });
    const data = await input(req);
    const action = parts[2];
    if (action === 'demo-aave') {
      try {
        const result = await runDemo(session, data, token);
        return json(res, 200, { ...await sessionStatus(session), result });
      } catch (error) {
        session.status = 'A demonstração parou nesta etapa. O progresso salvo foi preservado.';
        touch(session);
        throw error;
      }
    } else if (action === 'open-tabs') {
      const opened = await openTabs(session, data.tabs, safeUrl);
      touch(session);
      return json(res, 200, { ...await sessionStatus(session), opened });
    } else if (action === 'select-tab') {
      selectTab(session, String(data.id || ''));
    } else if (action === 'navigate') {
      const url = await safeUrl(String(data.url || ''));
      const tab = session.tabs.find(item => item.page === session.page);
      if (tab) tab.label = new URL(url).hostname;
      session.status = `Abrindo ${new URL(url).hostname}`;
      try {
        const response = await session.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        session.status = response?.ok() ? 'Pronto para navegar' : response ? `Site indisponível (${response.status()}).` : 'Página aberta.';
      } catch { session.status = 'Não foi possível carregar esta página.'; }
    } else if (action === 'click') {
      const index = Number(data.index);
      if (!Number.isInteger(index) || index < 0 || index > 99) throw Error('Elemento inválido.');
      const elements = (await snapshot(session)).elements;
      const element = elements.find(item => item.index === index);
      if (!element) throw Error('Elemento não encontrado.');
      if (element.risky) throw Error('Essa ação precisa ser feita por você na mini janela.');
      if (element.url) await safeUrl(element.url);
      session.status = `Clicando em ${element.label || element.kind}`;
      session.cursor = { x: element.x, y: element.y };
      const beforeUrl = session.page.url();
      await moveCursor(session.page, element.x, element.y);
      await session.page.mouse.click(element.x, element.y);
      await session.page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      if (session.page.url() === beforeUrl && element.url) {
        await session.page.goto(element.url, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      }
    } else if (action === 'fill') {
      const index = Number(data.index), value = String(data.value || '');
      const element = (await snapshot(session)).elements.find(item => item.index === index);
      if (!element || !['input', 'textarea'].includes(element.kind) || ['password', 'hidden', 'file'].includes(element.inputType) || value.length > 200) throw Error('Campo inválido.');
      session.status = `Digitando em ${element.label || 'campo'}`;
      session.cursor = { x: element.x, y: element.y };
      await moveCursor(session.page, element.x, element.y);
      await session.page.mouse.click(element.x, element.y);
      await session.page.keyboard.press('ControlOrMeta+A');
      await session.page.keyboard.type(value, { delay: 12 });
    } else if (action === 'agent-scroll') {
      const dy = Math.max(-600, Math.min(600, Number(data.dy) || 450));
      session.status = 'Rolando a página';
      await session.page.mouse.wheel(0, dy);
    } else if (action === 'manual-click' || action === 'manual-move') {
      const x = Number(data.x), y = Number(data.y);
      if (![x, y].every(Number.isFinite) || x < 0 || x > 1280 || y < 0 || y > 720) throw Error('Clique inválido.');
      if (action === 'manual-click') await session.page.mouse.click(x, y);
      else await session.page.mouse.move(x, y);
      session.status = 'Navegação manual';
      session.cursor = { x, y };
    } else if (action === 'type') {
      const value = String(data.value || '');
      if (value.length > 500) throw Error('Texto muito longo.');
      await session.page.keyboard.insertText(value);
      session.status = 'Texto digitado manualmente';
    } else if (action === 'key') {
      if (!['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'ControlOrMeta+A'].includes(data.key)) throw Error('Tecla inválida.');
      await session.page.keyboard.press(data.key);
      session.status = 'Navegação manual';
    } else if (action === 'scroll') {
      const dx = Number(data.dx ?? 0), dy = Number(data.dy ?? 0);
      if (![dx, dy].every(Number.isFinite) || Math.abs(dx) > 20000 || Math.abs(dy) > 20000) throw Error('Rolagem inválida.');
      if (data.x !== undefined || data.y !== undefined) {
        const x = Number(data.x), y = Number(data.y);
        if (![x, y].every(Number.isFinite) || x < 0 || x > 1280 || y < 0 || y > 720) throw Error('Posição inválida.');
        await session.page.mouse.move(x, y);
      }
      if (dx || dy) await session.page.mouse.wheel(dx, dy);
      session.status = 'Rolando a página';
    } else { return json(res, 404, { error: 'Ação desconhecida.' }); }
    touch(session);
    const brief = new URL(req.url, 'http://worker').searchParams.has('brief');
    return json(res, 200, brief ? await sessionStatus(session) : await snapshot(session));
  } catch (error) { return json(res, 400, { error: String(error.message || 'Falha no navegador').slice(0, 180) }); }
}).listen(PORT, '0.0.0.0');
