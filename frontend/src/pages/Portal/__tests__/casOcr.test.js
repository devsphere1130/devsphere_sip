import { describe, expect, it } from 'vitest';
import { casOcrPages, casScoutPages, preferOcrCas, targetedCasPages } from '../casOcr.js';

const holding = {
  name: 'Example Equity Fund', isin: 'INF846K01CH7', folio: '111/1', units: 100,
  statement_nav: 55.82, status: 'OK', source_page: 2, evidence: {},
};
const extraction = (...holdings) => ({ holdings, diagnostics: {} });

describe('CAS OCR selection', () => {
  it('samples the end of a long image-only statement and prioritizes the summary and its continuation', () => {
    const pages = Array.from({ length: 78 }, (_, index) => index + 1);
    const scout = casScoutPages(pages);
    expect(scout.length).toBeLessThanOrEqual(14);
    expect(scout).toContain(74);
    const ranked = targetedCasPages(pages.map(() => ''), pages, new Map([[74, 'Portfolio Summary']]), pages);
    expect(ranked[0]).toBe(74);
    expect(ranked.slice(0, 12)).toEqual(expect.arrayContaining([73, 75]));
  });

  it('leaves fully readable statements with complete holdings out of the OCR queue', () => {
    expect(targetedCasPages(['Portfolio Summary', 'Terms and disclosures'], [], new Map(), [])).toEqual([]);
  });

  it('targets the page with incomplete holdings and scans all pages if no holdings were found', () => {
    const pages = [1, 2, 3];
    expect([...casOcrPages(extraction(holding), pages)]).toEqual([]);
    expect([...casOcrPages(extraction({ ...holding, statement_nav: null }), pages)]).toEqual([2]);
    expect([...casOcrPages(extraction(), pages)]).toEqual(pages);
  });

  it('uses OCR when it recovers a missing NAV or a complete additional folio', () => {
    expect(preferOcrCas(extraction({ ...holding, statement_nav: null }), extraction(holding))).toBe(true);
    expect(preferOcrCas(extraction(holding), extraction(holding, { ...holding, folio: '222/1' }))).toBe(true);
  });

  it('keeps the original when OCR changes balances, loses records, or adds an invalid identifier', () => {
    expect(preferOcrCas(extraction(holding), extraction({ ...holding, units: 10 }))).toBe(false);
    expect(preferOcrCas(extraction(holding, { ...holding, folio: '222/1' }), extraction(holding))).toBe(false);
    expect(preferOcrCas(extraction(holding), extraction(holding, { ...holding, folio: '222/1', isin: 'INF846K01CH0' }))).toBe(false);
  });
});
