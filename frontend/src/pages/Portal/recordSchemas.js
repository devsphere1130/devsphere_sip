// Versioned extraction schemas for insurance and investment records. Pure.
//
// A schema says which core fields a record needs and which detail fields its category has. Detail names are the
// labels the existing edit forms already show, so extracted and manually entered records look the same.
// Schemas are chosen only by the built-in policy types and system investment category names. A category an
// admin adds later gets the generic schema: adding a name never creates new fields or calculations.

const PURCHASE_DATE = 'Purchase date';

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
  'Mutual Funds': ['Scheme name', 'AMC name', 'Folio number', 'Scheme category', 'Units', 'Purchase NAV', 'Current NAV'],
  'Fixed Deposit (FD)': ['FD reference number', 'Principal amount', 'Interest rate (%)', 'Start date', 'Interest payout frequency', 'Maturity amount', 'Statement date'],
  'Kisan Vikas Patra (KVP)': ['Certificate number', 'Post office', 'Purchase amount', PURCHASE_DATE, 'Maturity amount'],
  'Public Provident Fund (PPF)': ['PPF account reference', 'Account opening date', 'Financial year', 'Total deposits', 'Current balance', 'Interest rate (%)', 'Interest rate effective date', 'Statement date'],
  'National Savings Certificate (NSC)': ['Certificate number', 'Post office', 'Purchase amount', PURCHASE_DATE, 'Interest rate (%)', 'Maturity amount'],
  Bonds: ['Issuer', 'ISIN', 'Face value', 'Quantity', 'Coupon rate (%)', 'Credit rating', 'Statement date'],
  'Pension Schemes': ['Pension scheme name', 'PRAN / Account reference', 'Contribution amount', 'Contribution frequency', 'Total contributions', 'Expected retirement date'],
};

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
