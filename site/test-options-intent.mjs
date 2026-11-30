import test from 'node:test';
import assert from 'node:assert/strict';
import { optionsTopic, optionsChoice, explicitOptionsOpen } from './options-intent.js';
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
