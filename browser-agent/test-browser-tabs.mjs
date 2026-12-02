import test from 'node:test';
import assert from 'node:assert/strict';
import { registerTab, selectTab, tabStates, openTabs } from './browser-tabs.js';

function fixture(failUrl = '') {
  const pages = [];
  const makePage = () => {
    let url = 'about:blank';
    const page = { isClosed: () => false, url: () => url,
      async goto(target) { url = target; if (target === failUrl) throw Error('timeout');
        return { ok: () => true }; } };
    pages.push(page);
    return page;
  };
  const page = makePage();
  const session = { page, context: { async newPage() { return makePage(); } }, status: 'Pronto' };
  registerTab(session, page);
  return { session, pages };
}
const targets = [{ label: 'Kamino', url: 'https://kamino.com/home' }, { label: 'Aave', url: 'https://pro.aave.com/' }];
const safe = async url => url;

test('batch opens distinct pages, selects the first and preserves state when switching', async () => {
  const { session, pages } = fixture();
  const opened = await openTabs(session, targets, safe);
  assert.equal(pages.length, 2);
  assert.deepEqual(opened.map(tab => tab.url), targets.map(tab => tab.url));
  assert.equal(session.page, pages[0]);
  selectTab(session, opened[1].id);
  assert.equal(session.page, pages[1]);
  assert.equal(tabStates(session).find(tab => tab.active).label, 'Aave');
  await openTabs(session, [targets[0]], safe);
  assert.equal(pages.length, 2);
  assert.equal(session.page, pages[0]);
  assert.throws(() => selectTab(session, '999'), /encerrada/);
});

test('one failed page does not hide other results', async () => {
  const { session } = fixture(targets[1].url);
  const opened = await openTabs(session, targets, safe);
  assert.equal(opened[0].status, 'Pronto para navegar');
  assert.match(opened[1].status, /Não foi possível/);
});

test('invalid destinations and oversized batches are rejected before page creation', async () => {
  const { session, pages } = fixture();
  await assert.rejects(openTabs(session, targets, async url => { if (url === targets[1].url) throw Error('private'); return url; }));
  assert.equal(pages.length, 1);
  assert.equal(pages[0].url(), 'about:blank');
  await assert.rejects(openTabs(session, Array(5).fill(targets[0]), safe));
});
