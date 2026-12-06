// Reads policy and investment details out of statement text.
// The text comes from pdf.js with table cells separated by tabs (see textLines in pdf.js), or from OCR.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// A date standing on its own (not part of a longer code such as a policy number like OG-24-1234-5678).
const DATE = String.raw`(?<![\w-])(?:\d{1,2}(?:st|nd|rd|th)?[\s./-]+(?:[A-Za-z]{3,9}|\d{1,2})[\s.,/-]+\d{4}|\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})(?![\w-])`;
const DATE_RANGE = new RegExp(String.raw`(${DATE})\s*(?:to|till|until|-|–)\s*(${DATE})`, 'i');
const isUrl = (value) => /https?:\/\/|www\.|\.com\b|@/i.test(value);

const iso = (year, month, day) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10) : null;
};

// Returns the first calendar date found in the text as YYYY-MM-DD (day-first, as Indian statements are written).
export function parseDate(value) {
  for (const [match] of String(value ?? '').matchAll(new RegExp(DATE, 'g'))) {
    let parts = match.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (parts) return iso(+parts[1], +parts[2], +parts[3]);
    parts = match.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s./-]*([A-Za-z]{3,9}|\d{1,2})[\s.,/-]*(\d{4})$/);
    if (parts) {
      const month = /\d/.test(parts[2]) ? +parts[2] : MONTHS.indexOf(parts[2].slice(0, 3).toLowerCase()) + 1;
      const result = month > 0 && iso(+parts[3], month, +parts[1]);
      if (result) return result;
      continue;
    }
    parts = match.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/);
    const month = parts ? MONTHS.indexOf(parts[1].slice(0, 3).toLowerCase()) + 1 : 0;
    const result = month > 0 && iso(+parts[3], month, +parts[2]);
    if (result) return result;
  }
  return null;
}

// Returns the first rupee amount in the text, understanding "5 Lakh" / "1.5 Cr".
export function parseAmount(value, minimum = 0) {
  const pattern = /(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr\b|l\b)?/gi;
  for (const [, digits, unit] of String(value ?? '').matchAll(pattern)) {
    let amount = Number(digits.replaceAll(',', ''));
    if (/^l/i.test(unit || '')) amount *= 100000;
    if (/^c/i.test(unit || '')) amount *= 10000000;
    if (Number.isFinite(amount) && amount >= minimum) return Math.round(amount * 100) / 100;
  }
  return null;
}

// ---- Lines with page numbers -------------------------------------------------------------------------------
// `lines` everywhere below is [{ text, page }]. Pages are counted from 1; a plain string is one page per '\f'.
export function toLines(input) {
  const pages = Array.isArray(input) ? input : String(input ?? '').split('\f');
  const lines = [];
  pages.forEach((page, index) => {
    for (const text of String(page ?? '').split('\n')) if (text.trim()) lines.push({ text, page: index + 1 });
  });
  return lines;
}

const evidence = (value, line, text, source = 'label') => ({ value, page: line?.page ?? null, text: text ?? null, source });

// Finds "Label <separator> value" where the label starts a line or a table cell. Strict mode needs a colon,
// dash or cell gap after the label; loose mode (a fallback) also accepts a space, but only after a capitalised
// label and before a value that does not start in lower case, so running sentences are not read as fields.
export function findAllFields(lines, labels, accept = (value) => value || null, { strictOnly = false, allowUnseparated = false } = {}) {
  const found = [];
  const strictSeparator = String.raw`(?:[:：–-]|\t)`;
  const modes = strictOnly
    ? [[false, strictSeparator], ...(allowUnseparated ? [[true, String.raw`(?:[:：–-]|\t| )`]] : [])]
    : [[false, strictSeparator], [true, String.raw`(?:[:：–-]|\t| )`]];
  for (const [loose, separator] of modes) {
    // Label cells often join two names with a slash ("Product / Plan Name", "Policy Type / Subtype"): either side may
    // be the known label. The trailing "/ name" is only allowed when a tab or colon ends the label cell.
    const prefix = String.raw`(?:[A-Za-z][\w()&'-]*(?: [\w()&'-]+){0,3}[ ]*\/[ ]*)?`;
    const suffix = loose ? '' : String.raw`(?:[ ]*\/[ ]*[A-Za-z][\w()&'-]*(?: [\w()&'-]+){0,3})?`;
    const pattern = new RegExp(String.raw`(?:^|\t)[ ]*(${prefix}(?:${labels})${suffix}[ ]*(?:\([^)\n]{0,40}\))?)[ ]*${separator}[ \t]*([^\t\n]+)`, 'gi');
    lines.forEach((line, index) => {
      for (const match of line.text.matchAll(pattern)) {
        if (loose && (!/^[A-Z]/.test(match[1]) || /^[a-z]/.test(match[2]))) continue;
        if (/^[/&|]/.test(match[2].trim())) continue; // the label continues ("Product / Plan Name"); not a value
        if (loose && allowUnseparated && !/^(?:(?:Rs\.?|INR|₹)\s*)?\d|^[A-Z][a-z]{2,9}\.?\s+\d/i.test(match[2])) continue;
        const value = accept(match[2].trim());
        if (value != null && value !== '' && !(allowUnseparated && found.some((item) => item.index === index && item.value === value))) {
          found.push({ value, index, line, text: match[0].trim(), loose });
        }
      }
    });
    if (found.length && !allowUnseparated) break;
  }
  return found;
}

