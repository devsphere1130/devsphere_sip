import { agreesWithSelection } from './documentType.js';

export const OCR_REVIEW_THRESHOLD = 60;

// Quality signals are deterministic. Confidence is only one input, alongside parser and schema findings.
export function assessExtractionQuality({ records = [], diagnostics = {}, ocrPages = [], suggestion, kind, categoryName = '' }) {
  const issues = [];
  const lowOcrPages = ocrPages.filter((page) => page.confidence != null && page.confidence < OCR_REVIEW_THRESHOLD);
  const failedOcrPages = ocrPages.filter((page) => page.failed);
  if (lowOcrPages.length) issues.push({ code: 'POOR_OCR', review: true, message: `OCR confidence was low on page${lowOcrPages.length === 1 ? '' : 's'} ${lowOcrPages.map((page) => page.page).join(', ')}.` });
  if (failedOcrPages.length) issues.push({ code: 'OCR_FAILURE', review: true, message: `OCR could not read page${failedOcrPages.length === 1 ? '' : 's'} ${failedOcrPages.map((page) => page.page).join(', ')}.` });
  if (diagnostics.unsupportedTables) issues.push({ code: 'UNSUPPORTED_TABLE', review: true, message: `${diagnostics.unsupportedTables} table structure${diagnostics.unsupportedTables === 1 ? '' : 's'} could not be read reliably.` });
  if (diagnostics.unexpectedTotals?.length) issues.push({ code: 'UNEXPECTED_TOTAL', review: true, message: 'Printed table totals do not match the extracted row totals.' });
  if (records.length && !diagnostics.template) issues.push({ code: 'UNKNOWN_PROVIDER_LAYOUT', review: false, message: 'No provider template matched; generic parsing was used.' });
  if (records.length && (!suggestion || suggestion.status !== 'SUGGESTED' || agreesWithSelection(suggestion, kind, categoryName) !== true)) {
    issues.push({ code: 'UNVERIFIED_CATEGORY', review: true, message: 'Document category is unverified. Confirm the selected category against the PDF.' });
  }
  return {
    issues,
    lowOcrPages: lowOcrPages.map((page) => page.page),
    failedOcrPages: failedOcrPages.map((page) => page.page),
    reviewRequired: issues.some((issue) => issue.review) || records.some((record) => record.status === 'NEEDS_REVIEW'),
    counts: {
      missingFields: records.reduce((sum, record) => sum + record.issues.filter((issue) => issue.code === 'MISSING_FIELD').length, 0),
      ambiguousIdentities: records.reduce((sum, record) => sum + record.issues.filter((issue) => issue.code === 'AMBIGUOUS_IDENTITY').length, 0),
      conflictingValues: records.reduce((sum, record) => sum + record.issues.filter((issue) => issue.code === 'CONFLICTING_VALUES').length, 0),
      unexpectedTotals: diagnostics.unexpectedTotals?.length ?? 0,
      unsupportedTables: diagnostics.unsupportedTables ?? 0,
      unknownProviderLayouts: records.length && !diagnostics.template ? 1 : 0,
      unverifiedCategory: issues.filter((issue) => issue.code === 'UNVERIFIED_CATEGORY').length,
      poorOcrPages: lowOcrPages.length,
      failedOcrPages: failedOcrPages.length,
    },
  };
}

export async function scanPageSafely(scan) {
  try {
    const result = await scan();
    if (typeof result === 'string') return { text: result, confidence: null, failed: !result.trim() };
    const text = String(result?.text ?? '');
    return { text, confidence: Number.isFinite(result?.confidence) ? result.confidence : null, failed: !text.trim() };
  } catch {
    return { text: '', confidence: null, failed: true };
  }
}
