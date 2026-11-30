import { selectTail, calculateTail, selectSpread, calculateSpread, spreadEligibility, selectStrangle, calculateStrangle } from './options-engine.js';

export const optionStrategies = {
  tail: ['Tail Hedge', 'Proteger parte do BTC contra grandes quedas. O prêmio é um custo.'],
  income: ['Trava de alta · Renda', 'Receber crédito com uma PUT vendida e outra comprada como proteção.'],
  accumulation: ['Trava de alta · Acumulação', 'Simular a trava e a compra de BTC no vencimento quando o gatilho ocorrer.'],
  strangle: ['Covered Strangle', 'Combinar BTC e caixa com opções, respeitando os limites de composição.']
};
const usd = value => new Intl.NumberFormat('pt-BR', { style:'currency',currency:'USD' }).format(value);
const btc = value => `${value.toLocaleString('pt-BR',{maximumFractionDigits:8})} BTC`;
const metric = (label,value) => ({label,value});
const scenarios = (rows, key, benchmark) => [-.3,-.15,0,.15,.3].map(change => {
  const target = benchmark * (1 + change);
  const row = rows.reduce((best,item)=>Math.abs(item.terminal-target)<Math.abs(best.terminal-target)?item:best);
  const value=row[key];
  return { label:`${((row.terminal/benchmark-1)*100).toFixed(1)}%`,price:usd(row.terminal),value:usd(value),pnl:'No vencimento',tone:'flat' };
});