export function findField(lines, labels, accept) {
  const [first] = findAllFields(lines, labels, accept);
  return first ? evidence(first.value, first.line, first.line.original ?? first.text) : null;
}

function labelled(text, labels, accept) {
  return findField(toLines(text), labels, accept)?.value ?? null;
}

function findInLines(lines, pattern) {
  for (const line of lines) {
    const match = line.text.match(pattern);
    if (match) return { match, line };
  }
  return null;
}

const cells = (text) => text.split('\t').map((cell) => cell.trim()).filter(Boolean);

// For tables printed as a header row followed by value rows, returns the amount below a matching header.
function amountBelowHeader(lines, header, minimum) {
  for (let index = 0; index < lines.length; index++) {
    if (!header.test(lines[index].text)) continue;
    for (const line of lines.slice(index + 1, index + 7)) {
      const row = cells(line.text);
      const last = row.at(-1);
      if (row.length > 1 && last && /^(?:₹|Rs\.?)?\s*\d[\d,]*(?:\.\d+)?$/.test(last)) {
        const amount = parseAmount(last, minimum);
        if (amount != null) return evidence(amount, line, line.text.trim(), 'table');
      }
    }
  }
  return null;
}

function mostCommon(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

export function frequencyOf(value) {
  if (/single|one[\s-]*time|lump/i.test(value)) return 'Single';
  if (/half|semi/i.test(value)) return 'Half-yearly';
  if (/quarter/i.test(value)) return 'Quarterly';
  if (/month/i.test(value)) return 'Monthly';
  if (/annual|yearly|\byear\b/i.test(value)) return 'Yearly';
  return null;
}

export function policyTypeOf(value) {
  if (/health|medi[- ]?claim|hospital/i.test(value)) return 'Health';
  if (/\bulip\b|unit[\s-]*linked/i.test(value)) return 'ULIP';
  if (/motor|vehicle|car\b|two[\s-]*wheeler|bike/i.test(value)) return 'Motor';
  if (/travel/i.test(value)) return 'Travel';
  if (/personal accident/i.test(value)) return 'Personal Accident';
  if (/\blife\b|term plan|endowment/i.test(value)) return 'Life';
  return null;
}

// Guesses the policy category from how often each kind of cover is mentioned.
function guessPolicyType(text) {
  const signals = {
    Health: /health insurance|mediclaim|hospitali[sz]ation|cashless|room rent/gi,
    Motor: /\bmotor\b|\bIDV\b|vehicle|registration no|own damage|third party liability/gi,
    ULIP: /\bULIP\b|unit[\s-]*linked|fund value|NAV/gi,
    Travel: /travel insurance|trip|passport|overseas/gi,
    'Personal Accident': /personal accident (?:policy|insurance)|accidental death benefit/gi,
    Life: /life insurance|life assured|sum assured|death benefit|maturity benefit|term (?:plan|insurance)/gi,
  };
  const scores = Object.entries(signals).map(([type, pattern]) => [type, text.match(pattern)?.length ?? 0]);
  const [type, score] = scores.sort((a, b) => b[1] - a[1])[0];
  return score >= 3 ? type : '';
}

const COMPANY = /\b((?:[A-Z][\w&.]*\s+){0,5}?(?:(?:Life\s+)?Insurance|Assurance)\s+(?:(?:Company|Co\.)\s*(?:Limited|Ltd\.?)|(?:Limited|Ltd\.?)|Corporation\s+of\s+India(?:\s+Limited)?))/g;

function insurerName(lines) {
  const label = findField(lines, String.raw`Insurer(?:'s)?\s+Name|Name of (?:the )?Insurer|Insurer|Insurance Company|Insurance Provider|Company Name`,
    (value) => !isUrl(value) && /[A-Za-z]{3}/.test(value) && value.length <= 90 && !HEADERISH.test(value.trim())
      && !/^(?:limited|ltd|company|co\b|of\b|and\b)/i.test(value) ? value.replace(/[.,]$/, '') : null);
  if (label) return label;
  const found = [];
  for (const line of lines) {
    for (const [, name] of line.text.matchAll(COMPANY)) {
      const clean = name.replace(/\s+/g, ' ').replace(/\.$/, '').trim();
      if (!/^(?:For|On|Of|The|By|And|Formerly|Insurance|Assurance)\b/.test(clean)) found.push({ clean, line });
    }
  }
  const best = mostCommon(found.map((item) => item.clean));
  const where = found.find((item) => item.clean === best);
  return best ? evidence(best, where.line, best, 'company name') : null;
}

const IDENTIFIER = (value) => value.match(/\b[A-Za-z0-9][A-Za-z0-9/-]*\d[A-Za-z0-9/-]*\b/)?.[0] ?? null;
// A value that is itself a column heading ("To Date", "Insurer Name") is a table header, not data.
const HEADERISH = /^(?:[A-Za-z]+\s+){0,2}(?:date|name|number|no\.?|amount|details?|type|code|period|status|value)$/i;
const SHORT_TEXT = (max) => (value) => !isUrl(value) && /[A-Za-z]{3}/.test(value) && value.length <= max && !HEADERISH.test(value.trim()) ? value : null;
// Cross-references ("Refer Nominee Section in Policy Schedule", "As per schedule") are not values.
const NOT_REFERENCE = (accept) => (value) => (/^(?:refer|see|as per|please refer|mentioned|given)\b/i.test(value.trim()) ? null : accept(value));
// A person's name: 2 to 6 capitalised words of letters, dots or apostrophes.
const PERSON = (value) => (/^(?:(?:Mr|Mrs|Ms|Dr|Shri|Smt)\.?\s+)?[A-Z][A-Za-z.']*(?:\s+[A-Z][A-Za-z.']*){1,5}$/.test(value.trim())
  && !HEADERISH.test(value.trim()) ? value.trim() : null);
