import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InvestmentTable } from '../Investments.jsx';
import { currentTotalLabel, valuationMoney } from '../valuation.js';

describe('portal valuation presentation', () => {
  it('formats Indian currency without losing precision or treating missing amounts as zero', () => {
    expect(valuationMoney('12345678901234567890.05')).toBe('₹1,23,45,67,89,01,23,45,67,890.05');
    expect(valuationMoney('-123456.50')).toBe('-₹1,23,456.50');
    expect(valuationMoney('0.00')).toBe('₹0.00');
    expect(valuationMoney(null)).toBe('Unavailable');
  });

  it('totals exact paise from current estimates and verified values only', () => {
    const record = (status, value) => ({ valuation: { status, current_value: value } });
    expect(currentTotalLabel([record('STALE', '99.99')])).toBe('No current value recorded');
    expect(currentTotalLabel([record('ESTIMATED', '0.10'), record('VERIFIED', '0.20'), record('STALE', '99.99')]))
      .toBe('₹0.30 known');
  });

  it('keeps both values and the valuation date visible without a source column', () => {
    const row = { id: 1, category_name: 'Fixed Deposit (FD)', data: { name: 'Deposit', value: 8000 },
      valuation: { statement_value: '5000.00', current_value: '5500.00', comparison: '500.00',
        valuation_date: '2025-03-31', status: 'ESTIMATED', method: 'FD simple interest',
        rate_source: { name: 'Bank deposit advice' } } };
    const markup = renderToStaticMarkup(<InvestmentTable rows={[row]} onView={() => {}} />);
    for (const text of ['₹5,000.00', '₹5,500.00', '₹500.00', '31 Mar 2025']) {
      expect(markup).toContain(text);
    }
    expect(markup).not.toContain('\u20b98,000.00');
    expect(markup).not.toContain('Bank deposit advice');
  });

  it('shows missing statement NAV separately from the latest quote', () => {
    const row = { id: 1, category_name: 'Mutual Funds', data: { name: 'Example fund', value: 47631.97 },
      valuation: { statement_value: '47631.97', current_value: '51544.32', inputs: { latest_nav: '108.534' },
        statement_date: '2026-10-31', valuation_date: '2026-12-11' } };
    const markup = renderToStaticMarkup(<InvestmentTable rows={[row]} listing onView={() => {}} />);
    expect(markup).toContain('Statement NAV not recorded');
    expect(markup).toContain('AMFI NAV ' + '\u20B9108.534');
    expect(markup).toContain('31 Oct 2026');
  });

  it('shows both categories in one listing and labels a statement balance when no current valuation is available', () => {
    const rows = [
      { id: 1, category_name: 'Mutual Funds', document: 1, data: { name: 'Example fund', reference: '123/01',
        details: { Units: '42.5', 'Statement NAV': '100.25' } } },
      { id: 2, category_name: 'Public Provident Fund (PPF)', data: { name: 'PPF account', value: 15000, investment_date: '2018-04-12',
        details: { 'PPF account reference': '98765', 'Interest rate (%)': '7.1' } } },
    ];
    const markup = renderToStaticMarkup(<InvestmentTable rows={rows} listing onView={() => {}} />);
    const headers = [...markup.matchAll(/<th scope="col">(.*?)<\/th>/g)].map((match) => match[1]);
    expect(headers).toEqual(['Investment', 'Category', 'Invested', 'Statement NAV / Value', 'Latest NAV / Value', 'Difference', 'Investment Date',
      'Maturity', 'Actions']);
    expect(markup.match(/<table>/g)).toHaveLength(1);
    expect(markup).toContain('Example fund');
    expect(markup).toContain('Statement NAV ' + '\u20B9100.25');
    expect(markup).toContain('PPF account');
    expect(markup).toContain('12 Apr 2018');
    expect(markup).toContain('₹15,000.00<small>Statement value</small>');
  });
});
