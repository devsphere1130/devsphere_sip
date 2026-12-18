import axios from 'axios';
import { getAccessToken, refreshAccessToken, saveAdvisorSession } from '../../services/authService.js';
import { clearAllPages } from '../../services/pageCache.js';

const key = 'mns_portal_session';
const http = axios.create({
  baseURL: (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api').replace(/\/$/, '') + '/portal/',
});

function storedSession() {
  const storage = [localStorage, sessionStorage].find((item) => item.getItem(key));
  return storage ? { storage, tokens: JSON.parse(storage.getItem(key)) } : null;
}

export function hasPortalSession() {
  return Boolean(storedSession());
}

export function portalAccessToken() {
  return storedSession()?.tokens.access;
}

export function clearPortalSession() {
  clearAllPages();
  localStorage.removeItem(key);
  sessionStorage.removeItem(key);
}

function errorText(data) {
  if (!data || typeof data !== 'object') {
    // A server crash can return a whole HTML error page; never show that to the user.
    if (typeof data === 'string' && !/<\s*(?:!doctype|html|head|body)/i.test(data)) return data;
    return typeof data === 'string' ? 'The server hit a problem. Please try again, or contact support if it continues.'
      : 'Unable to reach the portal server.';
  }
  if (Array.isArray(data)) return data.map(errorText).join(' ');
  return Object.entries(data).map(([field, value]) => (
    ['detail', 'non_field_errors'].includes(field) ? errorText(value) : field.replaceAll('_', ' ') + ' · ' + errorText(value)
  )).join(' ');
}

let pendingRefresh;
let pendingAdvisorRefresh;

export async function portalRequest(url, { method = 'GET', data, params, publicRequest = false, responseType } = {}) {
  const session = publicRequest ? null : storedSession();
  const advisorToken = !publicRequest && !session ? getAccessToken() : null;
  const request = (access) => http.request({
    url, method, data, params, responseType, headers: access ? { Authorization: 'Bearer ' + access } : {},
  });
  try {
    return (await request(session?.tokens.access ?? advisorToken)).data;
  } catch (error) {
    if (error.response?.status === 401 && advisorToken) {
      pendingAdvisorRefresh ||= refreshAccessToken().finally(() => { pendingAdvisorRefresh = null; });
      if (await pendingAdvisorRefresh) {
        try {
          return (await request(getAccessToken())).data;
        } catch (failure) {
          if (failure.response?.status !== 401) throw new Error(errorText(failure.response?.data));
        }
      }
      window.dispatchEvent(new Event('mns-administration-expired'));
    }
    if (error.response?.status !== 401 || !session) throw new Error(errorText(error.response?.data));
    try {
      pendingRefresh ||= http.post('refresh/', { refresh: session.tokens.refresh }).finally(() => {
        pendingRefresh = null;
      });
      const response = await pendingRefresh;
      if (storedSession()?.tokens.refresh !== session.tokens.refresh) throw new Error('Session changed.');
      session.storage.setItem(key, JSON.stringify({ ...session.tokens, access: response.data.access }));
      return (await request(response.data.access)).data;
    } catch (retryError) {
      if (!retryError.response || retryError.response.status === 401) {
        if (storedSession()?.tokens.refresh === session.tokens.refresh) clearPortalSession();
        window.dispatchEvent(new Event('mns-portal-expired'));
      }
      throw new Error(errorText(retryError.response?.data));
    }
  }
}

export async function portalLogin(credentials, remember) {
  const tokens = await portalRequest('login/', { method: 'POST', data: credentials, publicRequest: true });
  clearPortalSession();
  if (tokens.role === 'admin') {
    saveAdvisorSession(tokens, credentials.identifier, remember);
    return { role: 'admin' };
  }
  (remember ? localStorage : sessionStorage).setItem(key, JSON.stringify(tokens));
  return portalRequest('session/');
}