const PERCENT = (value) => {
  const match = value.match(/(\d{1,2}(?:\.\d+)?)\s*%?/);
  const rate = match ? Number(match[1]) : null;
  return rate != null && rate > 0 && rate <= 30 ? String(rate) : null;
};
const AMOUNT = (minimum) => (value) => parseAmount(value, minimum);
const COUNT = (value) => value.match(/\b(\d{1,3})\b/)?.[1] ?? null;
const asText = (item) => (item ? { ...item, value: String(item.value) } : null);

export const POLICY_ID_LABELS = String.raw`Policy\s*(?:No\.?|Number|#)|Certificate\s*(?:No\.?|Number)`;
export const INVESTMENT_ID_LABELS = String.raw`(?:FD|Fixed\s+Deposit|Deposit|Term\s+Deposit|Account|A\/c|PPF\s+Account|Certificate|Receipt|Bond|Folio)\s*(?:No\.?|Number|#)|ISIN|PRAN(?:\s*(?:No\.?|Number|#))?`;
export const identifierOf = IDENTIFIER;

// Field rules -------------------------------------------------------------------------------------------------
// Each returns { values, evidence }: values in the shape the import serializers accept (core fields + details),
// evidence per field as { value, page, text, source }. A field that is not found is left out, never guessed.
// `context` lines (a document header shared by several records) are searched only when the record has none.

function pick(record, context, finder) {
  return finder(record) ?? (context.length ? finder(context) : null);
}

