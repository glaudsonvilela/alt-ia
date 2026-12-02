// Pages share only their isolated session. No persistent or cross-user state.
export function registerTab(session, page, label = '') {
  session.tabs ||= [];
  let tab = session.tabs.find(item => item.page === page);
  if (!tab) {
    tab = { id: String(session.nextTabId = (session.nextTabId || 0) + 1), page, label,
      status: 'Pronto para abrir um site.' };
    session.tabs.push(tab);
  }
  return tab;
}

export function selectTab(session, id) {
  const tab = session.tabs?.find(item => item.id === id && !item.page.isClosed());
  if (!tab) throw Error('Essa aba foi encerrada.');
  if (session.page !== tab.page) {
    const previous = session.tabs.find(item => item.page === session.page);
    if (previous) previous.status = session.status;
    if (session.cdp) void session.cdp.detach().catch(() => {});
    session.page = tab.page;
    session.cdp = null;
    session.image = null;
    session.cursor = null;
    session.title = tab.label;
    session.status = tab.status;
  }
  session.updated = Date.now();
  return tab;
}

export function tabStates(session) {
  return (session.tabs || []).filter(tab => !tab.page.isClosed()).map(tab => ({
    id: tab.id, label: tab.label || new URL(tab.page.url()).hostname || 'Nova página',
    url: tab.page.url(), active: tab.page === session.page,
    status: tab.page === session.page ? session.status : tab.status,
  }));
}

export async function openTabs(session, requests, safeUrl) {
  if (!Array.isArray(requests) || !requests.length || requests.length > 4) throw Error('Abra de 1 a 4 aplicativos por vez.');
  // Validate the entire batch before creating or navigating any page.
  const targets = await Promise.all(requests.map(async item => ({
    url: await safeUrl(String(item?.url || '')), label: String(item?.label || '').slice(0, 60),
  })));
  session.tabs = (session.tabs || []).filter(tab => !tab.page.isClosed());
  const newUrls = new Set(targets.filter(item => !session.tabs.some(tab => tab.page.url() === item.url)).map(item => item.url));
  const blank = session.tabs.some(tab => tab.page.url() === 'about:blank') ? 1 : 0;
  if (session.tabs.length + newUrls.size - blank > 8) throw Error('A janela já tem muitas abas. Encerre a sessão antes de abrir mais aplicativos.');
  const selected = [];
  session.creatingTabs = true;
  try {
    for (const target of targets) {
      let tab = session.tabs.find(item => item.page.url() === target.url && !selected.includes(item));
      tab ||= session.tabs.find(item => item.page.url() === 'about:blank' && !selected.includes(item));
      tab ||= registerTab(session, await session.context.newPage());
      tab.label = target.label;
      selected.push(tab);
    }
  } finally { session.creatingTabs = false; }
  selectTab(session, selected[0].id);
  const opened = await Promise.all(selected.map(async (tab, index) => {
    tab.status = `Abrindo ${targets[index].label || 'aplicativo'}…`;
    if (tab.page === session.page) session.status = tab.status;
    try {
      const response = await tab.page.goto(targets[index].url, { waitUntil: 'domcontentloaded', timeout: 20000 });
      tab.status = response?.ok() ? 'Pronto para navegar' : response ? `Site indisponível (${response.status()}).` : 'Página aberta.';
    } catch { tab.status = 'Não foi possível carregar esta página.'; }
    if (tab.page === session.page) session.status = tab.status;
    session.updated = Date.now();
    return { id: tab.id, label: tab.label, url: tab.page.url(), status: tab.status };
  }));
  return opened;
}
