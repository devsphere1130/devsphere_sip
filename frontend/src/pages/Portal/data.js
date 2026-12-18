export const ADMIN_PATH = '/administration';

export const MODULES = [
  ['dashboard', 'Overview Dashboard'],
  ['mutual', 'Mutual Fund Holdings'],
  ['insurance', 'Insurance Policies'],
  ['upload', 'Allow PDF Uploads'],
  ['reports', 'Analysis Reports'],
  ['investment', 'Investment Portfolio'],
];

// Pages inside Investment Portfolio; the admin enables each one per account.
const INVESTMENT_PAGES = [
  ['investment-dashboard', 'Investment Dashboard', 'investment_dashboard'],
  ['investment-management', 'Investment Management', 'investment_management'],
  ['investment-goals', 'Financial Goals', 'investment_goals'],
];
export const MODULE_PAGES = { investment: INVESTMENT_PAGES.map(([, label, permission]) => [permission, label]) };
export const ALL_PERMISSIONS = MODULES.flatMap(([id]) => [id, ...(MODULE_PAGES[id] ?? []).map(([page]) => page)]);
export const moduleCount = (permissions) => MODULES.filter(([id]) => permissions.includes(id)).length;

export function investmentPages(account) {
  if (!account.permissions.includes('investment')) return [];
  return INVESTMENT_PAGES.filter(([, , permission]) => account.permissions.includes(permission)).map(([id, label]) => [id, label]);
}

export const POLICY_GROUP_LABELS = { life: 'Life Insurance', health: 'Health Insurance', general: 'General Insurance' };
export const INSURANCE_PAGES = Object.entries(POLICY_GROUP_LABELS).map(([group, label]) => ['insurance-' + group, label]);


export const ADMIN_INVESTMENT_PAGES = [
  ['investments-dashboard', 'Investment Dashboard'], ['investments', 'Investment Management'], ['investments-goals', 'Financial Goals'],
];

export const ADMIN_NAV = [
  ['dashboard', 'Dashboard', '▦'], ['clients', 'Individual Clients', '♙'],
  ['extraction-quality', 'Extraction Quality', '◉'],
  ['families', 'Family Accounts', '♧'], ['permissions', 'Module Permissions', '⚿'],
  ['documents', 'Uploaded Documents', '▤'], ['funds', 'All MF Holdings', '↗'],
  ['investments-dashboard', 'Investment Portfolio', '◈', ADMIN_INVESTMENT_PAGES],
  ['policies', 'All Policies', '⬡', INSURANCE_PAGES],
];

export function clientNav(account) {
  const family = account.role === 'family';
  const allowed = (module) => account.permissions.includes(module);
  const investment = investmentPages(account);
  return [
    allowed('dashboard') && ['dashboard', family ? 'Family Dashboard' : 'Overview Dashboard', '▦'],
    family && ['members', 'Family Members', '♧'],
    investment.length > 0 && [investment[0][0], 'Investment Portfolio', '◈', investment],
    allowed('mutual') && ['mutual', 'Mutual Funds', '↗'],
    allowed('insurance') && ['insurance', 'Insurance Policies', '⬡', INSURANCE_PAGES],
    allowed('reports') && ['reports', 'Reports', '◫'],
  ].filter(Boolean);
}

export function pageModule(page) {
  if (page.startsWith('investment-')) return 'investment';
  if (page.startsWith('insurance')) return 'insurance';
  return page;
}

