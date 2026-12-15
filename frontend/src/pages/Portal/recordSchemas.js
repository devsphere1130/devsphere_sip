// Versioned extraction schemas for insurance and investment records. Pure.
//
// A schema says which core fields a record needs and which detail fields its category has. Detail names are the
// labels the existing edit forms already show, so extracted and manually entered records look the same.
// Schemas are chosen only by the built-in policy types and system investment category names. A category an
// admin adds later gets the generic schema: adding a name never creates new fields or calculations.

import { FREQUENCIES, toCalendarDate } from './data.js';
import { parsePlainNumber } from './financialValues.js';

const PURCHASE_DATE = 'Purchase date';

// The extraction pipeline consumes the same field definitions as the policy form. Keeping these here prevents
// page targeting and the review form from quietly drifting to different labels or required fields.
export const POLICY_FORM_FIELDS = [
  ['name', 'Product / Plan Name', 'text', true], ['number', 'Policy Number', 'text', true],
  ['insurer', 'Insurer', 'text', true], ['plan_type', 'Policy Type / Subtype'],
  ['cover', 'Cover / IDV (₹)', 'number', true], ['premium', 'Premium / Payment (₹)', 'number', true],
  ['frequency', 'Frequency', FREQUENCIES, true], ['renewal', 'Next Premium Due', 'date'],
  ['maturity_date', 'Maturity / Expiry', 'date'], ['start_date', 'Start date', 'date'],
];

export const POLICY_DETAILS = {
  Life: ['Policyholder', 'Life assured', 'Nominee details', 'Death benefit (₹)', 'Riders', 'Policy term (years)'],
  Health: ['Policyholder', 'Health plan type', 'Insured members', 'Room rent limit', 'Co-payment (%)', 'Deductible (₹)', 'Waiting period'],
  ULIP: ['Policyholder', 'ULIP fund name', 'Fund units', 'Current NAV (₹)', 'NAV date', 'Fund value (₹)'],
  'Personal Accident': ['Accidental death benefit (₹)', 'Permanent total disability benefit (₹)', 'Permanent partial disability benefit (₹)', 'Temporary total disability (₹)', 'Nominee details'],
  Motor: ['Policyholder', 'Insured asset / risk', 'Vehicle registration'],
  Travel: ['Policyholder', 'Insured asset / risk'],
  Other: ['Policyholder', 'Insured asset / risk'],
};

export const INVESTMENT_DETAILS = {
  'Mutual Funds': ['Scheme name', 'AMC name', 'Folio number', 'ISIN', 'Scheme category', 'Units', 'Statement NAV', 'Statement date', 'Purchase NAV', 'Current NAV'],
  'Fixed Deposit (FD)': ['FD reference number', 'Principal amount', 'Interest rate (%)', 'Start date', 'Interest payout frequency', 'Maturity amount', 'Statement date'],
  'Kisan Vikas Patra (KVP)': ['Certificate number', 'Post office', 'Purchase amount', PURCHASE_DATE, 'Maturity amount'],
  'Public Provident Fund (PPF)': ['PPF account reference', 'Account opening date', 'Financial year', 'Total deposits', 'Current balance', 'Interest rate (%)', 'Interest rate effective date', 'Statement date'],
  'National Savings Certificate (NSC)': ['Certificate number', 'Post office', 'Purchase amount', PURCHASE_DATE, 'Interest rate (%)', 'Maturity amount'],
  Bonds: ['Issuer', 'ISIN', 'Face value', 'Quantity', 'Coupon rate (%)', 'Credit rating', 'Statement date'],
  'Pension Schemes': ['Pension scheme name', 'PRAN / Account reference', 'Contribution amount', 'Contribution frequency', 'Total contributions', 'Expected retirement date'],
};

const INVESTMENT_FIELDS = [
  ['name', 'Investment / Product Name', 'text', true], ['institution', 'Financial institution / AMC / Bank'],
  ['reference', 'Account reference'], ['investment_date', 'Investment date', 'date'],
  ['invested', 'Invested amount (₹)', 'number'], ['value', 'Recorded statement value (₹)', 'number'],
  ['maturity_date', 'Maturity date', 'date'],
];

