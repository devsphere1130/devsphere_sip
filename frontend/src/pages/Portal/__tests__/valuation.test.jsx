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
    expect(currentTotalLabel([record('STALE', '99.99')])).toBe('Unavailable');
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
});
