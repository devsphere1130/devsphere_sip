// Extraction metadata sent with an import and stored on the Document record. Pure.
// It describes how the browser read the PDF; the original file is not uploaded or stored.

// Bump when parsing rules change, so stored documents show which rules produced their rows.
export const EXTRACTOR_VERSION = 'browser-1.2.4';

export function extractionMethod(pagesRead, pagesOcr) {
  if (!pagesRead) return 'none';
  if (!pagesOcr) return 'text';
  return pagesOcr >= pagesRead ? 'ocr' : 'mixed';
}

export function buildExtractionMeta({ suggestion, pagesTotal, pagesRead, pagesOcr, rowCount, validation, warnings = [], quality, sourceEvidence = 'unavailable' }) {
  const errors = validation?.errors ?? [];
  const allWarnings = [...warnings, ...(validation?.warnings ?? [])];
  let status = 'extracted';
  if (!rowCount) status = 'no_records';
  else if (errors.length) status = 'extracted_with_errors';
  else if (allWarnings.length) status = 'extracted_with_warnings';
  return {
    suggested_type: suggestion?.type ?? 'UNKNOWN',
    suggestion_status: suggestion?.status ?? 'UNKNOWN',
    suggestion_confidence: suggestion?.confidence ?? 0,
    method: extractionMethod(pagesRead, pagesOcr),
    extractor_version: EXTRACTOR_VERSION,
    processed_at: new Date().toISOString(),
    pages_total: pagesTotal,
    pages_read: pagesRead,
    pages_ocr: pagesOcr,
    record_count: rowCount,
    status,
    validation_errors: errors.slice(0, 50),
    warnings: allWarnings.slice(0, 50).map((text) => String(text).slice(0, 500)),
    quality: quality?.counts ?? {},
    source_evidence: sourceEvidence,
  };
}