const CERTIFICATE_FORM = {
  labels: { name: 'Certificate name', institution: 'Post office', reference: 'Certificate number', investment_date: 'Purchase date', invested: 'Purchase amount (₹)' },
  aliases: { 'Post office': 'institution', 'Certificate number': 'reference', 'Purchase date': 'investment_date', 'Purchase amount': 'invested' },
};

const INVESTMENT_FORMS = new Map(Object.entries({
  'Mutual Funds': {
    labels: { name: 'Scheme name', institution: 'AMC name', reference: 'Folio number', investment_date: null, maturity_date: null },
    aliases: { 'Scheme name': 'name', 'AMC name': 'institution', 'Folio number': 'reference', Folio: 'reference' },
  },
  'Fixed Deposit (FD)': {
    labels: { name: 'Deposit name', institution: 'Bank / Institution', reference: 'FD reference number', investment_date: 'Start date', invested: 'Principal amount (₹)' },
    aliases: { 'FD reference number': 'reference', 'Start date': 'investment_date', 'Principal amount': 'invested' },
  },
  'Kisan Vikas Patra (KVP)': CERTIFICATE_FORM,
  'National Savings Certificate (NSC)': CERTIFICATE_FORM,
  'Public Provident Fund (PPF)': {
    labels: { name: 'PPF account name', reference: 'PPF account reference', investment_date: 'Account opening date', invested: 'Total deposits (₹)', value: 'Current balance (₹)', maturity_date: null },
    aliases: { 'PPF account reference': 'reference', 'Account opening date': 'investment_date', 'Total deposits': 'invested', 'Current balance': 'value' },
  },
  'Pension Schemes': {
    labels: { name: 'Pension scheme name', institution: 'Provider', reference: 'PRAN / Account reference', invested: 'Total contributions (₹)', maturity_date: 'Expected retirement date' },
    aliases: { 'Pension scheme name': 'name', 'PRAN / Account reference': 'reference', 'Total contributions': 'invested', 'Expected retirement date': 'maturity_date' },
  },
  Bonds: {
    labels: { name: 'Bond name', institution: 'Issuer' },
    aliases: { Issuer: 'institution' },
  },
}));

const present = (value) => value != null && value !== '';

export function investmentValues(category, data) {
  const values = { ...data };
  for (const [label, key] of Object.entries(INVESTMENT_FORMS.get(category)?.aliases ?? {})) {
    const alias = data.details?.[label];
    if (present(values[key]) || !present(alias)) continue;
    const [, , type] = INVESTMENT_FIELDS.find(([field]) => field === key);
    if (type === 'number') {
      const amount = parsePlainNumber(String(alias).trim());
      if (Number.isFinite(amount) && amount >= 0) values[key] = amount;
    } else if (type === 'date') {
      const date = toCalendarDate(alias);
      if (date) values[key] = date;
    } else {
      values[key] = alias;
    }
  }
  return values;
}

export function investmentFields(category, values = {}) {
  const labels = INVESTMENT_FORMS.get(category)?.labels ?? {};
  return INVESTMENT_FIELDS.filter(([key]) => labels[key] !== null || present(values[key]))
    .map(([key, label, ...settings]) => [key, labels[key] ?? label, ...settings]);
}

export function investmentDetailNames(category, details = {}, extraNames = []) {
  const aliases = INVESTMENT_FORMS.get(category)?.aliases ?? {};
  const configured = Object.hasOwn(INVESTMENT_DETAILS, category) ? INVESTMENT_DETAILS[category] : [];
  return [...new Set([...configured, ...extraNames, ...Object.keys(details)])].filter((label) => !Object.hasOwn(aliases, label));
}

// Keep legacy aliases in saved records and update them when their shared field is edited.
export function investmentDetailsAfterEdit(category, values, fields, details) {
  const aliases = INVESTMENT_FORMS.get(category)?.aliases ?? {};
  for (const [label, key] of Object.entries(aliases)) {
    const original = values.details?.[label];
    if (original == null) continue;
    const edited = fields[key];
    details[label] = String(values[key] ?? '') === String(edited ?? '') ? original : String(edited ?? '');
  }
  return details;
}

const POLICY_CORE = ['name', 'number', 'insurer', 'cover', 'premium', 'frequency'];

