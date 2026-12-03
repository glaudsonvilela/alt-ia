import { registerTab, selectTab } from './browser-tabs.js';

const DEMO_RPC = 'https://alt-ia-demo.invalid/rpc';
const DAPP = 'https://app.aave.com/?marketName=fork_proto_mainnet_v3';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const appScripts = new Map();

export function configureForkChain(script) {
  // The deployed Aave build (2026-12-02) compiles its fork chain ID as 1,
  // overriding its documented localStorage setting. Restore that setting only
  // in this isolated demo page. The signer still enforces chain 31337 itself.
  const marker = '.localStorage.getItem("forkNetworkId")';
  const at = script.indexOf(marker);
  const prefix = 'Number("1")||';
  const start = script.lastIndexOf(prefix, at);
  if (at < 0 || start < 0 || at - start > 140) return script;
  if (/getItem\(|;/.test(script.slice(start + prefix.length, at))) return script;
  return script.slice(0, start) + script.slice(start + prefix.length);
}

export async function demoCall(path, body, token) {
  const response = await fetch(`http://alt-ia-demo:8840${path}`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Browser-Token': token },
    body: JSON.stringify(body), signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw Error('O ambiente de demonstração não respondeu. Seu progresso salvo foi preservado.');
  return response.json();
}

// Serialized into this demo page only. It contains public demo metadata, never keys.
function installWallet({ address, chainId, rpcUrl }) {
  if (location.hostname !== 'app.aave.com' || window.top !== window) return;
  localStorage.setItem('forkEnabled', 'true');
  localStorage.setItem('forkBaseChainId', '1');
  localStorage.setItem('forkNetworkId', String(chainId));
  localStorage.setItem('forkRPCUrl', rpcUrl);
  localStorage.setItem('selectedMarket', 'fork_proto_mainnet_v3');
  localStorage.removeItem('readOnlyModeAddress');
  localStorage.setItem('walletApprovalPreferences', JSON.stringify({ [address.toLowerCase()]: 'Transaction' }));
  const chain = '0x' + chainId.toString(16);
  const listeners = new Map();
  const provider = {
    isAltIaDemo: true, selectedAddress: address, chainId: chain, networkVersion: String(chainId),
    isConnected: () => true,
    on(event, fn) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return this; },
    removeListener(event, fn) { listeners.get(event)?.delete(fn); return this; },
    async request({ method, params = [] }) {
      if (['eth_accounts', 'eth_requestAccounts'].includes(method)) return [address];
      if (method === 'eth_chainId') return chain;
      if (method === 'net_version') return String(chainId);
      if (['wallet_switchEthereumChain', 'wallet_addEthereumChain'].includes(method)) {
        if (Number(params[0]?.chainId) !== chainId) throw Object.assign(Error('Esta wallet opera apenas na simulação da Alt-IA.'), { code: 4001 });
        return null;
      }
      if (['wallet_getPermissions', 'wallet_requestPermissions'].includes(method)) return [{ parentCapability: 'eth_accounts' }];
      if (method === 'wallet_watchAsset') return true;
      const response = await window.altIaDemoRpc({ jsonrpc: '2.0', id: Date.now(), method, params });
      if (response.error) throw Object.assign(Error(response.error.message), { code: response.error.code });
      return response.result;
    },
    sendAsync(payload, callback) { this.request(payload).then(result => callback(null, { ...payload, result }), callback); },
    send(method, params) { return this.request(typeof method === 'string' ? { method, params } : method); },
  };
  Object.defineProperty(window, 'ethereum', { value: provider, configurable: false });
  const info = { uuid: '117d164b-718e-4ef7-9e6c-99de8db06bea', name: 'Alt-IA Demo', rdns: 'io.bigbanana.altia.demo',
    icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="%23bd94d3" d="M8 1h16l7 7v16l-7 7H8l-7-7V8z"/><circle cx="12" cy="14" r="4" fill="white"/><circle cx="22" cy="14" r="4" fill="white"/></svg>' };
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
  window.addEventListener('DOMContentLoaded', () => {
    const banner = document.createElement('div');
    banner.textContent = 'ALT-IA · SIMULAÇÃO AAVE V3 · Wallet e saldo de teste';
    banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;padding:7px 12px;text-align:center;background:#292330;color:#ead7f7;font:600 12px Arial;border-bottom:1px solid #bd94d3;pointer-events:none';
    document.body.append(banner);
    window.dispatchEvent(new Event('ethereum#initialized'));
  });
}

export function demoStatus(session) {
  const demo = session.demo;
  return demo ? { active: session.page === demo.page, stage: demo.stage || '',
    address: demo.metadata?.address || '', protocol: 'Aave V3', simulated: true } : null;
}

export async function routeDemo(route, session, token) {
  const url = new URL(route.request().url());
  if (url.origin === 'https://app.aave.com' && /\/_app-[a-z0-9]+\.js$/.test(url.pathname) &&
      session?.demo?.page === route.request().frame().page()) {
    if (!appScripts.has(url.href)) {
      if (appScripts.size >= 2) appScripts.delete(appScripts.keys().next().value);
      const fetchScript = (async () => {
        const response = await route.fetch({ maxRedirects: 0, timeout: 25000 });
        if (response.status() !== 200) throw Error('A interface da Aave não carregou.');
        const body = configureForkChain(await response.text());
        const headers = { ...response.headers() };delete headers['content-encoding'];delete headers['content-length'];
        return { status: 200, headers, body };
      })();
      appScripts.set(url.href, fetchScript);
      fetchScript.catch(() => appScripts.delete(url.href));
    }
    try { await route.fulfill(await appScripts.get(url.href)); } catch { await route.abort(); }
    return true;
  }
  const aaveProxy = url.origin === 'https://app.aave.com' && url.pathname === '/api/rpc-proxy/';
  if (route.request().url() !== DEMO_RPC && !aaveProxy) return false;
  const demo = session?.demo;
  if (aaveProxy && (!demo || route.request().frame().page() !== demo.page)) return false;
  if (!demo || route.request().frame().page() !== demo.page ||
      new URL(route.request().frame().url()).origin !== 'https://app.aave.com' ||
      !['POST','OPTIONS'].includes(route.request().method())) { await route.abort(); return true; }
  const headers = { 'Access-Control-Allow-Origin': 'https://app.aave.com', 'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json' };
  if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return true; }
  try {
    let request = route.request().postDataJSON();
    if (aaveProxy) {
      // Aave's production build sends protocol reads through its own server,
      // whose chain allowlist excludes private forks. Keep those reads local.
      if (Number(request.chainId) !== demo.metadata.chain_id) return false;
      request = { jsonrpc: '2.0', id: 1, method: request.method, params: request.params || [] };
    }
    const result = await demoCall('/rpc', { owner: demo.owner, request }, token);
    await route.fulfill({ status: 200, headers, body: JSON.stringify(result) });
  } catch { await route.fulfill({ status: 503, headers, body: JSON.stringify({ error: { code: -32000, message: 'Rede simulada indisponível.' } }) }); }
  return true;
}

export async function runDemo(session, request, token) {
  const { owner, action, amount } = request;
  const asset = request.asset || 'USDC';
  if (!/^[a-f0-9]{64}$/.test(owner || '') || !['open', 'supply'].includes(action)) throw Error('Demonstração inválida.');
  if (!['ETH', 'USDC'].includes(asset)) throw Error('Ativo inválido.');
  if (action === 'supply' && (!/^\d+(?:\.\d{1,6})?$/.test(String(amount)) || !(Number(amount) > 0 && Number(amount) <= (asset === 'USDC' ? 100000 : 0.09)))) throw Error('Informe um valor dentro do saldo de teste.');
  if (session.demo && session.demo.owner !== owner) throw Error('Esta demonstração pertence a outra sessão.');
  const stage = async (label, pause = 0) => {
    session.demo.stage = label; session.status = label; session.updated = Date.now();
    if (pause) await sleep(pause);
  };
  if (!session.demo) session.demo = { owner, page: null, metadata: null };
  await stage('Preparando sua wallet demo e a Aave V3…');
  const metadata = await demoCall('/session', { owner }, token);
  session.demo.metadata = metadata;
  let page = session.demo.page;
  if (!page || page.isClosed()) {
    session.creatingTabs = true;
    try { page = await session.context.newPage(); } finally { session.creatingTabs = false; }
    session.demo.page = page;
    const tab = registerTab(session, page, 'Aave V3 · Demo'); tab.label = 'Aave V3 · Demo';
    selectTab(session, tab.id);
    await page.exposeBinding('altIaDemoRpc', async ({ frame, page: caller }, payload) => {
      if (caller !== page || new URL(frame.url()).origin !== 'https://app.aave.com') throw Error('Wallet disponível apenas no dApp de demonstração.');
      return demoCall('/rpc', { owner, request: payload }, token);
    });
    await page.addInitScript(installWallet, { address: metadata.address, chainId: metadata.chain_id, rpcUrl: DEMO_RPC });
    await stage('Abrindo a Aave V3 com sua wallet de teste…');
    await page.goto(DAPP, { waitUntil: 'domcontentloaded', timeout: 30000 });
  } else selectTab(session, registerTab(session, page).id);
  await page.bringToFront();
  const connected = page.locator('button').filter({ hasText: /^0x[0-9a-f]+(?:\.\.\.|…)/i });
  await connected.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
  if (!await connected.isVisible().catch(() => false)) {
    await stage('Conectando automaticamente a wallet de demonstração…');
    const connect = page.getByRole('button', { name: /^connect wallet$/i });
    await connect.click({ timeout: 5000 }).catch(() => {});
    const walletOption = page.getByText('Alt-IA Demo', { exact: true });
    if (await walletOption.isVisible().catch(() => false)) await walletOption.click({ timeout: 5000 });
    await connected.waitFor({ state: 'visible', timeout: 20000 });
  }
  if (await page.getByRole('button', { name: 'Close', exact: true }).isVisible().catch(() => false)) await page.keyboard.press('Escape');
  // Aave hydrates the selected market after its initial mainnet render. A row
  // alone can be visible on mainnet before the fork has actually been selected.
  await page.getByText('FORK', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
  const row = page.locator(`[data-cy="dashboardSupplyListItem_${asset}"]`);
  if (action === 'open') {
    const ready = await row.waitFor({ state:'visible', timeout:12000 }).then(()=>true,()=>false);
    if (!ready) {
      await stage('Wallet conectada · preparando os dados da Aave em segundo plano…');
      void row.waitFor({state:'visible',timeout:180000}).then(() => stage('Wallet de teste conectada · pronta para aprender'))
        .catch(() => stage('Wallet conectada · os dados da Aave ainda estão sendo preparados'));
      return { ...metadata, opened:true, ready:false, completed:false };
    }
    const supplied = await demoCall('/rpc', { owner, request:{ jsonrpc:'2.0', id:1, method:'eth_call',
      params:[{ to:'0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c',
        data:'0x70a08231'+metadata.address.slice(2).toLowerCase().padStart(64,'0') },'latest'] } }, token);
    if (supplied.result && BigInt(supplied.result) > 0n) {
      // A saved position must finish loading before reporting the wallet ready.
      await page.locator('[data-cy^="dashboardSuppliedListItem_USDC_"]').waitFor({ state:'visible',timeout:30000 });
    }
    await stage('Wallet de teste conectada · pronta para aprender');
    return { ...metadata, opened: true, ready:true, completed: false };
  }
  await row.waitFor({ state: 'visible', timeout: 150000 });
  await stage(`1/4 · Selecionando o depósito de ${amount} ${asset} de teste`, 1600);
  await row.scrollIntoViewIfNeeded();
  await row.locator('button').filter({ hasText: /^Supply$/i }).click({ timeout: 30000 });
  const modal = page.locator('[data-cy="Modal"]');
  await modal.waitFor({ state: 'visible', timeout: 10000 });
  await stage('2/4 · Preenchendo o valor na Aave', 1600);
  await modal.locator('input').first().fill(String(amount));
  await stage('3/4 · Conferindo e confirmando na wallet demo', 2000);
  const approval = modal.locator('[data-cy="approvalButton"]');
  if (await approval.isVisible().catch(() => false)) await approval.click({ timeout: 60000 });
  await modal.locator('[data-cy="actionButton"]').click({ timeout: 60000 });
  await modal.locator('[data-cy="txSuccess"]').waitFor({ state: 'visible', timeout: 60000 });
  const after = await demoCall('/session', { owner }, token);
  const tx = after.transactions.at(-1);
  if (!tx || metadata.transactions.some(item => item.hash === tx.hash)) throw Error('Ainda não foi possível confirmar uma nova operação no fork.');
  const receipt = await demoCall('/rpc', { owner, request: { jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [tx.hash] } }, token);
  if (receipt.result?.status !== '0x1') throw Error('A operação não foi confirmada no fork.');
  await stage('4/4 · Operação confirmada na rede simulada', 2200);
  // Escape uses the normal modal control; the dashboard then reads the actual fork position.
  await modal.locator('[data-cy="closeButton"]').click({ timeout: 10000 });
  await page.locator(`[data-cy^="dashboardSuppliedListItem_${asset}_"]`).waitFor({ state: 'visible', timeout: 30000 });
  await stage('Posição aberta · Aave V3 em modo de demonstração');
  return { ...after, opened: true, completed: true, asset, amount: String(amount), hash: tx.hash };
}
