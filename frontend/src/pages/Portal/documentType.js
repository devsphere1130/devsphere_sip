// Rule-based document-type suggestion. Advisory only: it never decides what is imported, and it reads no values.
//
// Each type has signals: a pattern and a weight (3 = terminology specific to that document, 1 = supporting).
// A signal counts at most twice, so boilerplate repeated on every page cannot outweigh different evidence.
// Result: { type, label, status, confidence, candidates, reasons }.
//   status SUGGESTED    - one type clearly leads.
//   status NEEDS_REVIEW - two types are close; the user must choose.
//   status UNKNOWN      - too little evidence for any type.

export const DOCUMENT_TYPES = {
  MF_CAS: { label: 'Mutual Fund CAS', kind: 'holding' },
  LIFE: { label: 'Life Insurance', kind: 'policy', policyGroup: 'life' },
  HEALTH: { label: 'Health Insurance', kind: 'policy', policyGroup: 'health' },
  GENERAL: { label: 'General Insurance', kind: 'policy', policyGroup: 'general' },
  ULIP: { label: 'ULIP', kind: 'policy', policyGroup: 'life' },
  PPF: { label: 'PPF', kind: 'investment', category: 'Public Provident Fund (PPF)' },
  KVP: { label: 'KVP', kind: 'investment', category: 'Kisan Vikas Patra (KVP)' },
  FD: { label: 'Fixed Deposit', kind: 'investment', category: 'Fixed Deposit (FD)' },
  NSC: { label: 'NSC', kind: 'investment', category: 'National Savings Certificate (NSC)' },
  BONDS: { label: 'Bonds', kind: 'investment', category: 'Bonds' },
  PENSION: { label: 'Pension Scheme', kind: 'investment', category: 'Pension Schemes' },
  UNKNOWN: { label: 'Unknown', kind: null },
};

const SIGNALS = {
  MF_CAS: [
    [/consolidated\s+account\s+statement/gi, 3, 'Consolidated Account Statement'],
    [/closing\s+(?:unit\s+)?balance/gi, 3, 'Closing unit balance'],
    [/\bINF[A-Z0-9]{9}\b/g, 2, 'Mutual fund ISIN (INF…)'],
    [/\bfolio\b/gi, 1, 'Folio'],
    [/\b(?:CAMS|KFintech|Karvy|CDSL|NSDL|MF\s*Central)\b/gi, 1, 'Registrar or depository'],
    [/mutual\s+fund/gi, 1, 'Mutual fund'],
  ],
  ULIP: [
    [/unit[\s-]*linked/gi, 3, 'Unit linked'],
    [/\bULIP\b/g, 3, 'ULIP'],
    [/fund\s+value/gi, 2, 'Fund value'],
    [/\bpolicy\s+(?:no|number)\b/gi, 1, 'Policy number'],
  ],
  LIFE: [
    [/life\s+(?:insurance|assured)/gi, 3, 'Life insurance / life assured'],
    [/life\s+assurance/gi, 3, 'Life assurance'],
    [/protection\s+(?:plan|amount)|cover\s+(?:begins|ends)/gi, 1, 'Protection schedule'],
    [/sum\s+assured/gi, 3, 'Sum assured'],
    [/death\s+benefit/gi, 2, 'Death benefit'],
    [/maturity\s+benefit/gi, 2, 'Maturity benefit'],
    [/\b(?:term\s+plan|endowment|whole\s+life)\b/gi, 2, 'Term / endowment plan'],
    [/\bpolicy\s+(?:no|number)\b/gi, 1, 'Policy number'],
  ],
  HEALTH: [
    [/health\s+insurance|medi[\s-]?claim/gi, 3, 'Health insurance'],
    [/hospitali[sz]ation/gi, 2, 'Hospitalisation'],
    [/sum\s+insured/gi, 2, 'Sum insured'],
    [/cashless/gi, 1, 'Cashless'],
    [/room\s+rent/gi, 1, 'Room rent'],
    [/pre[\s-]*existing/gi, 1, 'Pre-existing disease'],
  ],
  GENERAL: [
    [/\b(?:motor|private\s+car|two[\s-]*wheeler)\b/gi, 3, 'Motor'],
    [/insured\s+declared\s+value|\bIDV\b/g, 3, 'IDV'],
    [/own\s+damage|third\s+party\s+liability/gi, 2, 'Own damage / third party'],
    [/travel\s+insurance|home\s+insurance|fire\s+insurance|burglary/gi, 3, 'Travel / home / fire insurance'],
    [/registration\s+(?:no|number)|engine\s+no|chassis/gi, 1, 'Vehicle details'],
  ],
  PPF: [
    [/public\s+provident\s+fund/gi, 3, 'Public Provident Fund'],
    [/\bPPF\b/g, 2, 'PPF'],
    [/subscriber/gi, 1, 'Subscriber'],
  ],
  KVP: [
    [/kisan\s+vikas\s+patra/gi, 3, 'Kisan Vikas Patra'],
    [/\bKVP\b/g, 2, 'KVP'],
    [/certificate\s*(?:no|number)|post office/gi, 1, 'Certificate / post office'],
  ],
  NSC: [
    [/national\s+savings?\s+certificate/gi, 3, 'National Savings Certificate'],
    [/\bNSC\b/g, 2, 'NSC'],
    [/issue\s+advice|subscription\s+(?:paid|date)/gi, 1, 'Certificate issue details'],
  ],
  FD: [
    [/fixed\s+deposit|term\s+deposit/gi, 3, 'Fixed / term deposit'],
    [/deposit\s+(?:advice|receipt|amount)/gi, 2, 'Deposit advice or amount'],
    [/\bFD\s*(?:no|number|a\/c)/gi, 2, 'FD number'],
    [/maturity\s+(?:value|amount)/gi, 1, 'Maturity value'],
    [/deposit\s+ticket|redemption\s+(?:date|proceeds)/gi, 1, 'Deposit / redemption details'],
    [/rate\s+of\s+interest|interest\s+rate/gi, 1, 'Interest rate'],
  ],
  BONDS: [
    [/\b(?:bonds?|debentures?|NCDs?)\b/gi, 2, 'Bond / debenture'],
    [/coupon(?:\s+rate)?/gi, 2, 'Coupon'],
    [/face\s+value/gi, 2, 'Face value'],
    [/sovereign\s+gold\s+bond/gi, 3, 'Sovereign Gold Bond'],
  ],
  PENSION: [
    [/\b(?:national pension system|pension scheme)\b/gi, 3, 'Pension scheme'],
    [/\bPRAN\b/gi, 3, 'PRAN'],
    [/\b(?:pension fund manager|retirement date)\b/gi, 2, 'Pension account details'],
  ],
};

