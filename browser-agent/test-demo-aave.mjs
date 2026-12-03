import test from 'node:test';
import assert from 'node:assert/strict';
import { configureForkChain } from './demo-aave.js';

test('restores fork config without changing mainnet/base chain or other settings', () => {
  const script='P=Number("1")||Number(localStorage.getItem("forkBaseChainId")),N=Number("1")||Number((null==(s=n.g)||null==(s=s.window)?void 0:s.localStorage.getItem("forkNetworkId"))||3030);';
  const changed=configureForkChain(script);
  assert.ok(changed.includes('P=Number("1")||'));
  assert.ok(changed.includes('N=Number((null=='));
  assert.equal(script.length-changed.length,13);
  assert.equal(configureForkChain(changed),changed);
  assert.equal(configureForkChain('otherCode(1)'), 'otherCode(1)');
});
