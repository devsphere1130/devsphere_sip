// Synthetic insurance and investment documents in several layouts. Every name, number and amount is invented.
// Pages are arrays of lines; '\t' marks a gap between table cells, as textLayout.js produces.
import { describe, expect, it } from 'vitest';
import { extractRecords } from '../statementRecords.js';
import { schemaFor } from '../recordSchemas.js';

const page = (...lines) => lines.join('\n');
const byNumber = (result, key = 'number') => Object.fromEntries(result.records.map((record) => [record.values[key], record]));

describe('multi-record insurance extraction', () => {
  it('uses the synthetic Example Life provider template and keeps original source evidence', () => {
    const result = extractRecords([page(
      'Example Life Assurance Ltd', 'Protection contract schedule', 'Contract code: EXL-1001',
      'Protection plan: Example Secure Life', 'Protection amount: Rs. 25,00,000',
      'Regular payment: Rs. 12,500', 'Payment cycle: Yearly', 'Cover begins: 01/01/2025',
      'Cover ends: 01/01/2055', 'Life Insurance',
    )], { kind: 'policy' });
    expect(result.diagnostics.template).toEqual({ id: 'example-life-schedule', version: 1 });
    expect(result.records[0].values).toMatchObject({ number: 'EXL-1001', name: 'Example Secure Life', cover: 2500000, premium: 12500, frequency: 'Yearly' });
    expect(result.records[0].evidence.number.text).toBe('Contract code: EXL-1001');
  });

  it('extracts a short life-assurance company name from a generic policy header', () => {
    const result = extractRecords([page(
      'Example Life Assurance Ltd', 'Policy Number: EXL-2002', 'Plan Name: Example Term Cover', 'Life insurance policy',
    )], { kind: 'policy', categoryName: 'Life' });
    const [record] = result.records;
    expect(record.values.insurer).toBe('Example Life Assurance Ltd');
    expect(record.evidence.insurer).toMatchObject({ page: 1, text: 'Example Life Assurance Ltd', source: 'company name' });
    expect(record.issues.map((issue) => issue.message)).not.toContain('Missing insurer.');
  });

  it('splits a life insurance pack with three policies on separate pages (label layout)', () => {
    const lifePolicy = (plan, number, sum, premium, start, maturity) => page(
      'POLICY SCHEDULE', `Plan Name: ${plan}`, `Policy Number: ${number}`, 'Name of the Policyholder: Example Person',
      `Sum Assured: Rs. ${sum}`, `Annual Premium: Rs. ${premium}`, 'Premium Payment Mode: Yearly',
      `Date of Commencement: ${start}`, `Date of Maturity: ${maturity}`, 'Death benefit payable to nominee. Life Insurance.',
    );
    const result = extractRecords([
      page('Example Life Insurance Company Limited', 'Policy statement for Example Person'),
      lifePolicy('Example Term Shield', 'LP100001', '50,00,000', '12,500', '15/06/2020', '15/06/2050'),
      lifePolicy('Example Endowment Plus', 'LP100002', '10,00,000', '48,000', '01/04/2018', '01/04/2038'),
      lifePolicy('Example Whole Life', 'LP100003', '25,00,000', '30,250', '10/10/2015', '10/10/2075'),
    ], { kind: 'policy' });
    expect(result.records).toHaveLength(3);
    const records = byNumber(result);
    expect(records.LP100002.values).toMatchObject({
      name: 'Example Endowment Plus', insurer: 'Example Life Insurance Company Limited', policy_type: 'Life', cover: 1000000,
      premium: 48000, frequency: 'Yearly', start_date: '2018-04-01', maturity_date: '2038-04-01',
    });
    expect(records.LP100002.values.details.Policyholder).toBe('Example Person');
    expect(records.LP100002.source_pages).toEqual([3]);
    expect(records.LP100002.evidence.cover).toMatchObject({ page: 3, text: 'Sum Assured: Rs. 10,00,000' });
    expect(records.LP100001.evidence.insurer.source).toBe('company name');
    expect(result.records.map((record) => record.status)).toEqual(['OK', 'OK', 'OK']);
    expect(records.LP100003.schema).toBe('ins.life.v1');
  });

  it('reads several policies from one summary table (table layout)', () => {
    const result = extractRecords([page(
      'Example General Insurance Company Limited - Portfolio of policies',
      'Policy No\tProduct\tPolicy Type\tSum Insured\tPremium\tStart Date\tExpiry Date',
      'GEN-0001\tPrivate Car Package\tMotor\t4,50,000\t8,765\t01-04-2026\t31-03-2027',
      'GEN-0002\tHome Shield\tOther\t20,00,000\t3,100\t15-05-2026\t14-05-2027',
      'Total\t\t\t\t11,865',
    )], { kind: 'policy' });
    const records = byNumber(result);
    expect(Object.keys(records)).toEqual(['GEN-0001', 'GEN-0002']);
    expect(records['GEN-0001'].values).toMatchObject({ policy_type: 'Motor', cover: 450000, premium: 8765, start_date: '2026-04-01', maturity_date: '2027-03-31', insurer: 'Example General Insurance Company Limited' });
    expect(records['GEN-0001'].evidence.premium.source).toBe('table row');
    // No frequency column: the record is incomplete and goes to review instead of guessing "Yearly".
    expect(records['GEN-0001'].status).toBe('NEEDS_REVIEW');
    expect(records['GEN-0001'].issues.map((issue) => issue.message)).toContain('Missing premium frequency.');
  });

  it('reads a health family floater with members, deductible and co-payment', () => {
    const result = extractRecords([page(
      'Example Health Insurance Company Limited',
      'Policy Number\tEXH-778899',
      'Plan Name\tExample Family Care',
      'Plan Type\tFamily Floater',
      'Members Covered\t4',
      'Sum Insured\t10,00,000',
      'Total Premium Payable\t28,400',
      'Premium Payment Frequency\tYearly',
      'Policy Period\t01-07-2026 to 30-06-2027',
      'Deductible\tNil',
      'Co-payment\t10%',
      'Room Rent Limit\tSingle Private AC Room',
      'Health insurance with cashless hospitalisation and room rent cover.',
    )], { kind: 'policy' });
    const [record] = result.records;
    expect(record.values).toMatchObject({ number: 'EXH-778899', policy_type: 'Health', cover: 1000000, premium: 28400, start_date: '2026-07-01', maturity_date: '2027-06-30' });
    expect(record.values.details).toMatchObject({ 'Health plan type': 'Family floater', 'Insured members': '4', 'Deductible (₹)': 'None', 'Co-payment (%)': '10', 'Room rent limit': 'Single Private AC Room' });
    expect(record.schema).toBe('ins.health.v1');
    expect(record.status).toBe('OK');
  });

  it('reads a schedule whose label cells join two names with a slash', () => {
    const result = extractRecords([page(
      'Example Health Insurance Company Ltd.', 'HEALTH INSURANCE POLICY SCHEDULE', 'POLICY DETAILS',
      'Policy Category\tHealth', 'Policy Number\tHLT-2025-000111', 'Product / Plan Name\tExample Family Optima',
      'Insurer\tExample Health Insurance Company Ltd.', 'Policy Type / Subtype\tFamily Floater', 'Policy Status\tIn Force',
      'Policyholder / Client\tExample Person', 'Mobile / Email\t+91 90000 00000 / person@example.test',
      'Member 1\tExample Person - Self - 01-01-1990', 'Member 2\tExample Spouse - Spouse - 01-01-1992',
      'Sum Insured / Cover\tRs. 10,00,000', 'Add-ons / Riders\tRestore Benefit; Maternity Cover',
      'Premium Amount\tRs. 21,800 (incl. GST)', 'Premium Frequency\tYearly', 'Policy Start Date\t01-04-2025',
      'Policy End / Renewal Date\t31-03-2026', 'Next Premium Due\t01-04-2026', 'Nominee\tExample Spouse (Spouse)',
    )], { kind: 'policy' });
    expect(result.records).toHaveLength(1);
    const [record] = result.records;
    expect(record.values).toMatchObject({
      name: 'Example Family Optima', plan_type: 'Family Floater', policy_type: 'Health', cover: 1000000, premium: 21800,
      start_date: '2025-04-01', maturity_date: '2026-03-31', renewal: '2026-04-01',
    });
    expect(record.values.details).toMatchObject({ Policyholder: 'Example Person', 'Insured members': '2', Riders: 'Restore Benefit; Maternity Cover' });
    expect(record.status).toBe('OK');
  });

  it('reads a motor policy in a different provider layout (loose labels, IDV)', () => {
    const result = extractRecords([page(
      'ACME GENERAL INSURANCE COMPANY LIMITED',
      'Two Wheeler Package Policy - Motor',
      'Policy No. ACM/2026/554433',
      'Insured Declared Value (IDV) Rs 85,000',
      'Total Premium Payable Rs 2,345',
      'Payment Mode: Annual',
      'Period of Insurance 10/08/2026 to 09/08/2027',
      'Registration No: MH00AA0000',
      'Make / Model: Example Scooter 125',
    )], { kind: 'policy' });
    const [record] = result.records;
    expect(record.values).toMatchObject({ number: 'ACM/2026/554433', policy_type: 'Motor', cover: 85000, premium: 2345, frequency: 'Yearly', start_date: '2026-08-10', maturity_date: '2027-08-09' });
    expect(record.values.details).toMatchObject({ 'Vehicle registration': 'MH00AA0000', 'Insured asset / risk': 'Example Scooter 125' });
    expect(record.schema).toBe('ins.general.v1');
  });

  it('keeps ULIP cover separate from fund units, NAV and fund value', () => {
    const result = extractRecords([page(
      'Example Life Insurance Company Limited - Unit Linked Insurance Plan',
      'Policy Number: UL-4455',
      'Plan Name: Example Wealth ULIP',
      'Product Type: ULIP',
      'Sum Assured: 12,00,000',
      'Annual Premium: 1,20,000',
      'Premium Payment Mode: Yearly',
      'Fund Name: Example Equity Fund',
      'Units Held: 10,000.000',
      'Fund NAV: 24.50',
      'NAV Date: 30-06-2026',
      'Fund Value: 2,45,000',
    )], { kind: 'policy' });
    const [record] = result.records;
    expect(record.values.cover).toBe(1200000);
    expect(record.values.details).toMatchObject({ 'ULIP fund name': 'Example Equity Fund', 'Fund units': '10000.000', 'Current NAV (₹)': '24.5', 'NAV date': '2026-06-30', 'Fund value (₹)': '245000' });
    expect(record.schema).toBe('ins.ulip.v1');
    expect(record.status).toBe('OK');
  });

  it('flags a ULIP whose units × NAV does not match its fund value', () => {
    const result = extractRecords([page('Example Life Insurance Company Limited', 'Policy Number: UL-1', 'Plan Name: Example ULIP', 'Product Type: ULIP',
      'Sum Assured: 5,00,000', 'Annual Premium: 50,000', 'Premium Payment Mode: Yearly', 'Units Held: 100', 'Fund NAV: 10', 'Fund Value: 5,000')], { kind: 'policy' });
    expect(result.records[0].status).toBe('NEEDS_REVIEW');
    expect(result.records[0].issues.map((issue) => issue.message)).toContain('Fund units × NAV does not match the fund value.');
  });

  it('merges a policy printed on a summary page and a detail page, and flags conflicting amounts', () => {
    const summary = page('Example Life Insurance Company Limited', 'Your policies', 'Policy Number: LP9', 'Sum Assured: 10,00,000');
    const detail = page('POLICY SCHEDULE', 'Plan Name: Example Plan', 'Policy Number: LP9', 'Sum Assured: 12,00,000', 'Annual Premium: 20,000', 'Premium Payment Mode: Yearly', 'Life Insurance');
    const result = extractRecords([summary, detail], { kind: 'policy' });
    expect(result.records).toHaveLength(1);
    const [record] = result.records;
    expect(record.status).toBe('NEEDS_REVIEW');
    const messages = record.issues.map((issue) => issue.message);
    expect(messages).toContain('Conflicting values for cover / sum insured: 1000000, 1200000.');
    expect(messages.some((message) => message.startsWith('Printed on pages 1, 2'))).toBe(true);
  });

  it('counts a repeated page once without flagging it', () => {
    const sheet = page('POLICY SCHEDULE', 'Plan Name: Example Plan', 'Policy Number: LP7', 'Insurer: Example Life Insurance Company Limited',
      'Sum Assured: 10,00,000', 'Annual Premium: 20,000', 'Premium Payment Mode: Yearly', 'Policy Type: Life');
    const result = extractRecords([sheet, sheet], { kind: 'policy' });
    expect(result.records).toHaveLength(1);
    expect(result.records[0].status).toBe('OK');
  });

  it('sends a record with missing required fields to review without inventing them', () => {
    const result = extractRecords([page('Example Life Insurance Company Limited', 'Policy Number: LP5', 'Life insurance policy')], { kind: 'policy' });
    const [record] = result.records;
    expect(record.values.premium).toBeUndefined();
    expect(record.values.frequency).toBeUndefined();
    expect(record.status).toBe('NEEDS_REVIEW');
    expect(record.issues.map((issue) => issue.message)).toEqual(expect.arrayContaining(['Missing name.', 'Missing cover / sum insured.', 'Missing premium.', 'Missing premium frequency.']));
  });

  it('reads OCR text from a scanned schedule (no table gaps, spaces after labels)', () => {
    const ocr = page(
      'Example Health Insurance Company Limited',
      'Policy Number EXH0055',
      'Plan Name Example Health Basic',
      'Sum Insured Rs 3,00,000',
      'Total Premium Rs 9,800',
      'Premium Payment Frequency Yearly',
      'Policy Period 01-01-2026 to 31-12-2026',
      'health insurance hospitalisation cashless',
    );
    const [record] = extractRecords([ocr], { kind: 'policy' }).records;
    expect(record.values).toMatchObject({ number: 'EXH0055', cover: 300000, premium: 9800, frequency: 'Yearly', start_date: '2026-01-01', maturity_date: '2026-12-31' });
  });

  it('returns no records for an unrelated document', () => {
    const result = extractRecords([page('Electricity bill', 'Units consumed 240', 'Amount due Rs 1,820')], { kind: 'policy' });
    expect(result.records).toEqual([]);
    expect(result.diagnostics.unknown).toBe(true);
  });
});