export async function simulateOptions({ strategy, quantity, cash, committed, reserveUsed }) {
  if (!optionStrategies[strategy] || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000
      || [cash,committed,reserveUsed].some(value=>!Number.isFinite(value)||value<0)
      || committed>cash) throw Error('Confira o saldo e o caixa. O valor comprometido não pode superar o caixa total.');
  let metrics, rows, legs, expiry, notes=[], reply;
  if (strategy === 'tail') {
    const market=await selectTail(quantity,reserveUsed,new Date());
    const result=calculateTail(quantity,market,null,null,reserveUsed);
    if (!result.withinBudget || !Number.isFinite(result.totalUsd)) throw Error('A proteção não cabe no orçamento definido pela política.');
    expiry=market.expiryTs;legs=[market.instrument];
    metrics=[metric('BTC em carteira',btc(quantity)),metric('Contratos de proteção',btc(result.qty)),metric('Custo com taxa de entrada',usd(result.totalUsd)),metric('Strike da PUT',usd(market.strike)),metric('Delta do contrato',market.delta.toFixed(3)),metric('Vencimento',market.expiry)];
    rows=[-.5,-.3,-.15,0,.3].map(change=>{
      const terminal=market.index*(1+change);
      const equity=(quantity-result.total)*terminal+Math.max(market.strike-terminal,0)*result.qty;
      return {label:`${Math.round(change*100)}%`,price:usd(terminal),value:usd(equity),pnl:usd(quantity*terminal),tone:'flat'};
    });
    reply=`🛡️ A política encontrou uma PUT para proteger ${btc(result.qty)} da sua posição. O custo estimado é ${usd(result.totalUsd)}, com taxa de entrada. A proteção é parcial e o prêmio pode ser perdido.`;
    notes.push('Prêmio e taxa descontados do saldo BTC. Cenários no vencimento; não simulam saída antecipada nem o alvo de realização da política.',`Seleção original: vencimento a partir de 90 dias, orçamento mensal de 0,5% e reserva de até 2% do saldo. Fonte: ${result.source}.`);
  } else if (strategy === 'strangle') {
    const market=await selectStrangle();
    const equity=quantity*market.spot+cash;
    const result=calculateStrangle({btcUnits:quantity,cashUsd:cash,equityUsd:equity,btcWeight:quantity*market.spot/equity},committed,market);
    if (result.inputError) throw Error(result.inputError);
    expiry=market.expiry;legs=[market.put.instrument,market.call.instrument];
    metrics=[metric('Estrutura',result.structure),metric('Caixa disponível',usd(result.availableCash)),metric('PUT vendida',btc(result.putQty)),metric('CALL coberta',btc(result.callQty)),metric('Prêmio após taxa de entrada',usd(result.premiumUsd)),metric('Reserva para compra',usd(result.reserveUsd))];
    rows=scenarios(result.payoff,'officialUsd',market.spot);
    notes.push(...result.warnings,'Cenários incluem a política de compra/venda spot após a liquidação financeira; essas operações não são executadas aqui.');
    reply=`📊 A composição resultou em “${result.structure}”. ${result.executionReady?'O tamanho consultado atende aos filtros da política neste instante.':'Há condições a conferir antes de considerar a montagem.'} O resultado continua exposto ao preço do BTC.`;
  } else {
    if (Math.abs(quantity*10-Math.round(quantity*10))>1e-7) throw Error('Para a trava, use múltiplos de 0,1 BTC, conforme o lote da política original.');
    const market=await selectSpread(), result=calculateSpread(quantity,market), eligible=spreadEligibility(quantity,market);
    expiry=market.expiry;legs=[market.instrumentShort,market.instrumentLong];
    if (market.priceBasis !== 'bid/ask' || market.shortBid <= market.longAsk) throw Error('Sem crédito positivo no bid/ask neste momento. Não vou substituir a cotação por um prêmio teórico.');
    metrics=[metric('Crédito após taxa de entrada',usd(result.creditUsd)),metric('PUT vendida · strike',usd(market.shortStrike)),metric('PUT comprada · strike',usd(market.longStrike)),metric('Quantidade por perna',btc(quantity)),metric('Exercício máximo · US$',usd(result.exerciseLimitUsd)),metric('Prazo',`${Math.round(market.dte)} dias`)];
    rows=scenarios(result.payoff,strategy==='income'?'spreadPnlBtc':'strategyUsd',market.spot);
    if (strategy==='income') rows=[-.3,-.15,0,.15,.3].map(change=>{
      const terminal=market.spot*(1+change),liability=(Math.max(market.shortStrike-terminal,0)-Math.max(market.longStrike-terminal,0))*quantity;
      const pnl=result.creditBtc*terminal-liability;
      return {label:`${Math.round(change*100)}%`,price:usd(terminal),value:usd(pnl),pnl:btc(result.creditBtc-liability/terminal),tone:pnl>=0?'gain':'loss'};
    });
    notes.push(...eligible.blockers);
    if (eligible.manualReview) notes.push('Estimativa de slippage exige revisão manual pela política original.');
    notes.push(strategy==='income'?'Resultado até o vencimento, sem execução de stop ou realização antecipada. A política original prevê realização de 50% e stop a 2× o crédito.':'Acumulação pressupõe BTC inicial e reserva adicional para compra spot: '+usd(result.coverageUsd)+'. Compra spot é uma hipótese separada da liquidação das opções.');
    reply=`📊 Encontrei uma trava com PUT vendida a ${usd(market.shortStrike)} e PUT comprada a ${usd(market.longStrike)}. O crédito estimado após a taxa de entrada é ${usd(result.creditUsd)}. ${eligible.eligible?'Os filtros de montagem foram atendidos na consulta.':'Confira os alertas de montagem abaixo.'}`;
  }
  if (!rows?.length || rows.some(row=>Object.values(row).some(value=>String(value).includes('NaN')))) throw Error('Não foi possível calcular os cenários com os dados recebidos.');
  return {
    request:`Simule ${optionStrategies[strategy][0]} para ${btc(quantity)}${strategy==='strangle'?` e ${usd(cash)} em caixa`:''}.`,reply,
    followUp:'Quer entender a proteção, os custos ou os cenários de queda?',
    simulation:{kind:'options',title:optionStrategies[strategy][0],subtitle:`Deribit · BTC · vencimento ${new Date(expiry).toLocaleDateString('pt-BR',{timeZone:'UTC'})}`,metrics,
      scenarios:{caption:'📊 Cenários hipotéticos no vencimento',headers:['BTC','Preço final',strategy==='income'?'Resultado da trava':'Patrimônio',strategy==='tail'?'Somente BTC':strategy==='income'?'Resultado BTC':'Horizonte'],rows,note:notes.join(' ')},
      source:{engine:'Altside Opções Lab',captured_at:new Date().toISOString(),validity:'Consulta pública; preços e liquidez podem mudar. Não envia ordens.'},
      assumptions:[...legs,'Valores incluem taxas de entrada da política original; excluem taxas de liquidação, custos spot e slippage efetivo.','Sem cálculo de margem ou liquidação antecipada. Cenários não são uma previsão.'],url:''}
  };
}

