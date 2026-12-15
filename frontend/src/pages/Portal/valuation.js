export const VALUATION_STATUSES = ['VERIFIED', 'ESTIMATED', 'STALE', 'NEEDS_REVIEW', 'UNAVAILABLE'];
const labels = ['Verified', 'Estimated', 'Stale', 'Needs review', 'Unavailable'];
const rupeeWhole = new Intl.NumberFormat('en-IN');
const navFormat = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 6 });

export const formatNav = (value) => Number(value) > 0 ? navFormat.format(Number(value)) : 'Pending';

export const valuationLabel = (status) => labels[VALUATION_STATUSES.indexOf(status)] ?? 'Unavailable';

export function valuationMoney(value) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ''));
  if (!match) return 'Unavailable';
  return match[1] + '₹' + rupeeWhole.format(BigInt(match[2])) + '.' + (match[3] ?? '').padEnd(2, '0');
}

export function currentAmount(row) {
  const value = row.valuation;
  return value?.current_value != null && ['ESTIMATED', 'VERIFIED'].includes(value.status) ? value.current_value : null;
}

export function currentTotal(rows) {
  const values = rows.map(currentAmount).filter((value) => value != null);
  const paise = values.reduce((sum, value) => sum + BigInt(value.replace('.', '')), 0n);
  const digits = String(paise).padStart(3, '0');
  return { value: values.length ? digits.slice(0, -2) + '.' + digits.slice(-2) : null, missing: rows.length - values.length };
}

export function currentTotalLabel(rows) {
  const { value, missing } = currentTotal(rows);
  if (value == null) return rows.length ? 'No current value recorded' : valuationMoney('0.00');
  return valuationMoney(value) + (value != null && missing ? ' known' : '');
}

export function portfolioValueLabel(summary, rows) {
  if (!summary) return currentTotalLabel(rows);
  const value = summary.total_value ?? summary.known_value;
  if (value == null) return rows.length ? 'No current value recorded' : valuationMoney('0.00');
  return valuationMoney(value) + (summary.missing_count ? ' known' : '');
}

export function portfolioKpiValue(summary, rows) {
  const value = summary ? summary.total_value ?? summary.known_value : currentTotal(rows).value;
  return valuationMoney(value ?? '0.00');
}

const frequency = ['Monthly', 'Quarterly', 'Half-yearly', 'Yearly'];
const reference = ['Issuer terms reference'];
const statement = [['Statement date'], ['Statement balance']];

// Valuation inputs are opt-in fields in the existing record editor. The PDF extraction schemas stay independent.
const investmentTerms = {
  'Fixed Deposit (FD)': [reference, ['Interest method', ['Simple', 'Compound']],
    ['Compounding frequency', frequency], ['Interest payout frequency', ['Cumulative', ...frequency]],
    ['Day count convention', ['Actual/365 Fixed']]],
  'Public Provident Fund (PPF)': [['Opening balance'], ['Opening balance date'], ['Complete PPF ledger', ['Yes', 'No']]],
  'Kisan Vikas Patra (KVP)': [['Certificate denomination'], ['Interest rate (%)']],
  'National Savings Certificate (NSC)': [['Certificate denomination']],
  Bonds: [reference, ['Coupon frequency', frequency], ['Last coupon date'], ['Next coupon date'],
    ['Coupon day count', ['Actual/Actual (regular coupon)']], ['Statement price basis', ['clean', 'dirty']], ['Maturity amount']],
};

export function valuationFields(kind, category, policyType) {
  if (kind === 'policy') {
    return [['Policy document date'], ...(policyType === 'ULIP' ? [['Fund identifier (SFIN)']] : [])];
  }
  return kind === 'investment' ? [...statement, ...(investmentTerms[category] ?? [])] : [];
}
