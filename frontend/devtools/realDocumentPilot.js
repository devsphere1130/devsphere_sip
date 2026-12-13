import { extractPortalPdf } from '../src/pages/Portal/pdf.js';

const REQUIRED_CATEGORIES = new Set([
  'Mutual Funds', 'Life', 'Health', 'Motor', 'ULIP', 'Fixed Deposit (FD)',
  'Public Provident Fund (PPF)', 'Kisan Vikas Patra (KVP)',
  'National Savings Certificate (NSC)', 'Bonds',
]);
const MONEY_FIELDS = new Set(['cover', 'premium', 'invested', 'value', 'statement_nav', 'cost', 'details.Face value']);
const DATE_FIELDS = new Set(['start_date', 'maturity_date', 'investment_date', 'statement_date']);
const MISSING_FIELD_ISSUES = {
  name: { code: 'MISSING_FIELD', message: 'Missing name.' },
  cover: { code: 'MISSING_FIELD', message: 'Missing cover / sum insured.' },
  premium: { code: 'MISSING_FIELD', message: 'Missing premium.' },
  frequency: { code: 'MISSING_FIELD', message: 'Missing premium frequency.' },
  policy_type: { code: 'UNVERIFIED_CATEGORY', message: 'Policy type not identified.' },
};

const byId = (id) => document.getElementById(id);
const normalizeId = (value) => String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
const valueAt = (record, key) => key.split('.').reduce((value, part) => value?.[part], record);
const same = (actual, expected) => typeof expected === 'number'
  ? typeof actual === 'number' && actual === expected
  : String(actual ?? '') === String(expected ?? '');
const sha256 = async (file) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))]
  .map((value) => value.toString(16).padStart(2, '0')).join('');

async function readJson(inputId) {
  const file = byId(inputId).files[0];
  if (!file) throw new Error(`Select ${inputId === 'manifest' ? 'a manifest' : 'ground truth'} JSON file.`);
  return JSON.parse(await file.text());
}

function normalizedRecords(result) {
  const candidates = result.candidate?.normalized ?? result.rows ?? [];
  return candidates.map((record) => ({
    ...record,
    values: record.values ?? record,
    source_pages: record.source_pages ?? (record.source_page ? [record.source_page] : []),
    issues: Array.isArray(record.issues) ? record.issues : [],
  }));
}