export const POLICY_TYPES = ['Life', 'Health', 'Motor', 'ULIP', 'Personal Accident', 'Travel', 'Other'];
export const FREQUENCIES = ['Monthly', 'Quarterly', 'Half-yearly', 'Yearly', 'Single'];
export const RELATIONSHIPS = ['Head', 'Spouse', 'Son', 'Daughter', 'Parent', 'Sibling', 'Other'];
export const GOAL_STATUSES = ['Not Started', 'In Progress', 'Completed'];
export const PDF_LIMIT_MB = 50;
export const PDF_LIMIT = PDF_LIMIT_MB * 1024 * 1024;

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const dates = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
export const money = (amount) => amount == null ? 'Pending' : rupees.format(amount);
export const dateLabel = (value) => value ? dates.format(new Date(value.length === 10 ? value + 'T00:00:00' : value)) : '—';
export const isDateDetail = (name) => /\bdate$/i.test(name.trim());
function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function toCalendarDate(value) {
  const text = String(value ?? '').trim();
  if (isCalendarDate(text)) return text;
  const match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  const iso = match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : '';
  return isCalendarDate(iso) ? iso : '';
}

export const detailEntries = (details) => Object.entries(details ?? {}).map(([name, value]) => [
  name, isDateDetail(name) && /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? dateLabel(value) : value,
]);
export function localDateKey(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
function addMonths(iso, months) {
  const [year, month, day] = iso.split('-').map(Number);
  const first = new Date(year, month - 1 + months, 1);
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return localDateKey(new Date(first.getFullYear(), first.getMonth(), Math.min(day, lastDay)));
}
const INSTALMENT_MONTHS = { Monthly: 1, Quarterly: 3, 'Half-yearly': 6, Yearly: 12 };

// The date of a policy's next payment. A saved due date always wins; otherwise it is worked out:
// the next instalment from the start date and frequency, or, once no instalment falls before the policy ends,
// the renewal date (policy end) for policies that renew. Life and ULIP policies do not renew.
export function nextPremiumDue(data, today = localDateKey(new Date())) {
  if (data.renewal) return { date: data.renewal, kind: 'saved' };
  const end = data.maturity_date || null;
  const step = INSTALMENT_MONTHS[data.frequency];
  if (step && /^\d{4}-\d{2}-\d{2}$/.test(data.start_date || '')) {
    for (let count = 1; count <= 1200; count++) {
      const due = addMonths(data.start_date, step * count);
      if (end && due > end) break;
      if (due >= today) return { date: due, kind: 'instalment' };
    }
  }
  if (end && end >= today && !['Life', 'ULIP'].includes(data.policy_type)) return { date: end, kind: 'renewal' };
  return { date: null, kind: 'none' };
}
export const PREMIUM_DUE_NOTE = { instalment: 'Next instalment (estimated)', renewal: 'Renewal date' };

export const add = (rows, get) => rows.reduce((total, row) => total + (get(row) ?? 0), 0);
export const recordsOf = (rows, kind) => rows.filter((row) => row.kind === kind);
export const scoped = (rows, member) => member ? rows.filter((row) => row.member === member) : rows;
export const annualPremium = ({ data }) => data.premium * ({ Monthly: 12, Quarterly: 4, 'Half-yearly': 2, Yearly: 1, Single: 0 }[data.frequency] ?? 0);
export const statementValue = ({ data }) => data.statement_nav > 0 ? data.units * data.statement_nav : null;
export const latestValue = ({ data }) => data.latest_value == null ? null : Number(data.latest_value);
export const holdingChange = (row) => statementValue(row) == null || latestValue(row) == null ? null : latestValue(row) - statementValue(row);
export const policyGroup = ({ data }) => data.policy_type === 'Health' ? 'health'
  : ['Life', 'ULIP'].includes(data.policy_type) ? 'life' : 'general';

export function memberName(account, id) {
  return account?.members?.find((member) => member.id === id)?.name ?? '—';
}

export function options(values) {
  return values.map((value) => [value, value]);
}

export function fieldValue(value, type) {
  if (type === 'number') return value === '' ? null : Number(value);
  if (type === 'date') return value || null;
  return value;
}


// Invested amount for an investment row: statement cost plus later fund transactions when the server supplies it.
// The server sends net_invested as text; return a number so totals add instead of joining strings.
export const investedAmount = (row) => row.valuation?.net_invested != null ? Number(row.valuation.net_invested) : row.data.invested;
