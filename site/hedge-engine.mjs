// Generic linear, isolated-margin model. No exchange-specific liquidation promise.
export const DEFAULTS=Object.freeze({asset:'BTC',goal:'usd',reference:'USD',contract:'perpetual',quantity:1,price:80000,margin:44000,reserve:0,hedge:1,days:90,fundingAPR:0.1095,fundingHours:8,fundingBase:'mark',basisEntry:0,basisExit:0,mmr:0.0125,imr:0.05,fee:0.0005,slippage:0.0002,liquidationFee:0,spotFee:0.001,fxStart:5,fxEnd:5,finalChange:-0.25,path:'direct',shock:0.5,opportunityAPR:0.05,buffer:2000});
export function validate(p){
 const errors=[];
 const check=(key,min,max,label)=>{if(!Number.isFinite(p[key])||p[key]<min||p[key]>max)errors.push(label);};
 check('quantity',0.000001,1e6,'Quantidade deve ser positiva.');check('price',0.000001,1e9,'Preço inicial deve ser positivo.');
 check('margin',0,1e12,'Margem não pode ser negativa.');check('reserve',0,1e12,'Reserva não pode ser negativa.');check('hedge',0,1,'Cobertura deve estar entre 0% e 100%.');
 check('days',1,730,'Prazo deve estar entre 1 e 730 dias.');if(!Number.isInteger(p.days))errors.push('Prazo deve ser um número inteiro de dias.');
 check('fundingAPR',-10,10,'Funding anual fora do intervalo de simulação (−1.000% a +1.000%).');
 check('mmr',0.0001,0.5,'Manutenção deve estar entre 0,01% e 50%.');check('imr',p.mmr,1,'Margem inicial deve ser maior ou igual à manutenção, até 100%.');
 for(const key of ['fee','slippage','liquidationFee','spotFee'])check(key,0,0.1,'Custos devem estar entre 0% e 10%.');
 for(const key of ['fxStart','fxEnd'])check(key,0.01,10000,'Câmbio deve ser positivo.');
 for(const key of ['basisEntry','basisExit'])check(key,-0.5,1,'Basis deve estar entre −50% e +100%.');
 check('finalChange',-0.95,5,'Variação final deve estar entre −95% e +500%.');check('shock',0,5,'Alta intermediária deve estar entre 0% e +500%.');
 check('opportunityAPR',0,2,'Custo de oportunidade deve estar entre 0% e 200%.');check('buffer',0,1e12,'Buffer deve ser positivo ou zero.');
 if(!['BTC','ETH'].includes(p.asset)||!['usd','brl','coin','buy'].includes(p.goal)||!['USD','BRL'].includes(p.reference)||!['perpetual','dated'].includes(p.contract)||!['direct','rise-first','fall-first','gap'].includes(p.path)||!['mark','oracle'].includes(p.fundingBase)||![1,4,8].includes(p.fundingHours))errors.push('Opção de simulação inválida.');
 if(errors.length)return errors;
 const c=p.reference==='BRL'?p.fxStart:1,n=p.quantity*p.hedge*p.price*c*(1+p.basisEntry);
 if(n>0&&p.margin*c-n*(p.fee+p.slippage)<n*p.imr)errors.push('Margem insuficiente para abrir: cubra a margem inicial e os custos de entrada.');
 return errors;
}
export function liquidationPrice({margin,quantity,entry,mmr,direction=-1}){
 if(quantity<=0)return null;
 const v=direction<0?(margin+quantity*entry)/(quantity*(1+mmr)):(quantity*entry-margin)/(quantity*(1-mmr));
 return v>0?v:null;
}
export function fundingAnnual(ratePerEvent,hours){return ratePerEvent*24/hours*365;}
export function inverseHedge({quantity,entry,final,notional=quantity*entry}){
 const pnlCoin=notional*(1/final-1/entry),totalCoin=quantity+pnlCoin;
 return {pnlCoin,totalCoin,totalUSD:totalCoin*final,notional,residualDelta:quantity-notional/entry};
}
export function scenarioPrice(p,t){
 const end=1+p.finalChange;
 if(p.path==='rise-first'){const peak=Math.max(1+p.shock,end);return p.price*(t<=0.45?1+(peak-1)*t/0.45:peak+(end-peak)*(t-0.45)/0.55);}
 if(p.path==='fall-first'){const trough=Math.min(0.6,end);return p.price*(t<=0.45?1+(trough-1)*t/0.45:trough+(end-trough)*(t-0.45)/0.55);}
 if(p.path==='gap')return p.price*(t<0.5?1:end);
 return p.price*(1+p.finalChange*t);
}
export function runScenario(input,customRows=null){
 const p={...DEFAULTS,...input};const errors=validate(p);if(errors.length)throw Error(errors.join(' '));
 const direction=p.goal==='buy'?1:-1,qh=p.quantity*p.hedge,baseFX=p.reference==='BRL'?p.fxStart:1;
 const initialSpot=p.price*baseFX,F0=initialSpot*(1+p.basisEntry),tradeRate=p.fee+p.slippage;
 const capital=(p.quantity*p.price+p.margin+p.reserve)*baseFX;
 const initialCash=(p.margin+p.reserve+(direction>0?p.quantity*p.price:0))*baseFX;
 const spotQty=direction>0?0:p.quantity;
 let balance=p.margin*baseFX-qh*F0*tradeRate,fees=qh*F0*tradeRate,funding=0,active=qh>0,liquidation=null;
 let peak=capital,maxDD=0,minSurplus=Infinity,exposure=direction*qh;
 const freeCash=p.reserve*baseFX+(direction>0?p.quantity*initialSpot:0);
 const points=[],events=[];let previous={time:0,spot:p.price,fx:p.fxStart,future:F0};
 const value=(s,fx,f,time,closed=false)=>{
  const quoteSpot=s*(p.reference==='BRL'?fx:1),marginEquity=balance+(active?direction*qh*(f-F0):0),maintenance=active?p.mmr*qh*f:0;
  const total=spotQty*quoteSpot+freeCash+marginEquity;
  const hold=p.quantity*quoteSpot+(p.margin+p.reserve)*baseFX;
  const allSpot=capital/initialSpot*quoteSpot;
  const sell=direction<0?p.quantity*(1-p.hedge)*quoteSpot+(p.margin+p.reserve)*baseFX+qh*initialSpot*(1-p.spotFee-p.slippage):capital;
  const quoteToUSD=p.reference==='BRL'?1/fx:1;
  peak=Math.max(peak,total);maxDD=Math.max(maxDD,peak>0?1-total/peak:0);
  if(active)minSurplus=Math.min(minSurplus,marginEquity-maintenance);
  return {day:time/24,spot:s,fx,future:f,marginEquity,maintenance,surplus:marginEquity-maintenance,total,totalUSD:total*quoteToUSD,totalBRL:total*quoteToUSD*fx,coins:total/quoteSpot,hold,allSpot,sell,cash:capital,funding,costs:fees,delta:spotQty+(active?direction*qh:0),active,closed};
 };
 const close=(f,time,s,fx,isLiquidation)=>{
  const charge=qh*f*(tradeRate+(isLiquidation?p.liquidationFee:0));balance+=direction*qh*(f-F0)-charge;fees+=charge;active=false;exposure=0;
  const event={type:isLiquidation?'liquidation':'close',day:time/24,price:f,spot:s,fx,remainingMargin:balance,cost:charge};events.push(event);if(isLiquidation)liquidation=event;
 };
 const risk=(f)=>balance+direction*qh*(f-F0)-p.mmr*qh*f;
 const steps=customRows??Array.from({length:p.days*24+1},(_,h)=>({time:h,spot:scenarioPrice(p,h/(p.days*24)),fx:p.fxStart+(p.fxEnd-p.fxStart)*h/(p.days*24)}));
 for(let i=0;i<steps.length;i++){
  const row=steps[i],time=row.time,spot=row.spot,fx=row.fx??p.fxStart;
  const t=time/(p.days*24),quoteSpot=spot*(p.reference==='BRL'?fx:1),basis=p.basisEntry+(p.basisExit-p.basisEntry)*t;
  const f=row.mark??quoteSpot*(1+basis);
  if(i&&active){
   const before=risk(previous.future),after=risk(f);
   if(after<=0){
    const fraction=p.path==='gap'||row.gap?1:Math.max(0,Math.min(1,before/(before-after)));
    const lf=previous.future+(f-previous.future)*fraction,ls=previous.spot+(spot-previous.spot)*fraction,lx=previous.fx+(fx-previous.fx)*fraction,lt=previous.time+(time-previous.time)*fraction;
    close(lf,lt,ls,lx,true);
   }
  }
  if(active&&p.contract==='perpetual'&&i&&time%p.fundingHours===0){
   const fundingPrice=p.fundingBase==='oracle'?quoteSpot:f;
   const cashFlow=-direction*qh*fundingPrice*p.fundingAPR*p.fundingHours/(24*365);
   balance+=cashFlow;funding+=cashFlow;
   if(risk(f)<=0)close(f,time,spot,fx,true);
  }
  if(i===steps.length-1&&active)close(f,time,spot,fx,false);
  const point=value(spot,fx,f,time,i===steps.length-1);points.push(point);previous={time,spot,fx,future:f};
 }
 const first=points[0],last=points.at(-1);
 return {params:p,points,events,first,last,capital,initialCash,initialSpot,entry:F0,hedgeQty:qh,direction,liquidation,funding,costs:fees,maxDD,minSurplus:Number.isFinite(minSurplus)?minSurplus:null,return: last.total/capital-1,allHoldCoins:capital/initialSpot,coinExcess:last.coins/(capital/initialSpot)-1,initialLiquidation:liquidationPrice({margin:p.margin*baseFX-qh*F0*tradeRate,quantity:qh,entry:F0,mmr:p.mmr,direction}),quote:p.reference,exposure};
}
export function stressMargin(input,change=0.5){
 const p={...DEFAULTS,...input},c=p.reference==='BRL'?p.fxStart:1,q=p.quantity*p.hedge,F=p.price*c*(1+p.basisEntry),long=p.goal==='buy';
 const stressed=F*(long?Math.max(0.05,1-change):1+change),loss=q*Math.abs(stressed-F),maintenance=p.mmr*q*stressed;
 const execution=q*(F+stressed)*(p.fee+p.slippage),fundingAdverse=p.contract==='perpetual'?Math.max(0,(long?1:-1)*p.fundingAPR)*q*Math.max(F,stressed)*p.days/365:0;
 const buffer=p.buffer*c,required=loss+maintenance+execution+fundingAdverse+buffer;
 return {required,loss,maintenance,execution,fundingAdverse,buffer,current:p.margin*c,gap:Math.max(0,required-p.margin*c),stressPrice:stressed};
}
export function carryEstimate(input){
 const p={...DEFAULTS,...input},c=p.reference==='BRL'?p.fxStart:1,q=p.quantity*p.hedge,F=p.price*c*(1+p.basisEntry),capital=(p.quantity*p.price+p.margin+p.reserve)*c;
 const funding=p.contract==='perpetual'?q*F*p.fundingAPR*p.days/365:0;
 const basis=q*p.price*c*(p.basisEntry-p.basisExit),cost=q*(F+p.price*c*(1+p.basisExit))*(p.fee+p.slippage);
 const opportunity=(p.margin+p.reserve)*c*p.opportunityAPR*p.days/365,net=funding+basis-cost;
 return {funding,basis,cost,opportunity,net,return:net/capital,economic:net-opportunity,breakEvenAPR:q*F>0?(cost+opportunity-basis)/(q*F)*365/p.days:null};
}
export function runMatrix(input){return [-0.5,-0.25,0,0.25,0.5].map(change=>({change,...runScenario({...input,finalChange:change})}));}
export function csv(run){const head=['dia','spot_usd','usdbrl','futuro_'+run.quote.toLowerCase(),'patrimonio_usd','patrimonio_brl','moedas','margem','manutencao','funding','custos','posicao_aberta'];const fmt=n=>Number(n).toFixed(8).replace('.',',');return '\uFEFF'+head.join(';')+'\r\n'+run.points.filter((r,i)=>i%24===0||i===run.points.length-1).map(r=>[r.day,r.spot,r.fx,r.future,r.totalUSD,r.totalBRL,r.coins,r.marginEquity,r.maintenance,r.funding,r.costs,r.active?1:0].map(fmt).join(';')).join('\r\n');}
