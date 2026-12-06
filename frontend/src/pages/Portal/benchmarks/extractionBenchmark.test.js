import { describe, expect, it } from 'vitest';
import corpus from './corpus/source_documents.json';
import groundTruth from './corpus/ground_truth.json';
import { runExtractionBenchmark } from './extractionBenchmark.js';

describe('synthetic extraction accuracy benchmark', () => {
  const report = runExtractionBenchmark(corpus, groundTruth);

  it('covers every requested document category with separate authored ground truth', () => {
    expect(report.document_count).toBe(14);
    expect(report.ground_truth_status).toContain('not reviewed real-world');
    expect(Object.keys(report.by_category).sort()).toEqual([
      'Bonds', 'Fixed Deposit (FD)', 'Health', 'Kisan Vikas Patra (KVP)', 'Life',
      'Motor', 'Mutual Funds', 'National Savings Certificate (NSC)',
      'Public Provident Fund (PPF)', 'ULIP', 'Unknown',
    ]);
  });

  it('keeps classification, source evidence, duplicate and review outcomes measurable', () => {
    expect(report.overall).toMatchObject({
      classificationCorrect: 14,
      classificationAccuracy: 1,
      recordTruePositive: 14,
      recordFalsePositive: 1,
      recordFalseNegative: 1,
      fieldsCorrect: 59,
      fieldsIncorrect: 1,
      fieldsMissing: 0,
      fieldExactAccuracy: 59 / 60,
      expectedMissingFieldsCorrect: 6,
      expectedMissingFieldsPresent: 0,
      expectedMissingFieldsUnflagged: 0,
      monetaryAccuracy: 1,
      dateAccuracy: 1,
      sourceEvidenceAccuracy: 1,
      falseApprovals: 0,
      falseReview: 0,
      duplicateCorrect: 14,
      processingFailures: 0,
    });
    const noisyOcr = report.documents.find((document) => document.id === 'health-low-quality-ocr-transcript');
    expect(noisyOcr.review_detected).toBe(true);
    expect(noisyOcr.review_issues.map((issue) => issue.code)).toContain('POOR_OCR');
    expect(noisyOcr.identifier_mismatches).toEqual([
      { record_index: 0, field: 'number', expected: 'EH1001', observed: 'EH1O01' },
    ]);
    expect(report.overall.identifiersIncorrect).toBe(1);
    const missingLife = report.documents.find((document) => document.id === 'life-missing-fields');
    expect(missingLife.issue_messages).not.toContain('Missing insurer.');
    expect(missingLife.expected_missing_fields.filter((item) => item.flagged)).toHaveLength(4);
    const missingMotor = report.documents.find((document) => document.id === 'general-motor-rotated-digital');
    expect(missingMotor.expected_missing_fields).toEqual([{ field: 'name', absent: true, flagged: true }]);
    const conflictingFd = report.documents.find((document) => document.id === 'fd-conflicting-multipage');
    expect(conflictingFd.issue_codes).toContain('CONFLICTING_VALUES');
    expect(conflictingFd.review_detected).toBe(true);
  });
});
