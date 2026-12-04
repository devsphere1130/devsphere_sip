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

// Finds "Label <separator> value" where the label starts a line or a table cell.
// Strict mode needs a colon, dash or cell gap after the label; loose mode (used as a fallback) also accepts a space.
function labelled(text, labels, accept = (value) => value || null) {
  for (const [loose, separator] of [[false, String.raw`(?:[:：–-]|\t)`], [true, String.raw`(?:[:：–-]|\t| )`]]) {
    const pattern = new RegExp(String.raw`(?:^|\t)[ ]*((?:${labels})[ ]*(?:\([^)\n]{0,40}\))?)[ ]*${separator}[ \t]*([^\t\n]+)`, 'gim');
    for (const match of text.matchAll(pattern)) {
      // Without a colon or cell gap, only trust a capitalised label followed by a value, not running sentence text.
      if (loose && (!/^[A-Z]/.test(match[1]) || /^[a-z]/.test(match[2]))) continue;
      const value = accept(match[2].trim());
      if (value != null && value !== '') return value;
    }
  }
  return null;
}

const cells = (line) => line.split('\t').map((cell) => cell.trim()).filter(Boolean);

// For tables printed as a header row followed by value rows, returns the amount below a matching header.
function amountBelowHeader(text, header, minimum) {
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    if (!header.test(lines[index])) continue;
    for (const line of lines.slice(index + 1, index + 7)) {
      const row = cells(line);
      const last = row.at(-1);
      if (row.length > 1 && last && /^(?:₹|Rs\.?)?\s*\d[\d,]*(?:\.\d+)?$/.test(last)) {
        const amount = parseAmount(last, minimum);
        if (amount != null) return amount;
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

function frequencyOf(value) {
  if (/single|one[\s-]*time|lump/i.test(value)) return 'Single';
  if (/half|semi/i.test(value)) return 'Half-yearly';
  if (/quarter/i.test(value)) return 'Quarterly';
  if (/month/i.test(value)) return 'Monthly';
  if (/annual|yearly|\byear\b/i.test(value)) return 'Yearly';
  return null;
}

function policyTypeOf(value) {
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

function insurerName(text) {
  const label = labelled(text, String.raw`Insurer(?:'s)?\s+Name|Name of (?:the )?Insurer|Insurer|Insurance Company|Insurance Provider|Company Name`,
    (value) => !isUrl(value) && /[A-Za-z]{3}/.test(value) && value.length <= 90
      && !/^(?:limited|ltd|company|co\b|of\b|and\b)/i.test(value) ? value.replace(/[.,]$/, '') : null);
  if (label) return label;
  const companies = [...text.matchAll(/\b((?:[A-Z][\w&.]*\s+){0,4}?(?:Insurance|Assurance)\s+(?:(?:Company|Co\.)\s*(?:Limited|Ltd\.?)|Corporation\s+of\s+India(?:\s+Limited)?))/g)]
    .map(([, name]) => name.replace(/\s+/g, ' ').replace(/\.$/, '').trim())
    .filter((name) => !/^(?:For|On|Of|The|By|And|Formerly|Insurance|Assurance)\b/.test(name));
  return mostCommon(companies);
}

export function extractPolicy(text) {
  const number = labelled(text, String.raw`Policy\s*(?:No\.?|Number|#)|Certificate\s*(?:No\.?|Number)`,
    (value) => value.match(/\b[A-Za-z0-9][A-Za-z0-9/-]*\d[A-Za-z0-9/-]*\b/)?.[0] ?? null);
  const insurer = insurerName(text);
  if (!number && !insurer) return [];

  const name = labelled(text, String.raw`Name of (?:Your |the )?(?:Plan|Product|Policy)|Plan Name|Product Name|Policy Name|Plan|Product`,
    (value) => !isUrl(value) && /[A-Za-z]{3}/.test(value) && value.length <= 120 && !/^(?:individual|floater|yes|no)\b/i.test(value) ? value : null)
    || text.match(/purchasing\s+(.{3,80}?)\s+Plan\b/i)?.[1] || '';
  const labelledType = labelled(text, String.raw`Type of (?:Policy|Insurance)|Insurance Type|Product Type|Line of Business|Policy Category|Category`, policyTypeOf);
  const planType = labelled(text, String.raw`Plan Type|Policy Type|Cover Type|Type of Cover|Policy Plan`,
    (value) => !isUrl(value) && value.length <= 60 ? value : null) || '';

  const cover = labelled(text, String.raw`(?:Base |Total |Basic )?Sum (?:Insured|Assured)|Cover(?:age)? Amount|Insured Declared Value|IDV`,
    (value) => parseAmount(value, 1000))
    ?? amountBelowHeader(text, /\t[^\t]*Sum\s+(?:Insured|Assured)\s*(?:\([^)]*\))?\s*$/i, 1000)
    ?? parseAmount(text.match(/Sum\s+(?:Insured|Assured)[^\n\d₹]{0,40}((?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d+)?\s*(?:lakhs?|lacs?|crores?|cr)?)/i)?.[1], 1000);

  const premium = labelled(text, String.raw`Total Premium(?: Payable| Paid| Amount)?|Total Amount Paid|Gross Premium|Premium Amount|Instal?lment Premium|Renewal Premium|Premium Payable|Premium Paid|Amount Paid`,
    (value) => parseAmount(value, 100))
    ?? amountBelowHeader(text, /\bTotal\s*$/i, 100)
    ?? parseAmount(text.match(/premium of\s*((?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d+)?)/i)?.[1], 100);

  const frequency = labelled(text, String.raw`Premium Payment Frequency|Premium Payment Mode|Premium (?:Payment )?Mode|Premium Frequency|Payment Frequency|Mode of Payment|Payment Mode|Frequency`, frequencyOf)
    || frequencyOf(text.match(/Premium Payment\s*\n\s*(Single|Yearly|Annual|Monthly|Quarterly|Half[- ]?Yearly)\b/i)?.[1] ?? '') || '';

  const period = labelled(text, String.raw`Period of (?:Insurance|Cover)|(?:Policy|Insurance|Cover) Period|Policy Term`,
    (value) => value.match(DATE_RANGE)) ?? text.match(DATE_RANGE);
  const start = labelled(text, String.raw`(?:Policy )?Start Date|Risk Start Date|Inception Date|Date of (?:Commencement|Inception)|(?:Policy )?Commencement Date|Valid From|Period From|From`, parseDate)
    ?? parseDate(period?.[1]);
  const end = labelled(text, String.raw`(?:Policy )?End Date|(?:Policy )?Expiry Date|Date of Expiry|Maturity Date|Date of Maturity|Valid (?:Thru|Through|Till|Upto|Up to|To)|Period To|To`, parseDate)
    ?? parseDate(period?.[2]);
  const renewal = labelled(text, String.raw`Next Premium Due(?: Date)?|Next Due Date|Premium Due Date|Due Date|(?:Next )?Renewal (?:Due )?Date`, parseDate);

  return [{
    name, number: number || '', insurer,
    policy_type: labelledType || guessPolicyType(text),
    plan_type: planType,
    cover, premium, frequency,
    start_date: start, maturity_date: end && end !== start ? end : null, renewal,
  }];
}

export function extractInvestment(text) {
  const name = labelled(text, String.raw`(?:Account|Certificate|Scheme|Product|Plan|Deposit|Fund)\s*Name|Name of (?:the )?(?:Scheme|Plan|Product)|Scheme|Product|Plan`,
    (value) => !isUrl(value) && /[A-Za-z]{3}/.test(value) && value.length <= 85 ? value : null) || '';
  const institution = labelled(text, String.raw`Bank(?: Name)?|Post Office|Institution|Provider|Fund House|AMC|Issuer|Branch`,
    (value) => !isUrl(value) && /[A-Za-z]{3}/.test(value) && value.length <= 85 ? value : null) || '';
  const invested = labelled(text, String.raw`Principal(?: Amount)?|Deposit Amount|Investment Amount|Amount Invested|Purchase Amount|Total Deposits?|Total Contributions?|Invested Amount`,
    (value) => parseAmount(value, 1));
  const value = labelled(text, String.raw`Current (?:Balance|Value)|Closing Balance|Fund Value|Present Value|Market Value|Maturity (?:Amount|Value)|Balance`,
    (amount) => parseAmount(amount, 1));
  const maturity = labelled(text, String.raw`Maturity Date|Date of Maturity|Due Date|Expected Retirement Date`, parseDate);
  const start = labelled(text, String.raw`(?:Deposit|Investment|Opening|Purchase|Issue|Start|Account Opening) Date|Date of (?:Deposit|Investment|Issue|Purchase)`, parseDate);
  const reference = labelled(text, String.raw`Account\s*(?:No\.?|Number)|Certificate\s*(?:No\.?|Number)|Folio\s*(?:No\.?|Number)|PRAN|Reference\s*(?:No\.?|Number)|FD\s*(?:No\.?|Number)`,
    (found) => found.match(/\b[A-Za-z0-9][A-Za-z0-9/-]*\d[A-Za-z0-9/-]*\b/)?.[0] ?? null) || '';
  return name || invested != null || value != null
    ? [{ name, institution, reference, invested, value, investment_date: start, maturity_date: maturity }]
    : [];
}
