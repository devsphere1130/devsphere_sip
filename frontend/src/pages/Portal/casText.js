// Mutual Fund CAS parsing (CAMS, KFintech, CDSL and NSDL statements). Pure functions: no pdf.js, no DOM.
//
// Output schema `cas-holdings-v2`: one holding per folio and scheme, never merged across folios.
//   holding = { name, isin, code, amc, folio, plan, option, units, statement_nav, cost, statement_date,
//               source_page, source: 'detail' | 'summary', status: 'OK' | 'NEEDS_REVIEW', issues[], evidence{} }
//
// Rules:
// - Closing units come only from a statement "Closing (Unit) Balance" line (detail section) or the portfolio
//   summary table. Transaction units and running balances are never used for them, and missing units are never inferred.
// - Transaction lines (date, description, amount, units, NAV, unit balance) are kept separately on each detail holding.
//   A line is kept only when its type is recognised, amount ≈ units × NAV, and the running unit balance agrees.
// - A detail section's folio is the "Folio No" printed in it; failing that, the summary row with the same ISIN and
//   exactly the same closing units (CDSL prints folios only in the summary).
// - The same folio and scheme printed twice with the same units is a repeated section: kept once.
//   Different units for the same folio and scheme, or one scheme in several sections with no folio to tell them
//   apart, are conflicts: kept once and marked NEEDS_REVIEW.
// - A summary row adds a holding only when no detail section covers it, so a fund named in both is counted once.
// - Mutual fund units held in a demat account are reported, not imported (their layout is not reliable yet).
// - Evidence keeps the page and the matched text for each field; pages are never invented.
import { parsePlainNumber as number } from './financialValues.js';
import { parseDate } from './statementText.js';

export const CAS_SCHEMA_VERSION = 'cas-holdings-v2';

