const normalize = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
function optionMatches(text) {
  const value=normalize(text), matches=[];
  if (/\btail[ -]?hedg(?:e|ing)?\b|protecao (?:de cauda|contra grandes quedas)/.test(value)) matches.push('tail');
  if (/covered\s+strangle|strangle\s+coberto/.test(value)) matches.push('strangle');
  if (/trava (?:de )?alta/.test(value)) matches.push(/acumula/.test(value)?'accumulation':'income');
  return matches;
}
export function optionsTopic(text) {
  const matches=optionMatches(text);
  return matches.length===1?matches[0]:null;
}
export function optionsChoice(text, pending) {
  const value=normalize(text).replace(/[.!?]+$/,'');
  if (!pending) return null;
  if (/^(nao(?: agora| quero| obrigado)?|depois|agora nao|cancelar)$/.test(value)) return 'decline';
  if (/^(sim(?:,? (?:abrir|pode abrir|quero|por favor|simular))?|pode(?: abrir| simular)?|abra(?: o simulador)?|abrir(?: simulador| o simulador)?|quero(?: simular| abrir)?|vamos(?: simular)?|ok|claro|simular)$/.test(value)) return 'accept';
  return null;
}
export function explicitOptionsOpen(text) {
  const value=normalize(text),topic=optionsTopic(text);
  return topic && /\b(abra|abre|abrir|simule|simular)\b/.test(value) && !/\b(nao|como|por que|porque)\b/.test(value) ? topic : null;
}

// Resolve short requests from this conversation only. Explicit destinations win.
export function contextualOptionsOpen(text, messages = []) {
  const value=normalize(text);
  if (/\b(nao|como|explique|explica|porque|por que|qual|quanto)\b/.test(value)) return null;
  const simulator=/\b(?:simulador\w*|simuladro\w*|simuladr\w*|soimuladro\w*)\b/.test(value);
  const opening=/\b(?:abra|abre|abrir|abri|simule|simular|mostre|mostrar)\b/.test(value);
  if(optionMatches(text).length>1)return null;
  const topic=optionsTopic(text);
  if (topic && (opening || simulator)) return topic;
  if (/\b(?:pool|pools|lending|borrow|emprestimo|wallet|carteira)\b/.test(value)) return null;
  if (!opening || !(simulator || /\b(?:ele|esse|essa|janela)\b/.test(value))) return null;
  const recent=messages.slice(-12);
  // User topic choices take precedence over an assistant's mistaken window reply.
  for (const message of [...recent].reverse()) {
    if (message.role !== 'user') continue;
    const body=message.text || message.content || '';
    if(optionMatches(body).length>1)return null;
    const chosen=optionsTopic(body);
    if (chosen) return chosen;
    if (/\b(?:pool|pools|lending|borrow|emprestimo|wallet)\b/.test(normalize(body))) return null;
  }
  for (const message of [...recent].reverse()) {
    if (message.optionsOffer) return message.optionsOffer;
    const chosen=optionsTopic(message.text || message.content);
    if (chosen) return chosen;
  }
  return null;
}
