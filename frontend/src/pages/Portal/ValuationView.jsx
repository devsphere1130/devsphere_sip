import { Badge, Signed } from './components.jsx';
import { dateLabel, money, toCalendarDate } from './data.js';
import { parsePlainNumber } from './financialValues.js';
import { formatNav, valuationLabel, valuationMoney } from './valuation.js';

export function InvestmentValue({ row: { data, valuation, category_name: category }, basis }) {
  const showLatest = basis === 'latest' || (basis !== 'statement' && valuation?.current_value != null);
  if (showLatest) {
    return <>{valuationMoney(valuation?.current_value)}
      {valuation?.valuation_date && <small>{valuation.inputs?.latest_nav && <>AMFI NAV {formatNav(valuation.inputs.latest_nav)} &middot; </>}
        {dateLabel(valuation.valuation_date)}</small>}</>;
  }
  const statementNav = [valuation?.inputs?.statement_nav, data.details?.['Statement NAV']]
    .map((value) => parsePlainNumber(String(value ?? '').trim()))
    .find((value) => Number.isFinite(value) && value > 0);
  const statementDate = valuation?.statement_date ?? toCalendarDate(data.details?.['Statement date']);
  const mutualFund = category === 'Mutual Funds' || valuation?.product_category === 'Mutual Funds';
  if (valuation?.statement_value == null && data.value == null && !statementNav && !mutualFund) return valuationMoney(null);
  return <>{valuation?.statement_value == null ? money(data.value) : valuationMoney(valuation.statement_value)}
    <small>{statementNav ? 'Statement NAV ' + formatNav(statementNav) : mutualFund ? 'Statement NAV not recorded' : 'Statement value'}
      {statementDate && <> &middot; {dateLabel(statementDate)}</>}</small></>;
}

export function ValuationStatus({ status }) {
  const tone = status === 'VERIFIED' ? 'green' : status === 'NEEDS_REVIEW' ? 'red' : 'gold';
  return <Badge tone={tone}>{valuationLabel(status)}</Badge>;
}

const rateSource = ({ name, url } = {}) => url ? <a href={url} target="_blank" rel="noreferrer">{name}</a> : name;

export function valuationEntries(result) {
  if (!result) return [];
  const { current_value, statement_value, comparison, statement_date, valuation_date, method, rate_source, status, maturity, coupon } = result;
  return [
    ['Statement value', valuationMoney(statement_value)], ['Statement date', dateLabel(statement_date)],
    ['Calculated value', valuationMoney(current_value)], ['Valuation date', dateLabel(valuation_date)],
    ...(result.inputs?.latest_nav ? [['Latest AMFI NAV', formatNav(result.inputs.latest_nav)], ['Statement units', result.inputs.units]] : []),
    ['Change from statement', <Signed value={comparison}>{valuationMoney(comparison)}</Signed>], ['Method', method], ['Rate or price source', rateSource(rate_source ?? undefined)],
    ['Valuation status', <ValuationStatus status={status} />],
    ...(maturity ? [['Contractual maturity as stated', valuationMoney(maturity.stated_value)],
      ['Calculated maturity', valuationMoney(maturity.calculated_value)], ['Maturity date', dateLabel(maturity.date)],
      ['Maturity calculation status', <ValuationStatus status={maturity.status} />]] : []),
    ...(coupon ? [['Coupon payment', valuationMoney(coupon.payment)], ['Accrued coupon interest', valuationMoney(coupon.accrued_interest)],
      ['Coupon accrual date', dateLabel(coupon.date)], ['Coupon terms source', coupon.source]] : []),
  ];
}

export function ValuationNotes({ result }) {
  if (!result) return null;
  const messages = [...result.warnings, ...result.missing_requirements.map((item) => `Required: ${item}`)];
  return messages.length ? <ul>{messages.map((message) => <li key={message}>{message}</li>)}</ul> : null;
}
