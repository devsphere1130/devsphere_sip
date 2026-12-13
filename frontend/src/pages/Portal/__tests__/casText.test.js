// Synthetic CAS fixtures. Investor names, PAN placeholders and folio numbers are invented. INF846K01CH7 is a public
// scheme ISIN; the other ISIN-shaped codes are illustrative and only need to be distinct for these parser tests.
import { describe, expect, it } from 'vitest';
import { CAS_SCHEMA_VERSION, aggregateHoldings, parseCas, transactionType } from '../casText.js';
import { parseDate } from '../statementText.js';

const AXIS_DG = 'INF846K01DP8'; // illustrative Direct Growth code
const AXIS_RG = 'INF846K01CH7'; // public ISIN: Axis Focused Fund - Regular Growth
const HDFC_IDCW = 'INF179K01608'; // illustrative IDCW option code
const HDFC_GROWTH = 'INF179K01590'; // illustrative Growth option code

const scheme = ({ code = 'B123', name, isin, folio = '91234567/12', closing, nav, transactions = [] }) => [
  'Axis Mutual Fund',
  `${code} - ${name}`,
  `ISIN : ${isin}${folio ? `   Folio No : ${folio}` : ''}   Registrar : CAMS`,
  'Date Transaction Amount Units NAV Unit Balance',
  'Opening Unit Balance: 0.000',
  ...transactions,
  `Closing Unit Balance: ${closing}${nav ? `   Closing NAV: ${nav}` : ''}`,
].join('\n');

const header = [
  'Consolidated Account Statement',
  'Example Investor   PAN: ABCDE1234F   Email: investor@example.com',
  'Statement for the period from 01-Jun-2026 to 30-Jun-2026',
].join('\n');

const statement = (...sections) => [header, ...sections].join('\n');

const summaryTable = (...rows) => [
  'Portfolio Summary',
  'Scheme Name ISIN Folio No Closing Bal Units NAV Valuation Cost',
  ...rows,
  'Grand Total',
].join('\n');

