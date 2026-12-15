import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDF_LIMIT } from './data.js';
import { RECORDS_VERSION, extractRecords } from './statementRecords.js';
import { CAS_SCHEMA_VERSION, aggregateHoldings, parseCas } from './casText.js';
import { preferOcrCas } from './casOcr.js';
import { validateHoldings } from './casValidation.js';
import { agreesWithSelection, classifyDocument } from './documentType.js';
import { buildExtractionMeta } from './extractionMeta.js';
import { assessExtractionQuality, scanPageSafely } from './extractionQuality.js';
import { hasReadableText, textLines } from './textLayout.js';
import {
  crossCheckRecords, groupTargetPages, preliminaryPages, selectTargetPages, targetFieldDefinitions,
  unresolvedRecordFields,
} from './targetedOcr.js';

// PDF text acquisition: opens the PDF with pdf.js, reads each page's text (or OCR for image-only pages) and hands
// the text to the pure parsers (casText.js, statementText.js). React state stays in RecordForms.jsx.
GlobalWorkerOptions.workerSrc = worker;

// File objects are stable while the upload dialog stays open. Keep page text and OCR results on that object so
// "scan more" expands the prior pass instead of reopening and rescanning the same pages.
const extractionSessions = new WeakMap();

function sessionFor(file, key, fingerprint) {
  let sessions = extractionSessions.get(file);
  if (!sessions) {
    sessions = new Map();
    extractionSessions.set(file, sessions);
  }
  let session = sessions.get(key);
  if (!session || session.fingerprint !== fingerprint) {
    session = { fingerprint, embeddedPages: null, scans: new Map(), scoutText: new Map() };
    sessions.set(key, session);
  }
  return session;
}

// The API accepts at most 50 source pages per record; keep the earliest distinct pages.
const MAX_SOURCE_PAGES = 50;
const limitPages = (pages) => (pages ?? []).slice(0, MAX_SOURCE_PAGES);

