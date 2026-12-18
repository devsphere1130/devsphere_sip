import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { successAlert } from './alerts.js';
import { Link, useSearchParams } from 'react-router-dom';
import { portalRequest } from './api.js';
import { Badge, Bars, Donut, DropdownSelect, ErrorText, Field, Heading, Metrics, Modal, Pager, Panel, RowActions, Select, Signed, Table } from './components.jsx';
import { Details } from './Portfolio.jsx';
import { FundPage, isMutualFund } from './FundPage.jsx';
import { AssignedInvestmentPies, GoalTrendChart, goalPoints } from './GoalChart.jsx';
import { add, dateLabel, detailEntries, investedAmount, memberName, money, options } from './data.js';
import { InvestmentValue, valuationEntries } from './ValuationView.jsx';
import { currentAmount, currentTotal, portfolioKpiValue, portfolioValueLabel, valuationMoney } from './valuation.js';

function investmentSource(row) {
  return row.document ? 'PDF import' : 'Manual entry';
}

export function InvestmentTable({ rows, account, showOwner, listing, owner, onView, onEdit, onDelete }) {
  return <><Table headings={['Investment', ...(showOwner ? ['Owner'] : []), 'Category', 'Invested',
    'Statement NAV / Value', 'Latest NAV / Value',
    ...(listing ? ['Difference', 'Investment Date'] : ['Change from statement']),
    'Maturity', 'Actions']} empty="No investments found."
    keepHeadings={listing} scrollLabel={listing ? 'Investment listing' : undefined}
    onRowClick={(id) => onView(rows.find((row) => row.id === id))}
    rows={rows.map((row) => [row.id, [
      <><strong>{row.data.name}</strong><small>{row.data.institution}</small></>,
      ...(showOwner ? [owner?.(row) || memberName(account, row.member)] : []), row.category_name,
      money(investedAmount(row)),
      <InvestmentValue row={row} basis="statement" />,
      <InvestmentValue row={row} basis="latest" />,
      ...(listing ? [<Signed value={row.valuation?.invested_difference}>{valuationMoney(row.valuation?.invested_difference)}</Signed>,
        dateLabel(row.data.investment_date)]
        : [<Signed value={row.valuation?.comparison}>{valuationMoney(row.valuation?.comparison)}</Signed>]),
      dateLabel(row.valuation?.maturity?.date ?? row.data.maturity_date),
      <RowActions name={row.data.name} onView={() => onView(row)} onEdit={onEdit && (() => onEdit(row))}
        onDelete={onDelete && (() => onDelete(row))} />,
    ]])} />
  </>;
}

