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

  it('renders statement, current estimate, source, and review status in the existing investment table', () => {
    const row = { id: 1, category_name: 'Fixed Deposit (FD)', data: { name: 'Deposit', value: 8000 },
      valuation: { statement_value: '5000.00', current_value: '5500.00', comparison: '500.00',
        valuation_date: '2025-03-31', status: 'ESTIMATED', method: 'FD simple interest',
        rate_source: { name: 'Bank deposit advice' } } };
    const markup = renderToStaticMarkup(<InvestmentTable rows={[row]} onView={() => {}} />);
    for (const text of ['₹5,000.00', '₹5,500.00', '₹500.00', 'Bank deposit advice', 'FD simple interest', 'Estimated']) {
      expect(markup).toContain(text);
    }
    expect(markup).not.toContain('₹8,000.00');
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
    expect(headers).toEqual(['Investment', 'Category', 'Invested', 'Current Value', 'Difference', 'Investment Date',
      'Maturity', 'Source', 'Actions']);
    expect(markup.match(/<table>/g)).toHaveLength(1);
    expect(markup).toContain('Example fund');
    expect(markup).toContain('PPF account');
    expect(markup).toContain('12 Apr 2018');
    expect(markup).toContain('₹15,000.00<small>Statement value</small>');
  });
});
