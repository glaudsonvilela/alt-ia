// Serialized only into this account's isolated Aave page. No credentials or
// balances are fabricated: the private service resolves the actual reserve.
export function installDepositAssistant() {
  if (location.hostname !== 'app.aave.com' || window.top !== window) return;
  window.addEventListener('DOMContentLoaded', () => {
    const buttons = new Map(); let scheduled, dialog;
    const style = document.createElement('style');
    style.textContent = `
      .altia-deposit{color:#f1f1f3;background:#252529;border:1px solid #48434e;border-radius:16px;padding:24px;width:min(360px,calc(100vw - 48px));box-sizing:border-box;font:14px/1.5 Arial,sans-serif}
      .altia-deposit::backdrop{background:#0009}.altia-deposit h2{font-size:21px;margin:0 0 12px}.altia-deposit p{color:#b9b6c1;margin:8px 0 16px}
      .altia-deposit input{width:100%;box-sizing:border-box;border:1px solid #655d71;border-radius:8px;background:#19191d;color:#fff;padding:12px;font:inherit;margin:6px 0}
      .altia-deposit footer{display:flex;gap:8px;margin-top:20px}.altia-deposit button{font:inherit;border:0;border-radius:8px;padding:10px 16px;cursor:pointer;color:#eee;background:#38343d}.altia-deposit button[type=submit]{background:#b79ad3;color:#17141c;flex:1;font-weight:600}.altia-deposit button:disabled{opacity:.5;cursor:wait}
      .altia-deposit [role=status]{min-height:21px;color:#d5c2ec;font-size:13px}.altia-deposit label{font-weight:600}
      .MuiAlert-message[data-altia-empty]{font-size:0}.MuiAlert-message[data-altia-empty]::after{content:'Use Supply para depositar com conversão automática do saldo da sua carteira.';font-size:12px}
    `;
    document.head.append(style);
    const createDialog = title => {
      dialog?.remove(); dialog = document.createElement('dialog'); dialog.className = 'altia-deposit';
      dialog.setAttribute('aria-label', title); const heading = document.createElement('h2'); heading.textContent = title;
      dialog.append(heading); document.body.append(dialog); dialog.showModal(); return dialog;
    };
    const open = async reference => {
      const panel = createDialog('Depositar');
      const form = document.createElement('form'), description = document.createElement('p');
      description.textContent = 'A moeda será preparada com o saldo disponível da sua carteira, sem adicionar capital.';
      const label = document.createElement('label');label.textContent = 'Quantidade';
      const input = document.createElement('input');input.id = 'altia-deposit-amount';input.inputMode = 'decimal';input.autocomplete = 'off';input.required = true;input.placeholder = '0,00';
      label.htmlFor = input.id;
      const status = document.createElement('div');status.setAttribute('role','status');status.textContent = 'Consultando o ativo…';
      const footer = document.createElement('footer'), cancel = document.createElement('button'), submit = document.createElement('button');
      cancel.type = 'button';cancel.textContent = 'Cancelar';cancel.onclick = () => panel.remove();
      submit.type = 'submit';submit.textContent = 'Depositar';submit.disabled = true;
      footer.append(cancel,submit);form.append(description,label,input,status,footer);panel.append(form);input.focus();
      let info;
      try {
        info = await window.altIaDepositInfo(reference);
        if (!panel.isConnected) return;
        panel.querySelector('h2').textContent = `Depositar ${info.asset}`;
        if (!info.can_supply) { status.textContent = 'A Aave não está aceitando depósitos deste ativo neste mercado.';return; }
        status.textContent = 'Conversão automática apenas se necessária.';submit.disabled = false;
      } catch { status.textContent = 'Não foi possível consultar o ativo. Tente novamente.';return; }
      input.oninput = () => {
        const amount = Number(input.value.trim().replace(',','.'));
        status.textContent = amount > 0 ? `≈ ${new Intl.NumberFormat('pt-BR',{style:'currency',currency:'USD'}).format(amount * Number(info.price_usd))}` : 'Conversão automática apenas se necessária.';
      };
      form.onsubmit = async event => {
        event.preventDefault();if (submit.disabled) return;
        const amount = input.value.trim().replace(',','.');
        if (!/^\d+(?:\.\d+)?$/.test(amount) || !(Number(amount)>0 && Number(amount)<=100000) || (amount.split('.')[1] || '').length>info.decimals) {
          status.textContent = 'Informe uma quantidade válida da moeda.';return;
        }
        submit.disabled = true;cancel.disabled = true;input.disabled = true;
        status.textContent = 'Preparando o saldo e abrindo o depósito na Aave…';
        // Navigation to the native dashboard can destroy this document. The
        // server owns the task and displays its result in the new document.
        try { await window.altIaDepositStart({asset:info.asset,amount}); }
        catch { if (panel.isConnected) { status.textContent = 'Confira o andamento na janela do agente antes de tentar novamente.';cancel.disabled=false; } }
      };
    };
    const referenceFor = button => {
      const row = button.closest('[data-cy^="dashboardSupplyListItem_"]');
      if (row) return row.dataset.cy.slice('dashboardSupplyListItem_'.length);
      if (button.dataset.cy === 'supplyButton') return new URL(location.href).searchParams.get('underlyingAsset');
      return null;
    };
    const restore = (original, item) => { original.style.display = item.display;item.button.remove();buttons.delete(original); };
    const scan = () => {
      scheduled = null;
      const enabled = !window.altIaDepositAgent && localStorage.getItem('selectedMarket') === 'fork_proto_mainnet_v3';
      for (const [original,item] of buttons) if (!enabled || !original.isConnected) restore(original,item);
      if (!enabled) return;
      for (const message of document.querySelectorAll('.MuiAlert-message')) {
        // React owns these text nodes. Replacing textContent can make its next
        // update throw NotFoundError and blank the whole app. Decorate via CSS.
        message.toggleAttribute('data-altia-empty', /^Your Ethereum Fork wallet is empty\. Purchase or transfer assets\.$/.test(message.textContent.trim()));
      }
      for (const original of document.querySelectorAll('button')) {
        if (buttons.has(original) || original.dataset.altiaDeposit || original.closest('dialog,[data-cy="Modal"]') || original.textContent.trim() !== 'Supply') continue;
        const reference = referenceFor(original);if (!reference) continue;
        const button = original.cloneNode(true);button.disabled = false;button.removeAttribute('aria-disabled');button.classList.remove('Mui-disabled');
        button.dataset.cy = 'altiaSupplyButton';button.dataset.altiaDeposit = 'true';button.title = 'Depositar com conversão automática';
        button.onclick = event => { event.preventDefault();event.stopPropagation();void open(reference); };
        const display = original.style.display;original.style.display='none';original.after(button);buttons.set(original,{button,display});
      }
    };
    const schedule = () => { if (!scheduled) scheduled = setTimeout(scan,100); };
    new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
    window.addEventListener('altia:deposit-agent',scan);
    window.addEventListener('altia:deposit-result',event => {
      const result=event.detail;
      if (result.completed) { dialog?.remove();return; }
      const panel=createDialog('Depósito não concluído');
      const message=document.createElement('p');message.textContent=result.message;
      const close=document.createElement('button');close.textContent='Entendi';close.onclick=()=>panel.remove();
      panel.append(message,close);
    });
    scan();
  });
}

export function depositResultMessage(result) {
  if (result.reason === 'conversion_unavailable') return 'Não há saldo disponível ou uma rota de conversão para esta quantidade. Seus depósitos existentes foram mantidos.';
  if (['reserve_unavailable','supply_cap','unavailable'].includes(result.reason)) return 'O depósito está bloqueado pelas condições ou pelo limite deste mercado da Aave.';
  return 'O depósito não foi confirmado. Confira o saldo e a posição na Aave antes de tentar novamente.';
}
