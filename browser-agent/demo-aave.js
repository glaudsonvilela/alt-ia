import { registerTab, selectTab } from './browser-tabs.js';
import { installDepositAssistant, depositResultMessage } from './demo-deposit.js';
import { bounded } from './browser-lifecycle.js';
import { installAaveRefresh } from './demo-refresh.js';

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

export function configureMarketCatalog(script) {
  // The current Aave SDK catalog knows public chains, not local forks. Query
  // Ethereum for public asset metadata/rates; wallet balances, positions and
  // transactions continue to use the isolated RPC on chain 31337. Do not ask
  // the public indexer for this training wallet's (nonexistent) user state.
  return script.replace(
    /chainIds:\[\(0,([\w$]+)\.([\w$]+)\)\(([\w$]+)\.chainId\)\],user:([\w$]+),suppliesOrderBy:/g,
    (_, module, fn, market, user) => `chainIds:[(0,${module}.${fn})(${market}.chainId===31337?1:${market}.chainId)],user:${market}.chainId===31337?void 0:${user},suppliesOrderBy:`);
}

export function configureDataRefresh(script) {
  // Use Aave's own query client to refresh fork balances after an external
  // conversion. Reloading the document discards the UI and its warmed queries.
  // This narrowly matched patch is served only to this session's Aave page.
  if (/window\.altIaRefreshAave\s*=/.test(script)) return script;
  return script.replace(/new ([\w$]+)\(\{defaultOptions:\{queries:\{refetchOnWindowFocus:!1\}\}\}\)/,
    (_, Client) => `(function(){var client=new ${Client}({defaultOptions:{queries:{refetchOnWindowFocus:!1}}});(${installAaveRefresh.toString()})(client);return client})()`);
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
  if (localStorage.getItem('showSupplyZeroAssets') === null) localStorage.setItem('showSupplyZeroAssets', 'true');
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
      if (method === 'eth_sendTransaction') {
        // Aave's normal receipt polling can lag behind instant fork mining.
        // Notify the UI only after an actual successful receipt, never optimistically.
        void (async () => {
          for (let attempt=0;attempt<10;attempt++) {
            const receipt=await window.altIaDemoRpc({jsonrpc:'2.0',id:Date.now(),method:'eth_getTransactionReceipt',params:[response.result]});
            if (receipt.result) {
              if (receipt.result.status==='0x1') window.dispatchEvent(new Event('altia:transaction-confirmed'));
              return;
            }
            await new Promise(resolve=>setTimeout(resolve,300));
          }
        })().catch(()=>{});
      }
      return response.result;
    },
    sendAsync(payload, callback) { this.request(payload).then(result => callback(null, { ...payload, result }), callback); },
    send(method, params) { return this.request(typeof method === 'string' ? { method, params } : method); },
  };
  Object.defineProperty(window, 'ethereum', { value: provider, configurable: false });
  const info = { uuid: '117d164b-718e-4ef7-9e6c-99de8db06bea', name: 'Alt-IA', rdns: 'io.bigbanana.altia.demo',
    icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="%23bd94d3" d="M8 1h16l7 7v16l-7 7H8l-7-7V8z"/><circle cx="12" cy="14" r="4" fill="white"/><circle cx="22" cy="14" r="4" fill="white"/></svg>' };
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
  window.addEventListener('DOMContentLoaded', () => {
    window.dispatchEvent(new Event('ethereum#initialized'));
    // ConnectKit's profile displays only the native gas token. Add the actual
    // USDC balance beside it; initial funding metadata is never a live balance.
    let balance = null, pending = false, checkedAt = 0, failed = false, scheduled;
    const findHeading = () => [...document.querySelectorAll('[role="dialog"] h1')].find(node => {
      const text = node.textContent.trim().toLowerCase();
      return text.startsWith(address.slice(0, 6).toLowerCase()) && text.includes(address.slice(-4).toLowerCase());
    });
    const render = () => {
      const heading = findHeading(); if (!heading) return;
      let box = heading.parentElement.querySelector('[data-altia-usdc]');
      if (!box) {
        box = document.createElement('div'); box.dataset.altiaUsdc = 'true';
        box.setAttribute('role', 'status');
        // Keep ConnectKit's measured panel geometry. Its ETH line has 22 px
        // bottom padding, enough for a second compact balance line.
        heading.style.position = 'relative';
        const native = heading.nextElementSibling;
        if (native) { native.style.transform = 'translateY(19px)'; native.style.fontSize = '12px'; }
        box.style.cssText = 'position:absolute;top:calc(100% + 6px);left:0;width:100%;pointer-events:none;text-align:center;line-height:21px;color:var(--ck-body-color);font-size:16px;font-weight:600';
        const amount = document.createElement('div'), caption = document.createElement('div');
        caption.style.cssText = 'display:none';
        box.append(amount, caption); heading.append(box);
      }
      const amount = failed ? 'USDC indisponível' : balance === null ? 'Consultando USDC…' : `${new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(balance)} USDC`;
      const caption = failed && balance !== null ? 'Último saldo consultado' : 'Disponível na carteira · ETH para taxas abaixo';
      box.title = caption;
      if (box.children[0].textContent !== amount) box.children[0].textContent = amount;
      if (box.children[1].textContent !== caption) box.children[1].textContent = caption;
    };
    const refresh = async (force = false) => {
      if (pending || (!force && Date.now() - checkedAt < 15000)) return;
      pending = true; checkedAt = Date.now();
      try {
        const result = await window.altIaDemoRpc({ jsonrpc: '2.0', id: 7001, method: 'eth_call',
          params: [{ to: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', data: '0x70a08231' + address.slice(2).toLowerCase().padStart(64, '0') }, 'latest'] });
        if (result.error || !/^0x[0-9a-f]+$/i.test(result.result || '')) throw Error('Balance unavailable');
        balance = Number(BigInt(result.result)) / 1e6; failed = false;
      } catch { failed = true; }
      finally { pending = false; render(); }
    };
    new MutationObserver(() => {
      if (!scheduled) scheduled = setTimeout(() => { scheduled = null; render(); if (findHeading()) void refresh(); }, 100);
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('altia:balance-changed', () => { void refresh(true); });
    setInterval(() => { if (findHeading()) void refresh(); }, 15000);
    void refresh();
  });
}

export function demoStatus(session) {
  const demo = session.demo;
  return demo ? { active: session.page === demo.page, stage: demo.stage || '',
    loading: Boolean(demo.pending), ready: Boolean(demo.ready), failed: Boolean(demo.failed),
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
        const body = configureDataRefresh(configureMarketCatalog(configureForkChain(await response.text())));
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

function setDemoStage(session, label) {
  session.demo.stage = label;
  const tab = session.tabs?.find(item => item.page === session.demo.page);
  if (tab) tab.status = label;
  if (!session.demo.page || session.page === session.demo.page) session.status = label;
  session.updated = Date.now();
}

// Opening is an observable background task. Deposits must still wait for the
// actual fork/UI and a successful receipt before they can report completion.
export function createDemoRunner(perform) {
  return async function run(session, request, token) {
    const { owner, action, amount } = request;
    const asset = request.asset || 'USDC';
    if (!/^[a-f0-9]{64}$/.test(owner || '') || !['open', 'supply', 'borrow', 'repay', 'withdraw'].includes(action)) throw Error('Demonstração inválida.');
    if (!/^[A-Z][A-Z0-9._-]{1,19}$/.test(asset)) throw Error('Ativo inválido.');
    if (action !== 'open' && (!/^\d+(?:\.\d{1,18})?$/.test(String(amount)) || !(Number(amount) > 0 && Number(amount) <= 100000))) throw Error('Informe um valor dentro do saldo ou limite de empréstimo.');
    if (session.demo && session.demo.owner !== owner) throw Error('Esta demonstração pertence a outra sessão.');
    const demo = session.demo ||= { owner, page: null, metadata: null, ready: false };
    if (action === 'open' && demo.page && !demo.page.isClosed()) selectTab(session, registerTab(session, demo.page).id);
    if (demo.pending) {
      if (action === 'open') return { ...demo.metadata, starting: true, ready: false, completed: false, pending_action: demo.action };
      if (demo.action !== 'open' || demo.supplyWaiting) throw Error('Uma operação demo já está em andamento. Acompanhe a confirmação na janela.');
      demo.supplyWaiting = true;
      try { await demo.pending; } finally { demo.supplyWaiting = false; }
    }
    if (action === 'open' && demo.ready && demo.page && !demo.page.isClosed()) {
      return { ...demo.metadata, opened: true, ready: true, completed: false };
    }
    demo.action = action;
    demo.failed = false;
    if (action === 'open') demo.ready = false;
    setDemoStage(session, 'Abrindo a Aave V3 · preparando sua wallet…');
    const pending = Promise.resolve().then(() => perform(session, request, token)).then(result => {
      demo.ready = Boolean(result.ready || result.completed);
      return result;
    }).catch(error => {
      demo.ready = false; demo.failed = true;
      console.warn(JSON.stringify({event:'demo_step_failed',stage:demo.stage,type:error.name}));
      setDemoStage(session, 'Não foi possível concluir esta etapa. Seu progresso está salvo; peça para abrir a Aave novamente.');
      throw error;
    }).finally(async () => {
      if (demo.pending === pending) demo.pending = null;
      await demo.page?.evaluate(() => { window.altIaDepositAgent=false;window.dispatchEvent(new Event('altia:deposit-agent')); }).catch(() => {});
    });
    demo.pending = pending;
    if (action === 'open') {
      void pending.catch(() => {}); // Failure remains visible in the polled status.
      return { ...demo.metadata, starting: true, ready: false, completed: false };
    }
    return pending;
  };
}

export const runDemo = createDemoRunner(prepareDemo);

export async function connectDemoWallet(page, stage) {
  const connected = page.locator('button').filter({ hasText: /^0x[0-9a-f]+(?:\.\.\.|…)/i });
  const connect = page.getByRole('button', { name: /^connect wallet$/i });
  await connected.or(connect).first().waitFor({ state: 'visible', timeout: 20000 });
  if (await connected.isVisible()) return;
  await stage('Conectando sua wallet…');
  await connect.click({ timeout: 5000 }).catch(async error => {
    if (!await connected.isVisible()) throw error;
  });
  const walletOption = page.getByText('Alt-IA', { exact: true });
  // The wallet picker is rendered asynchronously. An immediate isVisible()
  // can miss it and leave the browser waiting for a connection nobody starts.
  await connected.or(walletOption).first().waitFor({ state: 'visible', timeout: 20000 });
  if (await walletOption.isVisible()) await walletOption.click({ timeout: 5000 }).catch(async error => {
    // The injected wallet may connect and close the picker while Playwright is
    // waiting for its animation. That successful connection is not a failure.
    if (!await connected.isVisible()) throw error;
  });
  await connected.waitFor({ state: 'visible', timeout: 20000 });
}

export async function refreshDemoData(page, market = false) {
  await page.waitForFunction(() => typeof window.altIaRefreshAave === 'function', null, { timeout: 10000 });
  await bounded(page.evaluate(market => window.altIaRefreshAave(market), market), 15000, 'aave_data_refresh_timeout');
}

export async function waitForDemoMarket(page, row, stage) {
  // Retry failed reads in place, keeping the connected wallet and visible page.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await row.waitFor({ state: 'visible', timeout: 30000 });
      return;
    } catch (error) {
      if (error.name !== 'TimeoutError' || attempt === 1 || page.isClosed()) throw error;
      await stage('Wallet conectada · concluindo a primeira carga do mercado…');
      await refreshDemoData(page, true);
    }
  }
}

async function prepareDemo(session, request, token) {
  const { owner, action, amount } = request;
  const asset = request.asset || 'USDC';
  const stage = async (label, pause = 0) => {
    setDemoStage(session, label);
    if (pause) await sleep(pause);
  };
  await stage('Preparando sua wallet e a Aave V3…');
  // /wallet returns identity immediately and warms the fork independently.
  // /session is required only for the transaction baseline when depositing.
  const metadata = await demoCall(action === 'open' ? '/wallet' : '/session', { owner }, token);
  session.demo.metadata = metadata;
  let page = session.demo.page;
  if (!page || page.isClosed()) {
    session.creatingTabs = true;
    try { page = await session.context.newPage(); } finally { session.creatingTabs = false; }
    session.demo.page = page;
    const tab = registerTab(session, page, 'Aave V3'); tab.label = 'Aave V3';
    selectTab(session, tab.id);
    await page.exposeBinding('altIaDemoRpc', async ({ frame, page: caller }, payload) => {
      if (caller !== page || new URL(frame.url()).origin !== 'https://app.aave.com') throw Error('Wallet disponível apenas no dApp de demonstração.');
      return demoCall('/rpc', { owner, request: payload }, token);
    });
    const checkCaller = ({frame,page:caller}) => {
      if (caller !== page || frame !== page.mainFrame() || new URL(frame.url()).origin !== 'https://app.aave.com' || session.demo.owner !== owner)
        throw Error('Depósito disponível apenas nesta wallet e nesta janela.');
    };
    await page.exposeBinding('altIaDepositInfo', async (source, asset) => {
      checkCaller(source);
      return demoCall('/deposit-info', {owner,asset}, token);
    });
    await page.exposeBinding('altIaDepositStart', async (source, payload) => {
      checkCaller(source);
      if (session.page !== page || session.demo.pending || Date.now() < (session.manualBlockedUntil || 0)) throw Error('Aguarde a operação atual.');
      let result;
      try { result=await runDemo(session,{owner,action:'supply',asset:payload?.asset,amount:payload?.amount},token); }
      catch { result={completed:false}; }
      await page.evaluate(detail => window.dispatchEvent(new CustomEvent('altia:deposit-result',{detail})),
        {completed:Boolean(result.completed),message:depositResultMessage(result)}).catch(() => {});
      return {completed:Boolean(result.completed)};
    });
    await page.addInitScript(installWallet, { address: metadata.address, chainId: metadata.chain_id, rpcUrl: DEMO_RPC });
    await page.addInitScript(installDepositAssistant);
    await stage('Abrindo a Aave V3 com sua wallet…');
    await page.goto(DAPP, { waitUntil: 'domcontentloaded', timeout: 30000 });
  } else selectTab(session, registerTab(session, page).id);
  await page.bringToFront();
  const nativeControls = async () => page.evaluate(() => {
    window.altIaDepositAgent=true;window.dispatchEvent(new Event('altia:deposit-agent'));
    document.querySelectorAll('dialog.altia-deposit').forEach(dialog=>dialog.remove());
  });
  if (action !== 'open') await nativeControls();
  // Aave hides its header while scrolling. Bring the wallet controls back before
  // checking connection; an off-screen header is not a disconnected wallet.
  await page.evaluate(() => window.scrollTo(0, 0));
  // The user may have navigated to Markets/reserve details since opening. An
  // operation always uses the native dashboard of this account's existing fork.
  if (!['/','/dashboard/'].includes(new URL(page.url()).pathname)) {
    await page.getByRole('link', { name: 'Dashboard', exact: true }).first().click({ timeout: 10000 });
    await page.waitForURL(url => ['/','/dashboard/'].includes(url.pathname), { timeout: 15000 });
  }
  // React as soon as either state is rendered; a new wallet should not sit
  // through a six-second timeout waiting for a connection it hasn't requested.
  await connectDemoWallet(page, stage);
  if (await page.getByRole('button', { name: 'Close', exact: true }).isVisible().catch(() => false)) await page.keyboard.press('Escape');
  // Aave hydrates the selected market after its initial mainnet render. A row
  // alone can be visible on mainnet before the fork has actually been selected.
  await page.getByText('FORK', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
  const rowAsset = action === 'borrow' && asset === 'WETH' ? 'ETH' : ['repay','withdraw'].includes(action) && asset === 'ETH' ? 'WETH' : asset;
  const row = page.locator(action === 'withdraw' ? `[data-cy^="dashboardSuppliedListItem_${rowAsset}_"]` :
    `[data-cy="dashboard${action === 'borrow' ? 'Borrow' : action === 'repay' ? 'Borrowed' : 'Supply'}ListItem_${rowAsset}"]`);
  if (action === 'open') {
    await stage('Wallet conectada · preparando os dados da Aave…');
    await waitForDemoMarket(page, row, stage);
    const supplied = await demoCall('/rpc', { owner, request:{ jsonrpc:'2.0', id:1, method:'eth_call',
      params:[{ to:'0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c',
        data:'0x70a08231'+metadata.address.slice(2).toLowerCase().padStart(64,'0') },'latest'] } }, token);
    if (supplied.result && BigInt(supplied.result) > 0n) {
      // A saved position must finish loading before reporting the wallet ready.
      await page.locator('[data-cy^="dashboardSuppliedListItem_USDC_"]').waitFor({ state:'visible',timeout:30000 });
    }
    await stage('Wallet conectada · pronta para usar');
    return { ...metadata, opened: true, ready:true, completed: false };
  }
  let check = await demoCall('/preflight', { owner, action, amount, asset }, token);
  let conversion = null;
  if (['supply','repay'].includes(action) && check.reason === 'insufficient_balance') {
    await stage(`Preparando ${asset} com o saldo disponível da sua carteira…`);
    conversion = await demoCall('/prepare-balance', { owner, asset, amount }, token);
    if (conversion.converted) {
      await stage(`Saldo convertido · atualizando ${asset} na Aave…`);
      await refreshDemoData(page);
      check = await demoCall('/preflight', { owner, action, amount, asset }, token);
    } else check = { ...check, reason: conversion.reason || check.reason };
  }
  if (!check.allowed) {
    await stage(check.reason === 'needs_collateral' ? 'Aave aberta · falta depositar garantia para pegar emprestado' : 'Aave aberta · confira o saldo ou limite disponível');
    return { ...metadata, ...check, opened: true, ready: true, completed: false, blocked: true };
  }
  await row.waitFor({ state: 'visible', timeout: 90000 });
  await stage(`1/4 · Selecionando ${({supply:'o depósito',borrow:'o empréstimo',repay:'o pagamento',withdraw:'o saque'})[action]} de ${amount} ${asset}`, 400);
  await row.scrollIntoViewIfNeeded();
  const button = row.locator('button:not([data-altia-deposit])').filter({ hasText: new RegExp(`^${({supply:'Supply',borrow:'Borrow',repay:'Repay',withdraw:'Withdraw'})[action]}$`,'i') });
  if (await button.isDisabled()) {
    return { ...metadata, ...check, opened: true, ready: true, completed: false, blocked: true, reason: 'unavailable' };
  }
  await button.click({ timeout: 10000 });
  const modal = page.locator('[data-cy="Modal"]');
  await modal.waitFor({ state: 'visible', timeout: 10000 });
  if (['borrow','withdraw'].includes(action) && ['WETH','ETH'].includes(asset)) {
    await modal.locator('[data-cy="wrappedSwitcher"] input').setChecked(asset === 'ETH');
  }
  if (action === 'repay' && asset === 'ETH') {
    await modal.locator('[data-cy="assetSelect"]').click();
    await page.getByRole('option').filter({ hasText: /^ETH(?:\s|$)/ }).click();
  }
  await stage('2/4 · Preenchendo o valor na Aave', 400);
  await modal.locator('input').first().fill(String(amount));
  await stage('3/4 · Conferindo e confirmando na carteira', 500);
  const approval = modal.locator('[data-cy="approvalButton"]');
  if (await approval.isVisible().catch(() => false)) await approval.click({ timeout: 60000 });
  await modal.locator('[data-cy="actionButton"]').click({ timeout: 60000 });
  await modal.locator('[data-cy="txSuccess"]').waitFor({ state: 'visible', timeout: 60000 });
  const after = await demoCall('/session', { owner }, token);
  const tx = after.transactions.at(-1);
  if (!tx || metadata.transactions.some(item => item.hash === tx.hash)) throw Error('Ainda não foi possível confirmar uma nova operação no fork.');
  const receipt = await demoCall('/rpc', { owner, request: { jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [tx.hash] } }, token);
  if (receipt.result?.status !== '0x1') throw Error('A operação não foi confirmada no fork.');
  await stage('4/4 · Operação confirmada · atualizando sua posição');
  let view_pending = false;
  try {
    await modal.locator('[data-cy="closeButton"]').click({ timeout: 10000 });
    await refreshDemoData(page);
    if (['supply','borrow'].includes(action)) {
      const positionAsset=asset==='ETH'?'WETH':asset;
      const position = page.locator(action === 'borrow' ? `[data-cy="dashboardBorrowedListItem_${positionAsset}"]` : `[data-cy^="dashboardSuppliedListItem_${positionAsset}_"]`);
      await position.waitFor({ state: 'visible', timeout: 15000 });
      await position.scrollIntoViewIfNeeded();
    }
  } catch {
    // A confirmed on-chain operation must never become a generic failure just
    // because the view is late: that would invite a duplicate transaction.
    view_pending = true;
  }
  await stage(view_pending ? 'Operação confirmada · o painel ainda está atualizando' : 'Posição atualizada · Aave V3');
  return { ...after, opened: true, completed: true, action, asset, amount: String(amount), hash: tx.hash, conversion, view_pending };
}
