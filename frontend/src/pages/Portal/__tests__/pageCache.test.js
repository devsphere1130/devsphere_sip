import { beforeEach, expect, test, vi } from 'vitest';

const token = (payload) => 'x.' + btoa(JSON.stringify(payload)) + '.x';

// Object keys of the fake storage are its saved names, like the browser's own sessionStorage.
beforeEach(() => {
  vi.resetModules();
  const methods = { getItem(name) { return this[name] ?? null; }, setItem(name, value) { this[name] = value; },
    removeItem(name) { delete this[name]; } };
  vi.stubGlobal('sessionStorage', Object.create(methods));
});

// Importing again after resetModules has empty memory, like a browser reload.
const reloaded = () => { vi.resetModules(); return import('../../../services/pageCache.js'); };

test('page data survives a reload for the same account only', async () => {
  const cache = await reloaded();
  const owner = cache.tokenOwner(token({ sub_id: 2, role: 'family' }));
  cache.writePage(owner, 'investments', { records: [1] });
  const next = await reloaded();
  expect(next.readPage(owner, 'investments')).toEqual({ records: [1] });
  expect(next.readPage(next.tokenOwner(token({ sub_id: 3, role: 'family' })), 'investments')).toBeUndefined();
});

test('a saved change drops page data and sign-out drops everything', async () => {
  const cache = await reloaded();
  cache.writePage('family:2', 'investments', { records: [1] });
  cache.writeSession('family:2', { name: 'Sample' });
  cache.clearPageData();
  expect((await reloaded()).readPage('family:2', 'investments')).toBeUndefined();
  expect(cache.readSession('family:2')).toEqual({ name: 'Sample' });
  cache.clearAllPages();
  expect((await reloaded()).readSession('family:2')).toBeUndefined();
  expect(Object.keys(sessionStorage)).toEqual([]);
});

test('an unreadable token keeps nothing', async () => {
  const cache = await reloaded();
  expect(cache.tokenOwner('broken')).toBeNull();
  cache.writePage(null, 'investments', {});
  expect(Object.keys(sessionStorage)).toEqual([]);
});
