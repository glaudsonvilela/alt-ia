// Extracted from user-provided Opções Lab build 2686dec9. React/UI removed; original policies preserved.
var m = 250, h = 12e3, g = 12e3, _ = 3, v = 3e4, y = `A Deribit limitou temporariamente as consultas. Aguarde alguns segundos e atualize novamente.`, b = class extends Error {
  constructor(e2, t2 = {}) {
    super(e2, { cause: t2.cause }), this.name = `MarketRequestError`, this.code = t2.code, this.status = t2.status, this.retryAfterMs = t2.retryAfterMs;
  }
};
function x(e2, t2) {
  return e2 instanceof TypeError ? t2 : e2 instanceof Error && e2.message ? e2.message : t2;
}
var S = /* @__PURE__ */ new Map(), C = /* @__PURE__ */ new Map(), w = Promise.resolve(), T = 0, E = m, D = 0, O, k = (e2) => new Promise((t2) => setTimeout(t2, e2));
function A() {
  let e2 = w.then(async () => {
    for (; ; ) {
      if (D - Date.now() > v && O) throw O;
      let e3 = Math.max(T, D) - Date.now();
      if (e3 <= 0) break;
      await k(e3);
    }
    T = Date.now() + E;
  });
  return w = e2.catch(() => {
  }), e2;
}
function j(e2) {
  let t2 = e2.headers?.get(`Retry-After`);
  if (!t2) return;
  let n2 = Number(t2);
  if (Number.isFinite(n2) && n2 >= 0) return n2 * 1e3;
  let r2 = Date.parse(t2);
  return Number.isFinite(r2) ? Math.max(0, r2 - Date.now()) : void 0;
}
async function M(e2) {
  let t2 = new AbortController(), n2 = setTimeout(() => t2.abort(), h);
  try {
    let n3 = await fetch(`https://www.deribit.com/api/v2${e2}`, { cache: `no-store`, signal: t2.signal }), r2 = j(n3), i2;
    try {
      i2 = await n3.json();
    } catch (e3) {
      throw n3.status === 429 ? new b(y, { status: n3.status, retryAfterMs: r2, cause: e3 }) : n3.ok ? e3 : new b(`Deribit respondeu HTTP ${n3.status}.`, { status: n3.status, cause: e3 });
    }
    let a2 = typeof i2?.error?.code == `number` ? i2.error.code : void 0;
    if (!n3.ok || i2?.error) throw new b(n3.status === 429 || a2 === 10028 ? y : i2?.error?.message ?? `Deribit respondeu HTTP ${n3.status}.`, { code: a2, status: n3.status, retryAfterMs: r2 });
    if (i2?.result === void 0 || i2.result === null) throw new b(`Resposta incompleta da Deribit.`, { status: n3.status });
    return i2;
  } catch (e3) {
    throw t2.signal.aborted ? new b(`A consulta \xE0 Deribit demorou mais que o esperado. Atualize novamente.`, { cause: e3 }) : e3;
  } finally {
    clearTimeout(n2);
  }
}
async function N(e2) {
  for (let t2 = 0; t2 < _; t2++) {
    await A();
    try {
      return await M(e2);
    } catch (e3) {
      if (!(e3 instanceof b && (e3.status === 429 || e3.code === 10028))) throw e3;
      E = Math.min(E * 2, 1e3);
      let n2 = e3.retryAfterMs ?? 0, r2 = Date.now() + Math.max(5e3 * 2 ** t2, n2);
      if (r2 > D && (D = r2, O = e3), t2 === _ - 1 || n2 > v) throw e3;
    }
  }
  throw Error(`A consulta \xE0 Deribit n\xE3o foi conclu\xEDda.`);
}
async function P(e2) {
  let t2 = S.get(e2);
  if (t2 && Date.now() - t2.at < g) return t2.body;
  let n2 = C.get(e2);
  if (n2) return n2;
  let r2 = (async () => {
    let t3 = await N(e2);
    if (S.set(e2, { at: Date.now(), body: t3 }), S.size > 600) for (let [e3, t4] of S) Date.now() - t4.at >= g && S.delete(e3);
    return t3;
  })();
  C.set(e2, r2);
  try {
    return await r2;
  } finally {
    C.delete(e2);
  }
}
var F = 90, I = 1e-8, L = (e2) => Math.round((e2 + 2 ** -52) / I) * I, R = (e2, t2) => Math.floor((e2 + I) / t2) * t2, z = (e2, t2) => Math.ceil((e2 - I) / t2) * t2, B = (e2) => Date.UTC(e2.getFullYear(), e2.getMonth(), e2.getDate()), V = (e2, t2) => Math.round((B(e2) - B(t2)) / 864e5), H = (e2) => Math.max(0, (e2 - Date.now()) / 864e5), U = (e2, t2 = 0.1) => Math.max(0, Math.floor((e2 + 1e-9) / t2) * t2), W = (e2, t2) => Math.min(3e-4, Math.max(0, e2) * 0.125) * t2, G = (e2) => Math.min(3e-4, Math.max(0, e2) * 0.125), K = (e2, t2 = 0) => new Intl.NumberFormat(`pt-BR`, { style: `currency`, currency: `USD`, minimumFractionDigits: t2, maximumFractionDigits: t2 }).format(e2), q = K;
async function J(e2, t2, n2, r2 = P) {
  let i2 = (e3) => r2(e3), [a2, o2, s2] = await Promise.all([i2(`/public/get_index_price?index_name=btc_usd`), i2(`/public/get_instruments?currency=BTC&kind=option&expired=false`), i2(`/public/get_book_summary_by_currency?currency=BTC&kind=option`)]), c2 = Number(a2.result?.index_price), l2 = o2.result, u2 = s2.result;
  if (!Number.isFinite(c2) || !l2?.length || !u2?.length) throw Error(`Resposta incompleta`);
  let d2 = [...new Set(l2.filter((e3) => e3.option_type === `put` && e3.state === `open`).map((e3) => e3.expiration_timestamp))].sort((e3, t3) => e3 - t3).find((e3) => V(new Date(e3), n2) >= F);
  if (!d2) throw Error(`Sem vencimento listado em 90 DTE ou depois`);
  let f2 = new Map(u2.map((e3) => [e3.instrument_name, e3])), p2 = l2.filter((e3) => e3.option_type === `put` && e3.state === `open` && e3.expiration_timestamp === d2).map((e3) => ({ ...e3, ...f2.get(e3.instrument_name) })).filter((e3) => Number(e3.ask_price) > 0 && Number(e3.bid_price) >= 0);
  if (!p2.length) throw Error(`Sem puts com oferta`);
  let m2 = p2.filter((e3) => e3.strike < c2).sort((e3, t3) => e3.strike - t3.strike);
  if (!m2.length) throw Error(`Sem puts OTM com oferta`);
  let h2 = [];
  for (let e3 = 0; e3 < m2.length; e3 += 8) {
    let t3 = await Promise.all(m2.slice(e3, e3 + 8).map(async (e4) => {
      let t4 = await i2(`/public/ticker?instrument_name=${encodeURIComponent(e4.instrument_name)}`);
      return { ...e4, ticker: t4.result };
    }));
    h2.push(...t3);
  }
  let g2 = h2.filter((e3) => {
    if (!e3?.ticker) return false;
    let t3 = Number(e3.ticker?.best_bid_price ?? e3.bid_price), n3 = Number(e3.ticker?.best_ask_price ?? e3.ask_price), r3 = Number(e3.ticker?.greeks?.delta);
    return Number.isFinite(r3) && t3 > 0 && n3 > 0;
  });
  if (!g2.length) throw Error(`Sem PUT com bid, ask e delta dispon\xEDveis`);
  let _2 = (e3, t3) => [...g2].filter((e4) => !t3.has(e4.instrument_name)).sort((t4, n3) => Math.abs(Math.abs(Number(t4.ticker?.greeks?.delta)) - e3) - Math.abs(Math.abs(Number(n3.ticker?.greeks?.delta)) - e3))[0], v2 = L(e2 * 5e-3), y2 = L(Math.max(0, e2 * 0.02 - t2)), b2 = (e3) => Math.min(3e-4, e3 * 0.125), x2 = (e3, t3) => t3 * (e3 + b2(e3)), S2 = [], C2 = /* @__PURE__ */ new Set(), w2;
  for (let t3 of [0.15, 0.125]) {
    let n3 = _2(t3, C2);
    if (!n3) continue;
    C2.add(n3.instrument_name);
    let r3 = Math.max(Number(n3.min_trade_amount ?? 0.1), 0.1), i3 = R(e2 * 0.5, r3), a3 = z(e2 * 0.3, r3);
    if (i3 + I < a3) continue;
    let o3 = x2(Number(n3.ticker?.best_ask_price ?? n3.ask_price), i3), s3 = o3 <= v2 + I;
    if (S2.push({ target: t3, actual: Number(n3.ticker?.greeks?.delta), cost: o3, funding: v2, outcome: s3 ? `selected` : `does-not-fit` }), s3) {
      w2 = { candidate: n3, targetDelta: t3, qty: i3, minTradeAmount: r3, funding: `Or\xE7amento mensal` };
      break;
    }
  }
  if (!w2) {
    let t3 = _2(0.1, C2);
    if (!t3) throw Error(`Sem contrato distinto para completar a escada de delta`);
    let n3 = Math.max(Number(t3.min_trade_amount ?? 0.1), 0.1), r3 = R(e2 * 0.5, n3), i3 = z(e2 * 0.3, n3);
    if (r3 + I < i3) throw Error(`Saldo abaixo do lote m\xEDnimo da Deribit`);
    let a3 = Number(t3.ticker?.best_ask_price ?? t3.ask_price), o3 = Math.min(r3, R((v2 + y2) / (a3 + b2(a3)), n3));
    if (o3 + I >= i3) {
      let e3 = x2(a3, o3);
      S2.push({ target: 0.1, actual: Number(t3.ticker?.greeks?.delta), cost: e3, funding: v2 + y2, outcome: o3 + I < r3 ? `reduced` : `selected` }), w2 = { candidate: t3, targetDelta: 0.1, qty: o3, minTradeAmount: n3, funding: `Or\xE7amento mensal + reserva dispon\xEDvel` };
    }
  }
  if (!w2) throw Error(`Nenhuma PUT 15\u0394, 12,5\u0394 ou 10\u0394 cabe na pol\xEDtica`);
  let T2 = w2.candidate, E2 = new Date(d2), D2 = V(E2, n2), O2 = T2.ticker;
  return { instrument: T2.instrument_name, strike: T2.strike, expiry: E2.toLocaleDateString(`pt-BR`, { day: `2-digit`, month: `short`, year: `numeric` }), expiryTs: d2, dte: D2, delta: Number(O2.greeks?.delta), bid: Number(O2.best_bid_price ?? T2.bid_price), ask: Number(O2.best_ask_price ?? T2.ask_price), mark: Number(O2.mark_price ?? T2.mark_price), index: c2, policyDelta: w2.targetDelta, qtyPerBtc: w2.qty / e2, funding: w2.funding, openInterest: Number(O2.open_interest ?? T2.open_interest ?? 0), minTradeAmount: w2.minTradeAmount, deltaAttempts: S2, live: true };
}
async function Y(e2 = P) {
  let t2 = e2, [n2, r2, i2] = await Promise.all([t2(`/public/get_index_price?index_name=btc_usd`), t2(`/public/get_instruments?currency=BTC&kind=option&expired=false`), t2(`/public/get_book_summary_by_currency?currency=BTC&kind=option`)]), a2 = Number(n2.result?.index_price), o2 = r2.result ?? [], s2 = new Map((i2.result ?? []).map((e3) => [e3.instrument_name, e3]));
  if (!Number.isFinite(a2) || o2.length === 0) throw Error(`Cadeia incompleta`);
  let c2 = [...new Set(o2.filter((e3) => e3.option_type === `put` && e3.state === `open`).map((e3) => e3.expiration_timestamp))].map((e3) => ({ expiry: e3, dte: H(e3) })).filter((e3) => e3.dte > 0).sort((e3, t3) => Math.abs(e3.dte - 28) - Math.abs(t3.dte - 28)), l2 = c2.find((e3) => e3.dte >= 21 && e3.dte <= 35) ?? c2[0];
  if (!l2) throw Error(`Nenhum vencimento aberto encontrado`);
  let u2 = o2.filter((e3) => e3.option_type === `put` && e3.state === `open` && e3.expiration_timestamp === l2.expiry && e3.strike < a2).map((e3) => ({ ...e3, ...s2.get(e3.instrument_name) })).filter((e3) => Number(e3.bid_price) > 0 || Number(e3.mark_price) > 0).sort((e3, t3) => e3.strike - t3.strike);
  if (u2.length < 2) throw Error(`N\xE3o h\xE1 puts OTM suficientes no vencimento`);
  let d2 = async (e3) => {
    let n3 = (await t2(`/public/ticker?instrument_name=${encodeURIComponent(e3.instrument_name)}`)).result, r3 = Number(n3?.greeks?.delta);
    return !n3 || !Number.isFinite(r3) ? null : { ...e3, ticker: n3, delta: r3 };
  }, f2 = [];
  for (let e3 = 0; e3 < u2.length; e3 += 8) {
    let t3 = await Promise.all(u2.slice(e3, e3 + 8).map(d2));
    f2.push(...t3);
  }
  let p2 = f2.filter((e3) => e3 !== null);
  if (p2.length < 2) throw Error(`A Deribit n\xE3o retornou deltas suficientes`);
  let m2 = (e3, t3) => [...t3].sort((t4, n3) => Math.abs(Math.abs(t4.delta) - e3) - Math.abs(Math.abs(n3.delta) - e3))[0], h2 = m2(0.2, p2), g2 = m2(0.1, p2.filter((e3) => e3.strike < h2.strike));
  if (!h2 || !g2) throw Error(`N\xE3o foi poss\xEDvel montar as duas pernas`);
  let _2 = Number(h2.ticker.best_bid_price ?? h2.bid_price ?? 0), v2 = Number(h2.ticker.best_ask_price ?? h2.ask_price ?? 0), y2 = Number(g2.ticker.best_ask_price ?? g2.ask_price ?? 0), b2 = Number(g2.ticker.best_bid_price ?? g2.bid_price ?? 0), x2 = Number(h2.ticker.best_bid_amount ?? 0), S2 = Number(h2.ticker.best_ask_amount ?? 0), C2 = Number(g2.ticker.best_ask_amount ?? 0), w2 = Number(g2.ticker.best_bid_amount ?? 0), T2 = Number(h2.ticker.mark_price ?? h2.mark_price ?? 0), E2 = Number(g2.ticker.mark_price ?? g2.mark_price ?? 0), D2 = _2 > 0 && y2 > 0;
  return { spot: a2, shortStrike: h2.strike, longStrike: g2.strike, shortDelta: h2.delta, longDelta: g2.delta, shortBid: _2, shortAsk: v2, longAsk: y2, longBid: b2, shortBidAmount: x2, shortAskAmount: S2, longAskAmount: C2, longBidAmount: w2, shortMark: T2, longMark: E2, expiry: l2.expiry, dte: l2.dte, live: true, priceBasis: D2 ? `bid/ask` : `mark`, instrumentShort: h2.instrument_name, instrumentLong: g2.instrument_name };
}
async function X(e2 = P) {
  let t2 = e2, [n2, r2, i2] = await Promise.all([t2(`/public/get_index_price?index_name=btc_usd`), t2(`/public/get_instruments?currency=BTC&kind=option&expired=false`), t2(`/public/get_book_summary_by_currency?currency=BTC&kind=option`)]), a2 = Number(n2.result?.index_price), o2 = r2.result ?? [];
  if (!Number.isFinite(a2) || !o2.length) throw Error(`Cadeia incompleta`);
  let s2 = new Map((i2.result ?? []).map((e3) => [e3.instrument_name, e3])), c2 = [...new Set(o2.filter((e3) => e3.state === `open`).map((e3) => e3.expiration_timestamp))].map((e3) => ({ expiry: e3, dte: H(e3) })).filter((e3) => e3.dte > 0).sort((e3, t3) => Math.abs(e3.dte - 28) - Math.abs(t3.dte - 28)), l2 = c2.find((e3) => e3.dte >= 21 && e3.dte <= 35) ?? c2[0];
  if (!l2) throw Error(`Sem vencimento eleg\xEDvel`);
  let u2 = o2.filter((e3) => e3.state === `open` && e3.expiration_timestamp === l2.expiry && (e3.option_type === `put` && e3.strike < a2 || e3.option_type === `call` && e3.strike > a2)), d2 = async (e3) => {
    let n3 = (await t2(`/public/ticker?instrument_name=${encodeURIComponent(e3.instrument_name)}`)).result, r3 = Number(n3?.greeks?.delta);
    if (!n3 || !Number.isFinite(r3)) return null;
    let i3 = s2.get(e3.instrument_name);
    return { type: e3.option_type, instrument: e3.instrument_name, strike: e3.strike, delta: r3, bid: Number(n3.best_bid_price ?? i3?.bid_price ?? 0), ask: Number(n3.best_ask_price ?? i3?.ask_price ?? 0), mark: Number(n3.mark_price ?? i3?.mark_price ?? 0), bidAmount: Number(n3.best_bid_amount ?? 0), askAmount: Number(n3.best_ask_amount ?? 0) };
  }, f2 = [];
  for (let e3 = 0; e3 < u2.length; e3 += 10) {
    let t3 = await Promise.all(u2.slice(e3, e3 + 10).map(d2));
    f2.push(...t3.filter((e4) => e4 !== null));
  }
  let p2 = (e3, t3) => {
    let n3 = f2.filter((e4) => e4.type === t3).sort((t4, n4) => Math.abs(Math.abs(t4.delta) - e3) - Math.abs(Math.abs(n4.delta) - e3)), r3 = n3.filter((t4) => Math.abs(Math.abs(t4.delta) - e3) <= 0.025);
    return r3.find((e4) => e4.bid > 0 && e4.ask >= e4.bid) ?? r3[0] ?? n3[0];
  }, m2 = p2(0.2, `put`), h2 = p2(0.125, `call`);
  if (!m2 || !h2) throw Error(`Deltas n\xE3o encontrados`);
  let g2 = m2.bid > 0 && h2.bid > 0 && m2.ask >= m2.bid && h2.ask >= h2.bid;
  return { spot: a2, expiry: l2.expiry, dte: l2.dte, put: m2, call: h2, live: true, basis: g2 ? `bid` : `mark` };
}
function Z(e2, t2, n2, r2, i2) {
  let a2 = L(e2 * 5e-3), o2 = L(e2 * 0.02), s2 = L(Math.max(0, o2 - i2)), c2 = e2 * 0.5, l2 = e2 * 0.3, u2 = Math.max(t2.ask, t2.mark, 0), d2 = n2 ?? u2, f2 = r2 ?? t2.index, p2 = t2.qtyPerBtc > 0 ? e2 * t2.qtyPerBtc : 0, m2 = L(p2 * d2), h2 = L(p2 * Math.min(3e-4, d2 * 0.125)), g2 = m2 * f2, _2 = d2 * f2, v2 = L(m2 + h2), y2 = v2 * f2, b2 = d2 * f2 * 6, x2 = t2.index > 0 ? b2 / t2.index : NaN, S2 = t2.policyDelta === 0.1 ? a2 + s2 : a2;
  return { monthly: a2, reserve: o2, reserveAvailable: s2, target: c2, floor: l2, qty: p2, premium: m2, fee: h2, total: v2, totalUsd: y2, premiumUsd: g2, premiumUsdPerContract: _2, tpBtcPerContract: x2, tpUsdPerContract: b2, tpTotalBtc: x2 * p2, tpTotalUsd: b2 * p2, source: t2.funding, entryPremiumPerContract: d2, entryIndex: f2, fillConfirmed: n2 !== null && r2 !== null, fundingLimit: S2, withinBudget: L(m2 + h2) <= S2 + I };
}
function Q(e2, t2) {
  let n2 = t2.priceBasis === `bid/ask` ? Math.max(0, t2.shortBid) : Math.max(0, t2.shortMark), r2 = t2.priceBasis === `bid/ask` ? Math.max(0, t2.longAsk) : Math.max(0, t2.longMark), i2 = t2.priceBasis === `bid/ask` ? Math.max(0, t2.shortBid - t2.longAsk) : Math.max(0, t2.shortMark - t2.longMark), a2 = G(n2) + G(r2), o2 = Math.max(0, i2 - a2), s2 = n2 * e2, c2 = r2 * e2, l2 = i2 * e2, u2 = a2 * e2, d2 = o2 * e2, f2 = s2 * t2.spot, p2 = c2 * t2.spot, m2 = l2 * t2.spot, h2 = u2 * t2.spot, g2 = d2 * t2.spot, _2 = Math.max(0, s2 - G(n2) * e2), v2 = _2 * t2.spot, y2 = Math.max(0, t2.shortStrike - t2.longStrike) * e2, b2 = Math.max(0, y2 - g2), x2 = t2.shortStrike / (1 + o2), S2 = t2.shortStrike * e2, C2 = t2.shortStrike, w2 = Array.from({ length: 101 }, (e3, n3) => t2.spot * (0.55 + n3 / 100 * 0.75)), T2 = [.../* @__PURE__ */ new Set([...w2.map((e3) => Number(e3.toFixed(4))), t2.longStrike, t2.shortStrike, t2.spot, x2, C2])].filter((e3) => e3 > 0).sort((e3, t3) => e3 - t3).map((n3) => {
    let r3 = Math.max(t2.shortStrike - n3, 0) * e2, i3 = Math.max(t2.longStrike - n3, 0) * e2, a3 = r3 - i3, o3 = -a3 / n3, s3 = d2 + o3, c3 = g2 - a3, l3 = _2 - r3 / n3, u3 = v2 - r3, f3 = n3 < t2.shortStrike, p3 = f3 ? S2 / n3 : 0, m3 = f3 ? 0 : S2, h3 = e2 + p3, y3 = h3 + s3, b3 = h3 + l3, x3 = h3, C3 = y3, w3 = b3, T3 = h3 * n3 + m3, E2 = y3 * n3 + m3, D2 = b3 * n3 + m3;
    return { terminal: n3, label: K(n3), initialBtc: e2, spreadPnlUsd: c3, spreadPnlBtc: s3, nakedPnlUsd: u3, nakedPnlBtc: l3, shortExerciseUsd: r3, longExerciseUsd: i3, exerciseLiabilityUsd: a3, exerciseLiabilityBtc: o3, reserveUsd: m3, spotPurchaseBtc: p3, spotTriggered: f3, holdUsd: T3, strategyUsd: E2, holdBtc: x3, strategyBtc: C3, nakedStrategyUsd: D2, nakedStrategyBtc: w3 };
  });
  return { creditBtc: d2, creditUsd: g2, grossCreditBtc: l2, grossCreditUsd: m2, entryFeeBtc: u2, entryFeeUsd: h2, shortPremiumBtc: s2, shortPremiumUsd: f2, longPremiumBtc: c2, longPremiumUsd: p2, nakedCreditBtc: _2, nakedCreditUsd: v2, exerciseLimitUsd: y2, maxLoss: b2, breakeven: x2, coverageUsd: S2, spotTriggerPrice: C2, spotPurchaseAtTriggerBtc: S2 / C2, payoff: T2 };
}
function $(e2, t2) {
  let n2 = Math.abs(t2.shortDelta), r2 = Math.abs(t2.longDelta), i2 = t2.dte >= 21 && t2.dte <= 35, a2 = n2 >= 0.15 && n2 <= 0.25 && r2 >= 0.05 && r2 <= 0.15, o2 = G(t2.shortBid) + G(t2.longAsk), s2 = t2.priceBasis === `bid/ask` && t2.shortBid - t2.longAsk - o2 > 0, c2 = t2.shortBidAmount >= e2 && t2.longAskAmount >= e2, l2 = t2.shortMark > 0 && t2.longMark > 0, u2 = l2 ? Math.max(0, t2.shortMark - t2.longMark) : 0, d2 = Math.max(0, t2.shortBid - t2.longAsk), f2 = 2 * (Math.max(0, u2 - d2) + o2), p2 = s2 && u2 > 0 ? f2 / Math.max(t2.shortBid - t2.longAsk - o2, 2 ** -52) : 1 / 0, m2 = t2.live && i2 && a2 && s2 && c2 && l2, h2 = m2 && p2 <= 0.1;
  return { dteReady: i2, deltaReady: a2, executableCredit: s2, sizeReady: c2, marksReady: l2, maxSlippage: p2, autoEligible: h2, manualReview: m2 && p2 > 0.1, rejectedBySlippage: false, eligible: h2, blockers: [!t2.live && `sem cadeia atual`, !i2 && `DTE fora de 21\u201335`, !a2 && `delta fora da faixa`, !s2 && `cr\xE9dito l\xEDquido n\xE3o execut\xE1vel no bid/ask`, !c2 && `tamanho insuficiente no melhor pre\xE7o`, !l2 && `mark indispon\xEDvel para validar slippage`].filter(Boolean) };
}
function ee(e2, t2, n2) {
  let r2 = [e2.cashUsd, e2.btcUnits, e2.equityUsd, t2].every((e3) => Number.isFinite(e3) && e3 >= 0) ? t2 > e2.cashUsd ? `O caixa comprometido n\xE3o pode superar o caixa total.` : e2.equityUsd <= 0 ? `Informe um patrim\xF4nio maior que zero.` : null : `Informe valores v\xE1lidos, sem n\xFAmeros negativos.`, i2 = r2 ? 0 : t2, a2 = Math.max(0, e2.cashUsd - i2), o2 = e2.btcWeight > 0.75, s2 = e2.btcWeight < 0.45, c2 = r2 || o2 ? 0 : U(a2 * 0.3 / n2.put.strike), l2 = r2 || s2 ? 0 : U(e2.btcUnits * 0.15), u2 = r2 || (o2 ? `PUT pausada: carteira acima de 75% em BTC.` : a2 === 0 ? `PUT inativa: sem caixa livre.` : c2 === 0 ? `PUT inativa: 30% do caixa livre n\xE3o cobre o lote m\xEDnimo de 0,1 contrato.` : null), d2 = r2 || (s2 ? `CALL pausada: carteira abaixo de 45% em BTC.` : l2 === 0 ? `CALL inativa: 15% do BTC n\xE3o cobre o lote m\xEDnimo de 0,1 contrato.` : null), f2 = r2 ? `Dados inv\xE1lidos` : c2 > 0 && l2 > 0 ? `PUT + CALL` : l2 > 0 ? `Somente CALL coberta` : c2 > 0 ? `Somente PUT vendida` : `Sem op\xE7\xF5es neste ciclo`, p2 = (n2.put.bid || n2.put.mark) * c2, m2 = (n2.call.bid || n2.call.mark) * l2, h2 = W(n2.put.bid || n2.put.mark, c2) + W(n2.call.bid || n2.call.mark, l2), g2 = Math.max(0, p2 + m2 - h2), _2 = g2 * n2.spot, v2 = n2.put.strike * c2, y2 = 1 - n2.put.strike / n2.spot, b2 = n2.call.strike / n2.spot - 1, x2 = [...r2 ? [r2] : [], ...n2.live ? [] : [`Dados de refer\xEAncia, n\xE3o uma cota\xE7\xE3o execut\xE1vel.`], ...n2.dte < 21 || n2.dte > 35 ? [`Vencimento fora da faixa de 21\u201335 DTE.`] : [], ...Math.abs(n2.put.delta) < 0.175 || Math.abs(n2.put.delta) > 0.225 ? [`PUT selecionada em ${Math.abs(n2.put.delta).toFixed(3).replace(`.`, `,`)}\u0394, fora da faixa de 17,5\u201322,5\u0394 para o alvo \u221220\u0394.`] : [], ...Math.abs(n2.call.delta) < 0.1 || Math.abs(n2.call.delta) > 0.15 ? [`CALL selecionada em ${Math.abs(n2.call.delta).toFixed(3).replace(`.`, `,`)}\u0394, fora da faixa de 10\u201315\u0394 para o alvo +12,5\u0394.`] : [], ...n2.live && (n2.put.bid <= 0 || n2.put.ask < n2.put.bid || n2.call.bid <= 0 || n2.call.ask < n2.call.bid) ? [`Uma das pernas est\xE1 sem bid/ask execut\xE1vel; o mark abaixo \xE9 somente ilustrativo, n\xE3o pr\xEAmio captur\xE1vel.`] : [], ...n2.live && c2 > 0 && n2.put.bidAmount < c2 ? [`Book da PUT mostra ${n2.put.bidAmount.toFixed(2).replace(`.`, `,`)} BTC no melhor bid, abaixo dos ${c2.toFixed(2).replace(`.`, `,`)} BTC simulados.`] : [], ...n2.live && l2 > 0 && n2.call.bidAmount < l2 ? [`Book da CALL mostra ${n2.call.bidAmount.toFixed(2).replace(`.`, `,`)} BTC no melhor bid, abaixo dos ${l2.toFixed(2).replace(`.`, `,`)} BTC simulados.`] : [], ...!r2 && u2 ? [u2] : [], ...!r2 && d2 ? [d2] : []], S2 = Math.max(1e3, n2.spot * 0.7), C2 = n2.spot * 1.3, w2 = e2.equityUsd / n2.spot, T2 = Array.from({ length: r2 ? 0 : 141 }, (t3, r3) => {
    let i3 = S2 + (C2 - S2) * r3 / 140, a3 = Math.max(n2.put.strike - i3, 0) * c2 / i3, o3 = Math.max(i3 - n2.call.strike, 0) * l2 / i3, s3 = e2.btcUnits + g2 - a3 - o3, u3 = e2.cashUsd, d3 = `\u2014`, f3 = `\u2014`;
    return i3 < n2.put.strike && c2 > 0 && (u3 -= v2, s3 += v2 / i3, d3 = `reserva de ${q(v2)} compra ${(v2 / i3).toFixed(4).replace(`.`, `,`)} BTC spot`), i3 > n2.call.strike && l2 > 0 && (s3 -= l2, u3 += l2 * i3, f3 = `${l2.toFixed(2).replace(`.`, `,`)} BTC vendidos ap\xF3s a liquida\xE7\xE3o financeira`), { terminal: i3, officialUsd: s3 * i3 + u3, benchmarkUsd: e2.btcUnits * i3 + e2.cashUsd, holdUsd: w2 * i3, officialBtc: s3, benchmarkBtc: e2.btcUnits, holdBtc: w2, btcUnits: s3, cashUsd: u3, benchmarkCashUsd: e2.cashUsd, putAction: d3, callAction: f3 };
  });
  return { inputError: r2, putReason: u2, callReason: d2, structure: f2, committed: i2, availableCash: a2, pausePut: o2, pauseCall: s2, putQty: c2, callQty: l2, putPremium: p2, callPremium: m2, fees: h2, premiumBtc: g2, premiumUsd: _2, reserveUsd: v2, putOtm: y2, callOtm: b2, warnings: x2, executionReady: n2.live && x2.length === 0 && (c2 > 0 || l2 > 0), payoff: T2 };
}
export { P as requestMarket, J as selectTail, Z as calculateTail, Y as selectSpread, Q as calculateSpread, $ as spreadEligibility, X as selectStrangle, ee as calculateStrangle };
