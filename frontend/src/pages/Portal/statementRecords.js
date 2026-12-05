// Multi-record extraction for insurance and investment PDFs (schema `records-v1`). Pure: no pdf.js, no DOM.
//
// One PDF can hold several policies, certificates or accounts. Records are found in two ways:
//   1. Tables: a header row naming an identifier column (Policy No, FD No, Certificate No…) and value columns,
//      followed by one row per record.
//   2. Sections: each labelled identifier ("Policy Number: …") starts a section. A section begins at the labels
//      or heading that also precede the first identifier (so a plan name printed above its number stays with it).
// Sections and table rows with the same identifier are one record: repeated pages and summary-plus-detail layouts
// are merged, and differing values for the same field are reported as conflicts (NEEDS_REVIEW).
// Lines before the first identifier are a shared header, used only for fields a record does not print itself.
// Nothing is invented: a field that is not found stays empty and, when the schema needs it, sends the record to review.
import { SCHEMAS, schemaFor } from './recordSchemas.js';
import { templateLines } from './providerTemplates.js';
import {
  INVESTMENT_ID_LABELS, POLICY_ID_LABELS, extractInvestmentFields, extractPolicyFields, findAllFields, identifierOf,
  parseAmount, parseDate, policyTypeOf, toLines,
} from './statementText.js';

export const RECORDS_VERSION = 'records-v1';

const FIELD_LABELS = {
  name: 'name', number: 'policy number', insurer: 'insurer', cover: 'cover / sum insured', premium: 'premium',
  frequency: 'premium frequency', start_date: 'start date', maturity_date: 'maturity / expiry date',
  reference: 'account or certificate number', institution: 'institution', invested: 'principal / invested amount',
  value: 'statement balance', investment_date: 'issue / start date',
};

// Strict labels used to spot conflicting amounts and dates inside one record.
const CONFLICT_LABELS = {
  policy: {
    cover: [String.raw`(?:Base |Total |Basic )?Sum (?:Insured|Assured)|Insured Declared Value|IDV`, (value) => parseAmount(value, 1000)],
    premium: [String.raw`Total Premium(?: Payable| Paid| Amount)?|Premium Amount|Annual Premium|Modal Premium|Premium Payable`, (value) => parseAmount(value, 100)],
    maturity_date: [String.raw`Maturity Date|Date of Maturity|(?:Policy )?Expiry Date|(?:Policy )?End Date`, parseDate],
  },
  investment: {
    invested: [String.raw`Principal(?: Amount)?|Deposit Amount|Purchase Amount|Investment Amount`, (value) => parseAmount(value, 1)],
    maturity_date: [String.raw`Maturity Date|Date of Maturity`, parseDate],
    'details.Maturity amount': [String.raw`Maturity (?:Amount|Value)`, (value) => parseAmount(value, 1)],
  },
};