export function extractPolicyFields(lines, context = []) {
  const ev = {};
  const set = (key, item) => { if (item && item.value != null && item.value !== '') ev[key] = item; };
  set('number', pick(lines, context, (source) => findField(source, POLICY_ID_LABELS, IDENTIFIER)));
  set('insurer', pick(lines, context, insurerName));
  set('name', findField(lines, String.raw`Name of (?:Your |the )?(?:Plan|Product|Policy)|Plan Name|Product Name|Policy Name|Plan|Product`,
    (value) => !isUrl(value) && /[A-Za-z]{3}/.test(value) && value.length <= 120 && !/^(?:individual|floater|yes|no)\b/i.test(value) ? value : null)
    ?? (() => { const hit = findInLines(lines, /purchasing\s+(.{3,80}?)\s+Plan\b/i); return hit ? evidence(hit.match[1], hit.line, hit.match[0], 'sentence') : null; })());
  const allText = lines.map((line) => line.text).join('\n');
  // "Policy Type" also names subtypes ("Individual"); only values that map to a known category count here.
  const typed = findField(lines, String.raw`Type of (?:Policy|Insurance)|Insurance Type|Product Type|Line of Business|Policy Category|Policy Type|Category`, policyTypeOf);
  const guessed = guessPolicyType(allText) || (context.length ? guessPolicyType(context.map((line) => line.text).join('\n')) : '');
  set('policy_type', typed ?? (guessed ? { value: guessed, page: null, text: null, source: 'inferred from wording' } : null));
  set('plan_type', findField(lines, String.raw`Plan Type|Policy Type|Cover Type|Type of Cover|Policy Plan`, (value) => !isUrl(value) && value.length <= 60 ? value : null));
  set('cover', findField(lines, String.raw`(?:Base |Total |Basic )?Sum (?:Insured|Assured)|Cover(?:age)? Amount|Insured Declared Value|IDV`, AMOUNT(1000))
    ?? amountBelowHeader(lines, /\t[^\t]*Sum\s+(?:Insured|Assured)\s*(?:\([^)]*\))?\s*$/i, 1000)
    ?? (() => { const hit = findInLines(lines, /Sum\s+(?:Insured|Assured)[^\n\d₹]{0,40}((?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d+)?\s*(?:lakhs?|lacs?|crores?|cr)?)/i); return hit ? evidence(parseAmount(hit.match[1], 1000), hit.line, hit.match[0], 'sentence') : null; })());
  set('premium', findField(lines, String.raw`Total Premium(?: Payable| Paid| Amount)?|Total Amount Paid|Gross Premium|Premium Amount|Instal?lment Premium|Renewal Premium|Premium Payable|Premium Paid|Amount Paid|Annual Premium|Modal Premium`, AMOUNT(100))
    ?? amountBelowHeader(lines, /\bTotal\s*$/i, 100)
    ?? (() => { const hit = findInLines(lines, /premium of\s*((?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d+)?)/i); return hit ? evidence(parseAmount(hit.match[1], 100), hit.line, hit.match[0], 'sentence') : null; })());
  set('frequency', findField(lines, String.raw`Premium Payment Frequency|Premium Payment Mode|Premium (?:Payment )?Mode|Premium Frequency|Payment Frequency|Mode of Payment|Payment Mode|Frequency`, frequencyOf));
  const period = findAllFields(lines, String.raw`Period of (?:Insurance|Cover)|(?:Policy|Insurance|Cover) Period|Policy Term`, (value) => value.match(DATE_RANGE))[0];
  const range = period ?? (() => { const hit = findInLines(lines, DATE_RANGE); return hit ? { value: hit.match, line: hit.line, text: hit.match[0] } : null; })();
  set('start_date', findField(lines, String.raw`(?:Policy )?Start Date|Risk Start Date|Inception Date|Date of (?:Commencement|Inception)|(?:Policy )?Commencement Date|Valid From|Period From|From`, parseDate)
    ?? (range && parseDate(range.value[1]) ? evidence(parseDate(range.value[1]), range.line, range.text, 'period') : null));
  set('maturity_date', findField(lines, String.raw`(?:Policy )?End Date|Policy End|(?:Policy )?Expiry Date|Date of Expiry|Maturity Date|Date of Maturity|Valid (?:Thru|Through|Till|Upto|Up to|To)|Period To|To`, parseDate)
    ?? (range && parseDate(range.value[2]) ? evidence(parseDate(range.value[2]), range.line, range.text, 'period') : null));
  if (ev.start_date && ev.maturity_date && ev.start_date.value === ev.maturity_date.value) delete ev.maturity_date;
  // An explicit next-due label wins over a combined "Policy End / Renewal Date" cell printed earlier.
  set('renewal', findField(lines, String.raw`Next Premium Due(?: Date)?|Next Due Date|Premium Due Date`, parseDate)
    ?? findField(lines, String.raw`Due Date|(?:Next )?Renewal (?:Due )?Date`, parseDate));

  // Details by policy type.
  const details = {};
  const detail = (name, item) => { if (item) { details[name] = String(item.value); ev[`details.${name}`] = item; } };
  const type = ev.policy_type?.value;
  detail('Policyholder', pick(lines, context, (source) => findField(source, String.raw`Name of (?:the )?(?:Policy\s*holder|Proposer)|Policy\s*holder(?:'s)?(?: Name)?|Proposer(?: Name)?|Insured Name`, PERSON)));
  if (type === 'Life' || type === 'ULIP') {
    detail('Life assured', findField(lines, String.raw`(?:Name of )?Life Assured|Life Insured`, PERSON));
    detail('Nominee details', findField(lines, String.raw`Nominee(?: Name)?`, NOT_REFERENCE(SHORT_TEXT(80))));
    detail('Death benefit (₹)', asText(findField(lines, String.raw`Death Benefit`, AMOUNT(1000))));
    detail('Policy term (years)', findField(lines, String.raw`Policy Term(?: \(years\))?|Term`, (value) => (/^\d{1,2}\s*(?:years?|yrs?)?$/i.test(value.trim()) ? value.match(/\d{1,2}/)[0] : null)));
    detail('Riders', findField(lines, String.raw`Riders?|Benefits? Opted`, SHORT_TEXT(150)));
  }
  if (type === 'Health') {
    const members = findField(lines, String.raw`(?:No\.? of )?(?:Insured )?Members(?: Covered)?|Persons Covered|Covered Members`, COUNT)
      ?? (() => { const hit = findInLines(lines, /\((\d{1,2})\s*-\s*Insured\)/i); return hit ? evidence(hit.match[1], hit.line, hit.match[0], 'plan type') : null; })()
      ?? (() => {
        // Schedules that list "Member 1", "Member 2", ... one per row.
        const listed = lines.filter((line) => /^\s*(?:Insured )?Member\s*\d{1,2}\s*(?:\t|:)/i.test(line.text));
        return listed.length ? evidence(String(listed.length), listed[0], listed.map((line) => line.text.trim()).join(' | '), 'member list') : null;
      })();
    detail('Insured members', members);
    detail('Nominee details', findField(lines, String.raw`Nominee(?: Name)?`, NOT_REFERENCE(SHORT_TEXT(80))));
    detail('Riders', findField(lines, String.raw`Riders?|Add-?ons?|Benefits? Opted`, SHORT_TEXT(150)));
    detail('Health plan type', findField(lines, String.raw`Plan Type|Policy Type|Cover Type`, (value) => (/floater/i.test(value) ? 'Family floater' : /individual/i.test(value) ? 'Individual' : null)));
    detail('Deductible (₹)', findField(lines, String.raw`(?:Aggregate )?Deductible`, (value) => (/^no\b|^nil\b|^na\b/i.test(value) ? 'None' : parseAmount(value, 1) != null ? String(parseAmount(value, 1)) : null)));
    detail('Co-payment (%)', findField(lines, String.raw`Co-?pay(?:ment)?`, (value) => (/^0\s*%|^nil|^no\b/i.test(value) ? '0' : PERCENT(value))));
    detail('Room rent limit', findField(lines, String.raw`Room Rent(?: Limit)?|Room Category`,
      (value) => (/room|single|twin|private|any|sum insured|%|₹|rs\.?|\d/i.test(value) ? SHORT_TEXT(80)(value) : null)));
  }
  if (['Motor', 'Travel', 'Personal Accident', 'Other'].includes(type)) {
    detail('Vehicle registration', findField(lines, String.raw`(?:Vehicle )?Registration (?:No\.?|Number)`, IDENTIFIER));
    detail('Insured asset / risk', findField(lines, String.raw`Make\s*\/\s*Model|Vehicle(?: Make)?|Insured Property|Risk Location|Destination|Property Address`, SHORT_TEXT(120)));
  }
  if (type === 'ULIP') {
    detail('ULIP fund name', findField(lines, String.raw`Fund Name|Fund Option|Investment Fund`, SHORT_TEXT(100)));
    detail('Fund units', findField(lines, String.raw`(?:No\.? of )?Units(?: Held)?|Fund Units`, (value) => (/^\d[\d,]*(?:\.\d+)?$/.test(value.replace(/\s/g, '')) ? value.replace(/[,\s]/g, '') : null)));
    detail('Current NAV (₹)', findField(lines, String.raw`(?:Fund |Unit )?NAV|Unit Price`, (value) => (parseAmount(value, 0.01) != null ? String(parseAmount(value, 0.01)) : null)));
    detail('NAV date', findField(lines, String.raw`NAV Date|Valuation Date|NAV as on|Fund Value as on`, parseDate));
    detail('Fund value (₹)', asText(findField(lines, String.raw`(?:Total )?Fund Value|Policy Fund Value|Value of Units`, AMOUNT(1))));
  }
  const values = Object.fromEntries(Object.entries(ev).filter(([key]) => !key.startsWith('details.')).map(([key, item]) => [key, item.value]));
  if (Object.keys(details).length) values.details = details;
  return { values, evidence: ev };
}

