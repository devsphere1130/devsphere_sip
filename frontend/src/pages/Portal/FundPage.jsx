import { useEffect, useState } from 'react';
import { ArrowRight, Target } from 'lucide-react';
import { portalRequest } from './api.js';
import { confirmDelete, successAlert } from './alerts.js';
import { ErrorText, Field, Heading, Metrics, Modal, Panel, Select, Table } from './components.jsx';
import { dateLabel, memberName, money } from './data.js';
import { formatNav, valuationMoney } from './valuation.js';
import { parsePlainNumber } from './financialValues.js';

export const isMutualFund = (row) => row?.category_name === 'Mutual Funds';

const TYPES = [['sip', 'SIP'], ['purchase', 'Lumpsum purchase'], ['redemption', 'Redemption']];
const unitFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 4 });
const formatUnits = (value) => value == null ? '—' : unitFormat.format(Number(value));
const localToday = () => new Date().toLocaleDateString('en-CA');
// valuationMoney takes a decimal string with at most two places.
const paise = (value) => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value).toFixed(2);
const percent = (part, whole) => Number(whole) > 0 ? (Number(part) / Number(whole) * 100).toFixed(2) + '%' : null;

function TransactionForm({ path, entry, latestNav, onSaved, onClose }) {
  const [values, setValues] = useState(entry
    ? { date: entry.date, type: entry.type, amount: String(entry.amount), nav: String(entry.nav), units: String(entry.units) }
    : { date: localToday(), type: 'sip', amount: '', nav: '', units: '' });
  // Units follow amount ÷ NAV until they are typed by hand in this form.
  const [unitsTyped, setUnitsTyped] = useState(false);
  const nav = Number(values.nav);
  const amount = Number(values.amount);
  const units = Number(values.units);
  const product = units > 0 && nav > 0 ? units * nav : null;
  const mismatch = product != null && amount > 0 && Math.abs(amount - product) > Math.max(1, amount / 100);
  const navFarOff = latestNav > 0 && nav > 0 && Math.abs(nav - latestNav) / latestNav > 0.5;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const change = (key) => (event) => {
    const next = { ...values, [key]: event.target.value };
    if (key === 'units') setUnitsTyped(true);
    else if (!unitsTyped && (key === 'amount' || key === 'nav')) {
      const amount = Number(next.amount);
      const nav = Number(next.nav);
      next.units = amount > 0 && nav > 0 ? (amount / nav).toFixed(4) : '';
    }
    setValues(next);
  };

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const saved = await portalRequest(entry ? path + entry.id + '/' : path, { method: entry ? 'PUT' : 'POST', data: values });
      await successAlert(entry ? 'Transaction updated' : 'Transaction added', values.description || values.date);
      onSaved(saved);
    } catch (failure) {
      setError(failure.message);
      setSaving(false);
    }
  }

  return <Modal title={entry ? 'Edit transaction' : 'Add transaction'} onClose={saving ? undefined : onClose}>
    <form className="portal-form" onSubmit={submit}>
      <p className="portal-muted">Use the date, amount, NAV and units from the statement or contract note.
        Units fill in from amount ÷ NAV; change them if the statement shows a different figure.</p>
      <Field label="Date" type="date" required max={localToday()} value={values.date} onChange={change('date')} />
      <Select label="Transaction" choices={TYPES} value={values.type} onChange={change('type')} />
      <Field label="Amount (₹)" type="number" required min="0.01" step="0.01" value={values.amount} onChange={change('amount')} />
      <Field label="NAV (₹)" type="number" required min="0.0001" step="0.0001" value={values.nav} onChange={change('nav')} />
      <Field label="Units" type="number" required min="0.0001" step="0.0001" value={values.units} onChange={change('units')} />
      {mismatch && <p className="portal-error" role="status">Units × NAV is {money(product)}, but the amount is
        {' ' + money(amount)}. They should match within 1%.{' '}
        <button type="button" onClick={() => setValues({ ...values, units: (amount / nav).toFixed(4) })}>
          Set units to {(amount / nav).toFixed(4)}</button></p>}
      {navFarOff && <p className="portal-muted" role="status">Check the NAV: it is far from the latest AMFI NAV of
        {' ' + formatNav(latestNav)}. A NAV from years ago can be this different; a typing error usually is too.</p>}
      <ErrorText message={error} />
      <div className="portal-actions">
        <button type="submit" className="portal-primary" disabled={saving || mismatch}>{saving ? 'Saving…' : 'Save transaction'}</button>
        <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Modal>;
}

