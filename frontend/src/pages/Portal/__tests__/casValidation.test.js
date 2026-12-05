import { describe, expect, it } from 'vitest';
import { validateHoldings } from '../casValidation.js';
import { isIsinFormat, isValidIsin, normalizeIsin, parsePlainNumber } from '../financialValues.js';

describe('number and ISIN normalisation', () => {
  it('parses Indian and Western digit grouping the way the parser always has', () => {
    expect(parsePlainNumber('1,23,456.789')).toBe(123456.789);
    expect(parsePlainNumber('123,456.789')).toBe(123456.789);
    expect(parsePlainNumber('')).toBeNull();
    expect(parsePlainNumber('12a')).toBeNaN();
  });

  it('checks ISIN format and check digit', () => {
    expect(normalizeIsin(' inf846k01ch7 ')).toBe('INF846K01CH7');
    expect(isIsinFormat('INF846K01CH7')).toBe(true);
    expect(isValidIsin('INF846K01CH7')).toBe(true); // public scheme ISIN
    expect(isValidIsin('US0378331005')).toBe(true); // well-known check-digit example
    expect(isValidIsin('INF846K01CH8')).toBe(false); // one digit changed
    expect(isIsinFormat('INF846K01C')).toBe(false);
    expect(isValidIsin('')).toBe(false);
  });
});

describe('CAS holding validation', () => {
  const good = { name: 'Axis Focused Fund', isin: 'INF846K01CH7', code: 'B1', units: 10, statement_nav: 55.82 };

  it('accepts a complete holding with no findings', () => {
    expect(validateHoldings([good])).toEqual({ errors: [], warnings: [] });
  });

  it('reports invalid financial values as errors without removing the row', () => {
    const rows = [
      { ...good, units: Number.NaN },
      { ...good, units: 0 },
      { ...good, units: 2e9 },
      { ...good, statement_nav: -1 },
    ];
    const { errors } = validateHoldings(rows);
    expect(errors).toHaveLength(4);
    expect(errors[0]).toMatch(/not a positive number/);
    expect(errors[2]).toMatch(/exceed/);
    expect(errors[3]).toMatch(/statement NAV/);
    expect(rows).toHaveLength(4);
  });

  it('warns on missing or doubtful identifiers and missing NAV', () => {
    const { errors, warnings } = validateHoldings([
      { ...good, isin: '' },
      { ...good, isin: 'INF846K01CH8' },
      { ...good, isin: 'BADISIN' },
      { ...good, statement_nav: null },
    ]);
    expect(errors).toEqual([]);
    expect(warnings[0]).toMatch(/matched by name only/);
    expect(warnings[1]).toMatch(/check digit/);
    expect(warnings[2]).toMatch(/not in a valid format/);
    expect(warnings[3]).toMatch(/no statement NAV/);
  });

  it('turns parser diagnostics and review status into warnings', () => {
    const { warnings } = validateHoldings(
      [{ ...good, folio: '111/1', status: 'NEEDS_REVIEW', issues: ['Conflicting closing units.'] }, { ...good, folio: '', status: 'OK', issues: [] }],
      { repeatedSections: 1, repeatedSummaryRows: 2, unmatchedClosingLines: 1, dematIsins: ['INF846K01CH7'] },
    );
    expect(warnings).toEqual([
      'Row 1 (Axis Focused Fund, folio 111/1): needs review. Conflicting closing units.',
      'Row 2 (Axis Focused Fund): folio not found.',
      '1 repeated detail section(s) were counted once.',
      '2 repeated summary row(s) were counted once.',
      '1 closing balance line(s) had no scheme heading or ISIN and were skipped.',
      'Mutual fund units held in a demat account were found and not imported (INF846K01CH7). Add them manually after checking the statement.',
    ]);
  });
});
