import { describe, expect, it } from 'vitest';
import { assessExtractionQuality, scanPageSafely } from '../extractionQuality.js';

describe('deterministic extraction quality assessment', () => {
  it('flags poor OCR, failed pages, unsupported tables and an unverified category for review', () => {
    const result = assessExtractionQuality({
      kind: 'investment', categoryName: 'Fixed Deposit (FD)',
      suggestion: { status: 'UNKNOWN', type: 'UNKNOWN' },
      records: [{ status: 'NEEDS_REVIEW', issues: [{ code: 'MISSING_FIELD' }, { code: 'CONFLICTING_VALUES' }] }],
      diagnostics: { unsupportedTables: 1, unexpectedTotals: [{ field: 'invested' }], template: null },
      ocrPages: [{ page: 2, confidence: 42 }, { page: 3, confidence: null, failed: true }],
    });
    expect(result.reviewRequired).toBe(true);
    expect(result.counts).toMatchObject({
      missingFields: 1, conflictingValues: 1, unexpectedTotals: 1, unsupportedTables: 1,
      unknownProviderLayouts: 1, unverifiedCategory: 1, poorOcrPages: 1, failedOcrPages: 1,
    });
    expect(result.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      'POOR_OCR', 'OCR_FAILURE', 'UNSUPPORTED_TABLE', 'UNEXPECTED_TOTAL', 'UNKNOWN_PROVIDER_LAYOUT', 'UNVERIFIED_CATEGORY',
    ]));
  });

  it('keeps a successful OCR page and turns an OCR exception into a reviewable page failure', async () => {
    await expect(scanPageSafely(async () => ({ text: 'Policy Number: EX-123', confidence: 88 })))
      .resolves.toEqual({ text: 'Policy Number: EX-123', confidence: 88, failed: false });
    await expect(scanPageSafely(async () => { throw new Error('local OCR failed'); }))
      .resolves.toEqual({ text: '', confidence: null, failed: true });
  });
});