// A mutual fund's own page: units and value from the statement plus later transactions, and the transaction history.
export function FundPage({ row, account, prefix = '', canEdit = false, label, backLabel = 'Back', goal,
  onBack, onUpload, onDetails, onOpenGoal, onChanged }) {
  const path = prefix + 'records/investment/' + row.id + '/transactions/';
  const [ledger, setLedger] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);

  useEffect(() => { window.scrollTo?.(0, 0); }, [row.id]);
  useEffect(() => {
    let active = true;
    setError('');
    portalRequest(path).then((result) => {
      if (active) setLedger(result);
    }).catch((failure) => {
      if (active) setError(failure.message);
    });
    return () => { active = false; };
  }, [path, row.updated_at]);

  async function remove(item) {
    if (!await confirmDelete(item.type_label + ' of ' + money(item.amount) + ' on ' + dateLabel(item.date))) return;
    setError('');
    try {
      setLedger(await portalRequest(path + item.id + '/', { method: 'DELETE' }));
      await successAlert('Deleted successfully', item.type_label);
      onChanged?.();
    } catch (failure) {
      setError(failure.message);
    }
  }

  const summary = ledger?.summary;
  const valuation = row.valuation;
  const latestNav = Number(valuation?.inputs?.latest_nav);
  const units = summary ? Number(summary.units) : null;
  const unchanged = summary?.later_count === 0;
  const statementValue = paise(valuation?.statement_value ?? row.data.value);
  const statementNav = [valuation?.inputs?.statement_nav, row.data.details?.['Statement NAV']]
    .map((value) => parsePlainNumber(String(value ?? '').trim())).find((value) => Number.isFinite(value) && value > 0);
  // With no later transactions the server's valuation of the statement units is used as it is.
  const latestValue = unchanged && valuation?.current_value != null ? paise(valuation.current_value)
    : units != null && latestNav > 0 ? paise(units * latestNav) : unchanged ? statementValue : null;
  const invested = summary?.invested == null ? null : Number(summary.invested);
  const gain = latestValue != null && invested ? paise(Number(latestValue) - invested) : null;
  const statementDate = summary?.statement_date ?? valuation?.statement_date;
  const owner = row.member ? memberName(account, row.member) : account?.name;
  const unitsNote = !summary ? undefined : statementDate
    ? formatUnits(summary.statement_units) + ' on statement of ' + dateLabel(statementDate)
      + (summary.later_count ? ' + ' + summary.later_count + ' later transaction' + (summary.later_count === 1 ? '' : 's') : '')
    : 'From transactions only; no statement balance recorded';
  const valueNote = latestNav > 0
    ? 'AMFI NAV ' + formatNav(latestNav) + (valuation?.valuation_date ? ' · ' + dateLabel(valuation.valuation_date) : '')
    : latestValue != null ? 'Statement value; latest NAV not available' : 'Latest NAV not available';
  const loading = '…';

  return <>
    <Heading label={label} title={row.data.name}
      description={[owner, row.data.reference && 'Folio ' + row.data.reference, row.data.institution].filter(Boolean).join(' · ')}>
      <button type="button" onClick={onBack}>{backLabel}</button>
      {onDetails && <button type="button" onClick={() => onDetails(row)}>Investment details</button>}
      {onUpload && <button type="button" onClick={() => onUpload(row)}>Upload CAS PDF</button>}
      {canEdit && <button type="button" className="portal-primary" onClick={() => setAdding(true)}>＋ Add transaction</button>}
    </Heading>
    <Panel>
      {goal && <div className="portal-fund-goal">
        <span className="portal-fund-goal-icon" aria-hidden="true"><Target size={20} /></span>
        <div className="portal-fund-goal-text">
          <small>Assigned goal</small>
          <strong>{goal.data.name}</strong>
          <span>Target {money(goal.data.target)}{goal.data.target_date && ' · by ' + dateLabel(goal.data.target_date)}</span>
        </div>
        {onOpenGoal && <button type="button" className="portal-fund-goal-link" onClick={() => onOpenGoal(goal.id)}>
          View goal <ArrowRight size={16} aria-hidden="true" /></button>}
      </div>}
      <Metrics items={[
        ['Net invested', summary ? (invested == null ? 'Not recorded' : money(invested)) : loading,
          summary?.later_count ? 'Statement cost + later transactions' : 'From the statement'],
        ['Units held', summary ? formatUnits(summary.units) : loading, unitsNote],
        ['Statement value', statementValue == null ? 'Not recorded' : valuationMoney(statementValue),
          [statementNav && 'Statement NAV ' + formatNav(statementNav), statementDate && dateLabel(statementDate)].filter(Boolean).join(' · ') || undefined],
        ['Current value', summary ? valuationMoney(latestValue) : loading, summary ? valueNote : undefined],
        ['Gain / loss', gain == null ? 'Unavailable' : valuationMoney(gain),
          gain == null ? undefined : percent(gain, invested) + ' on net invested', gain],
      ]} />
    </Panel>
    <Panel title="Transaction history">
      <p className="portal-muted">SIP, lumpsum purchases and redemptions for this folio. Entries on or before the
        statement date are already counted in its closing units.</p>
      <ErrorText message={error} />
      {!ledger && !error && <p role="status">Loading transactions…</p>}
      {ledger && <Table headings={['Date', 'Transaction', 'Source', 'Amount', 'NAV', 'Units', 'Actions']}
        scrollLabel="Transaction history" empty="No transactions recorded yet. Upload a CAS or add a transaction."
        rows={ledger.transactions.map((item) => [item.id, [
          dateLabel(item.date),
          <>{item.type_label}{item.description && <small>{item.description}</small>}</>,
          <>{item.source_label}{statementDate && item.date <= statementDate && <small>In statement of {dateLabel(statementDate)}</small>}</>,
          money(item.direction * Number(item.amount)),
          formatNav(item.nav),
          formatUnits(item.direction * Number(item.units)),
          canEdit && item.source === 'manual' ? <div className="portal-actions">
            <button type="button" onClick={() => setEditing(item)}>Edit</button>
            <button type="button" className="portal-danger" onClick={() => remove(item)}>Delete</button>
          </div> : '—',
        ]])} />}
    </Panel>
    {(adding || editing) && <TransactionForm key={editing?.id ?? 'new'} path={path} entry={editing} latestNav={latestNav}
      onClose={() => { setAdding(false); setEditing(null); }}
      onSaved={(result) => { setLedger(result); setAdding(false); setEditing(null); onChanged?.(); }} />}
  </>;
}
