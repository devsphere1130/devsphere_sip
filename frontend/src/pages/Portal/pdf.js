import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDF_LIMIT, POLICY_TYPES } from './data.js';

GlobalWorkerOptions.workerSrc = worker;

const field = (source, pattern) => source.match(pattern)?.[1]?.trim() || '';
const number = (value) => value === '' ? null : Number(value.replaceAll(',', ''));
const closingUnits = /\bClosing\s*(?:(?:Unit\s*)?Balance|Units)\s*[:=]?\s*([\d,]+(?:\.\d+)?)/i;
const schemeLabel = /^Scheme(?:\s+Name)?\s*[:=]\s*/i;
const valuationNav = /^(?:(?:Closing|Statement|Valuation)\s*NAV|NAV\s+(?:as\s+of|as\s+on|on)\s+\d{1,2}[-/.]\d{1,2}[-/.]\d{4})(?:\s*\(₹\))?\s*[:=]?\s*(?:₹|Rs\.?\s*)?\s*(\d[\d,]*(?:\.\d+)?)/i;

function summaryValuations(text) {
  const valuations = new Map();
  for (const page of text.split('\f')) {
    const lines = page.split('\n').map((line) => line.trim()).filter(Boolean);
    const header = lines.findIndex((line, index) => {
      if (!/\bScheme\s+Name\b/i.test(line)) return false;
      const headings = lines.slice(Math.max(0, index - 3), index + 4).join(' ');
      return [/\bISIN\b/i, /\bFolio\b/i, /\bClosing\b/i, /\bNAV\b/i, /\bValuation\b/i]
        .every((label) => label.test(headings));
    });
    if (header < 0) continue;

    for (const line of lines.slice(header + 1)) {
      if (/\b(?:Grand Total|Load Structures|Statement of Transactions)\b/i.test(line)) break;
      const row = line.match(/\b(INF[A-Z0-9]{9})\s+\S+\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+[\d,.]+\s+[\d,.]+(?:\s|$)/i);
      if (!row) continue;
      const isin = row[1].toUpperCase();
      const units = number(row[2]);
      const nav = number(row[3]);
      if (!(units > 0 && nav > 0 && Number.isFinite(units) && Number.isFinite(nav))) continue;

      const existing = valuations.get(isin);
      if (existing) {
        existing.units += units;
        if (existing.nav !== nav) existing.nav = null;
      } else {
        valuations.set(isin, { units, nav });
      }
    }
  }
  return valuations;
}

function holdings(text, summaryText = text) {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const rows = new Map();
  for (let index = 0; index < lines.length; index++) {
    const balance = lines[index].match(closingUnits);
    if (!balance || number(balance[1]) <= 0) continue;

    const previous = lines.slice(Math.max(0, index - 85), index);
    const boundary = previous.findLastIndex((line) => closingUnits.test(line));
    const section = previous.slice(boundary + 1);
    const headingIndex = section.findLastIndex((line) => !/^(?:Page|Date|Transaction|Opening|Closing|ISIN)/i.test(line)
      && (schemeLabel.test(line) || /^[A-Z0-9]{2,12}\s*[-–]\s*.{8,}/i.test(line))
      && /fund|plan|scheme|growth|index|opportunit|equity|liquid|debt|etf|bond/i.test(line));
    const schemeLines = section.slice(Math.max(0, headingIndex));
    const block = [...schemeLines, lines[index]].join('\n');
    const isin = field(block, /\b(INF[A-Z0-9]{9})\b/i).toUpperCase();
    const heading = section[headingIndex] || '';
    if (!heading && !isin) continue;
    const code = field(heading, /^([A-Z0-9]{2,12})\s*[-–]/i);
    const name = heading.replace(schemeLabel, '').replace(/^[A-Z0-9]{2,12}\s*[-–]\s*/i, '')
      .replace(/\s*(?:ISIN|Folio No|Scheme Code)\s*:.*$/i, '').trim() || isin;
    const closingDetails = lines[index].slice(balance.index + balance[0].length).replace(/^[\s|;]+/, '');
    const values = new Set([...schemeLines, closingDetails, lines[index + 1] ?? '']
      .map((line) => number(field(line, valuationNav))).filter((value) => Number.isFinite(value) && value > 0));
    const key = isin || name.toLowerCase();
    const record = {
      name: name.slice(0, 250), isin, code, units: number(balance[1]),
      statement_nav: values.size === 1 ? [...values][0] : null,
    };
    if (rows.has(key)) {
      const existing = rows.get(key);
      existing.units += record.units;
      if (existing.statement_nav !== record.statement_nav) existing.statement_nav = null;
    } else {
      rows.set(key, record);
    }
  }
  for (const [isin, valuation] of summaryValuations(summaryText)) {
    const record = rows.get(isin);
    if (record && record.statement_nav == null && Math.abs(record.units - valuation.units) < 1e-8) {
      record.statement_nav = valuation.nav;
    }
  }
  return [...rows.values()];
}

