import test from 'node:test';
import assert from 'node:assert/strict';
import { configureForkChain, configureMarketCatalog, configureDataRefresh, createDemoRunner, demoStatus, connectDemoWallet, waitForDemoMarket } from './demo-aave.js';

test('conversion refreshes actual active queries without replacing the document', async () => {
  const script='return new Q({defaultOptions:{queries:{refetchOnWindowFocus:!1}}})';
  const patched=configureDataRefresh(script);const window={addEventListener(){},dispatchEvent(){}};let reads=0;
  class Q { invalidateQueries(options) {
    assert.equal(options.type,'active');assert.equal(options.predicate({queryKey:['pool',31337,true,'poolTokens']}),true);
    assert.equal(options.predicate({queryKey:['pool',31337,true,'poolReservesIncentiveDataHumanized']}),false);
    assert.equal(options.predicate({queryKey:['pool',1,false,'poolTokens']}),false);reads++;return Promise.resolve();
  } getQueryCache(){return {findAll:()=>[]};} }
  const client=new Function('Q','window',patched)(Q,window);
  assert.ok(client instanceof Q);await window.altIaRefreshAave();assert.equal(reads,1);
  assert.equal(configureDataRefresh(patched),patched);
  assert.equal(configureDataRefresh('unrelated code'),'unrelated code');
});

test('a wallet picker closing after connection does not fail the operation', async () => {
  let connected=false;
  const account={isVisible:async()=>connected,waitFor:async()=>assert.equal(connected,true),or:()=>({first:()=>({waitFor:async()=>{}})})};
  const option={isVisible:async()=>true,click:async()=>{connected=true;throw Object.assign(Error('picker closed'),{name:'TimeoutError'});}};
  await connectDemoWallet({locator:()=>({filter:()=>account}),getByRole:()=>({click:async()=>{}}),getByText:()=>option},async()=>{});
});

test('catalog uses the public base chain without replacing the fork RPC or wallet state', () => {
  const script = 'rpc.chainId=a.chainId;markets(n,{chainIds:[(0,C.tL)(a.chainId)],user:o,suppliesOrderBy:{tokenName:T.Asc}});';
  const patched = configureMarketCatalog(script);
  assert.ok(patched.startsWith('rpc.chainId=a.chainId;'));
  assert.ok(patched.includes('(a.chainId===31337?1:a.chainId)'));
  assert.ok(patched.includes('user:a.chainId===31337?void 0:o'));
  assert.equal(configureMarketCatalog(patched), patched);
  assert.equal(configureMarketCatalog('chainIds:[otherChain]'), 'chainIds:[otherChain]');
});

test('restores fork config without changing mainnet/base chain or other settings', () => {
  const script='P=Number("1")||Number(localStorage.getItem("forkBaseChainId")),N=Number("1")||Number((null==(s=n.g)||null==(s=s.window)?void 0:s.localStorage.getItem("forkNetworkId"))||3030);';
  const changed=configureForkChain(script);
  assert.ok(changed.includes('P=Number("1")||'));
  assert.ok(changed.includes('N=Number((null=='));
  assert.equal(script.length-changed.length,13);
  assert.equal(configureForkChain(changed),changed);
  assert.equal(configureForkChain('otherCode(1)'), 'otherCode(1)');
});

const owner = 'a'.repeat(64);
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; };

test('waits for the asynchronous wallet picker before connecting automatically', async () => {
  const picker = deferred(); let visible = false, connected = false;
  const walletOption = { isVisible: async () => visible, click: async () => { connected = true; } };
  const button = { click: async () => { setImmediate(() => { visible = true; picker.resolve(); }); } };
  const account = { isVisible: async () => connected, waitFor: async () => { assert.equal(connected, true); },
    or: other => ({ first: () => ({ waitFor: async () => { if (other === walletOption) await picker.promise; } }) }) };
  await connectDemoWallet({ locator: () => ({ filter: () => account }), getByRole: () => button,
    getByText: () => walletOption }, async () => {});
  assert.equal(connected, true);
});

