import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { installDepositAssistant } from './demo-deposit.js';

test('manual zero-balance deposit uses real asset identity, validates amount and restores native controls', async () => {
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium-browser',args:['--no-sandbox']});
  try {
    const page=await browser.newPage();const requests=[];
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<html><body><button data-cy="supplyButton" disabled>Supply</button><button disabled>Borrow</button><div class="MuiAlert-message">Your Ethereum Fork wallet is empty. Purchase or transfer assets.</div><script>window.aaveAlertNode=document.querySelector(".MuiAlert-message").firstChild;</script></body></html>'}));
    await page.addInitScript(()=>localStorage.setItem('selectedMarket','fork_proto_mainnet_v3'));
    await page.addInitScript(installDepositAssistant);
    await page.exposeBinding('altIaDepositInfo',(_,reference)=>{assert.equal(reference,'0x'+'3'.repeat(40));return {asset:'CBBTC',decimals:8,can_supply:true,price_usd:'60000'};});
    await page.exposeBinding('altIaDepositStart',(_,request)=>{requests.push(request);return {completed:true};});
    await page.goto('https://app.aave.com/reserve-overview/?underlyingAsset=0x'+'3'.repeat(40));
    const button=page.locator('[data-altia-deposit]');await button.click();
    assert.equal(await page.locator('.MuiAlert-message').getAttribute('data-altia-empty'),'');
    assert.match(await page.locator('.MuiAlert-message').textContent(),/^Your Ethereum Fork wallet/);
    await page.getByRole('heading',{name:'Depositar CBBTC'}).waitFor();
    await page.getByLabel('Quantidade').fill('0.000000001');await page.getByRole('button',{name:'Depositar',exact:true}).click();
    assert.equal(requests.length,0);assert.match(await page.getByRole('status').innerText(),/quantidade válida/);
    await page.getByLabel('Quantidade').fill('0,001');await page.getByRole('button',{name:'Depositar',exact:true}).click();
    assert.deepEqual(requests,[{asset:'CBBTC',amount:'0.001'}]);
    assert.equal(await page.getByRole('button',{name:'Depositar',exact:true}).isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:'Borrow'}).isDisabled(),true);
    await page.evaluate(()=>{window.altIaDepositAgent=true;window.dispatchEvent(new Event('altia:deposit-agent'));});
    assert.equal(await page.locator('[data-altia-deposit]').count(),0);
    assert.equal(await page.locator('[data-cy="supplyButton"]').isVisible(),true);
    assert.equal(await page.locator('[data-cy="supplyButton"]').isDisabled(),true);
    // Aave/React must still be able to reconcile its original text nodes.
    await page.evaluate(() => {
      const message=document.querySelector('.MuiAlert-message');
      message.removeChild(window.aaveAlertNode);message.append('Saldo atualizado');
    });
    await page.evaluate(()=>{window.altIaDepositAgent=false;window.dispatchEvent(new Event('altia:deposit-agent'));});
    assert.equal(await page.locator('.MuiAlert-message').getAttribute('data-altia-empty'),null);
  } finally {await browser.close();}
});

test('an existing partial balance uses the same preparation form without changing its native button', async () => {
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium-browser',args:['--no-sandbox']});
  try {
    const page=await browser.newPage();
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<html><body><div data-cy="dashboardSupplyListItem_WBTC">0.0002 WBTC<button>Supply</button></div></body></html>'}));
    await page.addInitScript(()=>localStorage.setItem('selectedMarket','fork_proto_mainnet_v3'));
    await page.addInitScript(installDepositAssistant);
    await page.exposeBinding('altIaDepositInfo',(_,asset)=>{assert.equal(asset,'WBTC');return {asset,decimals:8,can_supply:true,price_usd:'60000'};});
    await page.goto('https://app.aave.com/');await page.locator('[data-altia-deposit]').click();
    await page.getByRole('heading',{name:'Depositar WBTC'}).waitFor();
    await page.getByRole('button',{name:'Cancelar'}).click();
    await page.evaluate(()=>{window.altIaDepositAgent=true;window.dispatchEvent(new Event('altia:deposit-agent'));});
    assert.equal(await page.locator('[data-cy="dashboardSupplyListItem_WBTC"] button').count(),1);
    assert.equal(await page.getByRole('button',{name:'Supply'}).isEnabled(),true);
  } finally {await browser.close();}
});

test('unavailable reserves cannot submit and public markets are left untouched', async () => {
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium-browser',args:['--no-sandbox']});
  try {
    const page=await browser.newPage();let writes=0;
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<html><body><div data-cy="dashboardSupplyListItem_CBBTC"><button disabled>Supply</button></div></body></html>'}));
    await page.addInitScript(installDepositAssistant);
    await page.exposeBinding('altIaDepositInfo',()=>({asset:'CBBTC',decimals:8,can_supply:false,price_usd:'60000'}));
    await page.exposeBinding('altIaDepositStart',()=>{writes++;});
    await page.goto('https://app.aave.com/');
    assert.equal(await page.locator('[data-altia-deposit]').count(),0);
    await page.evaluate(()=>{localStorage.setItem('selectedMarket','fork_proto_mainnet_v3');window.dispatchEvent(new Event('altia:deposit-agent'));});
    await page.locator('[data-altia-deposit]').click();
    await page.getByRole('heading',{name:'Depositar CBBTC'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Depositar',exact:true}).isDisabled(),true);
    assert.match(await page.getByRole('status').innerText(),/não está aceitando/);assert.equal(writes,0);
  } finally {await browser.close();}
});
