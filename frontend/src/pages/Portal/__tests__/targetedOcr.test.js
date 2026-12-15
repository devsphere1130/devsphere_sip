import { describe, expect, it } from 'vitest';
import {
  crossCheckRecords, groupTargetPages, selectTargetPages, targetFieldDefinitions, unresolvedRecordFields,
} from '../targetedOcr.js';

describe('field-based targeted OCR', () => {
  it('reads mutual-fund targets from the configured form and selects only the three relevant pages', () => {
    const fields = targetFieldDefinitions('holding', 'Mutual Funds', { type: 'MF_CAS' });
    expect(fields.filter((field) => field.required).map((field) => field.key))
      .toEqual(expect.arrayContaining(['name', 'folio', 'isin', 'units']));
    const pages = Array.from({ length: 78 }, (_, index) => `General statement information page ${index + 1}`);
    pages[2] = 'Portfolio Summary Scheme Name ISIN Folio Closing Unit Balance Statement NAV Market Value';
    pages[40] = 'Scheme Name: Alpha Fund ISIN: INF000000001 Folio No: 100/1 Closing Unit Balance: 12.5 Statement NAV: 50';
    pages[73] = 'Scheme Name: Beta Fund ISIN: INF000000002 Folio No: 200/1 Closing Units: 8 Valuation NAV: 75';
    const result = selectTargetPages(pages, fields, { kind: 'holding', categoryName: 'Mutual Funds', maxPages: 8 });
    expect(result.pages).toEqual([3, 41, 74]);
    expect(result.pages).toHaveLength(3);
  });

  it('uses a small grouped set of insurance schedule pages instead of policy-booklet boilerplate', () => {
    const fields = targetFieldDefinitions('policy', '', { type: 'HEALTH' });
    const pages = Array.from({ length: 78 }, () => 'Health insurance terms and conditions.');
    pages[0] = 'Name of Your Plan: Secure Health Policy Number: H-100 Sum Insured: 500000 Start Date: 01-01-2026 End Date: 31-12-2026';
    pages[1] = 'Policy Number: H-100 Insurer Name: Example Health Insurance Policy Type: Individual Premium Payment Frequency: Yearly';
    pages[2] = 'Policy Number: H-100 Total Premium Payable: 12000';
    const result = selectTargetPages(pages, fields, { kind: 'policy', maxPages: 8 });
    expect(result.pages).toEqual([1, 2, 3]);
    expect(result.unresolvedFields).toEqual([]);
    expect(result.groups).toEqual([{ start: 1, end: 3, pages: [1, 2, 3] }]);
  });

  it('groups non-contiguous selected pages for progress reporting', () => {
    expect(groupTargetPages([8, 2, 3, 9, 20])).toEqual([
      { start: 2, end: 3, pages: [2, 3] },
      { start: 8, end: 9, pages: [8, 9] },
      { start: 20, end: 20, pages: [20] },
    ]);
  });

  it('cross-checks OCR fields against embedded values and marks conflicts for review', () => {
    const ocr = [{
      id: 'H-100', values: { number: 'H-100', premium: 12000 }, status: 'OK', issues: [],
      evidence: { premium: { value: 12000, page: 3, text: 'Premium: 12000' } },
    }];
    const embedded = [{
      id: 'H-100', values: { number: 'H-100', premium: 10000 },
      evidence: { premium: { value: 10000, page: 3, text: 'Premium: 10000' } },
    }];
    const checked = crossCheckRecords(ocr, embedded, new Map([[3, { confidence: 88 }]]), new Set([3]));
    expect(checked[0].status).toBe('NEEDS_REVIEW');
    expect(checked[0].evidence.premium).toMatchObject({
      acquisition: 'ocr', ocr_confidence: 88, embedded_check: 'conflict', embedded_value: 10000,
    });
    expect(checked[0].issues[0].code).toBe('OCR_TEXT_CONFLICT');
  });

  it('reports missing and low-confidence required fields', () => {
    const fields = [
      { key: 'number', label: 'Policy Number', required: true },
      { key: 'premium', label: 'Premium', required: true },
    ];
    const unresolved = unresolvedRecordFields([{
      number: 'H-100', premium: '', evidence: { number: { page: 1, ocr_confidence: 42 } },
    }], fields);
    expect(unresolved).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'number', reason: 'low_confidence' }),
      expect.objectContaining({ key: 'premium', reason: 'missing' }),
    ]));
  });
});