// A dated transaction row can say "Closing Balance" before the NAV and running balance.
const closingUnits = /(?:\bClosing\s*(?:Unit\s*Balance|Units)|^Closing\s*Balance)\s*[:=]?\s*([\d,]+(?:\.\d+)?)/i;
const inlineNav = /^NAV\s*[:=]\s*(?:₹|Rs\.?\s*)?\s*(\d[\d,]*(?:\.\d+)?)/i;
const closingMarketValue = /\bMarket\s+Value\s*[:=]\s*(?:₹|Rs\.?\s*)?\s*(\d[\d,]*(?:\.\d+)?)/i;
const schemeLabel = /^Scheme(?:\s+Name)?\s*[:=]\s*/i;
const valuationNav = /^(?:(?:Closing|Statement|Valuation)\s*NAV|NAV\s+(?:as\s+of|as\s+on|on)\s+\d{1,2}[-/.]\d{1,2}[-/.]\d{4})(?:\s*\(₹\))?\s*[:=]?\s*(?:₹|Rs\.?\s*)?\s*(\d[\d,]*(?:\.\d+)?)/i;
const folioPattern = /Folio\s*(?:No\.?|Number)?\s*[:=]?\s*([0-9][0-9A-Z-]*(?:\s*\/\s*[0-9A-Z]+)?)/i;
const isinPattern = /\b(INF[A-Z0-9]{9})\b/i;
const amcLabel = /AMC\s*Name\s*[:=]\s*(.+?)(?:\s{2,}|$)/i;
const amcHeading = /^([A-Z][\w&.'() -]{1,60}?\bMutual\s+Fund)\s*$/i;
const dematMfRow = /^(INF[A-Z0-9]{9})\s+((?:[\d,]+\.\d+|--)\s+){5}[\d,]+\.\d+\s+[\d,]+\.\d+$/;
const DATE_TOKEN = String.raw`\d{1,2}[-/.](?:[A-Za-z]{3,9}|\d{1,2})[-/.]\d{4}`;
const openingUnits = /\bOpening\s*(?:Unit\s*)?Balance\s*[:=]?\s*(\(?-?[\d,]+(?:\.\d+)?\)?)/i;
const SIGNED = String.raw`\(?-?[\d,]+\.\d+\)?`;
const transactionRow = new RegExp(String.raw`^(${DATE_TOKEN})\s+(.+?)\s+(${SIGNED})\s+(${SIGNED})\s+(${SIGNED})\s+(${SIGNED})\s*$`);
const OUTFLOWS = new Set(['redemption']);

const normalizeFolio = (value) => String(value ?? '').replace(/\s+/g, '').toUpperCase();
const sameUnits = (a, b) => Math.abs(a - b) < 1e-6;
const planOf = (name) => (/\bdirect\b/i.test(name) ? 'Direct' : /\bregular\b/i.test(name) ? 'Regular' : '');
const optionOf = (name) => (/\b(?:idcw|dividend|payout|reinvest)/i.test(name) ? 'IDCW'
  : /\bgrowth\b/i.test(name) ? 'Growth' : /\bbonus\b/i.test(name) ? 'Bonus' : '');
const evidence = (value, page, text, source) => ({ value, page: page ?? null, text: text ?? null, source });

const signedNumber = (text) => {
  const value = number(text.replace(/[()-]/g, ''));
  return /^\(.*\)$|^-/.test(text) ? -value : value;
};
const rounded = (value, places) => Number(value.toFixed(places));

// Only SIP, lumpsum purchase and redemption lines are kept. Stamp duty, STT and load lines carry no units of their
// own; bonus and merger units carry no money invested; switches, STPs and dividend reinvestments are not tracked.
// Unknown descriptions are skipped, never guessed.
export function transactionType(description) {
  if (/stamp\s*duty|\bstt\b|\btds\b|\bload\b|\btax\b|bonus|merger|consolidat/i.test(description)) return null;
  if (/switch|\bstp\b|transfer|reinvest/i.test(description)) return null;
  if (/redemption|redeem|withdrawal|\bswp\b|repurchase/i.test(description)) return 'redemption';
  if (/\bsip\b|systematic/i.test(description)) return 'sip';
  if (/purchase|investment|allotment|\bnfo\b|subscription/i.test(description)) return 'purchase';
  return null;
}

function sectionTransactions(lines) {
  const kept = [];
  let balance = null;
  for (const { text, page } of lines) {
    const opening = text.match(openingUnits);
    if (opening) {
      balance = signedNumber(opening[1]);
      continue;
    }
    const match = text.match(transactionRow);
    if (!match) continue;
    const [, day, rawDescription, amountText, unitsText, navText, balanceText] = match;
    const [amount, units, nav, after] = [amountText, unitsText, navText, balanceText].map(signedNumber);
    const before = balance;
    balance = after;
    const description = rawDescription.trim();
    const type = transactionType(description);
    const date = parseDate(day);
    if (!type || !date || ![amount, units, nav, after].every(Number.isFinite) || !(nav > 0)) continue;
    const outflow = OUTFLOWS.has(type);
    const size = { amount: Math.abs(amount), units: Math.abs(units) };
    if (!(size.amount > 0 && size.units > 0) || ((amount < 0 || units < 0) && !outflow)) continue;
    if (Math.abs(size.amount - size.units * nav) > Math.max(1, size.amount / 100)) continue;
    if (before != null && Math.abs(before + (outflow ? -size.units : size.units) - after) > 0.0015) continue;
    kept.push({
      date, type, amount: rounded(size.amount, 2), units: rounded(size.units, 4), nav: rounded(nav, 4),
      description: description.slice(0, 120), page,
    });
  }
  return kept;
}

function toPages(input) {
  if (Array.isArray(input)) return input.map((page) => String(page ?? ''));
  return String(input ?? '').split('\f');
}

function pageLines(pages) {
  const lines = [];
  pages.forEach((text, index) => {
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (line) lines.push({ text: line, page: index + 1 });
    }
  });
  return lines;
}

function statementInfo(text) {
  const period = new RegExp(String.raw`period(?:\s+from|\s*:)\s+(${DATE_TOKEN})\s+to\s+(${DATE_TOKEN})`, 'i').exec(text);
  const explicit = new RegExp(String.raw`\bstatement\s+date\s*:\s*(${DATE_TOKEN})`, 'i').exec(text);
  const asOn = new RegExp(String.raw`as\s+on\s+(${DATE_TOKEN})`, 'i').exec(text);
  const end = parseDate(explicit?.[1] ?? period?.[2] ?? asOn?.[1] ?? '');
  const pans = [...new Set(text.match(/\b[A-Z]{5}\d{4}[A-Z]\b/g) ?? [])];
  return {
    statement_date: end,
    period_from: period ? parseDate(period[1]) : null,
    date_text: explicit?.[0] ?? period?.[0] ?? asOn?.[0] ?? null,
    // Only a masked PAN is kept, and only when exactly one appears.
    investor: { pan_masked: pans.length === 1 ? `XXXXXX${pans[0].slice(-4)}` : null, name: null },
  };
}

// Portfolio summary rows: ISIN, folio, closing units, NAV, then valuation and cost in either order.
function summaryRows(pages) {
  const rows = [];
  pages.forEach((page, pageIndex) => {
    const lines = page.split('\n').map((line) => line.trim()).filter(Boolean);
    const header = lines.findIndex((line, index) => {
      if (!/\bScheme\s+Name\b/i.test(line)) return false;
      const headings = lines.slice(Math.max(0, index - 3), index + 4).join(' ');
      return [/\bISIN\b/i, /\bFolio\b/i, /\bClosing\b/i, /\bNAV\b/i, /\bValuation\b/i].every((label) => label.test(headings));
    });
    if (header < 0) return;
    for (const line of lines.slice(header + 1)) {
      if (/\b(?:Grand Total|Load Structures|Statement of Transactions)\b/i.test(line)) break;
      const match = line.match(/\b(INF[A-Z0-9]{9})\s+(\S+)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,.]+)\s+([\d,.]+)(?:\s|$)/i);
      if (!match) continue;
      const units = number(match[3]);
      const nav = number(match[4]);
      if (!(units > 0 && nav > 0 && Number.isFinite(units) && Number.isFinite(nav))) continue;
      const first = number(match[5]);
      const second = number(match[6]);
      // The column closer to units x NAV is the valuation; the other is the cost.
      const valueFirst = Math.abs(first - units * nav) <= Math.abs(second - units * nav);
      rows.push({
        isin: match[1].toUpperCase(),
        folio: /\d/.test(match[2]) ? normalizeFolio(match[2]) : '',
        units, nav,
        value: valueFirst ? first : second,
        cost: valueFirst ? second : first,
        page: pageIndex + 1,
        text: match[0].trim(),
      });
    }
  });
  return rows;
}

