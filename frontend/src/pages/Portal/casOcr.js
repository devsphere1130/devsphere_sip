import { isValidIsin } from './financialValues.js';

// Scout text only selects pages. Holdings are always parsed from embedded text or full-resolution OCR.
export function casPageScore(text) {
  if (/\b(?:portfolio|holdings?|investment)\s+summary\b/i.test(text)) return 4;
  if (/\bclosing\s+(?:unit\s+balance|units|balance)\b/i.test(text)) return 3;
  if (/\bisin\b/i.test(text) && /\b(?:folio|nav)\b/i.test(text)) return 2;
  return /\b(?:statement\s+(?:date|period)|period\s+from)\b/i.test(text) ? 1 : 0;
}

export function casScoutPages(imagePages) {
  const pages = [...imagePages];
  return [...new Set([
    ...pages.slice(0, 2), ...pages.slice(-8),
    ...[0.2, 0.4, 0.6, 0.8].map((portion) => pages[Math.floor((pages.length - 1) * portion)]),
  ])].filter(Boolean);
}

export function targetedCasPages(embeddedPages, imagePages, scoutText, repairPages) {
  const imageSet = new Set(imagePages);
  const repairSet = new Set(repairPages);
  const scores = embeddedPages.map((text, index) => casPageScore(scoutText.get(index + 1) || text));
  const candidates = new Map();
  function prioritize(page, score) {
    if (page < 1 || page > scores.length) return;
    candidates.set(page, Math.max(score, candidates.get(page) ?? 0));
  }
  scores.forEach((score, index) => {
    const page = index + 1;
    if (score && (imageSet.has(page) || repairSet.has(page))) prioritize(page, score + 4);
    if (score >= 2) {
      for (const neighbor of [page - 1, page + 1]) {
        if (imageSet.has(neighbor)) prioritize(neighbor, score + 2);
      }
    }
  });
  for (const page of repairSet) prioritize(page, repairSet.size === scores.length ? 0 : 5);
  for (const page of [...imageSet].slice(-8)) prioritize(page, 3);
  for (const page of [...imageSet].slice(0, 2)) prioritize(page, 4);
  return [...candidates].sort((left, right) => right[1] - left[1]).map(([page]) => page);
}

const reliable = (row) => row.status === 'OK' && Number.isFinite(row.units) && row.units > 0;
const completeness = (row) => [isValidIsin(row.isin), Boolean(row.folio), row.statement_nav != null].filter(Boolean).length;

export function casOcrPages(cas, pageNumbers) {
  if (!cas.holdings.length || cas.diagnostics.unmatchedClosingLines) return pageNumbers;
  return new Set(cas.holdings.filter((row) => !reliable(row) || completeness(row) < 3)
    .map((row) => row.source_page).filter(Boolean));
}

// Require a real improvement without losing holdings or changing the known balances.
export function preferOcrCas(original, scanned) {
  const recovered = scanned.holdings.filter(reliable);
  const matched = new Set();
  for (const row of original.holdings) {
    const matching = recovered.filter((candidate) => !matched.has(candidate)
      && (isValidIsin(row.isin) ? candidate.isin === row.isin : candidate.name.toLowerCase() === row.name.toLowerCase())
      && (!row.folio || candidate.folio === row.folio)
      && candidate.units === row.units
      && ['statement_nav', 'cost', 'statement_date'].every((key) => row[key] == null || candidate[key] === row[key])
      && (row.evidence.market_value?.value == null || candidate.evidence.market_value?.value === row.evidence.market_value.value)
      && completeness(candidate) >= completeness(row));
    if (matching.length !== 1) return false;
    matched.add(matching[0]);
  }
  if (scanned.holdings.some((row) => !matched.has(row) && (!reliable(row) || !isValidIsin(row.isin) || !row.folio))) return false;
  const score = (rows) => rows.reduce((total, row) => total + (reliable(row) ? 4 + completeness(row) : 0), 0);
  return score(scanned.holdings) > score(original.holdings);
}
