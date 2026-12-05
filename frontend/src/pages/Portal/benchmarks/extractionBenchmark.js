import { classifyDocument } from '../documentType.js';
import { assessExtractionQuality } from '../extractionQuality.js';
import { parseCas } from '../casText.js';
import { extractRecords } from '../statementRecords.js';

const MONEY_FIELDS = new Set(['cover', 'premium', 'invested', 'value', 'statement_nav', 'cost', 'details.Face value']);
const DATE_FIELDS = new Set(['start_date', 'maturity_date', 'investment_date', 'statement_date']);
const MISSING_FIELD_ISSUES = {
  name: { code: 'MISSING_FIELD', message: 'Missing name.' },
  cover: { code: 'MISSING_FIELD', message: 'Missing cover / sum insured.' },
  premium: { code: 'MISSING_FIELD', message: 'Missing premium.' },
  frequency: { code: 'MISSING_FIELD', message: 'Missing premium frequency.' },
  policy_type: { code: 'UNVERIFIED_CATEGORY', message: 'Policy type not identified.' },
};
const normalizeId = (value) => String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
const valueAt = (record, key) => key.split('.').reduce((value, part) => value?.[part], record);
const equal = (actual, expected) => typeof expected === 'number'
  ? typeof actual === 'number' && actual === expected
  : String(actual ?? '') === String(expected ?? '');

function blankMetrics() {
  return {
    documents: 0, classificationCorrect: 0,
    recordTruePositive: 0, recordFalsePositive: 0, recordFalseNegative: 0,
    fieldsCorrect: 0, fieldsIncorrect: 0, fieldsMissing: 0,
    expectedMissingFieldsCorrect: 0, expectedMissingFieldsPresent: 0, expectedMissingFieldsUnflagged: 0,
    monetaryCorrect: 0, monetaryIncorrect: 0, monetaryMissing: 0,
    datesCorrect: 0, datesIncorrect: 0, datesMissing: 0,
    identifiersCorrect: 0, identifiersIncorrect: 0, identifiersMissing: 0,
    evidenceCorrect: 0, evidenceIncorrect: 0, evidenceMissing: 0,
    reviewCorrect: 0, falseApprovals: 0, falseReview: 0,
    duplicateCorrect: 0, falseDuplicateDetections: 0, missedDuplicateDetections: 0,
    unsupportedCorrect: 0, unsupportedMissed: 0, processingFailures: 0,
  };
}

function finish(metrics) {
  const fieldsTotal = metrics.fieldsCorrect + metrics.fieldsIncorrect + metrics.fieldsMissing;
  const idsTotal = metrics.identifiersCorrect + metrics.identifiersIncorrect + metrics.identifiersMissing;
  const evidenceTotal = metrics.evidenceCorrect + metrics.evidenceIncorrect + metrics.evidenceMissing;
  const recordPrecisionDenominator = metrics.recordTruePositive + metrics.recordFalsePositive;
  const recordRecallDenominator = metrics.recordTruePositive + metrics.recordFalseNegative;
  return {
    ...metrics,
    classificationAccuracy: metrics.documents ? metrics.classificationCorrect / metrics.documents : null,
    recordPrecision: recordPrecisionDenominator ? metrics.recordTruePositive / recordPrecisionDenominator : null,
    recordRecall: recordRecallDenominator ? metrics.recordTruePositive / recordRecallDenominator : null,
    fieldExactAccuracy: fieldsTotal ? metrics.fieldsCorrect / fieldsTotal : null,
    monetaryAccuracy: (metrics.monetaryCorrect + metrics.monetaryIncorrect + metrics.monetaryMissing)
      ? metrics.monetaryCorrect / (metrics.monetaryCorrect + metrics.monetaryIncorrect + metrics.monetaryMissing) : null,
    dateAccuracy: (metrics.datesCorrect + metrics.datesIncorrect + metrics.datesMissing)
      ? metrics.datesCorrect / (metrics.datesCorrect + metrics.datesIncorrect + metrics.datesMissing) : null,
    identifierAccuracy: idsTotal ? metrics.identifiersCorrect / idsTotal : null,
    sourceEvidenceAccuracy: evidenceTotal ? metrics.evidenceCorrect / evidenceTotal : null,
  };
}

