import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDF_LIMIT } from './data.js';
import { RECORDS_VERSION, extractRecords } from './statementRecords.js';
import { CAS_SCHEMA_VERSION, aggregateHoldings, parseCas } from './casText.js';
import { casOcrPages, casScoutPages, preferOcrCas, targetedCasPages } from './casOcr.js';
import { validateHoldings } from './casValidation.js';
import { classifyDocument } from './documentType.js';
import { buildExtractionMeta } from './extractionMeta.js';
import { assessExtractionQuality, OCR_REVIEW_THRESHOLD, scanPageSafely } from './extractionQuality.js';
import { hasReadableText, textLines } from './textLayout.js';

// PDF text acquisition: opens the PDF with pdf.js, reads each page's text (or OCR for image-only pages) and hands
// the text to the pure parsers (casText.js, statementText.js). React state stays in RecordForms.jsx.
GlobalWorkerOptions.workerSrc = worker;

// A review row includes the record's values and extraction metadata.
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
    transactions: (row.transactions ?? []).map(({ page, ...item }) => item),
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
  const scanners = [];
  let scannedPages = 0;
  const skippedOcrPages = new Set();
  try {
    const pdf = await task.promise;
    const isCas = kind === 'holding' || (kind === 'investment' && category === 'Mutual Funds');
    // Reading a page's own text is quick, so every page is read (CAS closing balances often sit near the end).
    // Only the slow OCR scan is capped (ocrLimit below).
    const limit = Math.min(pdf.numPages, 500);
    const embeddedPages = [];
    const scans = new Map();
    const factsheet = /(?:^|[^a-z])fact[\s_-]*sheet(?![a-z])/i;
    let looksLikeFactsheet = kind === 'holding' && factsheet.test(file.name);
    const targeted = isCas && !forceScan && limit > 20;
    const ocrLimit = targeted ? 12 : isCas ? 60 : 10;
    for (let index = 1; index <= limit; index++) {
      const page = await pdf.getPage(index);
      const text = textLines((await page.getTextContent()).items, isCas ? Infinity : 12);
      embeddedPages.push(text);
      if (kind === 'holding' && index === 1) looksLikeFactsheet ||= factsheet.test(text);
    }

    async function readPage(index, workerIndex, scouting) {
      return scanPageSafely(async () => {
        if (!scanners[workerIndex]) {
          const { createCasScanner } = await import('./ocr.js');
          scanners[workerIndex] = await createCasScanner();
        }
        const page = await pdf.getPage(index);
        const size = page.getViewport({ scale: 1 });
        const pixelBudget = scouting ? 650_000 : 4_000_000;
        const canvas = await renderPage(page, Math.min(2.7, Math.sqrt(pixelBudget / (size.width * size.height))));
        try {
          return await scanners[workerIndex].read(canvas);
        } finally {
          canvas.width = canvas.height = 0;
        }
      });
    }

    const scoutText = new Map();
    async function scanPage(index, workerIndex, position, total, scouting) {
      onScan?.(index, pdf.numPages, position + 1, total, scouting ? 'locate' : 'ocr');
      if (!scouting) scannedPages += 1;
      const scanned = await readPage(index, workerIndex, scouting);
      if (scouting) scoutText.set(index, scanned.text);
      else scans.set(index, scanned);
      if (kind === 'holding' && index === 1) looksLikeFactsheet ||= factsheet.test(scanned.text);
    }

    async function scanPages(indices, scouting = false) {
      if (looksLikeFactsheet) return;
      const pending = [...new Set(indices)].filter((index) => !scans.has(index));
      const available = scouting ? pending.length : Math.min(ocrLimit - scannedPages, pending.length);
      if (!targeted) pending.slice(available).forEach((index) => skippedOcrPages.add(index));
      const queued = pending.slice(0, available);
      let next = 0;
      if (kind === 'holding' && queued[0] === 1) {
        await scanPage(1, 0, next++, available, scouting);
        if (looksLikeFactsheet) return;
      }

      async function scanRemaining(workerIndex) {
        while (next < queued.length) {
          const position = next++;
          await scanPage(queued[position], workerIndex, position, available, scouting);
        }
      }

      // Limit the number of simultaneous full-resolution canvases and OCR workers.
      const { hardwareConcurrency = 1, deviceMemory } = globalThis.navigator ?? {};
      const parallel = queued.length - next >= 4 && hardwareConcurrency >= 4
        && (deviceMemory == null || deviceMemory >= 4);
      if (parallel) {
        await Promise.all([scanRemaining(0), scanRemaining(1)]);
      } else {
        await scanRemaining(0);
      }
    }

    const pageNumbers = embeddedPages.map((_, index) => index + 1);
    const imagePages = new Set(pageNumbers.filter((page) => !hasReadableText(embeddedPages[page - 1])));
    let deferredOcrPageCount = 0;
    if (targeted) {
      const repairPages = casOcrPages(parseCas(embeddedPages), pageNumbers);
      if (imagePages.size > ocrLimit) await scanPages(casScoutPages(imagePages), true);
      const ranked = targetedCasPages(embeddedPages, imagePages, scoutText, repairPages);
      const candidates = [...new Set([...ranked, ...imagePages])];
      await scanPages(candidates);
      if (!looksLikeFactsheet) deferredOcrPageCount = candidates.filter((page) => !scans.has(page)).length;
    } else {
      const broadQueue = isCas && pageNumbers.length > ocrLimit
        ? [...casScoutPages(pageNumbers), ...pageNumbers] : pageNumbers;
      await scanPages(forceScan ? broadQueue : imagePages);
    }

    const pagesWithOcr = (useScan) => embeddedPages.map((text, index) => {
      const page = index + 1;
      const scanned = scans.get(page);
      return scanned && !scanned.failed && useScan(page, scanned) ? scanned.text : text;
    });
    const originalPages = pagesWithOcr((page) => imagePages.has(page));
    let parsedPages = isCas ? originalPages : pagesWithOcr(() => true);
    let cas = isCas ? parseCas(originalPages) : null;
    if (cas && !looksLikeFactsheet) {
      if (!targeted && !forceScan && scannedPages < ocrLimit) await scanPages(casOcrPages(cas, pageNumbers));
      const scannedText = pagesWithOcr((page, scan) => imagePages.has(page)
        || (scan.confidence != null && scan.confidence >= OCR_REVIEW_THRESHOLD));
      if (scannedText.some((text, index) => text !== originalPages[index])) {
        const scannedCas = parseCas(scannedText);
        if (preferOcrCas(cas, scannedCas)) {
          parsedPages = scannedText;
          cas = scannedCas;
        }
      }
    }
    const ocrPagesUsed = parsedPages.filter((text, index) => text !== embeddedPages[index]).length;
    const source = parsedPages.join('\n');
    const multi = cas ? null : extractRecords(parsedPages, { kind, categoryName: category });
    const suggestion = classifyDocument(source);
    const ocrPages = [...scans.keys()].sort((a, b) => a - b).map((page) => {
      const { confidence, failed } = scans.get(page);
      return { page, confidence, failed };
    });
    const quality = assessExtractionQuality({
      records: multi?.records ?? [], diagnostics: multi?.diagnostics ?? {},
      ocrPages: isCas ? ocrPages.filter(({ page }) => imagePages.has(page) || parsedPages[page - 1] !== embeddedPages[page - 1]) : ocrPages,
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
    if (skippedOcrPages.size) warnings.push(`${skippedOcrPages.size} page(s) were not scanned (OCR limit reached).`);
    if (deferredOcrPageCount) warnings.push(`${deferredOcrPageCount} candidate page(s) were left out of the targeted OCR pass.`);
    warnings.push(...quality.issues.map((issue) => issue.message));
    return {
      rows, pages: pdf.numPages, limit, fingerprint, emptyReason, scannedPages, ocrPagesUsed,
      canRescan: !looksLikeFactsheet,
      deferredOcrPageCount,
      skippedOcrPageCount: skippedOcrPages.size,
      unreadPageCount: [...imagePages].filter((page) => !scans.get(page)?.text).length,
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
      await Promise.allSettled(scanners.map((scanner) => scanner.close()));
    } finally {
      await task.destroy();
    }
  }
}