export function InvestmentDetail({ row, account, onClose, onUpload }) {
  const currentValuation = currentAmount(row);
  const statementValue = row.valuation?.statement_value ?? row.data.value;
  const displayValue = currentValuation ?? statementValue ?? '0.00';
  const displayValueLabel = currentValuation != null ? 'Current value' : statementValue != null ? 'Statement value' : 'Current value';
  const displayValueNote = currentValuation != null
    ? row.valuation?.status === 'VERIFIED' ? 'Verified valuation' : 'Estimated valuation'
    : statementValue != null ? 'Recorded statement value' : 'No current or statement value recorded';
  const maturityDate = row.valuation?.maturity?.date ?? row.data.maturity_date;
  const primaryDetails = [
    ['Account reference', row.data.reference], ['Investment date', dateLabel(row.data.investment_date)],
    ['Maturity / expiry', dateLabel(maturityDate)], ['Record source', investmentSource(row)],
    ['Owner', row.member ? memberName(account, row.member) : account?.name], ['Notes', row.data.notes],
  ].filter(([, value]) => hasDetailValue(value));
  const summaryValues = new Set([row.category_name, row.data.institution, ...primaryDetails.map(([, value]) => value)]
    .map(normalizeDetailValue).filter(Boolean));
  const categoryDetails = detailEntries(row.data.details).filter(([label, value]) => {
    const normalizedLabel = label.toLowerCase();
    return hasDetailValue(value)
      && !/purchase date|investment date|maturity date|expiry date/.test(normalizedLabel)
      && !summaryValues.has(normalizeDetailValue(value));
  });
  const monetaryValuationFields = new Set([
    'Statement value', 'Calculated value', 'Change from statement', 'Contractual maturity as stated',
    'Calculated maturity', 'Coupon payment', 'Accrued coupon interest',
  ]);
  const valuationDetails = valuationEntries(row.valuation)
    .filter(([label]) => !['Valuation status', 'Maturity calculation status', 'Maturity date', 'Method'].includes(label))
    .map(([label, value]) => [label, label === 'Statement value' && statementValue != null
      ? valuationMoney(statementValue)
      : hasDetailValue(value) ? value
        : monetaryValuationFields.has(label) ? valuationMoney('0.00') : value])
    .filter(([label]) => label !== 'Statement value' || currentValuation != null)
    .filter(([label, value]) => monetaryValuationFields.has(label) || hasDetailValue(value));
  return <Modal title={row.data.name} onClose={onClose}><div className="portal-form portal-investment-detail">
    {(row.category_name || row.data.institution) && <p>{[row.category_name, row.data.institution].filter(Boolean).join(' · ')}</p>}
    <div className="portal-investment-detail-summary">
      <Metrics items={[[ 'Invested amount', money(investedAmount(row)) ], [displayValueLabel, valuationMoney(displayValue), displayValueNote, undefined, 'green']]} />
    </div>
    {primaryDetails.length > 0 && <Details entries={primaryDetails} />}
    {valuationDetails.length > 0 && <><h3>Valuation</h3><Details entries={valuationDetails} /></>}
    {categoryDetails.length > 0 && <><h3>Category Details</h3><Details entries={categoryDetails} /></>}
    {row.document_name && <><h3>Document</h3><p>{row.document_name}</p></>}
    {row.category_name === 'Mutual Funds' && onUpload && <div className="portal-actions">
      <button type="button" onClick={() => onUpload(row)}>Upload CAS PDF</button>
    </div>}
  </div></Modal>;
}

function hasDetailValue(value) {
  if (value == null) return false;
  if (typeof value !== 'string') return true;
  return !['', '—', '-', 'unavailable', 'not available', 'n/a'].includes(value.trim().toLowerCase());
}

function normalizeDetailValue(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : String(value ?? '').trim().toLowerCase();
}

function allocations(goal, investments) {
  return investments.filter((row) => goal.investments.includes(row.id));
}

// Allocated vs still-to-fund; allocation beyond the target counts as fully funded.
const goalSplit = (target, allocated) => [['Allocated', Math.min(allocated, target)], ['Remaining', Math.max(0, target - allocated)]];

function categoryTotals(rows, monetary) {
  const names = [...new Set(rows.map((row) => row.category_name))];
  return names.map((name) => [name, add(rows.filter((row) => row.category_name === name), monetary)]);
}