function detect(document) {
  const text = document.pages.join('\n');
  const suggestion = classifyDocument(text);
  if (document.kind === 'holding') {
    const result = parseCas(document.pages);
    return { suggestion, records: result.holdings, diagnostics: result.diagnostics };
  }
  const result = extractRecords(document.pages, { kind: document.kind, categoryName: document.category });
  return { suggestion, records: result.records, diagnostics: result.diagnostics };
}

function analyze(document) {
  try {
    return { result: detect(document), failed: false };
  } catch {
    return { result: { suggestion: { type: 'UNKNOWN', status: 'UNKNOWN' }, records: [], diagnostics: {} }, failed: true };
  }
}

function addDocument(metrics, document, expected, analysis) {
  metrics.documents += 1;
  const { result: actual, failed } = analysis;
  metrics.processingFailures += failed;
  metrics.classificationCorrect += actual.suggestion.type === expected.document_type;

  const idField = expected.identifier_field;
  const expectedIds = expected.records.map((record) => normalizeId(record.identifier)).filter(Boolean);
  const observedIds = actual.records.map((record) => normalizeId(idField && valueAt(record.values ?? record, idField))).filter(Boolean);
  const expectedSet = new Set(expectedIds);
  const observedSet = new Set(observedIds);
  metrics.recordTruePositive += [...observedSet].filter((id) => expectedSet.has(id)).length;
  metrics.recordFalsePositive += [...observedSet].filter((id) => !expectedSet.has(id)).length;
  metrics.recordFalseNegative += [...expectedSet].filter((id) => !observedSet.has(id)).length;

  const identifierMismatches = [];
  expected.records.forEach((expectedRecord, index) => {
    const record = actual.records[index];
    const values = record?.values ?? record ?? {};
    const actualId = idField ? valueAt(values, idField) : null;
    if (!record || actualId == null) metrics.identifiersMissing += 1;
    else if (equal(actualId, expectedRecord.identifier)) metrics.identifiersCorrect += 1;
    else metrics.identifiersIncorrect += 1;
    if (actualId != null && !equal(actualId, expectedRecord.identifier)) {
      identifierMismatches.push({ record_index: index, field: idField, expected: expectedRecord.identifier, observed: actualId });
    }
    for (const [field, expectedValue] of Object.entries(expectedRecord.fields)) {
      const actualValue = valueAt(values, field);
      const missing = actualValue == null || actualValue === '';
      const correct = !missing && equal(actualValue, expectedValue);
      metrics[correct ? 'fieldsCorrect' : missing ? 'fieldsMissing' : 'fieldsIncorrect'] += 1;
      if (MONEY_FIELDS.has(field)) metrics[correct ? 'monetaryCorrect' : missing ? 'monetaryMissing' : 'monetaryIncorrect'] += 1;
      if (DATE_FIELDS.has(field)) metrics[correct ? 'datesCorrect' : missing ? 'datesMissing' : 'datesIncorrect'] += 1;
    }
    const sourcePages = record?.source_pages ?? (record?.source_page ? [record.source_page] : []);
    if (expectedRecord.source_pages.join(',') !== sourcePages.join(',')) metrics.evidenceIncorrect += 1;
    for (const field of expected.evidence_fields) {
      const evidence = record?.evidence?.[field];
      if (!evidence) metrics.evidenceMissing += 1;
      else if (evidence.page == null || !sourcePages.includes(evidence.page)) metrics.evidenceIncorrect += 1;
      else metrics.evidenceCorrect += 1;
    }
  });

  const missingFieldResults = [];
  for (const field of expected.missing_fields ?? []) {
    const record = actual.records[0];
    const values = record?.values ?? record ?? {};
    const present = valueAt(values, field) != null && valueAt(values, field) !== '';
    const requiredIssue = MISSING_FIELD_ISSUES[field];
    const flagged = Boolean(record && requiredIssue && (record.issues ?? []).some((issue) =>
      issue.code === requiredIssue.code && issue.message === requiredIssue.message));
    if (present) metrics.expectedMissingFieldsPresent += 1;
    else if (flagged) metrics.expectedMissingFieldsCorrect += 1;
    else metrics.expectedMissingFieldsUnflagged += 1;
    missingFieldResults.push({ field, absent: !present, flagged });
  }

  const ocrPages = document.ocr_confidence == null ? [] : [{ page: 1, confidence: document.ocr_confidence }];
  const quality = assessExtractionQuality({
    records: actual.records, diagnostics: actual.diagnostics, ocrPages,
    suggestion: actual.suggestion, kind: document.kind, categoryName: document.category,
  });
  const needsReview = quality.reviewRequired || (!actual.records.length && actual.suggestion.status === 'UNKNOWN');
  metrics.reviewCorrect += needsReview === expected.expected_review;
  metrics.falseApprovals += expected.expected_review && !needsReview;
  metrics.falseReview += !expected.expected_review && needsReview;

  const duplicateDetected = actual.records.some((record) => (record.issues ?? []).some((issue) => issue.code === 'DUPLICATE_RECORD'))
    || Boolean(actual.diagnostics.repeatedSections || actual.diagnostics.repeatedSummaryRows);
  const expectedDuplicate = Boolean(expected.duplicate_detected);
  metrics.duplicateCorrect += duplicateDetected === expectedDuplicate;
  metrics.falseDuplicateDetections += duplicateDetected && !expectedDuplicate;
  metrics.missedDuplicateDetections += expectedDuplicate && !duplicateDetected;

  const unsupported = !actual.records.length && actual.suggestion.status === 'UNKNOWN';
  metrics.unsupportedCorrect += Boolean(expected.unsupported) === unsupported;
  metrics.unsupportedMissed += Boolean(expected.unsupported) && !unsupported;
  return { needsReview, duplicateDetected, qualityIssues: quality.issues, missingFieldResults, identifierMismatches };
}

