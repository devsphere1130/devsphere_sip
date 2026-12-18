// The last data of each opened page, kept for this browser tab only (sessionStorage), so a page reload can show it at
// once while fresh data loads. It is removed on sign-out, and every entry belongs to one signed-in account.
const PREFIX = 'mns_page:v1:'; // Raise the version when the shape of the saved data changes.
const SESSION = 'session';
const memory = new Map();

// Who the token belongs to. The token is only read here; the server still checks it on every request.
export function tokenOwner(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
    const id = payload.sub_id ?? payload.user_id;
    return id == null ? null : (payload.role ?? 'admin') + ':' + id;
  } catch {
    return null;
  }
}

export function readPage(owner, key) {
  if (!owner) return undefined;
  const name = PREFIX + owner + '|' + key;
  if (!memory.has(name)) {
    try {
      const saved = sessionStorage.getItem(name);
      if (saved) memory.set(name, JSON.parse(saved));
    } catch { /* Storage blocked or damaged: load normally. */ }
  }
  return memory.get(name);
}

export function writePage(owner, key, data) {
  if (!owner) return;
  const name = PREFIX + owner + '|' + key;
  memory.set(name, data);
  try {
    sessionStorage.setItem(name, JSON.stringify(data));
  } catch {
    // Storage is full: drop the older copy so a reload never shows outdated data.
    try { sessionStorage.removeItem(name); } catch { /* Storage blocked. */ }
  }
}

function clear(keep) {
  for (const name of memory.keys()) if (!keep(name)) memory.delete(name);
  try {
    Object.keys(sessionStorage).filter((name) => name.startsWith(PREFIX) && !keep(name))
      .forEach((name) => sessionStorage.removeItem(name));
  } catch { /* Storage blocked. */ }
}

// After a saved change: any page may be affected, so only the signed-in account details stay.
export const clearPageData = () => clear((name) => name.endsWith('|' + SESSION));
// On sign-in and sign-out.
export const clearAllPages = () => clear(() => false);
export const readSession = (owner) => readPage(owner, SESSION);
export const writeSession = (owner, data) => writePage(owner, SESSION, data);