export function extractInvestmentFields(lines, context = [], categoryName = '') {
  const ev = {};
  const set = (key, item) => { if (item && item.value != null && item.value !== '') ev[key] = item; };
  set('reference', findField(lines, INVESTMENT_ID_LABELS, IDENTIFIER));
  set('name', findField(lines, String.raw`(?:Account|Certificate|Scheme|Product|Plan|Deposit|Fund|Bond|Security)\s*Name|Name of (?:the )?(?:Scheme|Plan|Product|Security)|Scheme|Product|Plan`, SHORT_TEXT(85)));
  set('institution', pick(lines, context, (source) => findField(source, String.raw`Bank(?: Name)?|Post Office|Institution|Provider|Fund House|AMC|Issuer(?: Name)?|Branch`, SHORT_TEXT(85))));
  set('invested', findField(lines, String.raw`Principal(?: Amount)?|Deposit Amount|Investment Amount|Amount Invested|Purchase Amount|Total Deposits?|Total Contributions?|Invested Amount|Denomination|Allotment Amount|Purchase Value`, AMOUNT(1)));
  // Statement balances only. A maturity amount is a future figure and is kept as a detail, not as current value.
  set('value', findField(lines, String.raw`Current (?:Balance|Value)|Closing Balance|Fund Value|Present Value|Market Value|Balance(?: as on [^:\t]{0,20})?|Accrued Value|Outstanding Balance`, AMOUNT(1)));
  set('maturity_date', findField(lines, String.raw`Maturity Date|Date of Maturity|Due Date|Expected Retirement Date|Redemption Date`, parseDate));
  set('investment_date', findField(lines, String.raw`(?:Deposit|Investment|Opening|Purchase|Issue|Start|Account Opening|Allotment|Value) Date|Date of (?:Deposit|Investment|Issue|Purchase|Opening|Allotment)`, parseDate));

  const details = {};
  const detail = (name, item) => { if (item) { details[name] = String(item.value); ev[`details.${name}`] = item; } };
  const rate = findField(lines, String.raw`Rate of Interest|Interest Rate|ROI|Coupon(?: Rate)?`, PERCENT);
  const maturityAmount = asText(findField(lines, String.raw`Maturity (?:Amount|Value)|Amount on Maturity`, AMOUNT(1)));
  const statementDate = pick(lines, context, (source) => findField(source, String.raw`Statement Date|As on|As of|Balance as on|Statement as on`, parseDate));
  const id = ev.reference?.value;
  if (categoryName === 'Fixed Deposit (FD)') {
    detail('FD reference number', id ? ev.reference : null);
    detail('Principal amount', asText(ev.invested));
    detail('Interest rate (%)', rate);
    detail('Start date', ev.investment_date);
    detail('Interest payout frequency', findField(lines, String.raw`Interest Payout(?: Frequency)?|Payout Frequency|Interest Payment|Payout`, SHORT_TEXT(40)));
    detail('Maturity amount', maturityAmount);
    detail('Statement date', statementDate);
  } else if (categoryName === 'Public Provident Fund (PPF)') {
    detail('PPF account reference', id ? ev.reference : null);
    detail('Account opening date', ev.investment_date);
    detail('Financial year', findField(lines, String.raw`Financial Year|FY`, (value) => value.match(/\b(20\d{2}\s*[-–/]\s*(?:20)?\d{2})\b/)?.[1] ?? null));
    detail('Total deposits', asText(ev.invested));
    detail('Current balance', asText(ev.value));
    detail('Interest rate (%)', rate);
    detail('Interest rate effective date', findField(lines, String.raw`Interest Rate Effective Date|Rate Effective Date`, parseDate));
    detail('Statement date', statementDate);
  } else if (categoryName === 'Kisan Vikas Patra (KVP)' || categoryName === 'National Savings Certificate (NSC)') {
    detail('Certificate number', id ? ev.reference : null);
    detail('Post office', findField(lines, String.raw`Post Office|Issuing Office|Office of Issue`, SHORT_TEXT(85)));
    detail('Purchase amount', asText(ev.invested));
    detail('Purchase date', ev.investment_date);
    if (categoryName.includes('NSC')) detail('Interest rate (%)', rate);
    detail('Maturity amount', maturityAmount);
  } else if (categoryName === 'Bonds') {
    detail('Issuer', ev.institution);
    detail('ISIN', findField(lines, String.raw`ISIN`, (value) => value.match(/\bIN[A-Z0-9]{10}\b/)?.[0] ?? null));
    detail('Face value', asText(findField(lines, String.raw`Face Value(?: per (?:Bond|Unit))?`, AMOUNT(1))));
    detail('Quantity', findField(lines, String.raw`Quantity|No\.? of (?:Bonds|Units|Debentures)`, (value) => value.match(/^\d[\d,]*$/)?.[0]?.replace(/,/g, '') ?? null));
    detail('Coupon rate (%)', rate);
    detail('Credit rating', findField(lines, String.raw`(?:Credit )?Rating`, (value) => value.match(/\b(?:AAA|AA[+-]?|A[+-]?|BBB[+-]?|Sovereign)(?![A-Za-z+-])/i)?.[0] ?? null));
    detail('Statement date', statementDate);
  } else if (categoryName === 'Pension Schemes') {
    set('name', findField(lines, String.raw`Pension Scheme Name|Pension Plan Name`, SHORT_TEXT(85)));
    set('institution', ev.institution ?? pick(lines, context, (source) => findField(source, String.raw`Pension Fund Manager|Pension Provider`, SHORT_TEXT(85))));
    detail('Contribution amount', asText(findField(lines, String.raw`Contribution Amount|Regular Contribution`, AMOUNT(1))));
    detail('Contribution frequency', findField(lines, String.raw`Contribution Frequency|Contribution Cycle`, SHORT_TEXT(40)));
    detail('Statement date', statementDate);
  }
  const values = Object.fromEntries(Object.entries(ev).filter(([key]) => !key.startsWith('details.')).map(([key, item]) => [key, item.value]));
  if (Object.keys(details).length) values.details = details;
  return { values, evidence: ev, extras: { rate, maturityAmount, statementDate } };
}

