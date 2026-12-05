import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDF_LIMIT } from './data.js';
import { extractInvestment } from './statementText.js';
import { RECORDS_VERSION, extractRecords } from './statementRecords.js';
import { CAS_SCHEMA_VERSION, aggregateHoldings, parseCas } from './casText.js';
import { validateHoldings } from './casValidation.js';
import { classifyDocument } from './documentType.js';
import { buildExtractionMeta } from './extractionMeta.js';
import { assessExtractionQuality, scanPageSafely } from './extractionQuality.js';
import { hasReadableText, textLines } from './textLayout.js';

// PDF text acquisition: opens the PDF with pdf.js, reads each page's text (or OCR for image-only pages) and hands
// the text to the pure parsers (casText.js, statementText.js). React state stays in RecordForms.jsx.
GlobalWorkerOptions.workerSrc = worker;

// A review row: the record's values plus what the review screen needs (status, issues, evidence, pages).
function recordRow(record) {
  return {
    ...record.values, status: record.status, issues: record.issues.map((issue) => issue.message),
    evidence: record.evidence, source_pages: record.source_pages, schema: record.schema, candidate_index: record.candidate_index,
  };
}

function investments(pages, category) {
  // One record per folio, as for CAS holdings.
  if (category === 'Mutual Funds') return parseCas(pages).holdings.map((row) => ({
    name: row.name,
    invested: row.cost,
    value: null,
    reference: row.folio,
    details: { Units: String(row.units), ISIN: row.isin, Folio: row.folio, 'Statement NAV': String(row.statement_nav ?? '') },
  }));
  return extractInvestment(pages.join('\n'));
}

async function renderPage(page, scale) {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  return canvas;
}

