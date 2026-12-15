import { extractionFormFields } from './recordSchemas.js';

// Page targeting is deliberately label based. These are search aliases only; value parsing remains in
// statementText.js/casText.js so selecting a page can never manufacture a field value.
const FIELD_ALIASES = {
  policy_type: [/\b(?:policy|insurance|product)\s+(?:category|type)\b/i, /\bline\s+of\s+business\b/i],
  number: [/\bpolicy\s*(?:no\.?|number|#)\b/i, /\bcertificate\s*(?:no\.?|number)\b/i],
  name: [/(?:product|plan|policy|scheme|fund|deposit|bond|security)\s+name/i, /name\s+of\s+(?:(?:your|the)\s+)?(?:plan|product|scheme|policy)/i],
  insurer: [/\b(?:insurer|insurance company|insurance provider|name of (?:the )?insurer)\b/i],
  plan_type: [/\b(?:plan|policy|cover)\s+type\b/i, /\btype\s+of\s+(?:policy|cover)\b/i],
  cover: [/\bsum\s+(?:insured|assured)\b/i, /\b(?:cover(?:age)?\s+amount|insured declared value|IDV)\b/i],
  premium: [/\b(?:total|gross|annual|modal|renewal|instal?lment)\s+premium(?: payable| paid| amount)?\b/i, /\bpremium\s+(?:payable|paid|amount|details)\b/i, /\bamount paid\b/i],
  frequency: [/\b(?:premium\s+)?(?:payment\s+)?(?:frequency|mode)\b/i, /\bmode\s+of\s+payment\b/i],
  renewal: [/\b(?:next\s+premium|renewal|next)\s+due(?:\s+date)?\b/i],
  maturity_date: [/\b(?:maturity|expiry|policy end|end|redemption|retirement)\s+date\b/i, /\bdate\s+of\s+(?:maturity|expiry)\b/i],
  start_date: [/\b(?:policy|risk)?\s*(?:start|commencement|inception)\s+date\b/i, /\bdate\s+of\s+(?:commencement|inception)\b/i],
  institution: [/\b(?:bank|institution|provider|fund house|AMC|issuer|post office)(?:\s+name)?\b/i],
  reference: [/\b(?:FD|deposit|account|a\/c|PPF account|certificate|receipt|folio|PRAN)\s*(?:no\.?|number|#|reference)?\b/i, /\bISIN\b/i],
  investment_date: [/\b(?:deposit|investment|opening|purchase|issue|start|allotment|value)\s+date\b/i, /\bdate\s+of\s+(?:deposit|investment|issue|purchase|opening|allotment)\b/i],
  invested: [/\b(?:principal|deposit|investment|purchase|allotment)\s+amount\b/i, /\b(?:amount invested|total deposits?|total contributions?|purchase value)\b/i],
  value: [/\b(?:current|closing|present|market|fund|accrued|statement)\s+(?:balance|value)\b/i, /\boutstanding balance\b/i],
  amc: [/\bAMC\s+name\b/i, /\bmutual fund\b/i],
  folio: [/\bfolio\s*(?:no\.?|number)?\b/i],
  isin: [/\bISIN\b/i, /\bINF[A-Z0-9]{9}\b/i],
  units: [/\bclosing\s+(?:unit\s+balance|units|balance)\b/i, /\bunits?\s+(?:held|balance)\b/i],
  statement_nav: [/\b(?:statement|closing|valuation)\s+NAV\b/i, /\bNAV\s+(?:as\s+of|as\s+on|on)\b/i],
  statement_date: [/\bstatement\s+date\b/i, /\b(?:statement|balance)\s+as\s+(?:on|of)\b/i],
  cost: [/\b(?:cost|amount invested|invested amount|purchase value)\b/i],
  market_value: [/\b(?:market|current|valuation)\s+value\b/i],
  'Policyholder': [/\b(?:policy\s*holder|proposer|insured name)\b/i],
  'Life assured': [/\b(?:life assured|life insured)\b/i],
  'Nominee details': [/\bnominee(?: name| details)?\b/i],
  'Death benefit (₹)': [/\bdeath benefit\b/i],
  'Riders': [/\b(?:riders?|benefits? opted|add-?ons?)\b/i],
  'Policy term (years)': [/\bpolicy term\b/i],
  'Insured members': [/\b(?:insured )?members?(?: covered)?\b/i, /\bpersons covered\b/i],
  'Health plan type': [/\b(?:plan|policy|cover) type\b/i, /\b(?:individual|family floater)\b/i],
  'Room rent limit': [/\broom rent(?: limit)?\b/i, /\broom category\b/i],
  'Co-payment (%)': [/\bco-?pay(?:ment)?\b/i],
  'Deductible (₹)': [/\b(?:aggregate )?deductible\b/i],
  'Waiting period': [/\bwaiting period\b/i],
  'ULIP fund name': [/\b(?:fund name|fund option|investment fund)\b/i],
  'Fund units': [/\b(?:fund units|units held)\b/i],
  'Current NAV (₹)': [/\b(?:fund|unit|current)?\s*NAV\b/i, /\bunit price\b/i],
  'NAV date': [/\b(?:NAV|valuation) date\b/i, /\bNAV as on\b/i],
  'Fund value (₹)': [/\b(?:total|policy)?\s*fund value\b/i, /\bvalue of units\b/i],
  'Vehicle registration': [/\b(?:vehicle )?registration\s*(?:no\.?|number)\b/i],
  'Insured asset / risk': [/\b(?:insured property|risk location|vehicle make|make\s*\/\s*model|destination)\b/i],
  'Scheme category': [/\bscheme category\b/i, /\basset class\b/i],
  'Units': [/\bclosing\s+(?:unit\s+balance|units|balance)\b/i, /\bunits?\s+(?:held|balance)\b/i],
  'Statement NAV': [/\b(?:statement|closing|valuation)\s+NAV\b/i, /\bNAV\s+(?:as\s+of|as\s+on|on)\b/i],
  'Statement date': [/\bstatement\s+date\b/i, /\b(?:statement|balance)\s+as\s+(?:on|of)\b/i],
  'Purchase NAV': [/\bpurchase NAV\b/i],
  'Current NAV': [/\bcurrent NAV\b/i],
  'Interest rate (%)': [/\b(?:rate of interest|interest rate|ROI)\b/i],
  'Maturity amount': [/\bmaturity\s+(?:amount|value)\b/i, /\bamount on maturity\b/i],
  'Financial year': [/\bfinancial year\b/i, /\bFY\b/i],
  'Credit rating': [/\b(?:credit )?rating\b/i],
  'Quantity': [/\bquantity\b/i, /\bno\.? of (?:bonds|units|debentures)\b/i],
  'Face value': [/\bface value\b/i],
  'Coupon rate (%)': [/\bcoupon(?: rate)?\b/i],
};

const escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const leafKey = (key) => key.startsWith('details.') ? key.slice(8) : key;

function fallbackPattern(label) {
  const words = label.replace(/[₹()/%]/g, ' ').split(/[^A-Za-z0-9]+/).filter((word) => word.length > 1);
  return words.length ? new RegExp(`\\b${words.map(escapePattern).join('\\s+')}\\b`, 'i') : null;
}

export function policyTypeFromSuggestion(suggestion) {
  return ({ LIFE: 'Life', HEALTH: 'Health', GENERAL: 'Other', ULIP: 'ULIP' })[suggestion?.type] ?? '';
}

export function targetFieldDefinitions(kind, categoryName, suggestion) {
  const policyType = kind === 'policy' ? policyTypeFromSuggestion(suggestion) : '';
  return extractionFormFields(kind, { categoryName, policyType }).map((field) => {
    const leaf = leafKey(field.key);
    const fallback = fallbackPattern(field.label);
    const aliases = [...(FIELD_ALIASES[field.key] ?? []), ...(FIELD_ALIASES[leaf] ?? [])];
    return { ...field, patterns: aliases.length ? aliases : (fallback ? [fallback] : []) };
  });
}

function markerScore(text, kind, categoryName) {
  if (kind === 'holding' || categoryName === 'Mutual Funds') {
    if (/\bportfolio\s+(?:valuation|summary)|\bholdings?\s+summary/i.test(text)) return 12;
    if (/\bclosing\s+(?:unit\s+balance|units|balance)\b/i.test(text)) return 10;
    if (/\bISIN\b/i.test(text) && /\bfolio\b/i.test(text)) return 8;
    return 0;
  }
  if (kind === 'policy') return /\b(?:policy|certificate)\s*(?:no\.?|number|#)\b/i.test(text) ? 10 : 0;
  return /\b(?:FD|deposit|account|a\/c|certificate|receipt|bond|folio|PRAN)\s*(?:no\.?|number|#|reference)\b|\bISIN\b/i.test(text) ? 9 : 0;
}

function recordIdentifiers(text, kind) {
  const pattern = kind === 'policy'
    ? /\b(?:policy|certificate)\s*(?:no\.?|number|#)\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]*\d[A-Z0-9/-]*)/gi
    : /\b(?:FD|deposit|account|a\/c|certificate|receipt|bond|folio|PRAN)\s*(?:no\.?|number|#|reference)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]*\d[A-Z0-9/-]*)/gi;
  return [...text.matchAll(pattern)].map((match) => match[1].replace(/[^A-Z0-9]/gi, '').toUpperCase());
}

export function analyseFieldPages(pageTexts, fields, { kind, categoryName = '', supplementalText = new Map() } = {}) {
  return pageTexts.map((embedded, index) => {
    const page = index + 1;
    const text = supplementalText.get(page) || embedded || '';
    const matchedFields = fields.filter((field) => field.patterns.some((pattern) => pattern.test(text))).map((field) => field.key);
    const required = fields.filter((field) => field.required && matchedFields.includes(field.key)).length;
    const marker = markerScore(text, kind, categoryName);
    const score = required * 8 + (matchedFields.length - required) * 2 + marker;
    const strong = marker > 0 && matchedFields.length >= 2
      || required >= 2
      || (kind === 'holding' || categoryName === 'Mutual Funds') && marker >= 10;
    return { page, matchedFields, required, marker, score, strong, recordIds: recordIdentifiers(text, kind), readable: /[\p{L}\p{N}]/u.test(text) };
  }).sort((left, right) => right.score - left.score || right.required - left.required || left.page - right.page);
}

export function groupTargetPages(pages) {
  const ordered = [...new Set(pages)].sort((a, b) => a - b);
  const groups = [];
  for (const page of ordered) {
    const previous = groups.at(-1);
    if (previous && previous.end + 1 === page) {
      previous.end = page;
      previous.pages.push(page);
    } else {
      groups.push({ start: page, end: page, pages: [page] });
    }
  }
  return groups;
}

export function selectTargetPages(pageTexts, fields, {
  kind, categoryName = '', supplementalText = new Map(), maxPages = 8, exclude = [], onlyKeys = [],
} = {}) {
  const excluded = new Set(exclude);
  const wanted = new Set(onlyKeys.length ? onlyKeys : fields.filter((field) => field.required).map((field) => field.key));
  const ranked = analyseFieldPages(pageTexts, fields, { kind, categoryName, supplementalText })
    .filter((entry) => !excluded.has(entry.page) && entry.score > 0);
  const selected = [];
  const covered = new Set();
  const add = (entry) => {
    if (!entry || selected.includes(entry.page) || selected.length >= maxPages) return;
    selected.push(entry.page);
    entry.matchedFields.forEach((key) => covered.add(key));
  };

  // CAS pages can each represent a different scheme, so keep every strong page within the cap. For other forms,
  // retain the strongest page for each distinct printed record identifier; repeated policy-booklet pages do not
  // earn another OCR pass merely because they repeat the same policy number.
  const retainEveryStrongPage = kind === 'holding' || categoryName === 'Mutual Funds';
  if (retainEveryStrongPage && !onlyKeys.length) ranked.filter((entry) => entry.strong).forEach(add);
  else if (!onlyKeys.length) {
    const retainedIds = new Set();
    for (const entry of ranked.filter((candidate) => candidate.strong)) {
      const unseen = entry.recordIds.filter((id) => !retainedIds.has(id));
      if (!unseen.length) continue;
      add(entry);
      unseen.forEach((id) => retainedIds.add(id));
    }
  }
  while (selected.length < maxPages && [...wanted].some((key) => !covered.has(key))) {
    const missing = new Set([...wanted].filter((key) => !covered.has(key)));
    const next = ranked.filter((entry) => !selected.includes(entry.page))
      .map((entry) => {
        const distance = selected.length ? Math.min(...selected.map((page) => Math.abs(page - entry.page))) : Infinity;
        return { entry, gain: entry.matchedFields.filter((key) => missing.has(key)).length, nearby: distance <= 3 };
      })
      .sort((left, right) => right.gain - left.gain || Number(right.nearby) - Number(left.nearby) || right.entry.score - left.entry.score)[0];
    if (!next?.gain) break;
    add(next.entry);
  }
  if (!selected.length) ranked.slice(0, Math.min(3, maxPages)).forEach(add);
  selected.sort((a, b) => a - b);
  return {
    pages: selected,
    groups: groupTargetPages(selected),
    ranked,
    coveredFields: [...covered],
    unresolvedFields: [...wanted].filter((key) => !covered.has(key)),
  };
}

// A bounded, deterministic sample for image-only documents. Subsequent calls can exclude pages already sampled.
export function preliminaryPages(total, { exclude = [], limit = 8 } = {}) {
  const excluded = new Set(exclude);
  const preferred = [1, 2, total, total - 1, total - 2, Math.round(total * 0.25), Math.round(total * 0.5), Math.round(total * 0.75)];
  const evenly = Array.from({ length: Math.min(total, limit * 3) }, (_, index) => Math.round(1 + index * (total - 1) / Math.max(1, Math.min(total, limit * 3) - 1)));
  return [...new Set([...preferred, ...evenly])].filter((page) => page >= 1 && page <= total && !excluded.has(page)).slice(0, limit);
}

const recordValues = (record) => record?.values ?? record ?? {};
const valueAt = (values, key) => key.startsWith('details.') ? values.details?.[key.slice(8)] : values[key];
const identityOf = (record) => {
  const values = recordValues(record);
  return String(record?.id || values.number || values.reference
    || `${values.isin || values.details?.ISIN || values.name || ''}|${values.folio || values.details?.['Folio number'] || ''}`)
    .replace(/[^A-Za-z0-9|]/g, '').toUpperCase();
};
// Free-wording fields (e.g. policy subtype) legitimately differ between OCR and embedded text; never flag them.
const SUBJECTIVE_FIELDS = new Set(['plan_type']);
const comparable = (value) => typeof value === 'number' ? value : String(value ?? '').replace(/[^A-Za-z0-9.]/g, '').toUpperCase();
const sameValue = (left, right) => typeof left === 'number' && typeof right === 'number'
  ? Math.abs(left - right) <= Math.max(1e-6, Math.abs(left) * 1e-6) : comparable(left) === comparable(right);

function matchingRecord(record, embeddedRecords) {
  const identity = identityOf(record);
  const exact = identity && embeddedRecords.find((candidate) => identityOf(candidate) === identity);
  return exact ?? (embeddedRecords.length === 1 ? embeddedRecords[0] : null);
}

// Marks where a field came from and compares OCR-parsed values with independently parsed embedded text.
export function crossCheckRecords(records, embeddedRecords, scans, usedOcrPages) {
  return records.map((record) => {
    const embedded = matchingRecord(record, embeddedRecords);
    const evidence = Object.fromEntries(Object.entries(record.evidence ?? {}).map(([key, proof]) => {
      if (!proof) return [key, proof];
      const scan = proof.page && scans.get(proof.page);
      if (!scan || !usedOcrPages.has(proof.page)) return [key, { ...proof, acquisition: 'embedded' }];
      const embeddedProof = embedded?.evidence?.[key];
      const embeddedValue = embeddedProof?.value ?? valueAt(recordValues(embedded), key);
      const embeddedCheck = embeddedValue == null || embeddedValue === '' ? 'not_found'
        : SUBJECTIVE_FIELDS.has(leafKey(key)) ? 'not_compared'
        : sameValue(proof.value, embeddedValue) ? 'matched' : 'conflict';
      return [key, {
        ...proof, acquisition: 'ocr', ocr_confidence: scan.confidence, embedded_check: embeddedCheck,
        ...(embeddedCheck === 'conflict' ? { embedded_value: embeddedValue } : {}),
      }];
    }));
    const conflicts = Object.entries(evidence).filter(([, proof]) => proof?.embedded_check === 'conflict');
    if (!conflicts.length) return { ...record, evidence };
    const labels = conflicts.map(([key]) => leafKey(key)).join(', ');
    const message = `OCR and embedded PDF text disagree for ${labels}. Check the source page.`;
    const issues = record.values
      ? [...(record.issues ?? []), { message, code: 'OCR_TEXT_CONFLICT', review: true }]
      : [...(record.issues ?? []), message];
    return { ...record, evidence, issues, status: 'NEEDS_REVIEW' };
  });
}

export function unresolvedRecordFields(rows, fields) {
  const unresolved = new Map();
  const add = (field, reason, row) => {
    const id = `${field.key}|${reason}`;
    if (!unresolved.has(id)) unresolved.set(id, { key: field.key, label: field.label, reason, records: [] });
    if (row) unresolved.get(id).records.push(row);
  };
  if (!rows.length) {
    fields.filter((field) => field.required).forEach((field) => add(field, 'missing'));
    return [...unresolved.values()];
  }
  rows.forEach((row, index) => {
    const values = recordValues(row);
    for (const field of fields) {
      const value = valueAt(values, field.key);
      const proof = row.evidence?.[field.key];
      if (field.required && (value == null || value === '')) add(field, 'missing', index + 1);
      else if (proof?.embedded_check === 'conflict') add(field, 'conflict', index + 1);
      else if (proof?.ocr_confidence != null && proof.ocr_confidence < 60) add(field, 'low_confidence', index + 1);
    }
  });
  return [...unresolved.values()];
}