// Every closing balance in a detail section, before folios are resolved or duplicates removed.
function detailSections(lines) {
  const sections = [];
  let amc = null;
  let unmatched = 0;
  for (let index = 0; index < lines.length; index++) {
    const { text, page } = lines[index];
    const amcMatch = text.match(amcLabel) ?? text.match(amcHeading);
    if (amcMatch) amc = evidence(amcMatch[1].trim(), page, amcMatch[0], 'detail');

    const balance = text.match(closingUnits);
    if (!balance || !(number(balance[1]) > 0)) continue;
    const previous = lines.slice(Math.max(0, index - 85), index);
    const boundary = previous.findLastIndex((line) => closingUnits.test(line.text));
    const section = previous.slice(boundary + 1);
    let headingIndex = section.findLastIndex(({ text: line }) => !/^(?:Page|Date|Transaction|Opening|Closing|ISIN)/i.test(line)
      && (schemeLabel.test(line) || /^[A-Z0-9]{2,12}\s*[-–]\s*.{8,}/i.test(line))
      && /fund|plan|scheme|growth|index|opportunit|equity|liquid|debt|etf|bond/i.test(line));
    if (headingIndex < 0) {
      const folioIndex = section.findLastIndex(({ text: line }) => /^Folio\b/i.test(line) && folioPattern.test(line));
      const beforeFolio = section[folioIndex - 1]?.text;
      if (beforeFolio && /\b(?:fund|plan|scheme|growth|index|etf)\b/i.test(beforeFolio) && !amcHeading.test(beforeFolio)) {
        headingIndex = folioIndex - 1;
      }
    }
    const schemeLines = section.slice(Math.max(0, headingIndex));
    const heading = section[headingIndex];
    const isinLine = [...schemeLines, lines[index]].find((line) => isinPattern.test(line.text));
    const isin = isinLine ? isinLine.text.match(isinPattern)[1].toUpperCase() : '';
    if (!heading && !isin) {
      unmatched += 1;
      continue;
    }
    const folioLine = schemeLines.find((line) => folioPattern.test(line.text));
    const name = (heading?.text ?? '').replace(schemeLabel, '').replace(/^[A-Z0-9]{2,12}\s*[-–]\s*/i, '')
      .replace(/\s*(?:ISIN|Folio No|Scheme Code)\s*:.*$/i, '').trim() || isin;
    const closingDetails = text.slice(balance.index + balance[0].length).replace(/^[\s|;]+/, '');
    const closingLine = { text: closingDetails, page };
    const navCandidates = [...schemeLines, closingLine, lines[index + 1] ?? { text: '', page }]
      .map((line) => ({ line, match: line.text.match(valuationNav) ?? (line === closingLine ? line.text.match(inlineNav) : null) }))
      .filter(({ match }) => match && Number.isFinite(number(match[1])) && number(match[1]) > 0);
    const navValues = new Set(navCandidates.map(({ match }) => number(match[1])));
    const marketValue = closingDetails.match(closingMarketValue);
    const units = number(balance[1]);
    sections.push({
      name: name.slice(0, 250), isin, code: (heading?.text.match(/^([A-Z0-9]{2,12})\s*[-–]/i) ?? [])[1] ?? '',
      amc: amc?.value ?? '', folio: folioLine ? normalizeFolio(folioLine.text.match(folioPattern)[1]) : '',
      units, statement_nav: navValues.size === 1 ? [...navValues][0] : null, page,
      transactions: sectionTransactions(schemeLines),
      evidence: {
        name: evidence(name, heading?.page ?? null, heading?.text.slice(0, 160) ?? null, 'detail'),
        amc,
        isin: evidence(isin, isinLine?.page ?? null, isin || null, 'detail'),
        folio: folioLine ? evidence(normalizeFolio(folioLine.text.match(folioPattern)[1]), folioLine.page, folioLine.text.match(folioPattern)[0], 'detail') : null,
        units: evidence(units, page, balance[0], 'detail'),
        statement_nav: navValues.size === 1 ? evidence([...navValues][0], navCandidates[0].line.page, navCandidates[0].match[0], 'detail') : null,
        ...(marketValue && { market_value: evidence(number(marketValue[1]), page, marketValue[0], 'detail') }),
      },
    });
  }
  return { sections, unmatched };
}

