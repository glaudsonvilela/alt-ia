import test from 'node:test';
import assert from 'node:assert/strict';
import { manualBatch } from './browser-input.js';
test('batch executes input in order and cannot invoke privileged navigation actions', async () => {
  const calls = [];
  const session = { context:{newCDPSession:async()=>({send:async(method,p)=>calls.push(['wheel',p.deltaX,p.deltaY])})}, page: { mouse: { click: async (...p) => calls.push(['click', ...p]), move: async () => assert.fail('extra move'), wheel: async (...p) => calls.push(['wheel', ...p]) }, keyboard: { insertText: async v => calls.push(['type', v]), press: async v => calls.push(['key', v]) } } };
  await manualBatch(session, [{path:'manual-click',payload:{x:20,y:40}},{path:'type',payload:{value:'USDC'}},{path:'key',payload:{key:'Enter'}},{path:'scroll',payload:{x:20,y:40,dx:0,dy:200}}]);
  assert.deepEqual(calls, [['click',20,40],['type','USDC'],['key','Enter'],['wheel',0,200]]);
  await assert.rejects(manualBatch(session, [{path:'demo-aave',payload:{action:'supply'}}]));
  await assert.rejects(manualBatch(session, Array(13).fill({path:'key',payload:{key:'Enter'}})));
  await assert.rejects(manualBatch(session, [{path:'scroll',payload:{dy:Infinity}}]));
});

test('scroll targets nested areas directly and changes channel with the active page',async()=>{
  const events=[];let channels=0;
  const session={page:{},context:{newCDPSession:async(page)=>{channels++;return{send:async(method,event)=>events.push({page,method,event})};}}};
  const action={path:'scroll',payload:{x:321,y:234,dx:0,dy:12}};
  await manualBatch(session,[action,action]);
  assert.equal(channels,1);assert.deepEqual(events[0].event,{type:'mouseWheel',x:321,y:234,deltaX:0,deltaY:12,modifiers:0});
  const previous=session.page;session.page={};await manualBatch(session,[action]);
  assert.equal(channels,2);assert.notEqual(events[2].page,previous);
});