function scoreDocument(manifestEntry, truth, result) {
  const records = normalizedRecords(result);
  const idField = truth.identifier_field;
  const expectedIds = truth.records.map((record) => normalizeId(record.identifier)).filter(Boolean);
  const actualIds = records.map((record) => normalizeId(idField && valueAt(record.values, idField))).filter(Boolean);
  const expectedSet = new Set(expectedIds);
  const actualSet = new Set(actualIds);
  const recordTP = [...actualSet].filter((id) => expectedSet.has(id)).length;
  const recordFP = [...actualSet].filter((id) => !expectedSet.has(id)).length;
  const recordFN = [...expectedSet].filter((id) => !actualSet.has(id)).length;
  const fieldCounts = { correct: 0, incorrect: 0, missing: 0 };
  const identifierMismatches = [];
  const fieldMismatches = [];
  const evidence = { correct: 0, incorrect: 0, missing: 0 };
  const identifierCounts = { correct: 0, incorrect: 0, missing: 0 };
  const money = { correct: 0, incorrect: 0, missing: 0 };
  const dates = { correct: 0, incorrect: 0, missing: 0 };

  truth.records.forEach((expectedRecord, index) => {
    const record = records[index];
    const values = record?.values ?? {};
    const actualId = idField ? valueAt(values, idField) : null;
    if (actualId == null || actualId === '') identifierCounts.missing += 1;
    else if (same(actualId, expectedRecord.identifier)) identifierCounts.correct += 1;
    else {
      identifierCounts.incorrect += 1;
      identifierMismatches.push({ record_index: index, field: idField });
    }
    const mismatchedFields = [];
    for (const [field, expectedValue] of Object.entries(expectedRecord.fields ?? {})) {
      const actualValue = valueAt(values, field);
      const missing = actualValue == null || actualValue === '';
      const correct = !missing && same(actualValue, expectedValue);
      fieldCounts[correct ? 'correct' : missing ? 'missing' : 'incorrect'] += 1;
      if (!correct) mismatchedFields.push(field);
      if (MONEY_FIELDS.has(field)) money[correct ? 'correct' : missing ? 'missing' : 'incorrect'] += 1;
      if (DATE_FIELDS.has(field)) dates[correct ? 'correct' : missing ? 'missing' : 'incorrect'] += 1;
    }
    if (mismatchedFields.length) fieldMismatches.push({ record_index: index, fields: mismatchedFields });
    const pages = record?.source_pages ?? [];
    if ((expectedRecord.source_pages ?? []).join(',') !== pages.join(',')) evidence.incorrect += 1;
    for (const field of expectedRecord.evidence_fields ?? []) {
      const sourcePage = record?.evidence?.[field]?.page;
      if (!record?.evidence?.[field]) evidence.missing += 1;
      else if (sourcePage == null || !pages.includes(sourcePage)) evidence.incorrect += 1;
      else evidence.correct += 1;
    }
  });

  const missingFields = (truth.missing_fields ?? []).map((field) => {
    const record = records[0];
    const value = record && valueAt(record.values, field);
    const absent = value == null || value === '';
    const requiredIssue = MISSING_FIELD_ISSUES[field];
    const flagged = Boolean(record && requiredIssue && record.issues.some((issue) =>
      issue.code === requiredIssue.code && issue.message === requiredIssue.message));
    return { field, absent, flagged };
  });
  const observedReview = records.some((record) => record.status === 'NEEDS_REVIEW')
    || Boolean(result.candidate?.quality?.reviewRequired)
    || Boolean(result.validation?.errors?.length)
    || (!records.length && result.suggestion?.status === 'UNKNOWN');
  const observedDuplicate = records.some((record) => record.issues.some((issue) => issue.code === 'DUPLICATE_RECORD'))
    || Boolean(result.candidate?.diagnostics?.repeatedSections || result.candidate?.diagnostics?.repeatedSummaryRows);
  const observedUnsupported = !records.length && result.suggestion?.status === 'UNKNOWN';

  return {
    id: manifestEntry.id,
    provider_alias: manifestEntry.provider_alias,
    category: manifestEntry.category,
    source_mode: manifestEntry.source_mode,
    sha256_verified: true,
    pages_total: result.pages,
    pages_read: result.limit,
    pages_ocr: result.scannedPages,
    classification: { expected: truth.document_type, observed: result.suggestion?.type ?? 'UNKNOWN', correct: result.suggestion?.type === truth.document_type },
    records: { expected: truth.records.length, observed: records.length, true_positive: recordTP, false_positive: recordFP, false_negative: recordFN },
    fields: { ...fieldCounts, exact_accuracy: fieldCounts.correct + fieldCounts.incorrect + fieldCounts.missing ? fieldCounts.correct / (fieldCounts.correct + fieldCounts.incorrect + fieldCounts.missing) : null, mismatches: fieldMismatches },
    identifiers: { ...identifierCounts, mismatches: identifierMismatches },
    monetary_values: money,
    dates,
    source_evidence: evidence,
    expected_missing_fields: missingFields,
    review: { expected: truth.expected_review, observed: observedReview, correct: truth.expected_review === observedReview,
      false_approval: truth.expected_review && !observedReview, false_review: !truth.expected_review && observedReview },
    duplicate: { expected: Boolean(truth.duplicate_detected), observed: observedDuplicate },
    unsupported: { expected: Boolean(truth.unsupported), observed: observedUnsupported },
    issue_codes: [...new Set(records.flatMap((record) => record.issues.map((issue) => issue.code).filter(Boolean)))],
  };
}