describe('CAS holdings parser (cas-holdings-v2)', () => {
  it('reads a single scheme with folio, AMC, plan, option, units, NAV and statement date', () => {
    const result = parseCas(statement(scheme({ name: 'Axis Focused Fund - Direct Plan - Growth', isin: AXIS_DG, closing: '1,234.567', nav: '58.86',
      transactions: ['05-Jun-2026 Purchase 5,000.00 85.000 58.82 1,234.567'] })));
    expect(result.version).toBe(CAS_SCHEMA_VERSION);
    expect(result.holdings).toHaveLength(1);
    expect(result.holdings[0]).toMatchObject({
      name: 'Axis Focused Fund - Direct Plan - Growth', isin: AXIS_DG, code: 'B123', amc: 'Axis Mutual Fund', folio: '91234567/12',
      plan: 'Direct', option: 'Growth', units: 1234.567, statement_nav: 58.86, statement_date: '2026-06-30',
      source: 'detail', source_page: 1, status: 'OK', issues: [],
    });
    expect(result.statement).toMatchObject({ statement_date: '2026-06-30', period_from: '2026-06-01' });
  });

  it('keeps only a masked PAN as investor identity', () => {
    const { investor } = parseCas(statement(scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing: '1.000' }))).statement;
    expect(investor.pan_masked).toBe('XXXXXX234F');
    expect(JSON.stringify(investor)).not.toContain('ABCDE1234F');
  });

  it('reads several schemes from one statement', () => {
    const { holdings } = parseCas(statement(
      scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing: '100.000', nav: '55.82' }),
      scheme({ code: 'H45', name: 'HDFC Balanced Advantage Fund - Growth', isin: HDFC_GROWTH, folio: '5550001/01', closing: '250.500', nav: '410.12' }),
    ));
    expect(holdings.map((row) => [row.isin, row.folio, row.units])).toEqual([[AXIS_RG, '91234567/12', 100], [HDFC_GROWTH, '5550001/01', 250.5]]);
  });

  it('keeps two genuine folios of one scheme as separate holdings, aggregated only in the scheme view', () => {
    const { holdings } = parseCas(statement(
      scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, folio: '111/1', closing: '100.000', nav: '55.82' }),
      scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, folio: '222/2', closing: '50.250', nav: '55.82' }),
    ));
    expect(holdings.map((row) => [row.folio, row.units, row.status])).toEqual([['111/1', 100, 'OK'], ['222/2', 50.25, 'OK']]);
    expect(aggregateHoldings(holdings)).toEqual([
      { isin: AXIS_RG, name: 'Axis Focused Fund - Regular Plan - Growth', folios: ['111/1', '222/2'], units: 150.25, statement_nav: 55.82, needs_review: false },
    ]);
  });

  it('counts a detail section printed twice (same folio and units) only once', () => {
    const section = scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing: '85.000', nav: '55.82' });
    const { holdings, diagnostics } = parseCas(statement(section, section));
    expect(holdings).toHaveLength(1);
    expect(holdings[0]).toMatchObject({ units: 85, status: 'OK' });
    expect(holdings[0].issues[0]).toMatch(/counted once/);
    expect(diagnostics.repeatedSections).toBe(1);
  });

  it('marks conflicting closing balances for the same folio as NEEDS_REVIEW instead of adding them', () => {
    const { holdings } = parseCas(statement(
      scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, folio: '111/1', closing: '100.000' }),
      scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, folio: '111/1', closing: '90.000' }),
    ));
    expect(holdings).toHaveLength(1);
    expect(holdings[0]).toMatchObject({ units: 100, status: 'NEEDS_REVIEW' });
    expect(holdings[0].issues[0]).toMatch(/Conflicting closing units.*100, 90/);
  });

  it('flags a scheme repeated without any folio as NEEDS_REVIEW, and accepts a single one with a warning', () => {
    const section = scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, folio: '', closing: '75.000' });
    const single = parseCas(statement(section)).holdings;
    expect(single[0]).toMatchObject({ folio: '', status: 'OK', units: 75 });
    expect(single[0].issues).toContain('Folio not found in the statement.');
    const repeated = parseCas(statement(section, section)).holdings;
    expect(repeated).toHaveLength(1);
    expect(repeated[0].status).toBe('NEEDS_REVIEW');
  });

  it('takes the folio from the summary table when the detail section does not print it (CDSL layout)', () => {
    const text = [
      header,
      scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, folio: '', closing: '100.000' }),
      summaryTable(`Axis Focused Fund ${AXIS_RG} 777888/0 100.000 55.82 5,582.00 5,000.00`),
    ].join('\n');
    const [holding] = parseCas(text).holdings;
    expect(holding).toMatchObject({ folio: '777888/0', statement_nav: 55.82, cost: 5000, status: 'OK' });
    expect(holding.evidence.folio).toMatchObject({ source: 'summary', page: 1 });
  });

  it('does not double-count a fund named in both the summary and the detail section', () => {
    const text = [
      header,
      scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, folio: '111/1', closing: '100.000', nav: '55.82' }),
      summaryTable(`Axis Focused Fund ${AXIS_RG} 111/1 100.000 55.82 5,582.00 5,000.00`),
    ].join('\n');
    expect(parseCas(text).holdings).toHaveLength(1);
  });

  it('counts a summary table printed twice only once', () => {
    const table = summaryTable(`Axis Focused Fund ${AXIS_RG} 111/1 100.000 55.82 5,582.00 5,000.00`);
    // A real statement repeats the table on another page.
    const { holdings, diagnostics } = parseCas([`${header}\n${table}`, table]);
    expect(holdings).toHaveLength(1);
    expect(diagnostics.repeatedSummaryRows).toBe(1);
  });

  it('adds a folio that appears only in the summary (no transactions this period), with its name from the folio directory', () => {
    const text = [
      header,
      'AMC Name : Axis Mutual Fund',
      'Scheme Name : Axis Focused Fund - Regular Growth',
      `ISIN : ${AXIS_RG}`,
      summaryTable(`Axis Focused ${AXIS_RG} 333/3 40.000 55.82 2,232.80 2,000.00`),
    ].join('\n');
    const [holding] = parseCas(text).holdings;
    expect(holding).toMatchObject({
      name: 'Axis Focused Fund - Regular Growth', amc: 'Axis Mutual Fund', folio: '333/3', units: 40, source: 'summary', status: 'OK',
      plan: 'Regular', option: 'Growth',
    });
    expect(holding.issues[0]).toMatch(/No transactions this period/);
  });

  it('records the source page of each holding across a multi-page statement', () => {
    const pages = [
      header,
      scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, folio: '111/1', closing: '10.000' }),
      scheme({ code: 'H45', name: 'HDFC Balanced Advantage Fund - IDCW', isin: HDFC_IDCW, folio: '222/2', closing: '20.000' }),
    ];
    const { holdings } = parseCas(pages);
    expect(holdings.map((row) => [row.isin, row.source_page])).toEqual([[AXIS_RG, 2], [HDFC_IDCW, 3]]);
    expect(holdings[1]).toMatchObject({ option: 'IDCW', plan: '' });
    expect(holdings[0].evidence.units).toEqual({ value: 10, page: 2, text: 'Closing Unit Balance: 10.000', source: 'detail' });
    expect(holdings[0].evidence.statement_date).toMatchObject({ value: '2026-06-30', page: 1 });
  });

  it('extracts the statement date from "as on" when no period is printed', () => {
    const text = `Consolidated Account Statement\nHOLDING STATEMENT AS ON 31-07-2026\n${scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing: '1.000' })}`;
    expect(parseCas(text).statement.statement_date).toBe('2026-07-31');
  });

  it('leaves the statement date empty when the printed date is invalid', () => {
    const text = `Statement for the period from 01-Jun-2026 to 31-02-2026\n${scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing: '1.000' })}`;
    expect(parseCas(text).statement.statement_date).toBeNull();
    expect(parseDate('04/05/2026')).toBe('2026-05-04');
  });

  it('keeps Direct and Regular plans, and Growth and IDCW options, apart', () => {
    const { holdings } = parseCas(statement(
      scheme({ name: 'Axis Focused Fund - Direct Plan - Growth', isin: AXIS_DG, closing: '10.000' }),
      scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing: '20.000' }),
      scheme({ code: 'H45', name: 'HDFC Balanced Advantage Fund - IDCW', isin: HDFC_IDCW, closing: '30.000' }),
      scheme({ code: 'H46', name: 'HDFC Balanced Advantage Fund - Growth', isin: HDFC_GROWTH, closing: '40.000' }),
    ));
    expect(holdings.map((row) => [row.isin, row.plan, row.option])).toEqual([
      [AXIS_DG, 'Direct', 'Growth'], [AXIS_RG, 'Regular', 'Growth'], [HDFC_IDCW, '', 'IDCW'], [HDFC_GROWTH, '', 'Growth'],
    ]);
  });

  it('parses Indian digit grouping', () => {
    const [holding] = parseCas(statement(scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing: '1,23,456.789', nav: '1,234.5678' }))).holdings;
    expect(holding).toMatchObject({ units: 123456.789, statement_nav: 1234.5678 });
  });

  it('never uses transaction units or a purchase NAV, and never infers missing closing units', () => {
    const noClosing = statement([
      'B123 - Axis Focused Fund - Regular Plan - Growth',
      `ISIN : ${AXIS_RG}   Folio No : 111/1`,
      'Opening Unit Balance: 10.000',
      '05-Jun-2026 Purchase 5,000.00 85.000 58.82 95.000',
    ].join('\n'));
    expect(parseCas(noClosing).holdings).toEqual([]);
    const withClosing = statement(scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing: '85.000',
      transactions: ['05-Jun-2026 Purchase 5,000.00 85.000 58.82 85.000', '05-Jun-2026 Purchase 5,000.00 85.000 58.82 85.000'] }));
    expect(parseCas(withClosing).holdings[0]).toMatchObject({ units: 85, statement_nav: null });
  });

  it('reads an uncoded scheme heading and inline closing fields separately from a dated closing transaction', () => {
    const lines = [
      'Consolidated Account Statement',
      'Statement Period: 01-04-2025 to 30-06-2026 | Statement Date: 01-07-2026',
      'Example Mutual Fund',
      'Example Flexi Cap Fund - Direct Plan - Growth',
      `Folio No: 111 / 01 ISIN: ${AXIS_DG} Registrar: CAMS`,
      '01-06-2026 SIP Purchase 5,000.00 3.512 1,423.69 3.512',
      '30-06-2026 Closing Balance 1,965.80 75.578',
    ];
    expect(parseCas([lines.join('\n')]).holdings).toEqual([]);
    lines.push('Closing Unit Balance: 75.578 NAV: Rs. 1,965.80 Market Value: Rs. 1,48,562.35');
    const { holdings } = parseCas([lines.join('\n')]);
    expect(holdings).toHaveLength(1);
    expect(holdings[0]).toMatchObject({
      name: 'Example Flexi Cap Fund - Direct Plan - Growth',
      amc: 'Example Mutual Fund', folio: '111/01', isin: AXIS_DG,
      units: 75.578, statement_nav: 1965.8, statement_date: '2026-07-01', status: 'OK',
      evidence: { market_value: { page: 1, value: 148562.35 } },
    });
  });

  it('ignores zero, negative and malformed closing balances', () => {
    const sections = ['0.000', '-5.000', 'N/A'].map((closing) => scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing }));
    expect(parseCas(statement(...sections)).holdings).toEqual([]);
  });

  it('skips and counts a closing balance with no scheme heading or ISIN', () => {
    const { holdings, diagnostics } = parseCas(statement('Closing Unit Balance: 99.000'));
    expect(holdings).toEqual([]);
    expect(diagnostics).toMatchObject({ closingLines: 1, unmatchedClosingLines: 1 });
  });

  it('reports mutual fund units held in demat form without importing them', () => {
    const text = statement('Demat holdings', `${AXIS_RG} 269.394 -- -- -- 269.394 178.7590 48,156.60`);
    const result = parseCas(text);
    expect(result.holdings).toEqual([]);
    expect(result.diagnostics.dematIsins).toEqual([AXIS_RG]);
  });

  it('returns nothing for an unsupported document such as a bank statement', () => {
    expect(parseCas('Example Bank\nAccount Statement\n01-06-2026 UPI 500.00 0.00 10,000.00').holdings).toEqual([]);
  });

  it('keeps raw candidates separate from normalized holdings', () => {
    const section = scheme({ name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing: '85.000' });
    const result = parseCas(statement(section, section));
    expect(result.raw.sections).toHaveLength(2);
    expect(result.holdings).toHaveLength(1);
    expect(result.raw.sections[0]).toMatchObject({ isin: AXIS_RG, units: 85, closing_text: 'Closing Unit Balance: 85.000' });
  });
});

