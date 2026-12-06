import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDF_LIMIT } from './data.js';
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

function casInvestment(row) {
  const { name, isin, amc, folio, units, statement_nav, statement_date, cost, market_value } = row.evidence;
  const evidence = Object.fromEntries(Object.entries({
    name, institution: amc, reference: folio, invested: cost, value: market_value,
    'details.ISIN': isin, 'details.Units': units, 'details.Statement NAV': statement_nav,
    'details.Statement date': statement_date,
  }).filter(([, entry]) => entry?.page));
  return {
    name: row.name,
    institution: row.amc,
    invested: row.cost,
    value: market_value?.value ?? null,
    reference: row.folio,
    details: {
      'Scheme name': name?.page ? row.name : '', 'AMC name': row.amc, 'Folio number': row.folio,
      Units: String(row.units), ISIN: row.isin, 'Statement NAV': String(row.statement_nav ?? ''),
      'Statement date': row.statement_date ?? '',
    },
    status: row.status,
    issues: row.issues,
    evidence,
    source_pages: [...new Set([row.source_page, ...Object.values(evidence).map((entry) => entry.page)])].sort((a, b) => a - b),
  };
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
    const isCas = kind === 'holding' || (kind === 'investment' && category === 'Mutual Funds');
    // Reading a page's own text is quick, so every page is read (CAS closing balances often sit near the end).
    // Only the slow OCR scan is capped (ocrLimit below).
    const limit = Math.min(pdf.numPages, 500);
    const lines = [];
    const summaryPages = [];
    const readableTextPages = new Set();
    const factsheet = /(?:^|[^a-z])fact[\s_-]*sheet(?![a-z])/i;
    let looksLikeFactsheet = kind === 'holding' && factsheet.test(file.name);
    let preview;
    for (let index = 1; index <= limit; index++) {
      const page = await pdf.getPage(index);
      const embeddedText = textLines((await page.getTextContent()).items, isCas ? Infinity : 12);
      const hasEmbeddedText = hasReadableText(embeddedText);
      if (hasEmbeddedText) readableTextPages.add(index);
      let text = embeddedText;
      if (kind === 'holding' && index === 1) looksLikeFactsheet ||= factsheet.test(text);
      if (index === 1) preview = (await renderPage(page, 0.65)).toDataURL();
      const ocrLimit = kind === 'holding' ? 60 : 10;
      const needsScan = !looksLikeFactsheet && (forceScan || !hasEmbeddedText);
      const canScan = needsScan && scannedPages < ocrLimit;
      if (needsScan && !canScan) skippedOcrPages += 1;
      if (canScan) {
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
            if (!scanned.failed) text = scanned.text;
            ocrPages.push({ page: index, confidence: scanned.confidence, failed: scanned.failed });
            if (kind === 'holding' && index === 1) looksLikeFactsheet ||= factsheet.test(text);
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
    // CAS tables rely on exact units, NAVs and identifiers. Keep the PDF's own
    // text when it yields holdings, using OCR on image-only pages and as a fallback.
    const textCas = isCas ? parseCas(summaryPages) : null;
    const useTextCas = Boolean(textCas && (!forceScan || textCas.holdings.length || !readableTextPages.size));
    const cas = useTextCas ? textCas : isCas ? parseCas(lines, { summaryPages }) : null;
    const source = (useTextCas ? summaryPages : lines).join('\n');
    // Policies and non-fund investments: one row per policy, certificate or account found in the PDF.
    const multi = cas ? null : extractRecords(lines, { kind, categoryName: category });
    // Advisory only: the user's chosen kind and category still decide what is imported.
    const suggestion = classifyDocument(source);
    const quality = assessExtractionQuality({
      records: multi?.records ?? [], diagnostics: multi?.diagnostics ?? {},
      ocrPages: useTextCas ? ocrPages.filter(({ page }) => !readableTextPages.has(page)) : ocrPages,
      suggestion, kind, categoryName: category,
    });
    const reviewPages = new Set([...quality.lowOcrPages, ...quality.failedOcrPages]);
    const categoryNeedsReview = quality.issues.some((issue) => issue.code === 'UNVERIFIED_CATEGORY');
    const holdings = cas?.holdings.map((row) => reviewPages.has(row.source_page) ? {
      ...row, status: 'NEEDS_REVIEW', issues: [...row.issues, 'OCR quality was low or unreadable on the source page.'],
    } : row);
    if (multi) {
      multi.records = multi.records.map((record) => {
        const pageNeedsReview = record.source_pages.some((page) => reviewPages.has(page));
        const message = pageNeedsReview ? 'OCR quality was low or unreadable on a source page.'
          : categoryNeedsReview ? 'Document category is unverified; confirm the selected category.' : null;
        if (!message || record.issues.some((issue) => issue.message === message)) return record;
        return { ...record, status: 'NEEDS_REVIEW', issues: [...record.issues, {
          message, code: pageNeedsReview ? 'POOR_OCR' : 'UNVERIFIED_CATEGORY', review: true,
        }] };
      });
      quality.reviewRequired ||= multi.records.some((record) => record.status === 'NEEDS_REVIEW');
    }
    const rows = holdings ? (kind === 'holding' ? holdings : holdings.map(casInvestment)) : multi.records.map(recordRow);
    const validation = cas ? validateHoldings(holdings, cas.diagnostics) : {
      errors: [],
      warnings: multi.records.flatMap((record, index) => record.issues.filter((issue) => issue.review)
        .map((issue) => `Record ${index + 1} (${record.id || 'no number'}): ${issue.message}`)),
    };
    let emptyReason;
    if (!rows.length) {
      if (looksLikeFactsheet) {
        emptyReason = 'This PDF appears to be a fund factsheet. Choose a Consolidated Account Statement (CAS) for the selected account or family member.';
      } else if (!/[\p{L}\p{N}]/u.test(source)) {
        emptyReason = 'No readable text was found. Try a clearer scan or the original PDF.';
      } else if (isCas) {
        emptyReason = 'No holdings with closing units were found. Choose a detailed CAS that shows scheme names and closing balances.';
      } else {
        emptyReason = 'No reliable records were found. Try a clearer scan, the original PDF, or manual entry where available.';
      }
    }
    const warnings = limit < pdf.numPages ? [`Only the first ${limit} of ${pdf.numPages} pages were read.`] : [];
    if (skippedOcrPages) warnings.push(`${skippedOcrPages} page(s) were not scanned (OCR limit reached).`);
    warnings.push(...quality.issues.map((issue) => issue.message));
    return {
      rows, pages: pdf.numPages, limit, preview, fingerprint, emptyReason, scannedPages,
      canRescan: !looksLikeFactsheet,
      retainedPdfText: useTextCas && ocrPages.some(({ page }) => readableTextPages.has(page)),
      suggestion, validation,
      // Raw candidates and statement details for the extraction record; approved rows are sent separately.
      candidate: kind === 'holding' ? {
        schema_version: CAS_SCHEMA_VERSION, statement: cas.statement, raw: cas.raw,
        normalized: rows, aggregated: aggregateHoldings(rows), diagnostics: cas.diagnostics, quality,
      } : cas ? { schema_version: 'investment-rules-v1', normalized: rows, diagnostics: cas.diagnostics, quality }
        : { schema_version: RECORDS_VERSION, normalized: multi.records, diagnostics: multi.diagnostics, quality },
      extraction: buildExtractionMeta({
        suggestion, pagesTotal: pdf.numPages, pagesRead: limit, pagesOcr: scannedPages,
        rowCount: rows.length, validation, warnings, quality,
        sourceEvidence: 'page-level',
      }),
    };
  } catch (failure) {
    if (failure.name === 'PasswordException' || failure.cause) throw failure;
    throw new Error('Unable to read the PDF. Check that it opens and try again.');
  } finally {
    try {
      await scanner?.close();
    } finally {
      await task.destroy();
    }
  }
}
