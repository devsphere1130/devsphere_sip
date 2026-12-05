import { describe, expect, it } from 'vitest';
import { EXTRACTOR_VERSION, buildExtractionMeta, extractionMethod } from '../extractionMeta.js';
import { hasReadableText, textLines } from '../textLayout.js';
import { extractInvestment, extractPolicy } from '../statementText.js';

const item = (str, x, y, width = str.length * 5) => ({ str, transform: [1, 0, 0, 1, x, y], width });

describe('text layout', () => {
  it('groups items into lines top to bottom and left to right', () => {
    const items = [item('second', 10, 680), item('Policy', 10, 700), item('Number', 50, 701)];
    expect(textLines(items)).toBe('Policy Number\nsecond');
  });

  it('separates table cells with a tab only when a cell gap is given', () => {
    const items = [item('Sum Insured', 10, 500, 50), item('5,00,000', 200, 500, 40)];
    expect(textLines(items, 12)).toBe('Sum Insured\t5,00,000');
    expect(textLines(items)).toBe('Sum Insured 5,00,000');
  });

  it('skips blank items and detects pages without readable text', () => {
    expect(textLines([item('  ', 0, 0), item('Hi', 0, 0)])).toBe('Hi');
    expect(hasReadableText('Closing Unit Balance 100.000 Example Fund')).toBe(true);
    expect(hasReadableText('— | — | 1')).toBe(false);
  });
});

describe('extraction metadata', () => {
  it('names the method from the pages read and scanned', () => {
    expect(extractionMethod(0, 0)).toBe('none');
    expect(extractionMethod(10, 0)).toBe('text');
    expect(extractionMethod(10, 3)).toBe('mixed');
    expect(extractionMethod(4, 4)).toBe('ocr');
  });

  it('sets status from rows, errors and warnings, and never claims page evidence', () => {
    const suggestion = { type: 'MF_CAS', status: 'SUGGESTED', confidence: 0.8 };
    const base = { suggestion, pagesTotal: 5, pagesRead: 5, pagesOcr: 0 };
    expect(buildExtractionMeta({ ...base, rowCount: 0 }).status).toBe('no_records');
    expect(buildExtractionMeta({ ...base, rowCount: 2, validation: { errors: [], warnings: [] } }).status).toBe('extracted');
    expect(buildExtractionMeta({ ...base, rowCount: 2, validation: { errors: [], warnings: ['w'] } }).status).toBe('extracted_with_warnings');
    const meta = buildExtractionMeta({ ...base, rowCount: 2, validation: { errors: ['e'], warnings: [] }, warnings: ['skipped'] });
    expect(meta).toMatchObject({
      status: 'extracted_with_errors', suggested_type: 'MF_CAS', method: 'text', extractor_version: EXTRACTOR_VERSION,
      record_count: 2, validation_errors: ['e'], warnings: ['skipped'], source_evidence: 'unavailable',
    });
    expect(Number.isNaN(Date.parse(meta.processed_at))).toBe(false);
    expect(meta).not.toHaveProperty('original_stored');
  });

  it('caps message lists at 50 entries', () => {
    const many = Array.from({ length: 80 }, (_, index) => `w${index}`);
    const meta = buildExtractionMeta({ pagesTotal: 1, pagesRead: 1, pagesOcr: 0, rowCount: 1, validation: { errors: many, warnings: many } });
    expect(meta.validation_errors).toHaveLength(50);
    expect(meta.warnings).toHaveLength(50);
    expect(meta.suggested_type).toBe('UNKNOWN');
  });
});

describe('policy and investment field rules (regression)', () => {
  it('reads a table-style health schedule without inventing missing values', () => {
    const text = [
      'Name of Your Plan\tExample Health Plan - Gold',
      'Policy Number\tEXH0000001',
      'Start Date:18-MAR-2026',
      'End Date:17-MAR-2027',
      'Premium Payment Frequency\tSingle',
      'Insured Name\tBase Sum Insured (in Rs)',
      'Example Person\t500000',
      'Example Health Insurance Company Limited',
      'health insurance hospitalization cashless room rent',
    ].join('\n');
    expect(extractPolicy(text)[0]).toMatchObject({
      name: 'Example Health Plan - Gold', number: 'EXH0000001', policy_type: 'Health', cover: 500000,
      frequency: 'Single', start_date: '2026-03-18', maturity_date: '2027-03-17', renewal: null,
    });
    expect(extractPolicy(text)[0].premium).toBeNull();
  });

  it('returns nothing for text with no policy number or insurer', () => {
    expect(extractPolicy('Thank you for shopping with us')).toEqual([]);
  });

  it('reads an FD advice and leaves unknown fields empty', () => {
    const text = 'Bank Name: Example Bank\nFD Number: 40000000001\nDeposit Amount: Rs. 1,00,000\nDate of Deposit: 01-Jan-2024\nMaturity Date: 01-Jan-2027';
    expect(extractInvestment(text)[0]).toEqual({
      name: '', institution: 'Example Bank', reference: '40000000001', invested: 100000, value: null,
      investment_date: '2024-01-01', maturity_date: '2027-01-01',
    });
  });
});