export function runExtractionBenchmark(sourceCorpus, groundTruth) {
  if (!sourceCorpus || sourceCorpus.provenance !== 'synthetic-only; every provider, person, identifier and financial value is invented') {
    throw new Error('Benchmark corpus provenance must be explicitly synthetic.');
  }
  const expectedById = new Map(groundTruth.documents.map((document) => [document.id, document]));
  const overall = blankMetrics();
  const byCategory = {};
  const byProvider = {};
  const documents = [];
  for (const document of sourceCorpus.documents) {
    const expected = expectedById.get(document.id);
    if (!expected) throw new Error(`Ground truth is missing for ${document.id}.`);
    const category = byCategory[expected.category] ??= blankMetrics();
    const provider = byProvider[document.provider] ??= blankMetrics();
    const analysis = analyze(document);
    const observations = addDocument(overall, document, expected, analysis);
    addDocument(category, document, expected, analysis);
    addDocument(provider, document, expected, analysis);
    documents.push({
      id: document.id, category: expected.category, provider: document.provider,
      source_mode: document.source_mode,
      expected_type: expected.document_type,
      classification_correct: analysis.result.suggestion.type === expected.document_type,
      observed_type: analysis.result.suggestion.type,
      classification_status: analysis.result.suggestion.status,
      expected_records: expected.records.length,
      observed_records: analysis.result.records.length,
      observed_status: analysis.result.records.map((record) => record.status),
      expected_review: expected.expected_review,
      review_detected: observations.needsReview,
      review_issues: observations.qualityIssues.map((issue) => ({ code: issue.code, review: issue.review, message: issue.message })),
      issue_codes: analysis.result.records.flatMap((record) => (record.issues ?? []).map((issue) => issue.code).filter(Boolean)),
      issue_messages: analysis.result.records.flatMap((record) => (record.issues ?? []).map((issue) => issue.message).filter(Boolean)),
      expected_missing_fields: observations.missingFieldResults,
      identifier_mismatches: observations.identifierMismatches,
      unsupported: Boolean(expected.unsupported),
    });
  }
  return {
    corpus_provenance: sourceCorpus.provenance,
    ground_truth_status: groundTruth.review_status,
    document_count: documents.length,
    overall: finish(overall),
    by_category: Object.fromEntries(Object.entries(byCategory).map(([key, value]) => [key, finish(value)])),
    by_provider: Object.fromEntries(Object.entries(byProvider).map(([key, value]) => [key, finish(value)])),
    documents,
  };
}