export const SCHEMAS = {
  'ins.life.v1': { kind: 'policy', label: 'Life Insurance', types: ['Life'], required: POLICY_CORE },
  'ins.health.v1': { kind: 'policy', label: 'Health Insurance', types: ['Health'], required: [...POLICY_CORE, 'start_date', 'maturity_date'] },
  'ins.general.v1': { kind: 'policy', label: 'General Insurance', types: ['Motor', 'Travel', 'Personal Accident', 'Other'], required: [...POLICY_CORE, 'start_date', 'maturity_date'] },
  // Cover (sum assured) and fund value are separate fields; neither is derived from the other.
  'ins.ulip.v1': { kind: 'policy', label: 'ULIP', types: ['ULIP'], required: POLICY_CORE },
  'inv.fd.v1': { kind: 'investment', label: 'Fixed Deposit', category: 'Fixed Deposit (FD)', required: ['reference', 'institution', 'invested', 'investment_date', 'maturity_date'] },
  'inv.ppf.v1': { kind: 'investment', label: 'PPF', category: 'Public Provident Fund (PPF)', required: ['reference', 'value'] },
  'inv.kvp.v1': { kind: 'investment', label: 'KVP', category: 'Kisan Vikas Patra (KVP)', required: ['reference', 'invested', 'investment_date'] },
  'inv.nsc.v1': { kind: 'investment', label: 'NSC', category: 'National Savings Certificate (NSC)', required: ['reference', 'invested', 'investment_date'] },
  'inv.bond.v1': { kind: 'investment', label: 'Bonds', category: 'Bonds', required: ['name', 'reference'] },
  'inv.pension.v1': { kind: 'investment', label: 'Pension Scheme', category: 'Pension Schemes', required: ['name', 'reference'] },
  'inv.generic.v1': { kind: 'investment', label: 'Other investment', category: null, required: ['name'] },
  'ins.generic.v1': { kind: 'policy', label: 'Insurance policy (type unknown)', types: [], required: POLICY_CORE },
};

export function schemaFor(kind, { policyType = '', categoryName = '' } = {}) {
  const match = Object.entries(SCHEMAS).find(([, schema]) => schema.kind === kind
    && (kind === 'policy' ? schema.types.includes(policyType) : schema.category === categoryName));
  if (match) return match[0];
  return kind === 'policy' ? 'ins.generic.v1' : 'inv.generic.v1';
}

export const detailNamesFor = (kind, key) => (kind === 'policy' ? POLICY_DETAILS[key] : INVESTMENT_DETAILS[key]) ?? [];

// Field descriptors used to locate PDF pages before OCR. Core labels come directly from the rendered input forms;
// detail labels come from the same category/type configuration used by those forms. Schema-required fields are
// marked so an unresolved extraction can expand to another small page batch.
export function extractionFormFields(kind, { categoryName = '', policyType = '' } = {}) {
  if (kind === 'holding') {
    return [
      ['name', 'Scheme name', true], ['amc', 'AMC name'], ['folio', 'Folio number', true],
      ['isin', 'ISIN', true], ['units', 'Closing units', true], ['statement_nav', 'Statement NAV'],
      ['statement_date', 'Statement date'], ['cost', 'Invested amount'], ['market_value', 'Market value'],
    ].map(([key, label, required = false]) => ({ key, label, required, target: true }));
  }

  const schema = SCHEMAS[schemaFor(kind, { policyType, categoryName })];
  const required = new Set(schema.required);
  const core = kind === 'policy'
    ? [['policy_type', 'Policy Category', 'text', true], ...POLICY_FORM_FIELDS]
    : investmentFields(categoryName);
  const fields = core.map(([key, label, , mandatory = false]) => ({
    key, label, required: mandatory || required.has(key), target: true,
  }));
  const detailKind = kind === 'policy' ? policyType : categoryName;
  for (const label of detailNamesFor(kind, detailKind)) {
    const key = `details.${label}`;
    fields.push({ key, label, required: required.has(key), target: true });
  }

  // Mutual-fund imports need these values even though the generic investment form stores them as details.
  if (kind === 'investment' && categoryName === 'Mutual Funds') {
    for (const key of ['reference', 'details.ISIN', 'details.Units']) {
      const field = fields.find((item) => item.key === key);
      if (field) field.required = true;
    }
  }
  return fields;
}

export const isPolicyStatusDetail = (name) => /^policy status(?: on document)?$/i.test(name.trim());
