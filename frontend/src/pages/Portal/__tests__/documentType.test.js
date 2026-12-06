// Synthetic snippets written for these tests; no real policy or account details.
import { describe, expect, it } from 'vitest';
import { agreesWithSelection, classifyDocument } from '../documentType.js';

const SAMPLES = {
  MF_CAS: `Consolidated Account Statement
CAMS / KFintech  Folio No : 111/1
Axis Mutual Fund  ISIN : INF846K01CH7
Closing Unit Balance: 100.000   ISIN : INF179K01590  Closing Unit Balance: 20.000`,
  LIFE: `Example Life Insurance Company Limited
Policy Number: 123456789  Life Assured: Example Person
Sum Assured: Rs 50,00,000  Death Benefit payable to nominee  Term Plan`,
  HEALTH: `Example Health Insurance Company Limited  Policy Schedule
Sum Insured 5,00,000  In-patient Hospitalization  Cashless facility
Room Rent: Single Private Room  Pre-existing disease waiting period 36 months  Mediclaim`,
  GENERAL: `Private Car Package Policy - Motor Insurance
Insured Declared Value (IDV) 4,50,000  Own Damage premium  Third Party Liability
Registration No MH00XX0000  Engine No 000000`,
  ULIP: `Example Life Unit Linked Insurance Plan (ULIP)
Policy Number 000111  Fund Value as on date 2,40,000  Unit Linked fund NAV`,
  PPF: `Public Provident Fund Account Passbook  PPF Account No 0000000000
Subscriber: Example Person  Deposits during the financial year`,
  KVP: `Kisan Vikas Patra certificate  KVP No. 00AA000000  Post Office Example`,
  FD: `Fixed Deposit Advice  FD Number 000000000  Deposit Amount Rs 1,00,000
Rate of Interest 7.10%  Maturity Value Rs 1,22,000`,
  NSC: `National Savings Certificate (VIII Issue)  NSC No 00BB000000  Amount 10,000`,
  BONDS: `Non-Convertible Debentures (NCD) allotment  Face Value 1,000  Coupon Rate 9.25%
Bonds held: 50`,
};

describe('document classifier', () => {
  for (const [type, text] of Object.entries(SAMPLES)) {
    it(`suggests ${type} for a typical ${type} document`, () => {
      const result = classifyDocument(text);
      expect(result.type).toBe(type);
      expect(result.status).toBe('SUGGESTED');
      expect(result.confidence).toBeGreaterThan(0.5);
      expect(result.reasons.length).toBeGreaterThan(0);
    });
  }

  it('returns UNKNOWN when there is too little evidence', () => {
    for (const text of ['', 'Invoice 42\nThank you for your order', 'Electricity bill for June']) {
      expect(classifyDocument(text)).toMatchObject({ type: 'UNKNOWN', status: 'UNKNOWN', confidence: 0 });
    }
  });

  it('returns NEEDS_REVIEW when two types are close', () => {
    const result = classifyDocument('Fixed Deposit. FD Number 123. Public Provident Fund. PPF passbook.');
    expect(result.status).toBe('NEEDS_REVIEW');
    expect(result.type).toBe('UNKNOWN');
    expect(result.candidates.map((item) => item.type)).toEqual(expect.arrayContaining(['FD', 'PPF']));
  });

  it('is not swamped by one phrase repeated on every page', () => {
    const boilerplate = 'Mutual fund investments are subject to market risks. '.repeat(50);
    expect(classifyDocument(boilerplate + SAMPLES.HEALTH).type).toBe('HEALTH');
  });

  it('reads no financial values', () => {
    const result = classifyDocument(SAMPLES.FD);
    expect(Object.keys(result).sort()).toEqual(['candidates', 'confidence', 'label', 'reasons', 'status', 'type']);
  });
});

describe('agreement with the user selection (advisory)', () => {
  const suggest = (type) => ({ type, status: 'SUGGESTED' });

  it('compares the suggestion with the chosen upload type', () => {
    expect(agreesWithSelection(suggest('MF_CAS'), 'holding')).toBe(true);
    expect(agreesWithSelection(suggest('MF_CAS'), 'investment', 'Mutual Funds')).toBe(true);
    expect(agreesWithSelection(suggest('MF_CAS'), 'policy')).toBe(false);
    expect(agreesWithSelection(suggest('HEALTH'), 'policy')).toBe(true);
    expect(agreesWithSelection(suggest('FD'), 'investment', 'Fixed Deposit (FD)')).toBe(true);
    expect(agreesWithSelection(suggest('FD'), 'investment', 'Public Provident Fund (PPF)')).toBe(false);
  });

  it('cannot tell when the type is unknown or needs review', () => {
    expect(agreesWithSelection({ type: 'UNKNOWN', status: 'UNKNOWN' }, 'holding')).toBeNull();
    expect(agreesWithSelection({ type: 'UNKNOWN', status: 'NEEDS_REVIEW' }, 'policy')).toBeNull();
  });
});
