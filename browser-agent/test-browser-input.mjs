import test from 'node:test';
import assert from 'node:assert/strict';
import { manualBatch } from './browser-input.js';
test('batch executes input in order and cannot invoke privileged navigation actions', async () => {
  const calls = [];
  const session = { page: { mouse: { click: async (...p) => calls.push(['click', ...p]), move: async () => {}, wheel: async (...p) => calls.push(['wheel', ...p]) }, keyboard: { insertText: async v => calls.push(['type', v]), press: async v => calls.push(['key', v]) } } };
  await manualBatch(session, [{path:'manual-click',payload:{x:20,y:40}},{path:'type',payload:{value:'USDC'}},{path:'key',payload:{key:'Enter'}},{path:'scroll',payload:{x:20,y:40,dx:0,dy:200}}]);
  assert.deepEqual(calls, [['click',20,40],['type','USDC'],['key','Enter'],['wheel',0,200]]);
  await assert.rejects(manualBatch(session, [{path:'demo-aave',payload:{action:'supply'}}]));
  await assert.rejects(manualBatch(session, Array(13).fill({path:'key',payload:{key:'Enter'}})));
  await assert.rejects(manualBatch(session, [{path:'scroll',payload:{dy:Infinity}}]));
});
