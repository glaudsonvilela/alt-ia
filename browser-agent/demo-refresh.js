// Serialized into the isolated Aave document; all amounts still come from RPC.
export function installAaveRefresh(client) {
  const invalidate = client.invalidateQueries.bind(client);
  const critical = new Set(['poolTokens', 'userPoolReservesDataHumanized', 'poolApprovedAmount']);
  const forkQuery = query => query.queryKey.includes(31337);
  let running, requested = false, includeMarket = false;
  const refresh = (market = false) => {
    requested = true; includeMarket ||= market;
    if (running) return running;
    running = Promise.resolve().then(async () => {
      // A confirmation arriving during a read requires one subsequent read.
      // Joining the older request alone could leave pre-transaction balances.
      while (requested) {
        requested = false;
        const all = includeMarket; includeMarket = false;
        const filters = { type: 'active', predicate: query => forkQuery(query) &&
          (all || critical.has(query.queryKey.at(-1))) };
        const olderRead = client.getQueryCache().findAll(filters).some(query => query.state.fetchStatus === 'fetching');
        await invalidate(filters, { cancelRefetch: false, throwOnError: true });
        if (olderRead) requested = true;
      }
      window.dispatchEvent(new Event('altia:balance-changed'));
    }).finally(() => { running = null; });
    return running;
  };
  window.altIaRefreshAave = refresh;
  // Native Supply/Borrow/Repay/Withdraw also invalidate every pool. In this
  // fork, refresh wallet state first, without waiting on unrelated catalog,
  // governance, staking, history or public-network queries.
  client.invalidateQueries = (filters = {}, options) => {
    if (localStorage.getItem('selectedMarket') === 'fork_proto_mainnet_v3' &&
        filters.queryKey?.length === 1 && filters.queryKey[0] === 'pool') {
      void invalidate({ type: 'active', predicate: query => forkQuery(query) &&
        query.queryKey.at(-1) === 'poolReservesDataHumanized' }, { cancelRefetch: false }).catch(() => {});
      const updated = refresh();
      return options?.throwOnError ? updated : updated.catch(() => {});
    }
    return invalidate(filters, options);
  };
  window.addEventListener('altia:transaction-confirmed', () => { void refresh().catch(() => {}); });
}
