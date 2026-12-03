import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { installAaveRefresh } from './demo-refresh.js';

const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise};};
function fixture(invalidate, findAll=()=>[]) {
  const events=new Map();const client={invalidateQueries:invalidate,getQueryCache:()=>({findAll})};
  const window={addEventListener:(name,fn)=>events.set(name,fn),dispatchEvent:()=>{}};
  vm.runInNewContext(`(${installAaveRefresh.toString()})(client)`,{client,window,localStorage:{getItem:()=> 'fork_proto_mainnet_v3'},Event});
  return {client,window,events};
}

test('confirmation during an older request triggers fresh balances once, with no duplicate writes', async()=>{
  const gate=deferred();let calls=0;
  const {window}=fixture(async()=>{if(++calls===1)await gate.promise;});
  const first=window.altIaRefreshAave();await Promise.resolve();
  const second=window.altIaRefreshAave();const third=window.altIaRefreshAave();
  gate.resolve();await Promise.all([first,second,third]);assert.equal(calls,2);
});

test('an already pending dApp read cannot satisfy post-transaction freshness',async()=>{
  let calls=0;
  const {window}=fixture(async()=>{calls++;},()=>calls===0?[{state:{fetchStatus:'fetching'}}]:[]);
  await window.altIaRefreshAave();assert.equal(calls,2);
});

test('native pool invalidation keeps unrelated slow queries out of the critical refresh',async()=>{
  const calls=[];const {client}=fixture(async filters=>{calls.push(filters);});
  await client.invalidateQueries({queryKey:['pool']});
  assert.equal(calls.length,2);
  const critical=calls[1];
  assert.equal(critical.predicate({queryKey:['pool',31337,'userPoolReservesDataHumanized']}),true);
  assert.equal(critical.predicate({queryKey:['pool',1,'userPoolReservesDataHumanized']}),false);
  assert.equal(critical.predicate({queryKey:['staking',31337,'userStakeUiData']}),false);
});

test('failed read releases refresh and a later confirmation can retry without sending a transaction',async()=>{
  let calls=0;const {window}=fixture(async()=>{if(++calls===1)throw Error('RPC timeout');});
  await assert.rejects(window.altIaRefreshAave(),/RPC timeout/);
  await window.altIaRefreshAave();assert.equal(calls,2);
});

test('a stalled market read does not delay the confirmed wallet position',async()=>{
  const market=deferred();let walletReads=0;
  const {client}=fixture(filters=>{
    if(filters.predicate({queryKey:['pool',31337,'poolReservesDataHumanized']}))return market.promise;
    walletReads++;return Promise.resolve();
  });
  try {
    await Promise.race([client.invalidateQueries({queryKey:['pool']}),
      new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('wallet blocked by market')),100);timer.unref();})]);
    assert.equal(walletReads,1);
  } finally {market.resolve();}
});