// ISIN -> { name, amc } from folio directory entries ("AMC Name : …", "Scheme Name : …", then "ISIN : …").
function folioDirectory(lines) {
  const map = new Map();
  let amc = '';
  let scheme = null;
  for (const { text, page } of lines) {
    const amcMatch = text.match(amcLabel);
    if (amcMatch) amc = amcMatch[1].trim();
    const schemeMatch = text.match(/^Scheme\s*Name\s*:\s*(.+?)\s*$/i);
    if (schemeMatch) scheme = { name: schemeMatch[1].slice(0, 250), page, text: text.slice(0, 160) };
    const isinMatch = text.match(/^ISIN\s*:\s*(INF[A-Z0-9]{9})\b/i);
    if (isinMatch && scheme && !map.has(isinMatch[1].toUpperCase())) {
      map.set(isinMatch[1].toUpperCase(), { ...scheme, amc });
      scheme = null;
    }
  }
  return map;
}

function holdingFrom(section, statementDate, statementEvidence) {
  return {
    name: section.name, isin: section.isin, code: section.code, amc: section.amc, folio: section.folio,
    plan: planOf(section.name), option: optionOf(section.name), units: section.units,
    statement_nav: section.statement_nav, cost: null, statement_date: statementDate,
    source_page: section.page, source: 'detail', status: 'OK', issues: [], transactions: section.transactions,
    evidence: { ...section.evidence, statement_date: statementEvidence },
  };
}

