import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTail, calculateSpread, calculateStrangle } from './options-engine.js';
import { simulateOptions } from './options-lab.js';

test('tail premium includes capped entry fee in BTC', () => {
  const result=calculateTail(1,{ask:.005,mark:.004,index:100000,qtyPerBtc:.5,policyDelta:.15},null,null,0);
  assert.equal(result.qty,.5);
  assert.equal(result.total,.00265);
  assert.equal(result.totalUsd,265);
});
test('spread settlement uses terminal BTC conversion, not initial spot', () => {
  const result=calculateSpread(1,{priceBasis:'bid/ask',shortBid:.01,longAsk:.004,shortStrike:90000,longStrike:80000,spot:100000});
  assert.ok(Math.abs(result.creditBtc-.0054)<1e-9);
  for(const row of result.payoff) {
    const liability=Math.max(90000-row.terminal,0)-Math.max(80000-row.terminal,0);
    assert.ok(Math.abs(row.spreadPnlBtc-(result.creditBtc-liability/row.terminal))<1e-9);
  }
});
test('strangle pauses put sales above the portfolio BTC corridor', () => {
  const result=calculateStrangle({btcUnits:2,cashUsd:10000,equityUsd:210000,btcWeight:200000/210000},0,
    {spot:100000,dte:28,live:true,put:{strike:90000,bid:.01,ask:.011,delta:-.2,bidAmount:100},call:{strike:110000,bid:.01,ask:.011,delta:.125,bidAmount:100}});
  assert.equal(result.putQty,0);
  assert.equal(result.pausePut,true);
  assert.ok(result.callQty<=2);
});
test('invalid lot and committed cash fail before querying the market', async () => {
  await assert.rejects(simulateOptions({strategy:'income',quantity:.15,cash:0,committed:0,reserveUsed:0}),/múltiplos/);
  await assert.rejects(simulateOptions({strategy:'strangle',quantity:1,cash:0,committed:1,reserveUsed:0}),/comprometido/);
});