function validateInputs(manifest, truth, selectedFiles) {
  if (manifest.provenance !== 'authorized-anonymized-real-document-pilot' || !manifest.consent_reference || manifest.consent_reference.startsWith('REPLACE_')) {
    throw new Error('Manifest must record authorized, anonymized document provenance and an internal approval reference.');
  }
  if (truth.review_status !== 'human-reviewed' || !truth.anonymization_confirmed || !truth.reviewer_alias || truth.reviewer_alias.startsWith('REPLACE_') || !/^\d{4}-\d{2}-\d{2}$/.test(truth.reviewed_on)) {
    throw new Error('Ground truth must be anonymization-confirmed and human-reviewed with reviewer alias and date.');
  }
  if (!Array.isArray(manifest.documents) || !manifest.documents.length) throw new Error('Manifest has no documents.');
  const filesByName = new Map([...selectedFiles].map((file) => [file.name.toLowerCase(), file]));
  const truthById = new Map((truth.documents ?? []).map((entry) => [entry.id, entry]));
  const categories = new Set();
  const pairs = [];
  for (const entry of manifest.documents) {
    if (!entry.id || !entry.filename || !/^[a-f0-9]{64}$/i.test(entry.sha256 ?? '')) throw new Error(`Manifest entry ${entry.id || '(no id)'} needs a filename and SHA-256 digest.`);
    if (!['holding', 'policy', 'investment'].includes(entry.kind) || !['digital-text', 'scanned', 'mixed'].includes(entry.source_mode)) throw new Error(`Manifest entry ${entry.id} has an unsupported kind or source mode.`);
    categories.add(entry.category);
    const file = filesByName.get(entry.filename.toLowerCase());
    if (!file) throw new Error(`Select the PDF named by manifest entry ${entry.id}.`);
    const expected = truthById.get(entry.id);
    if (!expected || expected.sha256?.toLowerCase() !== entry.sha256.toLowerCase()) throw new Error(`Ground truth hash does not match manifest entry ${entry.id}.`);
    pairs.push({ entry, expected, file });
  }
  const missingCategories = [...REQUIRED_CATEGORIES].filter((category) => !categories.has(category));
  if (missingCategories.length) throw new Error(`Pilot coverage is missing categories: ${missingCategories.join(', ')}.`);
  if (truth.documents.length !== manifest.documents.length) throw new Error('Ground truth and manifest must contain the same document IDs.');
  return pairs;
}

function aggregate(rows) {
  const totals = { documents: rows.length, classification_correct: 0, record_true_positive: 0, record_false_positive: 0, record_false_negative: 0,
    fields_correct: 0, fields_incorrect: 0, fields_missing: 0, identifiers_correct: 0, identifiers_incorrect: 0, identifiers_missing: 0,
    monetary_correct: 0, monetary_incorrect: 0, monetary_missing: 0, dates_correct: 0, dates_incorrect: 0, dates_missing: 0,
    evidence_correct: 0, evidence_incorrect: 0, evidence_missing: 0, expected_missing_field_count: 0, expected_missing_fields_correct: 0, expected_missing_fields_present: 0,
    expected_missing_fields_unflagged: 0, review_correct: 0, false_approvals: 0, false_reviews: 0, duplicate_correct: 0,
    unsupported_correct: 0, processing_failures: 0 };
  for (const row of rows) {
    if (row.processing_failed) { totals.processing_failures += 1; continue; }
    totals.classification_correct += Number(row.classification.correct);
    totals.record_true_positive += row.records.true_positive;
    totals.record_false_positive += row.records.false_positive;
    totals.record_false_negative += row.records.false_negative;
    totals.fields_correct += row.fields.correct; totals.fields_incorrect += row.fields.incorrect; totals.fields_missing += row.fields.missing;
    totals.identifiers_correct += row.identifiers.correct; totals.identifiers_incorrect += row.identifiers.incorrect; totals.identifiers_missing += row.identifiers.missing;
    totals.evidence_correct += row.source_evidence.correct; totals.evidence_incorrect += row.source_evidence.incorrect; totals.evidence_missing += row.source_evidence.missing;
    totals.monetary_correct += row.monetary_values.correct; totals.monetary_incorrect += row.monetary_values.incorrect; totals.monetary_missing += row.monetary_values.missing;
    totals.dates_correct += row.dates.correct; totals.dates_incorrect += row.dates.incorrect; totals.dates_missing += row.dates.missing;
    totals.expected_missing_field_count += row.expected_missing_fields.length;
    totals.expected_missing_fields_correct += row.expected_missing_fields.filter((item) => item.absent && item.flagged).length;
    totals.expected_missing_fields_present += row.expected_missing_fields.filter((item) => !item.absent).length;
    totals.expected_missing_fields_unflagged += row.expected_missing_fields.filter((item) => item.absent && !item.flagged).length;
    totals.review_correct += Number(row.review.correct); totals.false_approvals += Number(row.review.false_approval); totals.false_reviews += Number(row.review.false_review);
    totals.duplicate_correct += Number(row.duplicate.expected === row.duplicate.observed);
    totals.unsupported_correct += Number(row.unsupported.expected === row.unsupported.observed);
  }
  const ratio = (n, d) => d ? n / d : null;
  totals.classification_accuracy = ratio(totals.classification_correct, totals.documents);
  totals.record_precision = ratio(totals.record_true_positive, totals.record_true_positive + totals.record_false_positive);
  totals.record_recall = ratio(totals.record_true_positive, totals.record_true_positive + totals.record_false_negative);
  totals.field_exact_accuracy = ratio(totals.fields_correct, totals.fields_correct + totals.fields_incorrect + totals.fields_missing);
  totals.identifier_accuracy = ratio(totals.identifiers_correct, totals.identifiers_correct + totals.identifiers_incorrect + totals.identifiers_missing);
  totals.source_evidence_accuracy = ratio(totals.evidence_correct, totals.evidence_correct + totals.evidence_incorrect + totals.evidence_missing);
  totals.monetary_accuracy = ratio(totals.monetary_correct, totals.monetary_correct + totals.monetary_incorrect + totals.monetary_missing);
  totals.date_accuracy = ratio(totals.dates_correct, totals.dates_correct + totals.dates_incorrect + totals.dates_missing);
  totals.expected_missing_field_detection = ratio(totals.expected_missing_fields_correct, totals.expected_missing_field_count);
  return totals;
}