export function parseCas(pagesInput, { summaryPages } = {}) {
  const pages = toPages(pagesInput);
  const fullText = pages.join('\n');
  const statement = statementInfo(fullText);
  const dateEvidence = statement.statement_date
    ? evidence(statement.statement_date, pages.findIndex((page) => page.includes(statement.date_text)) + 1 || null, statement.date_text, 'statement')
    : null;
  const { sections, unmatched } = detailSections(pageLines(pages));

  // Summary rows, with exact repeats (the same table printed twice) removed.
  const summaryAll = summaryRows(summaryPages ? toPages(summaryPages) : pages);
  const summary = [];
  let repeatedSummaryRows = 0;
  for (const row of summaryAll) {
    if (summary.some((kept) => kept.isin === row.isin && kept.folio === row.folio && sameUnits(kept.units, row.units))) repeatedSummaryRows += 1;
    else summary.push(row);
  }

  // Resolve missing folios from the summary: same ISIN and exactly the same units, only when unambiguous.
  for (const section of sections) {
    if (section.folio || !section.isin) continue;
    const matches = summary.filter((row) => row.isin === section.isin && row.folio && sameUnits(row.units, section.units));
    const folios = [...new Set(matches.map((row) => row.folio))];
    if (folios.length === 1) {
      section.folio = folios[0];
      section.evidence.folio = evidence(folios[0], matches[0].page, matches[0].text, 'summary');
    }
  }

  // Group sections by scheme and folio; detect repeated sections and conflicts.
  const holdings = [];
  const groups = new Map();
  for (const section of sections) {
    const scheme = section.isin || section.name.toLowerCase();
    const key = `${scheme}|${section.folio || '?'}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(section);
  }
  let repeatedSections = 0;
  for (const group of groups.values()) {
    const [first] = group;
    const holding = holdingFrom(first, statement.statement_date, dateEvidence);
    const distinctUnits = [...new Set(group.map((section) => section.units))];
    if (group.length > 1 && distinctUnits.length === 1) {
      repeatedSections += group.length - 1;
      if (!first.folio) {
        holding.status = 'NEEDS_REVIEW';
        holding.issues.push(`Printed ${group.length} times with the same units and no folio: a repeated page or separate folios cannot be told apart.`);
      } else {
        holding.issues.push(`Printed ${group.length} times with the same folio and units; counted once.`);
      }
    } else if (distinctUnits.length > 1) {
      holding.status = 'NEEDS_REVIEW';
      holding.issues.push(`Conflicting closing units for the same ${first.folio ? 'folio' : 'scheme (no folio)'}: ${distinctUnits.join(', ')}. Using ${first.units}; check the statement.`);
    }
    if (!holding.folio) holding.issues.push('Folio not found in the statement.');
    holdings.push(holding);
  }

  // Match summary rows to holdings; fill NAV and cost; add holdings only the summary shows.
  const usedSummary = new Set();
  for (const holding of holdings) {
    const match = summary.find((row, index) => !usedSummary.has(index) && row.isin === holding.isin
      && (!holding.folio || !row.folio || row.folio === holding.folio) && sameUnits(row.units, holding.units));
    if (!match) continue;
    usedSummary.add(summary.indexOf(match));
    holding.cost = match.cost;
    holding.evidence.cost = evidence(match.cost, match.page, match.text, 'summary');
    holding.evidence.market_value ??= evidence(match.value, match.page, match.text, 'summary');
    if (holding.statement_nav == null) {
      holding.statement_nav = match.nav;
      holding.evidence.statement_nav = evidence(match.nav, match.page, match.text, 'summary');
    }
  }
  let summaryOnly = 0;
  const directory = folioDirectory(pageLines(pages));
  summary.forEach((row, index) => {
    if (usedSummary.has(index)) return;
    summaryOnly += 1;
    const sameScheme = holdings.filter((holding) => holding.isin === row.isin && holding.source === 'detail');
    // A different folio of a scheme seen in detail is a separate holding (no transactions this period). Only the
    // same folio with other units, or a detail section with no folio to compare, is a conflict.
    const conflict = sameScheme.some((holding) => holding.folio === row.folio) ? 'Same folio has different closing units in the detail section.'
      : sameScheme.some((holding) => !holding.folio) ? 'The detail section for this scheme has no folio, so this row may duplicate it.' : '';
    const known = directory.get(row.isin);
    const name = known?.name || row.isin;
    holdings.push({
      name, isin: row.isin, code: '', amc: known?.amc ?? '', folio: row.folio, plan: planOf(name), option: optionOf(name),
      units: row.units, statement_nav: row.nav, cost: row.cost, statement_date: statement.statement_date,
      source_page: row.page, source: 'summary', transactions: [],
      status: conflict ? 'NEEDS_REVIEW' : 'OK',
      issues: [conflict || 'No transactions this period; closing units taken from the portfolio summary.',
        ...(known ? [] : ['Scheme name not found; ISIN shown instead.'])],
      evidence: {
        name: known ? evidence(known.name, known.page, known.text, 'folio directory') : null,
        isin: evidence(row.isin, row.page, row.text, 'summary'), folio: evidence(row.folio, row.page, row.text, 'summary'),
        units: evidence(row.units, row.page, row.text, 'summary'), statement_nav: evidence(row.nav, row.page, row.text, 'summary'),
        cost: evidence(row.cost, row.page, row.text, 'summary'), statement_date: dateEvidence,
        market_value: evidence(row.value, row.page, row.text, 'summary'),
      },
    });
  });

  const dematIsins = [...new Set(pageLines(pages).map(({ text }) => text.match(dematMfRow)?.[1]).filter(Boolean))];
  return {
    version: CAS_SCHEMA_VERSION,
    statement,
    holdings,
    raw: {
      sections: sections.map(({ evidence: proof, ...section }) => ({ ...section, closing_text: proof.units.text })),
      summary: summaryAll.map(({ isin, folio, units, nav, page, text }) => ({ isin, folio, units, nav, page, text })),
    },
    diagnostics: {
      closingLines: sections.length + unmatched, unmatchedClosingLines: unmatched, repeatedSections,
      repeatedSummaryRows, summaryOnly, dematIsins,
      needsReview: holdings.filter((holding) => holding.status === 'NEEDS_REVIEW').length,
    },
  };
}

// Scheme-level view built from folio-level holdings (after repeats were removed). Never stored as holdings.
export function aggregateHoldings(holdings) {
  const groups = new Map();
  for (const holding of holdings) {
    const key = holding.isin || holding.name.toLowerCase();
    if (!groups.has(key)) {
      groups.set(key, { isin: holding.isin, name: holding.name, folios: [], units: 0, navs: new Set(), needs_review: false });
    }
    const group = groups.get(key);
    group.folios.push(holding.folio || '(no folio)');
    group.units += holding.units;
    if (holding.statement_nav != null) group.navs.add(holding.statement_nav);
    group.needs_review ||= holding.status === 'NEEDS_REVIEW';
    if (group.name === group.isin && holding.name !== holding.isin) group.name = holding.name;
  }
  return [...groups.values()].map(({ navs, ...group }) => ({
    ...group, units: Math.round(group.units * 1e6) / 1e6, statement_nav: navs.size === 1 ? [...navs][0] : null,
  }));
}