describe('CAS transaction lines', () => {
  const fund = (transactions, closing) => parseCas(statement(scheme({
    name: 'Axis Focused Fund - Regular Plan - Growth', isin: AXIS_RG, closing, nav: '100.00', transactions,
  }))).holdings[0];

  it('keeps SIP, lumpsum and redemption lines that agree with the running unit balance', () => {
    const holding = fund([
      '05-Jun-2026 SIP Purchase - Instalment 1 10,000.00 100.000 100.00 100.000',
      '*** Stamp Duty *** 0.50',
      '10-Jun-2026 Purchase 5,000.00 50.000 100.00 150.000',
      '20-Jun-2026 Redemption (2,000.00) (20.000) 100.00 130.000',
    ], '130.000');
    expect(holding.units).toBe(130);
    expect(holding.transactions).toEqual([
      { date: '2026-06-05', type: 'sip', amount: 10000, units: 100, nav: 100, description: 'SIP Purchase - Instalment 1', page: 1 },
      { date: '2026-06-10', type: 'purchase', amount: 5000, units: 50, nav: 100, description: 'Purchase', page: 1 },
      { date: '2026-06-20', type: 'redemption', amount: 2000, units: 20, nav: 100, description: 'Redemption', page: 1 },
    ]);
  });

  it('skips lines whose balance, amount or sign does not check out', () => {
    const holding = fund([
      '05-Jun-2026 SIP Purchase 10,000.00 100.000 100.00 999.000',
      '06-Jun-2026 Purchase 9,000.00 100.000 100.00 1,099.000',
      '07-Jun-2026 Purchase (1,000.00) (10.000) 100.00 1,089.000',
      '08-Jun-2026 Additional Purchase 1,000.00 10.000 100.00 1,099.000',
      '09-Jun-2026 Bonus Allotment 1,000.00 10.000 100.00 1,109.000',
    ], '1,109.000');
    expect(holding.transactions.map((row) => row.type)).toEqual(['purchase']);
    expect(holding.transactions[0].date).toBe('2026-06-08');
  });

  it('classifies descriptions without guessing', () => {
    expect(transactionType('Systematic Withdrawal Plan')).toBe('redemption');
    expect(transactionType('Switch Out - To Liquid Fund')).toBeNull();
    expect(transactionType('Switch In - Purchase')).toBeNull();
    expect(transactionType('STP In')).toBeNull();
    expect(transactionType('Dividend Reinvestment')).toBeNull();
    expect(transactionType('Systematic Investment Purchase')).toBe('sip');
    expect(transactionType('*** Stamp Duty ***')).toBeNull();
    expect(transactionType('Bonus Allotment')).toBeNull();
    expect(transactionType('Change of address')).toBeNull();
  });
});