// `links` names the pages the dashboard buttons open; `owner`/`accountFor` let the admin view span several accounts.
export function InvestmentDashboard({ rows, goals, account, go, label = 'Client Portal', links, owner, accountFor, summary, children }) {
  const [detail, setDetail] = useState(null);
  const targets = add(goals, ({ data }) => data.target);
  const assigned = rows.filter((row) => row.assigned_goal);
  const allocatedSummary = summary?.allocated_value;
  const allocated = allocatedSummary
    ? allocatedSummary.total_value ?? allocatedSummary.known_value : currentTotal(assigned).value;
  const valued = summary ? summary.total_value ?? summary.known_value : currentTotal(rows).value;
  const allocationRows = summary?.category_values
    ? Object.entries(summary.category_values)
      .filter(([, category]) => category.known_value != null && Number(category.known_value) > 0)
      .map(([category, values]) => [category, Number(values.known_value)])
    : categoryTotals(rows.filter((row) => currentAmount(row) != null), (row) => Number(currentAmount(row)));
  const canOpen = (page) => Boolean(account?.permissions.includes(page));
  const pages = links ?? {
    management: canOpen('investment_management') ? 'investment-management' : null,
    goals: canOpen('investment_goals') ? 'investment-goals' : null,
  };
  return <>
    <Heading label={label} title="Investment Dashboard" description="Track investments and funds assigned to financial goals.">
      {pages.management && <button className="portal-primary" onClick={() => go(pages.management)}>Manage Investments →</button>}
    </Heading>
    {children}
    <Metrics items={[
      ['Total Invested Amount', money(add(rows, (row) => investedAmount(row)))], ['Current Portfolio Value', portfolioKpiValue(summary, rows),
        summary?.statement_value_count ? summary.statement_value_count + ' recorded statement value(s) included when no current valuation is available' : undefined],
      ['Total Investments', rows.length], ['Categories', new Set(rows.map((row) => row.category)).size],
      ['Financial Goals', goals.length], ['Goal Target Amount', money(targets)],
      ['Allocated to Goals', portfolioKpiValue(allocatedSummary, assigned),
        allocatedSummary?.statement_value_count ? allocatedSummary.statement_value_count + ' statement value(s) included' : undefined],
      ['Highest Goal', money(Math.max(0, ...goals.map((row) => row.data.target)))],
    ]} />
    <div className="portal-grid">
      <Donut title="Investment Category Distribution" rows={categoryTotals(rows, () => 1)} currency={false} />
      <Bars title="Invested vs Current Value" rows={[
        ['Known invested amount', add(rows, (row) => investedAmount(row))],
        ...(valued == null ? [] : [['Known current / statement value', Number(valued)]]),
      ]} />
      <Donut title="Investment Allocation" rows={allocationRows}
        empty="No current or statement values recorded yet."
        note={summary?.statement_value_count ? summary.statement_value_count + ' statement value(s) included where no current valuation is available.' : undefined} />
      <Donut title="Financial Goal Overview" rows={assigned.length && allocated == null ? [] : goalSplit(targets, Number(allocated))}
        empty="No goal valuation available."
        progress={{ note: 'Target ' + money(targets) }} />
    </div>
    <Panel title="Recent Investment Activity" action={pages.management && <button onClick={() => go(pages.management)}>View All →</button>}>
      <InvestmentTable rows={rows.slice(0, 5)} account={account} listing showOwner={Boolean(owner) || account?.role === 'family'}
        owner={owner} onView={setDetail} />
    </Panel>
    <Panel title="Portfolio Highlights" action={pages.goals && <button onClick={() => go(pages.goals)}>Explore Financial Goals →</button>}>
      <p>{rows.filter((row) => currentAmount(row) == null).length} investments without a current valuation</p>
    </Panel>
    {detail && <InvestmentDetail row={detail} account={accountFor ? accountFor(detail) : account} onClose={() => setDetail(null)} />}
  </>;
}

const listingDefaults = { search: '', category: 'All', sort: 'newest', source: 'All', from: '', to: '' };

function filterInvestments(rows, filters) {
  const query = filters.search.trim().toLowerCase();
  const results = rows.filter((row) => {
    const date = row.data.investment_date;
    return (!query || [row.data.name, row.data.institution, row.data.reference].some((value) => value?.toLowerCase().includes(query)))
      && (filters.category === 'All' || row.category_name === filters.category)
      && (filters.source === 'All' || investmentSource(row) === filters.source)
      && (!filters.from || (date && date >= filters.from))
      && (!filters.to || (date && date <= filters.to));
  });
  if (filters.sort === 'value') results.sort((a, b) => Number(currentAmount(b) ?? -1) - Number(currentAmount(a) ?? -1));
  if (filters.sort === 'name') results.sort((a, b) => a.data.name.localeCompare(b.data.name));
  return results;
}