function createOptionsWindow(family, {close,discuss}) {
  const variants=family==='spread'?['income','accumulation']:[family];
  const title={tail:'Proteja seu BTC.',spread:'Simule sua trava de alta.',strangle:'Explore o Covered Strangle.'}[family];
  const label={tail:'TAIL HEDGE',spread:'TRAVA DE ALTA',strangle:'COVERED STRANGLE'}[family];
  const dialog=document.createElement('dialog');dialog.className='pool-dialog hedge-dialog';dialog.setAttribute('aria-labelledby','options-title');
  dialog.innerHTML=`<div class="pool-dialog-card"><div class="pool-dialog-art" aria-hidden="true"><i class="pool-orbit pool-orbit-one"></i><i class="pool-orbit pool-orbit-two"></i><span class="pool-face eye-pod"><i class="eye-ball"><i class="pupil"></i></i><i class="eye-ball"><i class="pupil"></i></i></span><i class="pool-spark">✦</i></div><button class="pool-dialog-close" type="button" aria-label="Fechar opções">×</button><div class="pool-dialog-copy"><span class="pool-dialog-kicker">ALT-IA · ${label} · DERIBIT</span><h2 id="options-title">${title}</h2><p id="options-description" data-description></p></div><form><label for="options-strategy" data-strategy-label>Modalidade</label><select id="options-strategy" name="strategy">${variants.map(key=>[key,optionStrategies[key]]).map(([key,[name]])=>`<option value="${key}">${name}</option>`).join('')}</select><div class="pool-selection-grid"><div><label for="options-quantity">BTC em carteira / tamanho da trava</label><input id="options-quantity" name="quantity" type="number" min="0.1" max="1000000" step="0.1" value="1" required></div><div data-tail><label for="options-reserve">Reserva já usada · BTC</label><input id="options-reserve" name="reserveUsed" type="number" min="0" step="any" value="0" required></div><div data-strangle hidden><label for="options-cash">Caixa total · US$</label><input id="options-cash" name="cash" type="number" min="0" step="any" value="0" required></div><div data-strangle hidden><label for="options-committed">Caixa comprometido · US$</label><input id="options-committed" name="committed" type="number" min="0" step="any" value="0" required></div></div><p class="pool-dialog-hint">Contratos e vencimentos selecionados pela política Altside. A consulta usa dados públicos da Deribit. Os resultados aparecem no chat.</p><div class="options-duel" hidden aria-hidden="true"><div class="duel-floor"></div><i class="duel-aura duel-aura-left"></i><i class="duel-aura duel-aura-right"></i><i class="duel-bolt duel-bolt-left"></i><i class="duel-bolt duel-bolt-right"></i><i class="duel-shockwave"></i><div class="duel-shards"><i style="--angle:0deg"></i><i style="--angle:45deg"></i><i style="--angle:90deg"></i><i style="--angle:135deg"></i><i style="--angle:180deg"></i><i style="--angle:225deg"></i><i style="--angle:270deg"></i><i style="--angle:315deg"></i></div><div class="duel-fighter duel-fighter-left"><div class="duel-body"><i class="duel-eye"></i><i class="duel-eye"></i><span class="duel-smile"></span></div><i class="duel-glove"></i><i class="duel-trail"></i></div><div class="duel-fighter duel-fighter-right"><div class="duel-body"><i class="duel-eye"></i><i class="duel-eye"></i><span class="duel-smile"></span></div><i class="duel-glove"></i><i class="duel-trail"></i></div><div class="duel-impact"><i></i><i></i><i></i><i></i><span>✦</span></div><span class="duel-orbit duel-orbit-one"></span><span class="duel-orbit duel-orbit-two"></span></div><p role="status" class="pool-dialog-hint" data-status></p><p class="pool-form-error" role="alert" hidden></p><button class="pool-submit" type="submit"><span data-submit-label>Consultar e simular no chat</span><span class="pool-submit-icon" aria-hidden="true"><svg viewBox="0 0 32 32" focusable="false"><path class="pool-submit-face" d="M9 3.5h14L29 10v12l-6 6.5H9L3 22V10z"/><ellipse cx="11.9" cy="15.2" rx="3.1" ry="4.2" fill="#fff"/><ellipse cx="20.1" cy="15.2" rx="3.1" ry="4.2" fill="#fff"/><ellipse cx="12.7" cy="16.2" rx="1.1" ry="2.1" fill="#282032"/><ellipse cx="19.3" cy="16.2" rx="1.1" ry="2.1" fill="#282032"/><path d="M13.2 22.2c1.6 1.5 4 1.5 5.6 0" fill="none" stroke="#fff" stroke-linecap="round" stroke-width="1.5"/></svg></span></button></form></div>`;
  // Independent forms, IDs and field values for each strategy family.
  for(const node of dialog.querySelectorAll('[id]')) node.id=node.id.replace('options-',`options-${family}-`);
  for(const node of dialog.querySelectorAll('[for]')) node.htmlFor=node.htmlFor.replace('options-',`options-${family}-`);
  dialog.setAttribute('aria-labelledby',`options-${family}-title`);
  if(family!=='spread') {
    dialog.querySelector('[data-strategy-label]').remove();
    const select=dialog.querySelector('[name="strategy"]');
    const fixed=document.createElement('input');fixed.type='hidden';fixed.name='strategy';fixed.value=family;select.replaceWith(fixed);
  }
  if(family!=='tail') dialog.querySelector('[data-tail]').remove();
  if(family!=='strangle') dialog.querySelectorAll('[data-strangle]').forEach(node=>node.remove());
  dialog.querySelector(`[for="options-${family}-quantity"]`).textContent=family==='spread'?'Tamanho da trava · BTC':'BTC em carteira';
  document.body.append(dialog);const form=dialog.querySelector('form'),error=dialog.querySelector('[role="alert"]'),status=dialog.querySelector('[data-status]'),submit=form.querySelector('[type="submit"]');let sequence=0;
  const busy = (value) => { dialog.classList.toggle('options-calculating',value); form.setAttribute('aria-busy',String(value)); dialog.querySelector('.options-duel').hidden=!value; submit.disabled=value; submit.querySelector('[data-submit-label]').textContent=value?'Preparando seu cenário…':'Consultar e simular no chat'; };
  const update=()=>{const strategy=form.elements.strategy.value;dialog.querySelector('[data-description]').textContent=optionStrategies[strategy][1];for(const node of dialog.querySelectorAll('[data-strangle]'))node.hidden=strategy!=='strangle';const tail=dialog.querySelector('[data-tail]');if(tail)tail.hidden=strategy!=='tail';};update();form.elements.strategy.addEventListener('change',update);
  dialog.addEventListener('close',()=>{busy(false);status.textContent='';});
  const stop=()=>{sequence++;busy(false);status.textContent='';close(dialog);};dialog.querySelector('.pool-dialog-close').onclick=stop;dialog.addEventListener('cancel',e=>{e.preventDefault();stop();});dialog.addEventListener('click',e=>{if(e.target===dialog)stop();});
  form.addEventListener('submit',async e=>{e.preventDefault();if(!form.reportValidity()||submit.disabled)return;const ticket=++sequence;error.hidden=true;busy(true);status.textContent='Consultando contratos e liquidez na Deribit…';const input=Object.fromEntries(new FormData(form));for(const key of ['quantity','cash','committed','reserveUsed'])input[key]=Number(input[key] ?? 0);
    try{const result=await simulateOptions(input);if(ticket!==sequence)return;discuss(result);close(dialog);}catch(e){if(ticket===sequence){error.textContent=e.message;error.hidden=false;}}finally{if(ticket===sequence && !dialog.classList.contains('is-closing')){busy(false);status.textContent='';}}
  });
  return {dialog, cancel:()=>{sequence++;busy(false);if(dialog.open)dialog.close();}, open:(strategy)=>{if(variants.includes(strategy)) { form.elements.strategy.value=strategy; update(); } sequence++;busy(false);status.textContent='';error.hidden=true;if(!dialog.open)dialog.showModal();}};
}

export function installOptionsWindow(callbacks) {
  const windows=Object.fromEntries(['tail','spread','strangle'].map(family=>[family,createOptionsWindow(family,callbacks)]));
  return (strategy='tail')=>{
    const family=['income','accumulation'].includes(strategy)?'spread':strategy;
    if(!windows[family])return;
    for(const [key,window] of Object.entries(windows)) if(key!==family && window.dialog.open)window.cancel();
    windows[family].open(strategy);
  };
}