// A review row includes the record's values and extraction metadata.
function recordRow(record) {
  return {
    ...record.values, status: record.status, issues: record.issues.map((issue) => issue.message),
    evidence: record.evidence, source_pages: limitPages(record.source_pages), schema: record.schema, candidate_index: record.candidate_index,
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
    source_pages: limitPages([...new Set([row.source_page, ...Object.values(evidence).map((entry) => entry.page)])].sort((a, b) => a - b)),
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

function compatibleCas(original, scanned) {
  if (!original.holdings.length || scanned.holdings.length < original.holdings.length) return false;
  return original.holdings.every((row) => scanned.holdings.some((candidate) =>
    (row.isin ? candidate.isin === row.isin : candidate.name.toLowerCase() === row.name.toLowerCase())
    && (!row.folio || !candidate.folio || candidate.folio === row.folio)
    && Math.abs(candidate.units - row.units) < 1e-6));
}

export async function extractPortalPdf(file, password, kind, category, { forceScan = false, onScan } = {}) {
  if (!file || !file.name.toLowerCase().endsWith('.pdf') || file.size > PDF_LIMIT) {
    throw new Error(`Choose a PDF up to ${Math.round(PDF_LIMIT / (1024 * 1024))} MB.`);
  }
  const bytes = await file.arrayBuffer();
  if (!crypto.subtle) throw new Error('Open the portal over HTTPS or localhost to import PDFs.');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
  const task = getDocument({ data: new Uint8Array(bytes), password, isEvalSupported: false });
  const session = sessionFor(file, `${kind}\0${category}`, fingerprint);
  const { scans, scoutText } = session;
  const scanners = [];
  try {
    const pdf = await task.promise;
    const isCas = kind === 'holding' || (kind === 'investment' && category === 'Mutual Funds');
    const limit = Math.min(pdf.numPages, 500);
    const factsheet = /(?:^|[^a-z])fact[\s_-]*sheet(?![a-z])/i;
    let looksLikeFactsheet = kind === 'holding' && factsheet.test(file.name);
    let embeddedPages = session.embeddedPages;
    if (!embeddedPages || embeddedPages.length !== limit) {
      embeddedPages = [];
      for (let index = 1; index <= limit; index++) {
        onScan?.(index, pdf.numPages, index, limit, 'text');
        const page = await pdf.getPage(index);
        const text = textLines((await page.getTextContent()).items, isCas ? Infinity : 12);
        embeddedPages.push(text);
        if (kind === 'holding' && index === 1) looksLikeFactsheet ||= factsheet.test(text);
      }
      session.embeddedPages = embeddedPages;
    } else if (kind === 'holding') {
      looksLikeFactsheet ||= factsheet.test(embeddedPages[0]);
    }

    const maxOcrPages = forceScan ? 24 : 12;
    async function readPage(index, workerIndex, scouting) {
      return scanPageSafely(async () => {
        if (!scanners[workerIndex]) {
          const { getCasScanner } = await import('./ocr.js');
          scanners[workerIndex] = await getCasScanner(workerIndex);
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

    async function scanPage(index, workerIndex, position, total, scouting, phase) {
      onScan?.(index, pdf.numPages, position + 1, total, phase ?? (scouting ? 'locate' : 'ocr'));
      const scanned = await readPage(index, workerIndex, scouting);
      if (scouting) scoutText.set(index, scanned.text);
      else scans.set(index, scanned);
      if (kind === 'holding' && index === 1) looksLikeFactsheet ||= factsheet.test(scanned.text);
    }

    async function scanPages(indices, { scouting = false, phase } = {}) {
      if (looksLikeFactsheet) return [];
      const pending = [...new Set(indices)].filter((index) => scouting
        ? !scoutText.has(index) && !scans.has(index) : !scans.has(index));
      const available = scouting ? pending.length : Math.min(Math.max(0, maxOcrPages - scans.size), pending.length);
      const queued = pending.slice(0, available);
      let next = 0;
      async function scanRemaining(workerIndex) {
        while (next < queued.length) {
          const position = next++;
          await scanPage(queued[position], workerIndex, position, queued.length, scouting, phase);
        }
      }
      const { hardwareConcurrency = 1, deviceMemory } = globalThis.navigator ?? {};
      const parallel = queued.length >= 4 && hardwareConcurrency >= 4 && (deviceMemory == null || deviceMemory >= 4);
      if (parallel) await Promise.all([scanRemaining(0), scanRemaining(1)]);
      else await scanRemaining(0);
      return queued;
    }

    const pageNumbers = embeddedPages.map((_, index) => index + 1);
    const imagePages = new Set(pageNumbers.filter((page) => !hasReadableText(embeddedPages[page - 1])));
    let suggestion = classifyDocument(embeddedPages.join('\n'));
    const mostlyUnreadable = imagePages.size > Math.max(2, Math.floor(limit / 2));
    if (!looksLikeFactsheet && (suggestion.status === 'UNKNOWN' || mostlyUnreadable) && imagePages.size) {
      const sample = preliminaryPages(limit, { exclude: [...scoutText.keys(), ...scans.keys()], limit: forceScan ? 12 : 8 })
        .filter((page) => imagePages.has(page));
      await scanPages(sample, { scouting: true, phase: 'locate' });
      suggestion = classifyDocument(embeddedPages.map((text, index) => scoutText.get(index + 1) || text).join('\n'));
    }

    const mismatch = agreesWithSelection(suggestion, kind, category) === false;
    const fields = targetFieldDefinitions(kind, category, suggestion);
    const availableSlots = Math.max(0, maxOcrPages - scans.size);
    const selection = mismatch || looksLikeFactsheet ? { pages: [], ranked: [], groups: [] }
      : selectTargetPages(embeddedPages, fields, {
        kind, categoryName: category, supplementalText: scoutText,
        maxPages: Math.min(forceScan ? 16 : 8, availableSlots), exclude: scans.keys(),
      });
    let selectedNow = await scanPages(selection.pages, { phase: forceScan ? 'expand' : 'ocr' });

    const pagesWithOcr = (useScan = () => true) => embeddedPages.map((text, index) => {
      const page = index + 1;
      const scanned = scans.get(page);
      return scanned && !scanned.failed && useScan(page, scanned) ? scanned.text : text;
    });
    const coverageRows = () => {
      const pages = pagesWithOcr();
      if (isCas) {
        const parsed = parseCas(pages);
        return kind === 'holding' ? parsed.holdings : parsed.holdings.map(casInvestment);
      }
      return extractRecords(pages, { kind, categoryName: category }).records.map(recordRow);
    };

    let unresolved = unresolvedRecordFields(coverageRows(), fields);
    if (!mismatch && !looksLikeFactsheet && unresolved.length && scans.size < maxOcrPages) {
      const missingKeys = unresolved.filter((item) => item.reason === 'missing').map((item) => item.key);
      let expansion = selectTargetPages(embeddedPages, fields, {
        kind, categoryName: category, supplementalText: scoutText, onlyKeys: missingKeys,
        maxPages: Math.min(4, maxOcrPages - scans.size), exclude: scans.keys(),
      });
      if (!expansion.pages.length && imagePages.size) {
        const moreSamples = preliminaryPages(limit, { exclude: [...scoutText.keys(), ...scans.keys()], limit: 6 })
          .filter((page) => imagePages.has(page));
        await scanPages(moreSamples, { scouting: true, phase: 'locate' });
        expansion = selectTargetPages(embeddedPages, fields, {
          kind, categoryName: category, supplementalText: scoutText, onlyKeys: missingKeys,
          maxPages: Math.min(4, maxOcrPages - scans.size), exclude: scans.keys(),
        });
      }
      selectedNow = [...selectedNow, ...await scanPages(expansion.pages, { phase: 'expand' })];
      unresolved = unresolvedRecordFields(coverageRows(), fields);
    }

    const embeddedCas = isCas ? parseCas(embeddedPages) : null;
    const embeddedMulti = isCas ? null : extractRecords(embeddedPages, { kind, categoryName: category });
    const scannedText = pagesWithOcr();
    let parsedPages = scannedText;
    let cas = isCas ? parseCas(scannedText) : null;
    if (cas && embeddedCas?.holdings.length && !preferOcrCas(embeddedCas, cas) && !compatibleCas(embeddedCas, cas)) {
      parsedPages = embeddedPages;
      cas = embeddedCas;
    }
    const usedOcrPages = new Set(parsedPages.map((text, index) => text !== embeddedPages[index] ? index + 1 : null).filter(Boolean));
    const ocrPagesUsed = usedOcrPages.size;
    const source = parsedPages.join('\n');
    suggestion = classifyDocument(source);
    const multi = cas ? null : extractRecords(parsedPages, { kind, categoryName: category });
    if (cas) cas.holdings = crossCheckRecords(cas.holdings, embeddedCas.holdings, scans, usedOcrPages);
    else multi.records = crossCheckRecords(multi.records, embeddedMulti.records, scans, usedOcrPages);

    const ocrPages = [...scans.keys()].sort((a, b) => a - b).map((page) => {
      const { confidence, failed } = scans.get(page);
      return { page, confidence, failed };
    });
    const quality = assessExtractionQuality({
      records: multi?.records ?? [], diagnostics: multi?.diagnostics ?? {}, ocrPages,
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
    unresolved = unresolvedRecordFields(rows, fields);
    const validation = cas ? validateHoldings(holdings, cas.diagnostics) : {
      errors: [],
      warnings: multi.records.flatMap((record, index) => record.issues.filter((issue) => issue.review)
        .map((issue) => `Record ${index + 1} (${record.id || 'no number'}): ${issue.message}`)),
    };

    let emptyReason;
    if (!rows.length) {
      if (looksLikeFactsheet) {
        emptyReason = 'This PDF appears to be a fund factsheet. Choose a Consolidated Account Statement (CAS) for the selected account or family member.';
      } else if (mismatch) {
        emptyReason = `This PDF appears to be ${suggestion.label}, not the selected upload type. Choose the matching form and try again.`;
      } else if (!/[\p{L}\p{N}]/u.test(source)) {
        emptyReason = 'No readable text was found in the targeted pages. Try a clearer scan or expand the page search.';
      } else if (isCas) {
        emptyReason = 'No holdings with closing units were found in the targeted pages. Expand the search or choose a detailed CAS.';
      } else {
        emptyReason = 'No reliable records were found in the targeted pages. Expand the search or use manual entry.';
      }
    }

    const finalTargeting = selectTargetPages(embeddedPages, fields, {
      kind, categoryName: category, supplementalText: scoutText, maxPages: limit,
    });
    const deferredPages = finalTargeting.ranked.filter((entry) => entry.strong && !scans.has(entry.page)).map((entry) => entry.page);
    const selectedPages = [...scans.keys()].sort((a, b) => a - b);
    const warnings = limit < pdf.numPages ? [`Only the first ${limit} of ${pdf.numPages} pages were read.`] : [];
    if (deferredPages.length) warnings.push(`${deferredPages.length} relevant page(s) remain available for targeted OCR.`);
    if (unresolved.length) warnings.push(`Unresolved fields: ${unresolved.map((item) => item.label).join(', ')}.`);
    warnings.push(...quality.issues.map((issue) => issue.message));
    return {
      rows, pages: pdf.numPages, limit, fingerprint, emptyReason, scannedPages: scans.size, ocrPagesUsed,
      canRescan: !looksLikeFactsheet && !mismatch && Boolean(deferredPages.length || unresolved.length),
      deferredOcrPageCount: deferredPages.length,
      skippedOcrPageCount: Math.max(0, selection.pages.length - selectedNow.length),
      unreadPageCount: [...imagePages].filter((page) => !scans.get(page)?.text).length,
      selectedOcrPages: selectedPages,
      selectedPageGroups: groupTargetPages(selectedPages),
      unresolvedFields: unresolved,
      suggestion, validation,
      // Raw candidates and statement details for the extraction record; approved rows are sent separately.
      candidate: kind === 'holding' ? {
        schema_version: CAS_SCHEMA_VERSION, statement: cas.statement, raw: cas.raw,
        normalized: rows, aggregated: aggregateHoldings(rows), diagnostics: cas.diagnostics, quality,
      } : cas ? { schema_version: 'investment-rules-v1', normalized: rows, diagnostics: cas.diagnostics, quality }
        : { schema_version: RECORDS_VERSION, normalized: multi.records, diagnostics: multi.diagnostics, quality },
      extraction: buildExtractionMeta({
        suggestion, pagesTotal: pdf.numPages, pagesRead: limit, pagesOcr: scans.size,
        rowCount: rows.length, validation, warnings, quality, sourceEvidence: 'page-level',
      }),
    };
  } catch (failure) {
    if (failure.name === 'PasswordException' || failure.cause) throw failure;
    throw new Error('Unable to read the PDF. Check that it opens and try again.');
  } finally {
    await task.destroy();
  }
}