export function InvestmentManagement({ rows, categories, account, onEdit, onUpload, onUploadInvestment, onDelete, summary,
  prefix = '', canEditTransactions = false, goals = [], onOpenGoal, onTransactionsChanged }) {
  const [filters, setFilters] = useState(listingDefaults);
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState(null);
  const [fundId, setFundId] = useState(null);
  const fund = rows.find((row) => row.id === fundId);
  const size = 8;
  const matched = filterInvestments(rows, filters);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(matched.length / size)));
  const names = [...new Set([
    ...categories.filter((row) => row.kind === 'investment').map((row) => row.name), ...rows.map((row) => row.category_name),
  ])];
  const set = (key) => ({ value: filters[key], onChange: (event) => {
    setFilters({ ...filters, [key]: event.target.value });
    setPage(1);
  } });
  const detailModal = detail && <InvestmentDetail row={detail} account={account} onClose={() => setDetail(null)}
    onUpload={onUploadInvestment ? (row) => { setDetail(null); onUploadInvestment(row); } : undefined} />;
  if (fund) {
    return <>
      <FundPage row={fund} account={account} prefix={prefix} canEdit={canEditTransactions} label="Investment Management"
        backLabel="Back to investments" onBack={() => setFundId(null)} onUpload={onUploadInvestment} onDetails={setDetail}
        goal={goals.find((goal) => goal.id === fund.assigned_goal)} onOpenGoal={onOpenGoal} onChanged={onTransactionsChanged} />
      {detailModal}
    </>;
  }
  return <>
    <Heading label="Client Portal" title="Investment Management" description="Manage investment records and statement imports.">
      {onEdit && <button className="portal-primary" onClick={() => onEdit(null)}>＋ Add Investment</button>}
      {onUpload && <button onClick={onUpload}>⇧ Upload Statement PDF</button>}
    </Heading>
    <Metrics items={[
      ['Investment Records', rows.length], ['Current / Statement Value', portfolioKpiValue(summary, rows),
        summary?.statement_value_count ? summary.statement_value_count + ' recorded statement value(s) included when no current valuation is available' : undefined],
      ['Categories', new Set(rows.map((row) => row.category)).size], ['Without Current Value', currentTotal(rows).missing],
    ]} />
    <Panel title="Investment Listing">
      <div className="portal-actions">
        <Field label="Search investments"><span className="portal-search-input">
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Name, institution, or reference" {...set('search')} />
        </span></Field>
        <DropdownSelect label="Category" choices={options(['All', ...names])} value={filters.category}
          onChange={(next) => { setFilters({ ...filters, category: next }); setPage(1); }} />
        <Select label="Sort" choices={[[ 'newest', 'Recently updated' ], ['value', 'Highest value'], ['name', 'Name']]} {...set('sort')} />
        <Select label="Source" choices={options(['All', 'Manual entry', 'PDF import'])} {...set('source')} />
        <Field label="From date" type="date" {...set('from')} /><Field label="To date" type="date" {...set('to')} />
        <button onClick={() => { setFilters(listingDefaults); setPage(1); }}>Clear filters</button>
      </div>
      <InvestmentTable rows={matched.slice((currentPage - 1) * size, currentPage * size)} account={account}
        showOwner={account.role === 'family'} listing onEdit={onEdit} onDelete={onDelete}
        onView={(row) => isMutualFund(row) ? setFundId(row.id) : setDetail(row)} />
      <Pager page={currentPage} setPage={setPage} total={matched.length} size={size}
        showSinglePage itemLabel="investments" />
    </Panel>
    {detailModal}
  </>;
}