test('a cold market recovers its dApp reads without creating a different wallet', async () => {
  let reads = 0, refreshes = 0;
  const timeout = Object.assign(Error('cold snapshot'), { name:'TimeoutError' });
  const row = { waitFor: async () => { if (++reads === 1) throw timeout; } };
  await waitForDemoMarket({ isClosed: () => false, waitForFunction: async () => {},
    evaluate: async () => { refreshes++; } }, row, async () => {});
  assert.equal(reads, 2);
  assert.equal(refreshes, 1);
});

test('opening responds before the slow dApp and coalesces repeat requests', async () => {
  const gate = deferred(); let calls = 0;
  const run = createDemoRunner(async () => { calls++; return gate.promise; });
  const session = {};
  const first = await run(session, {owner, action:'open'}, 'token');
  assert.equal(first.starting, true);
  assert.equal(first.completed, false);
  assert.equal(demoStatus(session).loading, true);
  await run(session, {owner, action:'open'}, 'token');
  assert.equal(calls, 1);
  gate.resolve({ready:true});
  await session.demo.pending;
  assert.equal(demoStatus(session).ready, true);
  assert.equal(demoStatus(session).loading, false);
});

test('an early deposit waits for opening and never duplicates a queued deposit', async () => {
  const opened=deferred(), receipt=deferred(), depositStarted=deferred();
  const actions=[];
  const run=createDemoRunner(async (session, request) => {
    actions.push(request.action);
    if (request.action==='open') return opened.promise;
    depositStarted.resolve(); return receipt.promise;
  });
  const session={};
  await run(session,{owner,action:'open'},'token');
  const deposit=run(session,{owner,action:'supply',amount:'10'},'token');
  await assert.rejects(run(session,{owner,action:'supply',amount:'10'},'token'),/já está em andamento/);
  assert.deepEqual(actions,['open']);
  opened.resolve({ready:true});
  await depositStarted.promise;
  assert.deepEqual(actions,['open','supply']);
  const result=await run(session,{owner,action:'open'},'token');
  assert.equal(result.pending_action,'supply');
  assert.equal(result.completed,false);
  await assert.rejects(run(session,{owner,action:'supply',amount:'10'},'token'),/já está em andamento/);
  receipt.resolve({completed:true,hash:'verified-demo-receipt'});
  assert.equal((await deposit).hash,'verified-demo-receipt');
});

test('a background failure is visible, releases the task and allows retry', async () => {
  const gate=deferred(); let calls=0;
  const run=createDemoRunner(() => ++calls===1 ? gate.promise : Promise.resolve({ready:true}));
  const session={};
  await run(session,{owner,action:'open'},'token');
  const pending=session.demo.pending;
  gate.reject(Error('upstream timeout'));
  await assert.rejects(pending,/upstream timeout/);
  assert.equal(demoStatus(session).failed,true);
  assert.equal(demoStatus(session).loading,false);
  assert.match(session.demo.stage,/progresso está salvo/);
  await run(session,{owner,action:'open'},'token');
  await session.demo.pending;
  assert.equal(demoStatus(session).failed,false);
  assert.equal(demoStatus(session).ready,true);
});

test('another account cannot reuse an opening task or wallet', async () => {
  const gate=deferred(); const run=createDemoRunner(() => gate.promise); const session={};
  await run(session,{owner,action:'open'},'token');
  await assert.rejects(run(session,{owner:'b'.repeat(64),action:'open'},'token'),/outra sessão/);
  gate.resolve({ready:true}); await session.demo.pending;
});

test('borrowing shares the existing account and serializes all wallet writes', async () => {
  const receipt=deferred();const performed=[];
  const run=createDemoRunner(async (session,request) => { performed.push(request);return receipt.promise; });
  const session={};
  const borrowed=run(session,{owner,action:'borrow',asset:'USDC',amount:'1000'},'token');
  await assert.rejects(run(session,{owner,action:'supply',asset:'USDC',amount:'1000'},'token'),/já está em andamento/);
  await assert.rejects(run(session,{owner,action:'borrow',asset:'WBTC',amount:'0.01'},'token'),/já está em andamento/);
  assert.equal(performed.length,1);
  receipt.resolve({completed:false,ready:true,blocked:true,reason:'needs_collateral'});
  assert.equal((await borrowed).completed,false);
  assert.equal(session.demo.ready,true);
});