describe('multi-record investment extraction', () => {
  it('uses the synthetic Example Cooperative Bank table template', () => {
    const result = extractRecords([page(
      'Example Cooperative Bank', 'Term deposit register',
      'Deposit ticket\tBooked principal\tFunding date\tRedemption date\tRedemption proceeds',
      '0000000123\t1,00,000\t01-01-2025\t01-01-2028\t1,23,500',
    )], { kind: 'investment', categoryName: 'Fixed Deposit (FD)' });
    expect(result.diagnostics.template).toEqual({ id: 'example-bank-deposits', version: 1 });
    expect(result.records[0].values).toMatchObject({ reference: '0000000123', invested: 100000, investment_date: '2025-01-01', maturity_date: '2028-01-01' });
  });

  it('uses the synthetic Example Savings Office certificate template', () => {
    const result = extractRecords([page(
      'Example Savings Office', 'National Savings Certificate issue advice', 'Issue serial: EXNSC-1001',
      'Issuing branch: Example Main Post Office', 'Subscription date: 01-04-2024',
      'Subscription paid: Rs. 25,000', 'Rate of Interest: 7.7%', 'Maturity Date: 01-04-2029',
    )], { kind: 'investment', categoryName: 'National Savings Certificate (NSC)' });
    expect(result.diagnostics.template).toEqual({ id: 'example-savings-certificate', version: 1 });
    expect(result.records[0].values).toMatchObject({ reference: 'EXNSC-1001', invested: 25000, investment_date: '2024-04-01' });
  });

  it('flags a printed total that disagrees with financial table rows', () => {
    const result = extractRecords([page(
      'Example Bank Limited',
      'FD Number\tDeposit Date\tPrincipal Amount\tRate of Interest\tMaturity Date\tMaturity Amount',
      '40000000001\t01-01-2024\t1,00,000\t7.10%\t01-01-2027\t1,23,500',
      'Total\t\t1,20,000\t\t\t',
    )], { kind: 'investment', categoryName: 'Fixed Deposit (FD)' });
    expect(result.diagnostics.unexpectedTotals).toHaveLength(1);
    expect(result.records[0].status).toBe('NEEDS_REVIEW');
    expect(result.records[0].issues.map((issue) => issue.code)).toContain('UNEXPECTED_TOTAL');
  });

  it('reads several fixed deposits from one bank statement table', () => {
    const result = extractRecords([page(
      'Example Bank Limited - Statement of Term Deposits',
      'Statement Date: 31-07-2026',
      'FD Number\tDeposit Date\tPrincipal Amount\tRate of Interest\tMaturity Date\tMaturity Amount',
      '40000000001\t01-01-2024\t1,00,000.00\t7.10%\t01-01-2027\t1,23,500.00',
      '40000000002\t15-03-2025\t2,50,000.00\t7.25%\t15-03-2028\t3,11,000.00',
      '40000000003\t10-06-2026\t50,000.00\t6.80%\t10-06-2027\t53,450.00',
    )], { kind: 'investment', categoryName: 'Fixed Deposit (FD)' });
    expect(result.records).toHaveLength(3);
    const records = byNumber(result, 'reference');
    expect(records['40000000002'].values).toMatchObject({
      name: 'Fixed Deposit 40000000002', invested: 250000, investment_date: '2025-03-15', maturity_date: '2028-03-15',
    });
    expect(records['40000000002'].values.details).toMatchObject({ 'Interest rate (%)': '7.25', 'Maturity amount': '311000', 'FD reference number': '40000000002' });
    // A maturity amount is a future figure: it never becomes the current value.
    expect(records['40000000002'].values.value).toBeUndefined();
    // The table has no bank column, so the bank is not known per row: those rows need the institution filled in.
    expect(records['40000000002'].status).toBe('NEEDS_REVIEW');
    expect(schemaFor('investment', { categoryName: 'Fixed Deposit (FD)' })).toBe('inv.fd.v1');
  });

  it('reads a deposit table whose text layer merged neighbouring cells', () => {
    // Exactly what pdf.js produced for a narrow synthetic statement: some cells are joined by one space.
    const result = extractRecords([page(
      'Example Bank Limited - Statement of Term Deposits', 'Bank Name\tExample Bank Limited',
      'FD Number\tDeposit Date\tPrincipal Amount Rate of Interest Maturity Date\tMaturity Amount',
      '40000000001 01-01-2024\t1,00,000.00\t7.10%\t01-01-2027\t1,23,500.00',
      '40000000002 15-03-2025\t2,50,000.00\t7.25%\t15-03-2028\t3,11,000.00',
    )], { kind: 'investment', categoryName: 'Fixed Deposit (FD)' });
    const records = byNumber(result, 'reference');
    expect(Object.keys(records)).toEqual(['40000000001', '40000000002']);
    expect(records['40000000002'].values).toMatchObject({ invested: 250000, investment_date: '2025-03-15', maturity_date: '2028-03-15' });
    expect(records['40000000002'].values.details).toMatchObject({ 'Interest rate (%)': '7.25', 'Maturity amount': '311000' });
    expect(records['40000000002'].status).toBe('OK');
  });

  it('reads fixed deposit advices printed one per page (section layout)', () => {
    const advice = (number, amount, start, maturity) => page(
      'FIXED DEPOSIT ADVICE', 'Bank Name: Example Bank Limited', `FD Number: ${number}`, `Deposit Amount: Rs. ${amount}`,
      'Rate of Interest: 7.10% p.a.', `Date of Deposit: ${start}`, `Maturity Date: ${maturity}`, 'Interest Payout: Quarterly',
    );
    const result = extractRecords([advice('9001', '1,00,000', '01-01-2024', '01-01-2026'), advice('9002', '75,000', '05-02-2025', '05-02-2027')],
      { kind: 'investment', categoryName: 'Fixed Deposit (FD)' });
    expect(result.records.map((record) => [record.values.reference, record.values.invested, record.status])).toEqual([['9001', 100000, 'OK'], ['9002', 75000, 'OK']]);
    expect(result.records[1].values.details).toMatchObject({ 'Interest payout frequency': 'Quarterly', 'Interest rate (%)': '7.1' });
    expect(result.records[1].source_pages).toEqual([2]);
  });

  it('reads a PPF passbook statement with balance and statement date', () => {
    const result = extractRecords([page(
      'Public Provident Fund Account Statement', 'Post Office: Example Head Post Office', 'PPF Account No: PPF00012345',
      'Account Opening Date: 01-04-2015', 'Financial Year: 2026-27', 'Total Deposits: 10,50,000', 'Closing Balance: 18,40,200',
      'Rate of Interest: 7.1%', 'Statement as on: 31-07-2026',
    )], { kind: 'investment', categoryName: 'Public Provident Fund (PPF)' });
    const [record] = result.records;
    expect(record.values).toMatchObject({ reference: 'PPF00012345', invested: 1050000, value: 1840200, investment_date: '2015-04-01' });
    expect(record.values.details).toMatchObject({ 'Financial year': '2026-27', 'Current balance': '1840200', 'Statement date': '2026-07-31', 'Interest rate (%)': '7.1' });
    expect(record.schema).toBe('inv.ppf.v1');
    expect(record.status).toBe('OK');
  });

  it('reads KVP certificates without applying any current interest rate', () => {
    const result = extractRecords([page(
      'Kisan Vikas Patra', 'Post Office: Example Sub Post Office',
      'Certificate No\tPurchase Date\tDenomination\tMaturity Date\tMaturity Value',
      '00AA111111\t10-01-2020\t50,000\t10-11-2029\t1,00,000',
      '00AA222222\t10-01-2021\t25,000\t10-07-2030\t50,000',
    )], { kind: 'investment', categoryName: 'Kisan Vikas Patra (KVP)' });
    expect(result.records.map((record) => [record.values.reference, record.values.invested, record.values.details?.['Maturity amount']]))
      .toEqual([['00AA111111', 50000, '100000'], ['00AA222222', 25000, '50000']]);
    expect(result.records[0].values.details['Interest rate (%)']).toBeUndefined();
  });

  it('reads an NSC certificate with its own printed rate', () => {
    const result = extractRecords([page(
      'National Savings Certificate (VIII Issue)', 'Issuing Office: Example Head Post Office', 'Certificate No: 00BB000001',
      'Purchase Amount: 1,00,000', 'Date of Issue: 01-05-2022', 'Rate of Interest: 6.8%', 'Maturity Date: 01-05-2027', 'Maturity Value: 1,38,949',
    )], { kind: 'investment', categoryName: 'National Savings Certificate (NSC)' });
    const [record] = result.records;
    expect(record.values.details).toMatchObject({ 'Certificate number': '00BB000001', 'Post office': 'Example Head Post Office', 'Interest rate (%)': '6.8', 'Maturity amount': '138949', 'Purchase date': '2022-05-01' });
    expect(record.schema).toBe('inv.nsc.v1');
    expect(record.status).toBe('OK');
  });

  it('reads bond holdings with ISIN, face value, quantity and coupon', () => {
    const result = extractRecords([page(
      'Example Securities - Bond Holding Statement', 'Statement Date: 30-06-2026', 'Bond Name: Example Infra 9.25% 2030 NCD',
      'ISIN: INE000A07AB1', 'Issuer: Example Infra Limited', 'Face Value: 1,000', 'Quantity: 50', 'Coupon Rate: 9.25%', 'Credit Rating: AA+',
      'Maturity Date: 15-03-2030',
    )], { kind: 'investment', categoryName: 'Bonds' });
    const [record] = result.records;
    expect(record.values).toMatchObject({ reference: 'INE000A07AB1', name: 'Example Infra 9.25% 2030 NCD', institution: 'Example Infra Limited', maturity_date: '2030-03-15' });
    expect(record.values.details).toMatchObject({ ISIN: 'INE000A07AB1', 'Face value': '1000', Quantity: '50', 'Coupon rate (%)': '9.25', 'Credit rating': 'AA+' });
    expect(record.values.invested).toBeUndefined();
  });

  it('flags conflicting principal amounts for the same deposit', () => {
    const result = extractRecords([
      page('Bank Name: Example Bank Limited', 'FD Number: 7001', 'Deposit Amount: 1,00,000', 'Date of Deposit: 01-01-2025', 'Maturity Date: 01-01-2027'),
      page('Bank Name: Example Bank Limited', 'FD Number: 7001', 'Deposit Amount: 1,10,000', 'Date of Deposit: 01-01-2025', 'Maturity Date: 01-01-2027'),
    ], { kind: 'investment', categoryName: 'Fixed Deposit (FD)' });
    expect(result.records).toHaveLength(1);
    expect(result.records[0].status).toBe('NEEDS_REVIEW');
    expect(result.records[0].issues.map((issue) => issue.message)).toContain('Conflicting values for principal / invested amount: 100000, 110000.');
  });

  it('flags conflicting amounts when OCR omits the separator after an explicit financial label', () => {
    const result = extractRecords([
      page('Bank Name: Example Bank Limited', 'FD Number: 7003', 'Deposit Amount 1,00,000', 'Date of Deposit 01-01-2025', 'Maturity Date 01-01-2027'),
      page('Bank Name: Example Bank Limited', 'FD Number: 7003', 'Deposit Amount 1,10,000', 'Date of Deposit 01-01-2025', 'Maturity Date 01-01-2027'),
    ], { kind: 'investment', categoryName: 'Fixed Deposit (FD)' });
    expect(result.records).toHaveLength(1);
    expect(result.records[0].status).toBe('NEEDS_REVIEW');
    expect(result.records[0].issues.map((issue) => issue.code)).toContain('CONFLICTING_VALUES');
  });

  it('flags a maturity date before the deposit date', () => {
    const [record] = extractRecords([page('Bank Name: Example Bank Limited', 'FD Number: 7002', 'Deposit Amount: 1,00,000',
      'Date of Deposit: 01-01-2027', 'Maturity Date: 01-01-2025')], { kind: 'investment', categoryName: 'Fixed Deposit (FD)' }).records;
    expect(record.status).toBe('NEEDS_REVIEW');
    expect(record.issues.map((issue) => issue.message)).toContain('Maturity date is before the issue or start date.');
  });

  it('uses the generic schema for a category an admin added', () => {
    const [record] = extractRecords([page('Example Chit Fund', 'Account No: CF-100', 'Amount Invested: 60,000')],
      { kind: 'investment', categoryName: 'Chit Funds' }).records;
    expect(record.schema).toBe('inv.generic.v1');
    expect(record.values.details).toBeUndefined();
  });

  it('returns no records for an unrelated document', () => {
    expect(extractRecords([page('Restaurant bill', 'Total 1,200')], { kind: 'investment', categoryName: 'Fixed Deposit (FD)' }).records).toEqual([]);
  });
});