const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function GoalDetails({ goal, investments, account, path, prefix, canEditTransactions, onEdit, onUnassign, onAssigned,
  onUploadInvestment, label }) {
  const [assigning, setAssigning] = useState(false);
  const [selected, setSelected] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState('');
  const [version, setVersion] = useState(0);
  const [investmentId, setInvestmentId] = useState(null);
  const [fundId, setFundId] = useState(null);
  const assigned = allocations(goal, investments);
  const available = investments.filter((row) => (
    row.account === goal.account && row.member === goal.member && row.assigned_goal == null
  ));
  const investment = assigned.find((row) => row.id === investmentId);
  const fund = assigned.find((row) => row.id === fundId);
  const assignmentKey = goal.investments.join(',');
  const historyVersion = assigned.map((row) => row.updated_at).join(',');

  useEffect(() => {
    let active = true;
    setHistoryError('');
    portalRequest(path).then((result) => {
      if (active) setHistory(result);
    }).catch((failure) => {
      if (active) setHistoryError(failure.message);
    });
    return () => { active = false; };
  }, [path, assignmentKey, historyVersion, version]);

  async function assign(event) {
    event.preventDefault();
    if (!selected.length || saving) return;
    setSaving(true);
    setError('');
    try {
      await portalRequest(path, { method: 'POST', data: { investments: selected } });
      await successAlert('Investments assigned to goal');
      setAssigning(false);
      setSelected([]);
      setVersion((value) => value + 1);
      onAssigned();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  const points = goalPoints(history, assigned);
  // Goal totals: each investment counts at its current value, or its statement value when none is available.
  const target = Number(goal.data.target);
  const goalInvested = add(assigned, (row) => Number(investedAmount(row) ?? 0));
  const valued = assigned.map((row) => currentAmount(row) ?? row.valuation?.statement_value ?? row.data.value);
  const fromStatement = assigned.filter((row) => currentAmount(row) == null).length;
  const valueKnown = valued.every((value) => value != null);
  const goalValue = valueKnown ? valued.reduce((sum, value) => sum + Number(value), 0) : null;
  const goalGain = goalValue != null && assigned.length ? goalValue - goalInvested : null;
  const goalPercent = goalValue != null && target > 0 ? progressPercent(goalValue, target) : null;
  const pointFor = (month) => points.find((point) => point.month === month);
  const detailModal = investment && <InvestmentDetail row={investment} account={account} onClose={() => setInvestmentId(null)}
    onUpload={onUploadInvestment ? (row) => { setInvestmentId(null); onUploadInvestment(row); } : undefined} />;
  if (fund) {
    return <>
      <FundPage row={fund} account={account} prefix={prefix} canEdit={canEditTransactions} label={label}
        backLabel={'Back to ' + goal.data.name} goal={goal} onBack={() => setFundId(null)}
        onUpload={onUploadInvestment} onDetails={(row) => setInvestmentId(row.id)} onChanged={onAssigned} />
      {detailModal}
    </>;
  }
  return <>
    <Heading label={label} title={goal.data.name} description={goal.category_name}>
      <Link className="portal-button" to="?">Back to financial goals</Link>
      {onEdit && <button type="button" onClick={() => onEdit(goal)}>Edit goal</button>}
    </Heading>
    <Metrics items={[
      ['Status', <GoalStatus status={goal.data.status} />,
        goal.data.status === 'Completed' ? 'Goal completed' : timeToTarget(goal.data.target_date)],
      ['Target amount', money(target), goal.data.target_date ? 'By ' + dateLabel(goal.data.target_date) : undefined],
      ['Net invested', money(goalInvested), assigned.length + ' assigned investment' + (assigned.length === 1 ? '' : 's')],
      ['Current value', goalValue == null ? 'Unavailable' : money(goalValue),
        goalValue == null ? 'A value is missing for an assigned investment'
          : fromStatement ? fromStatement + ' statement value(s) included' : 'Latest AMFI NAV', undefined, 'green'],
      ['Gain / loss', goalGain == null ? '—' : money(goalGain),
        goalGain != null && goalInvested > 0 ? (goalGain / goalInvested * 100).toFixed(2) + '% on net invested' : undefined, goalGain],
      ['Progress', goalPercent == null ? 'Unavailable' : goalPercent + '%', 'of the target amount'],
      ['Remaining to target', goalValue == null ? 'Unavailable' : goalValue >= target ? 'Target reached' : money(target - goalValue),
        goalValue == null ? undefined : 'Target minus current value'],
    ]} />
    <Donut title="Target Amount Split"
      rows={goalValue == null ? [] : assigned.map((row, index) => [row.data.name, Number(valued[index])])}
      remaining={goalValue == null ? undefined : ['Remaining to target', Math.max(0, target - goalValue)]}
      center={goalPercent == null ? undefined : goalPercent + '%'}
      empty={assigned.length ? 'Value unavailable for an assigned investment.' : 'No investments assigned yet.'}
      note={'Target ' + money(target) + (goalValue == null ? '' : ' · Assigned funds ' + money(goalValue)
        + (goalValue >= target ? ' · Target reached' : ' · Remaining ' + money(target - goalValue)))} />
    {goal.data.notes?.trim() && <Panel title="Notes"><p>{goal.data.notes}</p></Panel>}
    <Panel title="Assigned Investments" action={onAssigned && <button type="button" className="portal-primary"
      onClick={() => { setError(''); setSelected([]); setAssigning(true); }}>Assign investment</button>}>
      <AssignedInvestmentPies
        items={assigned.map((row, index) => ({
          row, invested: investedAmount(row) == null ? null : Number(investedAmount(row)),
          value: valued[index] == null ? null : Number(valued[index]),
          latestNav: Number(row.valuation?.inputs?.latest_nav), valuationDate: row.valuation?.valuation_date,
        }))}
        onView={(row) => (isMutualFund(row) ? setFundId : setInvestmentId)(row.id)}
        onUnassign={onUnassign && (async (row) => {
          await onUnassign(goal, row);
          setVersion((value) => value + 1);
        })} />
    </Panel>
    <Panel title="Monthly History">
      <ErrorText message={historyError} />
      {!history && !historyError && <p role="status">Loading monthly history…</p>}
      {history?.length > 0 && <GoalTrendChart points={points} />}
      {history?.length > 0 && <p className="portal-muted">Progress is measured against the current goal target.</p>}
      {history && <Table headings={['Month', 'Recorded invested amount', 'Month-end value', 'Progress']}
        scrollLabel="Goal monthly history" empty="No monthly history is available yet."
        rows={history.map((row) => {
          const point = pointFor(row.month);
          return [row.month, [
            monthLabel.format(new Date(row.month)), valuationMoney(row.invested),
            <>{point?.value == null ? 'Unavailable' : money(point.value)}
              {row.missing_count > 0 && <small>{row.missing_count} of {row.investment_count} statement values missing</small>}
              {point?.live && <small>Latest AMFI NAV</small>}
              {point?.carried && <small>{row.carried_count} of {row.investment_count} from an earlier statement</small>}</>,
            point?.value == null ? 'Unavailable' : (point.value / Number(goal.data.target) * 100).toFixed(2) + '%',
          ]];
        })} />}
    </Panel>
    {detailModal}
    {assigning && <Modal title="Assign existing investments" onClose={saving ? undefined : () => setAssigning(false)}>
      <form className="portal-form" onSubmit={assign}>
        <p>Choose investments for {goal.data.name}. New assignments take effect today.</p>
        {available.length ? available.map((row) => <label className="portal-check" key={row.id}>
          <input type="checkbox" checked={selected.includes(row.id)} disabled={saving} onChange={(event) => {
            setSelected((previous) => event.target.checked ? [...previous, row.id] : previous.filter((id) => id !== row.id));
          }} />
          <span>{row.data.name}<small>{row.category_name}</small></span>
        </label>) : <p className="portal-empty">No unassigned investments for this account owner.</p>}
        <ErrorText message={error} />
        <div className="portal-actions">
          <button type="submit" className="portal-primary" disabled={!selected.length || saving}>{saving ? 'Assigning…' : 'Save assignment'}</button>
          <button type="button" disabled={saving} onClick={() => setAssigning(false)}>Cancel</button>
        </div>
      </form>
    </Modal>}
  </>;
}

// Status with a motion cue: "Live" with a pulsing dot while in progress, a still hollow dot while pending, a check when done.
function GoalStatus({ status }) {
  const tone = status === 'Completed' ? 'done' : status === 'In Progress' ? 'live' : 'pending';
  return <span className={'portal-goal-status portal-goal-status--' + tone}>
    <span className="portal-goal-status-icon" aria-hidden="true">{tone === 'done' ? '✓' : ''}</span>
    {tone === 'live' ? 'Live' : status}
  </span>;
}

// "3 yrs 8 mos left" until the target date (local calendar months), or how long ago it passed.
function timeToTarget(targetDate, today = new Date()) {
  if (!targetDate) return 'No target date set';
  const [year, month, day] = targetDate.split('-').map(Number);
  const target = new Date(year, month - 1, day);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const past = target < start;
  const [from, to] = past ? [target, start] : [start, target];
  // Whole calendar months between the two dates.
  const months = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth()
    - (to.getDate() < from.getDate() ? 1 : 0);
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [years && years + (years === 1 ? ' yr' : ' yrs'), rest && rest + (rest === 1 ? ' mo' : ' mos')].filter(Boolean);
  const span = parts.length ? parts.join(' ') : 'Under a month';
  return past ? 'Target date passed ' + span.toLowerCase() + ' ago' : span + ' left to target date';
}

// Small shares keep one decimal (0.6%), so a goal that has started never reads as 0%.
function progressPercent(value, target) {
  const exact = Number(value) / Number(target) * 100;
  return exact >= 10 || Number.isInteger(exact) ? Math.round(exact) : Math.round(exact * 10) / 10;
}

function GoalProgress({ items }) {
  return <Panel title="Goal Progress">
    {items.length ? <ul className="portal-goal-progress">{items.map(({ goal, allocated }) => {
      const target = Number(goal.data.target);
      const known = allocated != null;
      const value = Number(allocated);
      const percent = known ? progressPercent(value, target) : null;
      const remaining = known ? Math.max(0, target - value) : null;
      return <li key={goal.id}>
        <div className="portal-goal-progress-head"><span>{goal.data.name}</span>
          <strong>{percent == null ? 'Unavailable' : percent + '%'}</strong></div>
        <div className="portal-goal-progress-track" role="progressbar" aria-label={goal.data.name + ' progress'}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent == null ? undefined : Math.min(100, percent)}>
          <div style={{ width: Math.min(100, percent ?? 0) + '%' }} />
        </div>
        <small>{known ? <>{money(value)} of {money(target)} · {remaining > 0 ? money(remaining) + ' to go' : 'Target reached'}</>
          : 'Value unavailable for an assigned investment · Target ' + money(target)}</small>
      </li>;
    })}</ul> : <p className="portal-empty">No financial goals yet.</p>}
  </Panel>;
}

export function GoalsPage({ goals, investments, account, accountFor, accountScoped = false, onEdit, onDelete, onUnassign,
  onAssigned, onUploadInvestment, canEditTransactions = false, label = 'Client Portal', owner, summary, children }) {
  const [params] = useSearchParams();
  const detailId = params.get('goal');
  const detail = goals.find((goal) => String(goal.id) === detailId);
  if (detail) {
    const prefix = accountScoped ? 'accounts/' + detail.account + '/' : '';
    return <GoalDetails key={detail.id} goal={detail} investments={investments} account={accountFor?.(detail) ?? account}
      path={prefix + 'records/goal/' + detail.id + '/investments/'} prefix={prefix} label={label}
      canEditTransactions={canEditTransactions}
      onEdit={onEdit} onUnassign={onUnassign} onAssigned={onAssigned} onUploadInvestment={onUploadInvestment} />;
  }
  const totals = goals.map((goal) => {
    const assigned = allocations(goal, investments);
    const allocationSummary = summary?.goal_allocations?.[goal.id];
    const allocated = allocationSummary?.total_value ?? allocationSummary?.known_value ?? (assigned.length ? null : '0.00');
    return { goal, assigned, allocationSummary, allocated,
      percent: allocated == null ? null : Math.round(Number(allocated) / goal.data.target * 100) };
  });
  const target = add(goals, (goal) => goal.data.target);
  const assigned = investments.filter((row) => goals.some((goal) => goal.investments.includes(row.id)));
  const allocatedSummary = summary?.allocated_value;
  const allocatedValue = allocatedSummary?.total_value ?? allocatedSummary?.known_value ?? (assigned.length ? null : '0.00');
  const allocated = allocatedValue == null ? null : Number(allocatedValue);
  const measurable = totals.filter((item) => item.percent != null);
  // The goal that still needs the most money: target minus the known value of its investments.
  const mostToPay = measurable.map((item) => ({ ...item, remaining: Number(item.goal.data.target) - Number(item.allocated) }))
    .filter((item) => item.remaining > 0).sort((a, b) => b.remaining - a.remaining)[0];
  const average = measurable.length ? Math.round(add(measurable, (item) => item.percent) / measurable.length) + '%' : '0%';
  return <>
    <Heading label={label} title="Financial Goals" description="Set a target and track the investments assigned to it.">
      {onEdit && <button className="portal-primary" onClick={() => onEdit(null)}>＋ Create Goal</button>}
    </Heading>
    {children}
    <Metrics items={[
      ['Total Goals', goals.length], ['Target Amount', money(target)], ['Allocated Value', portfolioKpiValue(allocatedSummary, assigned),
        allocatedSummary?.statement_value_count ? allocatedSummary.statement_value_count + ' statement value(s) included' : undefined],
      ['Highest Amount to Pay', mostToPay ? money(mostToPay.remaining) : '—',
        mostToPay ? mostToPay.goal.data.name + ' · ' + money(Number(mostToPay.allocated)) + ' of ' + money(mostToPay.goal.data.target)
          : 'No goal with an amount left to pay', undefined, 'green'],
      ['Completed Goals', goals.filter((goal) => goal.data.status === 'Completed').length], ['Average Known Progress', average],
    ]} />
    <div className="portal-grid">
      <Donut title="Goal Target vs Allocated" rows={assigned.length && allocated == null ? [] : goalSplit(target, Number(allocated))}
        empty="No goal valuation available."
        progress={{ note: 'Target ' + money(target) }} />
      <GoalProgress items={totals} />
      <Donut title="Goal Allocation Summary" rows={measurable.map(({ goal, allocated: value }) => [goal.data.name, Number(value)])}
        empty="No goal valuation available." />
    </div>
    <Panel title={owner ? 'Client Financial Goals' : 'My Financial Goals'}>
      {!goals.length && <p className="portal-empty">No financial goals yet.</p>}
      <div className="portal-cards">{totals.map(({ goal, assigned: goalInvestments, allocationSummary, percent }) => <article className="portal-account-card portal-goal-card" key={goal.id}>
        <div className="portal-panel-heading"><Badge>{goal.category_name}</Badge><Badge tone={goal.data.status === 'Completed' ? 'green' : 'gold'}>{goal.data.status}</Badge></div>
        <h3>{goal.data.name}</h3>
        {owner ? <small>{owner(goal)}</small> : goal.member && <small>{memberName(account, goal.member)}</small>}
        <p>{portfolioValueLabel(allocationSummary, goalInvestments)} of {money(goal.data.target)}
          {percent != null && ' · ' + percent + '%'}</p><p>Target date {dateLabel(goal.data.target_date)}</p>
        <div className="portal-actions"><Link className="portal-button portal-primary portal-goal-card-view" to={{ search: '?goal=' + goal.id }}>View Details</Link>
          {onEdit && <button onClick={() => onEdit(goal)}>Assign / Edit</button>}
          {onDelete && <button className="portal-danger" onClick={() => onDelete(goal)}>Delete</button>}</div>
      </article>)}</div>
    </Panel>
  </>;
}