export async function extractPortalPdf(file, password, kind, category, { forceScan = false, onScan } = {}) {
  if (!file || !file.name.toLowerCase().endsWith('.pdf') || file.size > PDF_LIMIT) {
    throw new Error('Choose a PDF up to 10 MB.');
  }
  const bytes = await file.arrayBuffer();
  if (!crypto.subtle) throw new Error('Open the portal over HTTPS or localhost to import PDFs.');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
  const task = getDocument({ data: new Uint8Array(bytes), password, isEvalSupported: false });
  let scanner;
  let scannedPages = 0;
  let skippedOcrPages = 0;
  const ocrPages = [];
  try {
    const pdf = await task.promise;
    // Reading a page's own text is quick, so every page is read (CAS closing balances often sit near the end).
    // Only the slow OCR scan is capped (ocrLimit below).
    const limit = Math.min(pdf.numPages, 500);
    const lines = [];
    const summaryPages = [];
    const factsheet = /(?:^|[^a-z])fact[\s_-]*sheet(?![a-z])/i;
    let looksLikeFactsheet = kind === 'holding' && factsheet.test(file.name);
    let preview;
    for (let index = 1; index <= limit; index++) {
      const page = await pdf.getPage(index);
      const embeddedText = textLines((await page.getTextContent()).items, kind === 'holding' ? Infinity : 12);
      const hasEmbeddedText = hasReadableText(embeddedText);
      let text = embeddedText;
      if (kind === 'holding' && index === 1) looksLikeFactsheet ||= factsheet.test(text);
      if (index === 1) preview = (await renderPage(page, 0.65)).toDataURL();
      // CAS pages are scanned on request or when image-only; other statements scan image-only pages.
      const ocrLimit = kind === 'holding' ? 60 : 10;
      const scanCas = kind === 'holding' && !looksLikeFactsheet && (forceScan || !hasEmbeddedText) && scannedPages < ocrLimit;
      const scanStatement = kind !== 'holding' && !hasEmbeddedText && scannedPages < ocrLimit;
      if (!hasEmbeddedText && !scanCas && !scanStatement && !looksLikeFactsheet) skippedOcrPages += 1;
      if (scanCas || scanStatement) {
        onScan?.(index, limit);
        scannedPages += 1;
        try {
          if (!scanner) {
            const { createCasScanner } = await import('./ocr.js');
            scanner = await createCasScanner();
          }
          const size = page.getViewport({ scale: 1 });
          const canvas = await renderPage(page, Math.min(2.7, Math.sqrt(4_000_000 / (size.width * size.height))));
          try {
            const scanned = await scanPageSafely(() => scanner.read(canvas));
            text = scanned.text;
            ocrPages.push({ page: index, confidence: scanned.confidence, failed: scanned.failed });
            if (index === 1) looksLikeFactsheet ||= factsheet.test(text);
          } finally {
            canvas.width = canvas.height = 0;
          }
        } catch {
          // Keep text already read from other pages and record this page for review.
          ocrPages.push({ page: index, confidence: null, failed: true });
        }
      }
      lines.push(text);
      summaryPages.push(hasEmbeddedText ? embeddedText : text);
    }
    const source = lines.join('\n');
    const cas = kind === 'holding' ? parseCas(lines, { summaryPages }) : null;
    // Policies and non-fund investments: one row per policy, certificate or account found in the PDF.
    const multi = !cas && !(kind === 'investment' && category === 'Mutual Funds') ? extractRecords(lines, { kind, categoryName: category }) : null;
    let rows = cas ? cas.holdings : multi ? multi.records.map(recordRow) : investments(lines, category);
    // Advisory only: the user's chosen kind and category still decide what is imported.
    const suggestion = classifyDocument(source);
    const quality = assessExtractionQuality({
      records: multi?.records ?? [], diagnostics: multi?.diagnostics ?? {}, ocrPages,
      suggestion, kind, categoryName: category,
    });
    const reviewPages = new Set([...quality.lowOcrPages, ...quality.failedOcrPages]);
    const categoryNeedsReview = quality.issues.some((issue) => issue.code === 'UNVERIFIED_CATEGORY');
    if (cas) {
      rows = rows.map((row) => reviewPages.has(row.source_page) ? {
        ...row, status: 'NEEDS_REVIEW', issues: [...(row.issues ?? []), 'OCR quality was low or unreadable on the source page.'],
      } : row);
    } else if (multi) {
      multi.records = multi.records.map((record) => {
        const pageNeedsReview = record.source_pages.some((page) => reviewPages.has(page));
        const message = pageNeedsReview ? 'OCR quality was low or unreadable on a source page.'
          : categoryNeedsReview ? 'Document category is unverified; confirm the selected category.' : null;
        if (!message || record.issues.some((issue) => issue.message === message)) return record;
        return { ...record, status: 'NEEDS_REVIEW', issues: [...record.issues, {
          message, code: pageNeedsReview ? 'POOR_OCR' : 'UNVERIFIED_CATEGORY', review: true,
        }] };
      });
      rows = multi.records.map(recordRow);
      quality.reviewRequired ||= multi.records.some((record) => record.status === 'NEEDS_REVIEW');
    }
    const validation = cas ? validateHoldings(rows, cas.diagnostics) : {
      errors: [],
      warnings: multi ? multi.records.flatMap((record, index) => record.issues.filter((issue) => issue.review)
        .map((issue) => `Record ${index + 1} (${record.id || 'no number'}): ${issue.message}`)) : [],
    };
    let emptyReason;
    if (!rows.length) {
      if (looksLikeFactsheet) {
        emptyReason = 'This PDF appears to be a fund factsheet. Choose a Consolidated Account Statement (CAS) for the selected account or family member.';
      } else if (!/[\p{L}\p{N}]/u.test(source)) {
        emptyReason = kind === 'holding' ? 'No readable text was found. Try a clearer scan or the original CAS PDF.'
          : 'This PDF has no readable text. Upload the original text-based PDF instead of a scan or screenshot.';
      } else if (kind === 'holding') {
        emptyReason = 'No holdings with closing units were found. Choose a detailed CAS that shows scheme names and closing balances.';
      } else {
        emptyReason = 'No reliable records were found. Try a text-based statement or enter the record manually where available.';
      }
    }
    const warnings = limit < pdf.numPages ? [`Only the first ${limit} of ${pdf.numPages} pages were read.`] : [];
    if (skippedOcrPages) warnings.push(`${skippedOcrPages} page(s) without text were not scanned (OCR limit reached).`);
    warnings.push(...quality.issues.map((issue) => issue.message));
    return {
      rows, pages: pdf.numPages, limit, preview, fingerprint, emptyReason, scannedPages,
      canRescan: kind === 'holding' && !looksLikeFactsheet,
      suggestion, validation,
      // Raw candidates and statement details for the extraction record; approved rows are sent separately.
      candidate: cas ? {
        schema_version: CAS_SCHEMA_VERSION, statement: cas.statement, raw: cas.raw,
        normalized: rows, aggregated: aggregateHoldings(rows), diagnostics: cas.diagnostics, quality,
      } : multi ? { schema_version: RECORDS_VERSION, normalized: multi.records, diagnostics: multi.diagnostics, quality }
        : { schema_version: 'investment-rules-v1', normalized: rows },
      extraction: buildExtractionMeta({
        suggestion, pagesTotal: pdf.numPages, pagesRead: limit, pagesOcr: scannedPages,
        rowCount: rows.length, validation, warnings, quality,
        sourceEvidence: cas || multi ? 'page-level' : 'unavailable',
      }),
    };
  } catch (failure) {
    if (failure.name === 'PasswordException' || failure.cause) throw failure;
    throw new Error('Unable to read the PDF. Check that it opens and contains selectable text.');
  } finally {
    try {
      await scanner?.close();
    } finally {
      await task.destroy();
    }
  }
}
