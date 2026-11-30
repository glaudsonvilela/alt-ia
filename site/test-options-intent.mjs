import test from 'node:test';
import assert from 'node:assert/strict';
import { optionsTopic, optionsChoice, explicitOptionsOpen, contextualOptionsOpen } from './options-intent.js';
test('strategy questions only offer, while explicit requests open', () => {
  assert.equal(optionsTopic('Como funciona Tail Hedge?'),'tail');
  assert.equal(explicitOptionsOpen('Como funciona Tail Hedge?'),null);
  assert.equal(explicitOptionsOpen('abra o simulador de Tail Hedge'),'tail');
  assert.equal(explicitOptionsOpen('não abra o simulador de opções'),null);
  assert.equal(optionsTopic('trava de alta para acumulação'),'accumulation');
  assert.equal(optionsTopic('covered strangle'),'strangle');
  assert.equal(optionsTopic('simular uma pool'),null);
});
test('confirmation belongs to the pending conversation offer', () => {
  for (const text of ['sim','Sim, abrir','pode abrir','quero','ok']) assert.equal(optionsChoice(text,'tail'),'accept');
  assert.equal(optionsChoice('não agora','tail'),'decline');
  assert.equal(optionsChoice('sim',null),null);
  assert.equal(optionsChoice('sim, mas antes explique os riscos','tail'),null);
});

test('opening follows the active strategy and accepts a correction with typos', () => {
 const history=[{role:'user',text:'me explique tail hedge'},{role:'ai',text:'É uma proteção com opções.'}];
 assert.equal(contextualOptionsOpen('abra para mim o simuladrr',history),'tail');
 assert.equal(contextualOptionsOpen('soimuladro do tail hedge',history),'tail');
 assert.equal(contextualOptionsOpen('abra o simulador',[]),null);
 assert.equal(contextualOptionsOpen('abra o simulador de pool',history),null);
 assert.equal(contextualOptionsOpen('como abrir o simulador?',history),null);
 assert.equal(contextualOptionsOpen('não abra o simulador',history),null);
 assert.equal(contextualOptionsOpen('abra o simulador',[...history,{role:'user',text:'vamos falar de lending'}]),null);
 assert.equal(contextualOptionsOpen('abre ele',[...history,{role:'ai',text:'Abrindo pool.'}]),'tail');
 assert.equal(contextualOptionsOpen('simulador de covered strangle',history),'strangle');
});

test('generic options or multiple strategies do not silently default to tail hedge', () => {
 assert.equal(contextualOptionsOpen('abra opções lab',[]),null);
 assert.equal(contextualOptionsOpen('abra o simulador',[{role:'user',text:'compare tail hedge e covered strangle'}]),null);
 assert.equal(contextualOptionsOpen('abra o simulador de covered strangle',[]),'strangle');
});
