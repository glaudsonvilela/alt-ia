import { DEFAULTS, runScenario, runMatrix, stressMargin } from './hedge-engine.mjs';

// Calculations are the original Altside Hedge Lab engine, without UI dependencies.
export function installHedgeWindow({ close, discuss }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'pool-dialog hedge-dialog';
  dialog.setAttribute('aria-labelledby', 'hedge-title');
  const field = (key, label, value, min, max, step = 'any') => `<div><label for="hedge-${key}">${label}</label><input id="hedge-${key}" name="${key}" type="number" value="${value}" min="${min}" max="${max}" step="${step}" required></div>`;
  dialog.innerHTML = `<div class="pool-dialog-card">
    <div class="pool-dialog-art" aria-hidden="true"><i class="pool-orbit pool-orbit-one"></i><i class="pool-orbit pool-orbit-two"></i><span class="pool-face eye-pod"><i class="eye-ball"><i class="pupil"></i></i><i class="eye-ball"><i class="pupil"></i></i></span><i class="pool-spark">✦</i></div>
    <button class="pool-dialog-close" type="button" aria-label="Fechar hedge">×</button>
    <div class="pool-dialog-copy"><span class="pool-dialog-kicker">ALT-IA · HEDGE LAB</span><h2 id="hedge-title">Equilibre sua exposição.</h2><p>Compare manter o ativo com proteger parte ou toda a posição usando um futuro vendido.</p></div>
    <form><div class="pool-selection-grid">
      <div><label for="hedge-asset">Ativo</label><select id="hedge-asset" name="asset"><option>BTC</option><option>ETH</option></select></div>
      ${field('quantity','Quantidade do ativo',1,0.000001,1e6)}
      ${field('price','Preço inicial · US$ (hipótese)',80000,0.000001,1e9)}
      ${field('margin','Margem do futuro · US$',44000,0,1e12)}
      ${field('hedge','Cobertura · %',100,0,100)}
      ${field('days','Prazo · dias',90,1,730,1)}
      ${field('finalChange','Variação final do ativo · %',-25,-95,500)}
      ${field('fundingAPR','Funding anual · % (hipótese)',10.95,-1000,1000)}
    </div><details><summary>Ajustes avançados</summary><div class="pool-selection-grid">
      <div><label for="hedge-path">Trajetória do preço</label><select id="hedge-path" name="path"><option value="direct">Movimento direto</option><option value="rise-first">Sobe antes de cair</option><option value="fall-first">Cai antes de subir</option><option value="gap">Salto de preço</option></select></div>
      ${field('shock','Alta intermediária · %',50,0,500)}
      ${field('fee','Taxa por operação · %',0.05,0,10)}
      ${field('slippage','Desvio de execução · %',0.02,0,10)}
      ${field('mmr','Margem de manutenção · %',1.25,0.01,50)}
      ${field('imr','Margem inicial mínima · %',5,0.01,100)}
      ${field('reserve','Reserva fora da margem · US$',0,0,1e12)}
      ${field('buffer','Folga no teste de estresse · US$',2000,0,1e12)}
    </div></details><p class="pool-dialog-hint">Funding positivo remunera a posição vendida; negativo gera custo. Modelo linear com margem isolada, não representa regras específicas de uma corretora.</p>
    <p class="pool-form-error" role="alert" hidden></p><button class="pool-submit" type="submit">Simular e ver no chat <span>↗</span></button></form>
  </div>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const error = dialog.querySelector('[role="alert"]');
  const money = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD' }).format(n);
  const percent = n => new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2 }).format(n);
  const invalidate = () => { error.hidden = true; };
  form.addEventListener('input', invalidate);
  form.addEventListener('change', invalidate);
  form.addEventListener('submit', event => {
    event.preventDefault(); invalidate();
    if (!form.reportValidity()) return;
    try {
      const params = { ...DEFAULTS };
      const percentages = new Set(['hedge', 'finalChange', 'fundingAPR', 'shock', 'fee', 'slippage', 'mmr', 'imr']);
      for (const [key, value] of new FormData(form)) params[key] = ['asset', 'path'].includes(key) ? value : Number(value) / (percentages.has(key) ? 100 : 1);
      const run = runScenario(params), stress = stressMargin(params, params.shock), matrix = runMatrix(params);
      discuss({
        request: `Simule hedge de ${params.quantity} ${params.asset}, com ${percent(params.hedge)} de cobertura por ${params.days} dias.`,
        reply: run.liquidation
          ? `⚠️ Neste cenário, a margem não sustentou a proteção: o futuro foi liquidado no dia ${run.liquidation.day.toFixed(1)}. Depois disso, o ativo voltou a ficar exposto à variação de preço.`
          : params.hedge === 0 ? '📊 Simulei a posição sem proteção. Veja como o patrimônio acompanha o preço do ativo.'
          : `📊 Simulei sua proteção. Com o ativo variando ${percent(params.finalChange)}, o patrimônio final ficou em ${money(run.last.total)}, considerando funding e custos.`,
        followUp: 'Quer explorar a cobertura, a margem ou outro cenário de preço?',
        simulation: {
          kind: 'hedge', title: `${params.asset} · Hedge / Delta neutro`,
          subtitle: `${params.quantity} ${params.asset} · cobertura ${percent(params.hedge)} · ${params.days} dias · ${form.elements.path.selectedOptions[0].textContent}`,
          metrics: [ ['Capital inicial',money(run.capital)], ['Patrimônio final',money(run.last.total)], ['Sem hedge, mesmo capital',money(run.last.hold)], ['Funding acumulado',money(run.funding)], ['Custos de execução',money(run.costs)], ['Liquidação inicial estimada',run.initialLiquidation ? money(run.initialLiquidation) : 'Não se aplica'] ].map(([label,value])=>({label,value})),
          scenarios: { caption: `📊 Se o preço de ${params.asset} mudar`, headers: ['Variação','Preço final','Patrimônio','Proteção'],
            rows: matrix.map(r=>({label:percent(r.change),price:money(params.price*(1+r.change)),value:money(r.last.total),pnl:params.hedge===0?'Sem hedge':r.liquidation?'Liquidada':'Mantida',tone:r.liquidation?'loss':'flat'})),
            note: `Margem para suportar alta de ${percent(params.shock)}, incluindo folga de ${money(params.buffer)}: ${money(stress.required)}.` },
          source: { engine:'Altside Hedge Lab',captured_at:new Date().toISOString(),validity:'Hipóteses editáveis; não são cotações atuais.' },
          assumptions: [`Preço inicial ${money(params.price)}; margem ${money(params.margin)}; reserva ${money(params.reserve)}.`, `Funding ${percent(params.fundingAPR)} ao ano; taxa ${percent(params.fee)} e desvio ${percent(params.slippage)} por operação.`, 'Modelo linear com margem isolada. A reserva não reforça a margem automaticamente.'], url:''
        }
      });
      close(dialog);
    } catch (e) { error.textContent = e.message; error.hidden = false; }
  });
  dialog.querySelector('.pool-dialog-close').addEventListener('click', () => close(dialog));
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(dialog); });
  dialog.addEventListener('click', e => { if (e.target === dialog) close(dialog); });
  return () => { if (!dialog.open) dialog.showModal(); };
}