function policies(text) {
  const insurer = field(text, /(?:Insurer|Insurance Company|Company Name)\s*[:–-]\s*([^\n]+)/i);
  const policyNumber = field(text, /Policy\s*(?:No\.?|Number)\s*[:–-]?\s*([A-Za-z0-9/\-]+)/i);
  if (!insurer && !policyNumber) return [];
  const type = field(text, /(?:Policy Type|Insurance Type|Category)\s*[:–-]\s*([^\n]+)/i);
  const policyType = POLICY_TYPES.find((value) => type.toLowerCase().includes(value.toLowerCase()));
  const frequency = field(text, /(?:Premium Mode|Premium Frequency|Payment Mode)\s*[:–-]\s*([^\n]+)/i);
  return [{
    name: field(text, /(?:Product Name|Policy Name|Plan Name)\s*[:–-]\s*([^\n]+)/i),
    insurer, number: policyNumber, policy_type: policyType || '',
    cover: number(field(text, /(?:Sum Assured|Sum Insured|Coverage)\s*[:₹Rs. ]+([\d,]+(?:\.\d+)?)/i)),
    premium: number(field(text, /(?:Instalment Premium|Premium Amount|Premium)\s*[:₹Rs. ]+([\d,]+(?:\.\d+)?)/i)),
    frequency: /single/i.test(frequency) ? 'Single' : /half|semi/i.test(frequency) ? 'Half-yearly'
      : /quarter/i.test(frequency) ? 'Quarterly' : /month/i.test(frequency) ? 'Monthly'
        : /annual|year/i.test(frequency) ? 'Yearly' : '',
  }];
}

function investments(text, category) {
  if (category === 'Mutual Funds') return holdings(text).map((row) => ({
    name: row.name,
    invested: null,
    value: null,
    details: { Units: String(row.units), ISIN: row.isin, 'Statement NAV': String(row.statement_nav ?? '') },
  }));
  if (!['Fixed Deposit (FD)', 'Kisan Vikas Patra (KVP)', 'Public Provident Fund (PPF)', 'Pension Schemes'].includes(category)) return [];
  const name = field(text, /(?:Account|Certificate|Scheme|Product|Plan)\s*(?:Name)?\s*[:–-]\s*([^\n]{5,85})/i);
  const institution = field(text, /(?:Bank|Post Office|Institution|Provider)\s*[:–-]\s*([^\n]{3,85})/i);
  const invested = number(field(text, /(?:Principal|Investment Amount|Purchase Amount|Total Deposits|Total Contributions)\s*[:₹Rs. ]+([\d,]+(?:\.\d+)?)/i));
  const value = number(field(text, /(?:Current Balance|Current Value|Fund Value|Present Value)\s*[:₹Rs. ]+([\d,]+(?:\.\d+)?)/i));
  const maturity = field(text, /(?:Maturity Date|Date of Maturity)\s*[:–-]\s*(\d{4}-\d{2}-\d{2})/i);
  return name || invested != null || value != null
    ? [{ name, institution, invested, value, maturity_date: maturity || null }]
    : [];
}

function textLines(items) {
  const positions = new Map();
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [, , , , x, y] = item.transform;
    const line = Math.round(y / 4) * 4;
    if (!positions.has(line)) positions.set(line, []);
    positions.get(line).push([x, item.str]);
  }
  return [...positions].sort(([a], [b]) => b - a).map(([, items]) => (
    items.sort(([a], [b]) => a - b).map(([, value]) => value).join(' ')
  )).join('\n');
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
  try {
    const pdf = await task.promise;
    const limit = Math.min(pdf.numPages, kind === 'investment' ? 40 : 35);
    const lines = [];
    const summaryPages = [];
    const factsheet = /(?:^|[^a-z])fact[\s_-]*sheet(?![a-z])/i;
    let looksLikeFactsheet = kind === 'holding' && factsheet.test(file.name);
    let preview;
    for (let index = 1; index <= limit; index++) {
      const page = await pdf.getPage(index);
      const embeddedText = textLines((await page.getTextContent()).items);
      const hasEmbeddedText = embeddedText.replace(/[^\p{L}\p{N}]/gu, '').length >= 24;
      let text = embeddedText;
      if (kind === 'holding' && index === 1) looksLikeFactsheet ||= factsheet.test(text);
      if (index === 1) preview = (await renderPage(page, 0.65)).toDataURL();
      if (kind === 'holding' && !looksLikeFactsheet && (forceScan || !hasEmbeddedText)) {
        onScan?.(index, limit);
        try {
          if (!scanner) {
            const { createCasScanner } = await import('./ocr.js');
            scanner = await createCasScanner();
          }
          const size = page.getViewport({ scale: 1 });
          const canvas = await renderPage(page, Math.min(2.7, Math.sqrt(4_000_000 / (size.width * size.height))));
          try {
            text = await scanner.read(canvas);
            scannedPages += 1;
            if (index === 1) looksLikeFactsheet ||= factsheet.test(text);
          } finally {
            canvas.width = canvas.height = 0;
          }
        } catch (error) {
          throw new Error('The OCR scan could not finish. Try a clearer or smaller PDF.', { cause: error });
        }
      }
      lines.push(text);
      summaryPages.push(hasEmbeddedText ? embeddedText : text);
    }
    const source = lines.join('\n');
    const rows = kind === 'holding' ? holdings(source, summaryPages.join('\f'))
      : kind === 'policy' ? policies(source) : investments(source, category);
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
    return {
      rows, pages: pdf.numPages, limit, preview, fingerprint, emptyReason, scannedPages,
      canRescan: kind === 'holding' && !looksLikeFactsheet,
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
