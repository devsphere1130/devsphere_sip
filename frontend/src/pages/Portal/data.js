export const ADMIN_PATH = '/administration';

export const MODULES = [
  ['dashboard', 'Overview Dashboard'],
  ['mutual', 'Mutual Fund Holdings'],
  ['insurance', 'Insurance Policies'],
  ['upload', 'Allow PDF Uploads'],
  ['reports', 'Analysis Reports'],
  ['investment', 'Investment Portfolio'],
];

export const INSURANCE_PAGES = [
  ['insurance-life', 'Life Insurance'], ['insurance-health', 'Health Insurance'], ['insurance-general', 'General Insurance'],
];

const INVESTMENT_PAGES = [
  ['investment-dashboard', 'Investment Dashboard'], ['investment-management', 'Investment Management'],
  ['investment-goals', 'Financial Goals'],
];

export const ADMIN_NAV = [
  ['dashboard', 'Dashboard', '▦'], ['clients', 'Individual Clients', '♙'],
  ['families', 'Family Accounts', '♧'], ['permissions', 'Module Permissions', '⚿'],
  ['documents', 'Uploaded Documents', '▤'], ['funds', 'All MF Holdings', '↗'],
  ['investments', 'Investment Portfolio', '◈'], ['masters', 'Masters', '⚙'],
  ['policies', 'All Policies', '⬡', INSURANCE_PAGES],
];

export function clientNav(account) {
  const family = account.role === 'family';
  const allowed = (module) => account.permissions.includes(module);
  return [
    allowed('dashboard') && ['dashboard', family ? 'Family Dashboard' : 'Overview Dashboard', '▦'],
    family && ['members', 'Family Members', '♧'],
    allowed('investment') && ['investment-dashboard', 'Investment Portfolio', '◈', INVESTMENT_PAGES],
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
export const PDF_LIMIT = 10 * 1024 * 1024;

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const dates = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
export const money = (amount) => amount == null ? 'Pending' : rupees.format(amount);
export const dateLabel = (value) => value ? dates.format(new Date(value.length === 10 ? value + 'T00:00:00' : value)) : '—';
export const add = (rows, get) => rows.reduce((total, row) => total + (get(row) ?? 0), 0);
export const known = (rows, get) => rows.some((row) => get(row) == null)
  ? 'Pending · ' + money(add(rows, get)) + ' known'
  : money(add(rows, get));
export const recordsOf = (rows, kind) => rows.filter((row) => row.kind === kind);
export const scoped = (rows, member) => member ? rows.filter((row) => row.member === member) : rows;
export const annualPremium = ({ data }) => data.premium * ({ Monthly: 12, Quarterly: 4, 'Half-yearly': 2, Yearly: 1, Single: 0 }[data.frequency] ?? 0);
export const statementValue = ({ data }) => data.statement_nav > 0 ? data.units * data.statement_nav : null;
export const latestValue = ({ data }) => data.latest_nav > 0 ? data.units * data.latest_nav : null;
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