async function runPilot() {
  const status = byId('status');
  const output = byId('results');
  const download = byId('download');
  download.hidden = true;
  output.textContent = '';
  try {
    const manifest = await readJson('manifest');
    const truth = await readJson('ground-truth');
    const pairs = validateInputs(manifest, truth, byId('pdfs').files);
    const rows = [];
    for (let index = 0; index < pairs.length; index += 1) {
      const { entry, expected, file } = pairs[index];
      status.textContent = `Checking ${entry.id} (${index + 1}/${pairs.length})…`;
      try {
        if (await sha256(file) !== entry.sha256.toLowerCase()) {
          rows.push({ id: entry.id, provider_alias: entry.provider_alias, category: entry.category, source_mode: entry.source_mode, processing_failed: true, failure_code: 'HASH_MISMATCH' });
          continue;
        }
        const result = await extractPortalPdf(file, '', entry.kind, entry.category, {
          forceScan: byId('force-scan').checked,
          onScan: (page, total, position, count) => { status.textContent = `OCR ${entry.id}: ${position} of ${count} (PDF page ${page} of ${total})`; },
        });
        rows.push(scoreDocument(entry, expected, result));
      } catch {
        rows.push({ id: entry.id, provider_alias: entry.provider_alias, category: entry.category, source_mode: entry.source_mode, processing_failed: true, failure_code: 'PDF_PROCESSING_FAILED' });
      }
    }
    const groupMetrics = (key) => Object.fromEntries([...new Set(rows.map((row) => row[key]))].sort().map((value) => [value, aggregate(rows.filter((row) => row[key] === value))]));
    const report = {
      report_version: 1,
      pilot_id: manifest.pilot_id,
      provenance: manifest.provenance,
      reviewer_alias: truth.reviewer_alias,
      reviewed_on: truth.reviewed_on,
      document_count: rows.length,
      overall: aggregate(rows),
      by_category: groupMetrics('category'),
      by_provider: groupMetrics('provider_alias'),
      documents: rows,
      privacy: 'No PDF text, account values, identifiers, file names, or source data are included in this report.',
    };
    const text = JSON.stringify(report, null, 2);
    output.textContent = text;
    download.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    download.hidden = false;
    status.textContent = `Pilot complete: ${rows.length} PDF(s) processed locally.`;
  } catch (error) {
    status.textContent = `Pilot stopped: ${error.message}`;
  }
}

byId('run').addEventListener('click', runPilot);