const MIN_SCORE = 4;
const MIN_LEAD = 2;

export function classifyDocument(text) {
  const source = String(text ?? '');
  const scores = Object.entries(SIGNALS).map(([type, signals]) => {
    let score = 0;
    const reasons = [];
    for (const [pattern, weight, name] of signals) {
      const hits = Math.min(2, source.match(pattern)?.length ?? 0);
      if (hits) {
        score += weight * hits;
        reasons.push(name);
      }
    }
    return { type, score, reasons };
  });
  // An explicit product type is more specific than the life-insurance language shared by every ULIP schedule.
  const ulip = scores.find((entry) => entry.type === 'ULIP');
  if (ulip && /(?:product|plan)\s+type\s*[:：-]?\s*ULIP\b|\bunit[\s-]*linked\s+(?:insurance\s+)?plan\b/i.test(source)) {
    ulip.score += 12;
    ulip.reasons.unshift('Explicit ULIP product type');
  }
  scores.sort((a, b) => b.score - a.score);

  const [best, second] = scores;
  const candidates = scores.filter((entry) => entry.score >= MIN_SCORE).slice(0, 3)
    .map(({ type, score }) => ({ type, label: DOCUMENT_TYPES[type].label, score }));
  if (!best || best.score < MIN_SCORE) {
    return { type: 'UNKNOWN', label: DOCUMENT_TYPES.UNKNOWN.label, status: 'UNKNOWN', confidence: 0, candidates, reasons: [] };
  }
  const confidence = Math.round((best.score / (best.score + (second?.score ?? 0))) * 100) / 100;
  const status = best.score - (second?.score ?? 0) < MIN_LEAD ? 'NEEDS_REVIEW' : 'SUGGESTED';
  return {
    type: status === 'SUGGESTED' ? best.type : 'UNKNOWN',
    label: status === 'SUGGESTED' ? DOCUMENT_TYPES[best.type].label : 'Needs review',
    status, confidence, candidates, reasons: best.reasons,
  };
}

// Whether a suggestion agrees with what the user chose: true, false, or null when it cannot tell.
export function agreesWithSelection(suggestion, kind, categoryName = '') {
  if (!suggestion || suggestion.status !== 'SUGGESTED') return null;
  const info = DOCUMENT_TYPES[suggestion.type];
  if (suggestion.type === 'MF_CAS' && kind === 'investment') return categoryName === 'Mutual Funds';
  if (info.kind !== kind) return false;
  if (kind === 'investment' && info.category && categoryName) return info.category === categoryName;
  return true;
}