// Single-record wrappers (kept for existing callers and tests) ---------------------------------------------------

export function extractPolicy(text) {
  const { values } = extractPolicyFields(toLines(text));
  if (!values.number && !values.insurer) return [];
  return [{
    name: values.name ?? '', number: values.number ?? '', insurer: values.insurer ?? '',
    policy_type: values.policy_type ?? '', plan_type: values.plan_type ?? '',
    cover: values.cover ?? null, premium: values.premium ?? null, frequency: values.frequency ?? '',
    start_date: values.start_date ?? null, maturity_date: values.maturity_date ?? null, renewal: values.renewal ?? null,
  }];
}

export function extractInvestment(text) {
  const lines = toLines(text);
  const { values } = extractInvestmentFields(lines);
  // Earlier behaviour: a maturity amount counted as value when no balance was printed.
  const value = values.value ?? findField(lines, String.raw`Maturity (?:Amount|Value)`, AMOUNT(1))?.value ?? null;
  return values.name || values.invested != null || value != null
    ? [{
      name: values.name ?? '', institution: values.institution ?? '', reference: values.reference ?? '',
      invested: values.invested ?? null, value, investment_date: values.investment_date ?? null, maturity_date: values.maturity_date ?? null,
    }]
    : [];
}

export { labelled };
