import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDF_LIMIT, POLICY_TYPES } from './data.js';

GlobalWorkerOptions.workerSrc = worker;

const field = (source, pattern) => source.match(pattern)?.[1]?.trim() || '';
const number = (value) => value === '' ? null : Number(value.replaceAll(',', ''));

function holdings(text) {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const rows = new Map();
  for (let index = 0; index < lines.length; index++) {
    const balance = field(lines[index], /\bClosing\s*(?:Unit\s*)?Balance\s*[:=]?\s*([\d,]+(?:\.\d+)?)/i);
    if (!balance || number(balance) <= 0) continue;

    const previous = lines.slice(Math.max(0, index - 85), index);
    const boundary = previous.findLastIndex((line) => /\bClosing\s*(?:Unit\s*)?Balance\b/i.test(line));
    const section = previous.slice(boundary + 1);
    const headingIndex = section.findLastIndex((line) => !/^(?:Page|Date|Transaction|Opening|Closing|ISIN)/i.test(line)
      && /^(?:(?:[A-Z0-9]{2,12})\s*[-–]\s*|Scheme\s*[:=]\s*).{8,}/i.test(line)
      && /fund|plan|scheme|growth|index|opportunit|equity|liquid|debt|etf|bond/i.test(line));
    const block = section.slice(Math.max(0, headingIndex)).join('\n');
    const isin = field(block, /\b(INF[A-Z0-9]{9})\b/i).toUpperCase();
    const heading = section[headingIndex] || '';
    if (!heading && !isin) continue;
    const code = field(heading, /^([A-Z0-9]{2,12})\s*[-–]/i);
    const name = heading.replace(/^(?:[A-Z0-9]{2,12}\s*[-–]\s*|Scheme\s*[:=]\s*)/i, '')
      .replace(/\s*(?:ISIN|Folio No|Scheme Code)\s*:.*$/i, '').trim() || isin;
    const nav = field(block, /(?:Closing\s*NAV|Valuation\s*NAV|NAV\s+(?:as\s+of|as\s+on|on)\s+\d{1,2}[-/.]\d{1,2}[-/.]\d{4})\s*[:=₹Rs. ]+([\d,]+(?:\.\d+)?)/i);
    const key = isin || name.toLowerCase();
    const record = { name: name.slice(0, 250), isin, code, units: number(balance), statement_nav: number(nav) };
    if (rows.has(key)) {
      const existing = rows.get(key);
      existing.units += record.units;
      if (existing.statement_nav !== record.statement_nav) existing.statement_nav = null;
    } else {
      rows.set(key, record);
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

export async function extractPortalPdf(file, password, kind, category) {
  if (!file || !file.name.toLowerCase().endsWith('.pdf') || file.size > PDF_LIMIT) {
    throw new Error('Choose a PDF up to 10 MB.');
  }
  const bytes = await file.arrayBuffer();
  if (!crypto.subtle) throw new Error('Open the portal over HTTPS or localhost to import PDFs.');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
  const task = getDocument({ data: new Uint8Array(bytes), password, isEvalSupported: false });
  try {
    const pdf = await task.promise;
    const limit = Math.min(pdf.numPages, kind === 'investment' ? 40 : 35);
    const lines = [];
    let preview;
    for (let index = 1; index <= limit; index++) {
      const page = await pdf.getPage(index);
      lines.push(textLines((await page.getTextContent()).items));
      if (index === 1) {
        const viewport = page.getViewport({ scale: 0.65 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        preview = canvas.toDataURL();
      }
    }
    const source = lines.join('\n');
    const rows = kind === 'holding' ? holdings(source) : kind === 'policy' ? policies(source) : investments(source, category);
    return { rows, pages: pdf.numPages, limit, preview, fingerprint };
  } catch (failure) {
    if (failure.name === 'PasswordException') throw new Error('Enter the correct PDF opening password and try again.');
    throw new Error('Unable to read the PDF. Check that it opens and contains selectable text.');
  } finally {
    await task.destroy();
  }
}
