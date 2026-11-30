const normalize = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
export function optionsTopic(text) {
  const value=normalize(text);
  if (/\btail[ -]?hedg(?:e|ing)?\b|protecao (?:de cauda|contra grandes quedas)/.test(value)) return 'tail';
  if (/covered\s+strangle|strangle\s+coberto/.test(value)) return 'strangle';
  if (/trava (?:de )?alta/.test(value)) return /acumula/.test(value)?'accumulation':'income';
  if (/opcoes\s*lab|simulador (?:de )?opcoes/.test(value)) return 'tail';
  return null;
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
  const topic=optionsTopic(text);
  if (topic && (opening || simulator)) return topic;
  if (/\b(?:pool|pools|lending|borrow|emprestimo|wallet|carteira)\b/.test(value)) return null;
  if (!opening || !(simulator || /\b(?:ele|esse|essa|janela)\b/.test(value))) return null;
  const recent=messages.slice(-12);
  // User topic choices take precedence over an assistant's mistaken window reply.
  for (const message of [...recent].reverse()) {
    if (message.role !== 'user') continue;
    const body=message.text || message.content || '';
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