// Table columns: header text -> field. Amount and date columns are parsed; others are kept as text.
const COLUMNS = {
  policy: [
    [/policy\s*(?:no|number|#)/i, 'number'], [/plan|product|policy name/i, 'name'], [/insurer|company/i, 'insurer'],
    [/sum\s*(?:insured|assured)|cover|idv/i, 'cover', 'amount'], [/premium/i, 'premium', 'amount'],
    [/mode|frequency/i, 'frequency'], [/start|commencement|inception|from/i, 'start_date', 'date'],
    [/maturity|expiry|end|to\b/i, 'maturity_date', 'date'], [/type|category/i, 'policy_type'],
  ],
  investment: [
    [/(?:fd|deposit|account|a\/c|certificate|receipt|bond)\s*(?:no|number|#)|isin/i, 'reference'],
    [/maturity\s*(?:amount|value)/i, 'details.Maturity amount', 'amount'],
    [/maturity\s*date|due\s*date/i, 'maturity_date', 'date'],
    [/(?:deposit|issue|purchase|start|opening|value)\s*date|date\s*of\s*(?:deposit|issue|purchase)/i, 'investment_date', 'date'],
    [/principal|deposit\s*amount|amount|denomination|face\s*value/i, 'invested', 'amount'],
    [/rate|roi|interest|coupon/i, 'details.Interest rate (%)', 'rate'],
    [/balance|current\s*value/i, 'value', 'amount'], [/scheme|product|name/i, 'name'],
  ],
};

const labelOf = (text) => {
  const head = text.split(/[:：\t]/)[0].trim();
  const key = head.toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return key && key.length <= 40 && (head !== text.trim() || text.trim().length <= 40) ? key : '';
};
const normalizeId = (value) => String(value ?? '').replace(/\s+/g, '').toUpperCase();

const getValue = (values, key) => (key.startsWith('details.') ? values.details?.[key.slice(8)] : values[key]);
const setValue = (values, key, value) => {
  if (key.startsWith('details.')) values.details = { ...(values.details ?? {}), [key.slice(8)]: String(value) };
  else values[key] = value;
};

function columnValue(type, text) {
  if (type === 'amount') return parseAmount(text, 1);
  if (type === 'date') return parseDate(text);
  if (type === 'rate') { const rate = parseFloat(text); return rate > 0 && rate <= 30 ? String(rate) : null; }
  return text || null;
}

// The PDF text layer sometimes joins neighbouring cells with a single space. A cell is split again only when
// every piece is a self-contained value (date, amount, rate or identifier), so names with spaces stay whole.
const VALUE_TOKEN = /^(?:\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:Rs\.?|₹|INR)?\d[\d,]*(?:\.\d+)?%?|[A-Z]{0,6}\d[A-Z0-9/-]{3,})$/i;
const rowCells = (text) => text.split('\t').map((cell) => cell.trim()).flatMap((cell) => {
  const pieces = cell.split(/\s+/);
  return pieces.length > 1 && pieces.every((piece) => VALUE_TOKEN.test(piece)) ? pieces : [cell];
});

const columnOf = (kind, text) => COLUMNS[kind].find(([pattern]) => pattern.test(text)) ?? null;

// Splits merged header cells ("Principal Amount Rate of Interest Maturity Date") into exactly `count` column
// phrases, each mapping to a different field. Returns null when no such split exists.
function splitHeader(kind, header, count) {
  const options = header.map((cell) => {
    const words = cell.split(/\s+/).filter(Boolean);
    if (words.length > 10) return [[cell]];
    const result = [];
    for (let mask = 0; mask < 1 << Math.max(words.length - 1, 0); mask++) {
      const parts = [];
      let current = [words[0]];
      for (let i = 1; i < words.length; i++) {
        if (mask & (1 << (i - 1))) { parts.push(current.join(' ')); current = [words[i]]; } else current.push(words[i]);
      }
      parts.push(current.join(' '));
      if (parts.length === 1 || parts.every((part) => columnOf(kind, part))) result.push(parts);
    }
    return result.sort((a, b) => a.length - b.length);
  });
  const search = (cell, chosen) => {
    if (cell === options.length) return chosen.length === count ? chosen : null;
    for (const parts of options[cell]) {
      if (chosen.length + parts.length + (options.length - cell - 1) > count) break;
      const next = [...chosen, ...parts];
      const fields = next.map((part) => columnOf(kind, part)?.[1]).filter(Boolean);
      if (new Set(fields).size !== fields.length) continue;
      const found = search(cell + 1, next);
      if (found) return found;
    }
    return null;
  };
  return search(0, []);
}

// Rows of tables whose header names an identifier column and at least two value columns.
function tableRecords(lines, kind) {
  const records = [];
  const used = new Set();
  let unsupported = 0;
  const unexpectedTotals = [];
  for (let index = 0; index < lines.length; index++) {
    let header = lines[index].text.split('\t').map((cell) => cell.trim());
    if (header.length < 3) continue;
    const firstRow = lines[index + 1] ? rowCells(lines[index + 1].text) : [];
    if (firstRow.length > header.length) header = splitHeader(kind, header, firstRow.length) ?? header;
    const map = header.map((cell) => columnOf(kind, cell));
    const idColumn = map.findIndex((column) => column && (column[1] === 'number' || column[1] === 'reference'));
    const mapped = map.filter(Boolean);
    if (idColumn < 0 || mapped.length < 3 || new Set(mapped.map((column) => column[1])).size !== mapped.length) {
      if (mapped.length >= 2 && firstRow.length >= 2 && firstRow.some((cell) => VALUE_TOKEN.test(cell))) unsupported += 1;
      continue;
    }
    const tableStart = records.length;
    const sums = {};
    const tableMismatches = [];
    let row = index + 1;
    for (; row < lines.length; row++) {
      const cellsOfRow = rowCells(lines[row].text);
      const id = identifierOf(cellsOfRow[idColumn] ?? '');
      if (/total/i.test(cellsOfRow[0])) {
        map.forEach((spec, column) => {
          if (spec?.[2] !== 'amount') return;
          const printed = columnValue('amount', cellsOfRow[column] ?? '');
          const actual = sums[spec[1]];
          if (printed != null && actual != null && Math.abs(printed - actual) > Math.max(1, Math.abs(printed) * 0.01)) {
            const mismatch = { field: spec[1], printed, actual, page: lines[row].page };
            unexpectedTotals.push(mismatch);
            tableMismatches.push(mismatch);
          }
        });
        break;
      }
      if (!id || cellsOfRow.length !== header.length) {
        if (row === index + 1 || id && cellsOfRow.length > 1) unsupported += 1;
        break;
      }
      const values = {};
      const evidence = {};
      cellsOfRow.forEach((cell, column) => {
        const spec = map[column];
        if (!spec) return;
        const value = spec[1] === 'number' || spec[1] === 'reference' ? id : columnValue(spec[2], cell);
        if (value == null || value === '') return;
        const stored = spec[1] === 'policy_type' ? (policyTypeOf(cell) ?? cell) : value;
        setValue(values, spec[1], stored);
        if (spec[2] === 'amount' && typeof stored === 'number') sums[spec[1]] = (sums[spec[1]] ?? 0) + stored;
        evidence[spec[1]] = { value: stored, page: lines[row].page, text: lines[row].text.trim(), source: 'table row' };
      });
      records.push({ id, values, evidence, line: row });
      used.add(row);
    }
    if (tableMismatches.length) {
      for (const record of records.slice(tableStart)) record.issues = tableMismatches.map((total) => ({
        message: `Printed ${total.field} total ${total.printed} does not match extracted row total ${total.actual}.`,
        code: 'UNEXPECTED_TOTAL', review: true,
      }));
    }
    if (row > index + 1) used.add(index);
  }
  return { records, used, unsupported, unexpectedTotals };
}

function sections(lines, kind, used) {
  const hits = findAllFields(lines, kind === 'policy' ? POLICY_ID_LABELS : INVESTMENT_ID_LABELS, identifierOf)
    .filter((hit) => !used.has(hit.index))
    .sort((a, b) => a.index - b.index);
  if (!hits.length) return { groups: [], context: [] };
  // Labels just above the first identifier (a heading, a plan name…) mark where each later record starts.
  const leadLabels = new Set(lines.slice(Math.max(0, hits[0].index - 6), hits[0].index).map((line) => labelOf(line.text)).filter(Boolean));
  const starts = [];
  let current = null;
  for (const hit of hits) {
    const id = normalizeId(hit.value);
    if (id === current) continue;
    let start = hit.index;
    const floor = starts.length ? starts.at(-1).start + 1 : 0;
    for (let line = hit.index - 1; line >= Math.max(floor, hit.index - 6); line--) {
      if (used.has(line)) break;
      if (leadLabels.has(labelOf(lines[line].text))) start = line;
    }
    starts.push({ id, start: starts.length ? start : 0, hit });
    current = id;
  }
  const groups = new Map();
  starts.forEach((segment, index) => {
    const end = index + 1 < starts.length ? starts[index + 1].start : lines.length;
    const segmentLines = lines.slice(segment.start, end).filter((_, offset) => !used.has(segment.start + offset));
    if (!groups.has(segment.id)) groups.set(segment.id, { id: segment.id, lines: [], sections: 0, first: segment.hit });
    const group = groups.get(segment.id);
    group.lines.push(...segmentLines);
    group.sections += 1;
  });
  const distinct = groups.size > 1;
  return { groups: [...groups.values()], context: distinct ? lines.slice(0, starts[0].hit.index) : [] };
}

function conflicts(kind, lines) {
  const found = [];
  for (const [field, [labels, parse]] of Object.entries(CONFLICT_LABELS[kind])) {
    const values = [...new Set(findAllFields(lines, labels, parse, { strictOnly: true, allowUnseparated: true }).map((hit) => hit.value))];
    if (values.length > 1) found.push({ field, values });
  }
  return found;
}

function applyTemplateProvider(record, template, lines) {
  const field = template?.providerField;
  if (!field || record.values[field]) return;
  const line = lines.find((item) => item.page === 1 && template.provider.test(item.text));
  if (!line) return;
  const value = template.providerName || line.text.trim();
  record.values[field] = value;
  record.evidence[field] = {
    value, page: line.page, text: line.original ?? line.text.trim(), source: 'provider template',
  };
}

export function validateStatementRecord(record, kind, categoryName, extraRequired = []) {
  const { values } = record;
  const schemaId = schemaFor(kind, { policyType: values.policy_type, categoryName });
  const schema = SCHEMAS[schemaId];
  const issues = [...record.issues];
  let review = issues.some((issue) => issue.review);
  const flag = (message, code, needsReview = true) => { issues.push({ message, code, review: needsReview }); review ||= needsReview; };
  for (const field of new Set([...schema.required, ...extraRequired])) {
    if (values[field] == null || values[field] === '') flag(`Missing ${FIELD_LABELS[field] ?? field}.`, 'MISSING_FIELD');
  }
  if (!record.id) flag('No reliable policy, certificate or account identifier was found.', 'AMBIGUOUS_IDENTITY');
  if (kind === 'policy') {
    if (!values.policy_type) flag('Policy type not identified.', 'UNVERIFIED_CATEGORY');
    else if (record.evidence.policy_type?.source === 'inferred from wording') flag(`Policy type ${values.policy_type} inferred from the wording; confirm it.`, 'UNVERIFIED_CATEGORY', false);
    if (values.start_date && values.maturity_date && values.maturity_date < values.start_date) flag('Expiry or maturity date is before the start date.', 'INVALID_DATES');
    if (values.premium && values.cover && values.premium > values.cover && values.policy_type !== 'ULIP') flag('Premium is larger than the cover; check both amounts.', 'UNEXPECTED_TOTAL');
    if (values.policy_type === 'ULIP') {
      const units = Number(values.details?.['Fund units']);
      const nav = Number(values.details?.['Current NAV (₹)']);
      const fund = Number(values.details?.['Fund value (₹)']);
      if (units > 0 && nav > 0 && fund > 0 && Math.abs(units * nav - fund) / fund > 0.01) flag('Fund units × NAV does not match the fund value.', 'UNEXPECTED_TOTAL');
    }
  } else {
    if (values.investment_date && values.maturity_date && values.maturity_date < values.investment_date) flag('Maturity date is before the issue or start date.', 'INVALID_DATES');
    const maturityAmount = Number(values.details?.['Maturity amount']);
    if (maturityAmount && values.invested && maturityAmount < values.invested) flag('Maturity amount is lower than the principal.', 'UNEXPECTED_TOTAL');
  }
  return { ...record, schema: schemaId, status: review ? 'NEEDS_REVIEW' : 'OK', issues };
}

export function extractRecords(pagesInput, { kind, categoryName = '' }) {
  const { lines, template } = templateLines(toLines(pagesInput), kind, categoryName);
  const tables = tableRecords(lines, kind);
  const { groups, context } = sections(lines, kind, tables.used);
  const records = [];
  const byId = new Map();

  for (const group of groups) {
    const { values, evidence } = kind === 'policy' ? extractPolicyFields(group.lines, context) : extractInvestmentFields(group.lines, context, categoryName);
    const idKey = kind === 'policy' ? 'number' : 'reference';
    values[idKey] = group.first.value;
    evidence[idKey] = { value: group.first.value, page: group.first.line.page, text: group.first.line.original ?? group.first.text, source: 'label' };
    const issues = [];
    const idPages = [...new Set(group.lines.filter((line) => normalizeId(line.text).includes(group.id)).map((line) => line.page))];
    if (group.sections > 1 || idPages.length > 1) {
      issues.push({ message: `Printed on pages ${idPages.join(', ')} (summary or repeated pages); merged into one record.`, code: 'DUPLICATE_RECORD', review: false });
    }
    // Conflicts are judged only on pages that print this record's own identifier, so worked examples and
    // illustrations elsewhere in a policy booklet do not count.
    const ownPages = new Set(group.lines.filter((line) => normalizeId(line.text).includes(group.id)).map((line) => line.page));
    for (const conflict of conflicts(kind, group.lines.filter((line) => ownPages.has(line.page)))) {
      issues.push({ message: `Conflicting values for ${FIELD_LABELS[conflict.field] ?? conflict.field.replace('details.', '')}: ${conflict.values.join(', ')}.`, code: 'CONFLICTING_VALUES', review: true });
    }
    const pages = [...new Set(group.lines.map((line) => line.page))];
    const record = { id: group.id, values, evidence, issues, source_pages: pages, source: 'section' };
    records.push(record);
    byId.set(group.id, record);
  }

  // Table rows: their own record, or extra values for a section with the same identifier.
  for (const row of tables.records) {
    const id = normalizeId(row.id);
    const existing = byId.get(id);
    if (!existing) {
      const values = { ...row.values };
      if (kind === 'investment' && values.reference && categoryName === 'Fixed Deposit (FD)') setValue(values, 'details.FD reference number', values.reference);
      const record = { id, values, evidence: { ...row.evidence }, issues: [...(row.issues ?? [])], source_pages: [lines[row.line].page], source: 'table' };
      // Shared header fields (insurer, bank) apply to table rows that do not print them.
      const shared = kind === 'policy' ? extractPolicyFields(context.length ? context : lines.slice(0, row.line)) : extractInvestmentFields(context.length ? context : lines.slice(0, row.line), [], categoryName);
      for (const key of kind === 'policy' ? ['insurer', 'policy_type', 'frequency'] : ['institution']) {
        if (record.values[key] == null && shared.values[key] != null) {
          record.values[key] = shared.values[key];
          record.evidence[key] = { ...shared.evidence[key], source: 'document header' };
        }
      }
      records.push(record);
      byId.set(id, record);
      continue;
    }
    if (!existing.source_pages.includes(lines[row.line].page)) existing.source_pages.push(lines[row.line].page);
    if (existing.source === 'table' && !existing.issues.some((issue) => issue.code === 'DUPLICATE_RECORD')) {
      existing.issues.push({ message: 'Repeated table identifier merged into one record.', code: 'DUPLICATE_RECORD', review: false });
    }
    existing.issues.push(...(row.issues ?? []));
    const { details, ...fields } = row.values;
    const entries = [...Object.entries(fields), ...Object.entries(details ?? {}).map(([key, value]) => ['details.' + key, value])];
    for (const [key, value] of entries) {
      const current = getValue(existing.values, key);
      if (current == null || current === '') {
        setValue(existing.values, key, value);
        existing.evidence[key] = row.evidence[key];
      } else if (String(current) !== String(value) && key !== 'name') {
        existing.issues.push({ message: `Summary table and detail section disagree on ${FIELD_LABELS[key] ?? key.replace('details.', '')}: ${current} vs ${value}.`, code: 'CONFLICTING_VALUES', review: true });
      }
    }
  }

  // An investment with no printed name gets a descriptive label from its category and number (not a value).
  if (kind === 'investment') {
    for (const record of records) {
      if (!record.values.name && record.values.reference) {
        const label = SCHEMAS[schemaFor('investment', { categoryName })].label;
        record.values.name = `${label === 'Other investment' ? 'Investment' : label} ${record.values.reference}`;
        record.evidence.name = { value: record.values.name, page: null, text: null, source: 'label from category and number' };
      }
    }
  }

  // No identifier anywhere: one record from the whole document only if it clearly looks like one.
  if (!records.length) {
    const { values, evidence } = kind === 'policy' ? extractPolicyFields(lines) : extractInvestmentFields(lines, [], categoryName);
    const core = kind === 'policy' ? ['insurer', 'cover', 'premium', 'start_date'] : ['institution', 'invested', 'value', 'maturity_date'];
    if (core.filter((key) => values[key] != null).length >= 2) {
      records.push({ id: '', values, evidence, issues: [], source_pages: [...new Set(lines.map((line) => line.page))], source: 'document' });
    }
  }

  const identities = new Map();
  for (const record of records) {
    const id = record.id.replace(/[^A-Z0-9]/gi, '').toUpperCase();
    if (!id) continue;
    if (!identities.has(id)) identities.set(id, []);
    identities.get(id).push(record);
  }
  for (const matching of identities.values()) {
    if (matching.length < 2) continue;
    for (const record of matching) {
      record.issues.push({ message: 'Another record has the same identifier after normalisation.', code: 'AMBIGUOUS_IDENTITY', review: true });
    }
  }
  records.forEach((record) => applyTemplateProvider(record, template, lines));
  const validated = records.map((record) => validateStatementRecord(record, kind, categoryName, template?.required));
  return {
    version: RECORDS_VERSION,
    records: validated.map((record, index) => ({ ...record, candidate_index: index })),
    diagnostics: {
      tables: tables.records.length, sections: groups.reduce((sum, group) => sum + group.sections, 0),
      records: validated.length, needsReview: validated.filter((record) => record.status === 'NEEDS_REVIEW').length,
      unknown: !validated.length, unsupportedTables: tables.unsupported,
      unexpectedTotals: tables.unexpectedTotals,
      unknownProviderLayout: Boolean(validated.length && !template),
      template: template ? { id: template.id, version: template.version } : null,
    },
  };
}
