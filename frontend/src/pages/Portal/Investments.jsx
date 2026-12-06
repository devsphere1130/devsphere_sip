import { useState } from 'react';
import { Badge, Bars, Donut, Field, Heading, Metrics, Modal, Pager, Panel, Select, Table } from './components.jsx';
import { Details } from './Portfolio.jsx';
import { add, dateLabel, detailEntries, known, memberName, money, options } from './data.js';
import { ValuationNotes, ValuationStatus, valuationEntries } from './ValuationView.jsx';
import { VALUATION_STATUSES, currentAmount, currentTotal, currentTotalLabel, valuationLabel, valuationMoney } from './valuation.js';

function investmentSource(row) {
  return row.document ? 'PDF import' : 'Manual entry';
}

function listingCurrentValue({ data, valuation }) {
  if (valuation?.current_value != null) {
    return <>{valuationMoney(valuation.current_value)}
      {valuation.valuation_date && <small>{dateLabel(valuation.valuation_date)}</small>}</>;
  }
  if (valuation?.statement_value == null && data.value == null) return valuationMoney(null);
  return <>{valuation?.statement_value == null ? money(data.value) : valuationMoney(valuation.statement_value)}
    <small>Statement value{valuation?.statement_date && ' · ' + dateLabel(valuation.statement_date)}</small></>;
}

export function InvestmentTable({ rows, account, showOwner, listing, owner, onView, onEdit, onDelete }) {
  return <><Table headings={['Investment', ...(showOwner ? ['Owner'] : []), 'Category', 'Invested',
    ...(listing ? ['Current Value', 'Difference*', 'Investment Date']
      : ['Statement value', 'Calculated value', 'Change from statement']),
    'Maturity', 'Source', ...(!listing ? ['Valuation status'] : []), 'Actions']} empty="No investments found."
    keepHeadings={listing} scrollLabel={listing ? 'Investment listing' : undefined}
    rows={rows.map((row) => [row.id, [
      <><strong>{row.data.name}</strong><small>{row.data.institution}</small></>,
      ...(showOwner ? [owner?.(row) || memberName(account, row.member)] : []), row.category_name,
      money(row.data.invested),
      ...(listing ? [listingCurrentValue(row), valuationMoney(row.valuation?.comparison), dateLabel(row.data.investment_date)] : [
        <>{valuationMoney(row.valuation?.statement_value)}{row.valuation?.statement_date && <small>{dateLabel(row.valuation.statement_date)}</small>}</>,
        <>{valuationMoney(row.valuation?.current_value)}{row.valuation?.valuation_date && <small>{dateLabel(row.valuation.valuation_date)}</small>}</>,
        valuationMoney(row.valuation?.comparison),
      ]),
      dateLabel(row.valuation?.maturity?.date ?? row.data.maturity_date),
      <>{row.valuation?.rate_source?.name ?? investmentSource(row)}<small>{row.valuation?.method}</small></>,
      ...(!listing ? [<ValuationStatus status={row.valuation?.status} />] : []),
      <div className="portal-actions"><button onClick={() => onView(row)}>View</button>
        {onEdit && <button onClick={() => onEdit(row)}>Edit</button>}
        {onDelete && <button className="portal-danger" onClick={() => onDelete(row)}>Delete</button>}</div>,
    ]])} />
    {listing && rows.length > 0 && <p><small>* Difference is the calculated current value minus the statement value, when comparable.</small></p>}
  </>;
}

export function InvestmentDetail({ row, account, onClose }) {
  return <Modal title={row.data.name} onClose={onClose}><div className="portal-form">
    <p>{row.category_name} · {row.data.institution || 'Institution unavailable'}</p>
    <Metrics items={[[ 'Invested amount', money(row.data.invested) ], ['Current value', valuationMoney(currentAmount(row))]]} />
    <Details entries={[
      ['Account reference', row.data.reference], ['Investment date', dateLabel(row.data.investment_date)],
      ['Maturity', dateLabel(row.data.maturity_date)], ['Record source', investmentSource(row)],
      ['Owner', row.member ? memberName(account, row.member) : account?.name], ['Notes', row.data.notes],
    ]} />
    <h3>Valuation</h3><Details entries={valuationEntries(row.valuation)} /><ValuationNotes result={row.valuation} />
    <h3>Category Details</h3><Details entries={detailEntries(row.data.details)} />
    <h3>Documents</h3><p>{row.document_name || 'No linked documents.'}</p>
  </div></Modal>;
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
export function InvestmentDashboard({ rows, goals, account, go, label = 'Client Portal', links, owner, accountFor, children }) {
  const [detail, setDetail] = useState(null);
  const targets = add(goals, ({ data }) => data.target);
  const assigned = rows.filter((row) => row.assigned_goal);
  const allocated = currentTotal(assigned).value;
  const valued = currentTotal(rows).value;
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
      ['Total Invested Amount', known(rows, (row) => row.data.invested)], ['Current Portfolio Value', currentTotalLabel(rows)],
      ['Total Investments', rows.length], ['Categories', new Set(rows.map((row) => row.category)).size],
      ['Financial Goals', goals.length], ['Goal Target Amount', money(targets)],
      ['Allocated to Goals', assigned.length ? currentTotalLabel(assigned) : money(0)],
      ['Highest Goal', money(Math.max(0, ...goals.map((row) => row.data.target)))],
    ]} />
    <div className="portal-grid">
      <Donut title="Investment Category Distribution" rows={categoryTotals(rows, () => 1)} currency={false} />
      <Bars title="Invested vs Current Value" rows={[
        ['Known invested amount', add(rows, (row) => row.data.invested)],
        ...(valued == null ? [] : [['Known current value', Number(valued)]]),
      ]} />
      <Donut title="Investment Allocation" rows={categoryTotals(rows.filter((row) => currentAmount(row) != null), (row) => Number(currentAmount(row)))}
        empty="No current values recorded yet." />
      <Donut title="Financial Goal Overview" rows={assigned.length && allocated == null ? [] : goalSplit(targets, Number(allocated))}
        empty="No goal valuation available."
        progress={{ note: 'Target ' + money(targets) }} />
    </div>
    <Panel title="Recent Investment Activity" action={pages.management && <button onClick={() => go(pages.management)}>View All →</button>}>
      <InvestmentTable rows={rows.slice(0, 5)} account={account} showOwner={Boolean(owner) || account?.role === 'family'}
        owner={owner} onView={setDetail} />
    </Panel>
    <Panel title="Portfolio Highlights" action={pages.goals && <button onClick={() => go(pages.goals)}>Explore Financial Goals →</button>}>
      <p>{rows.filter((row) => currentAmount(row) == null).length} investments without a current valuation</p>
    </Panel>
    {detail && <InvestmentDetail row={detail} account={accountFor ? accountFor(detail) : account} onClose={() => setDetail(null)} />}
  </>;
}

const listingDefaults = { search: '', category: 'All', sort: 'newest', source: 'All', status: 'All', from: '', to: '' };

function filterInvestments(rows, filters) {
  const query = filters.search.trim().toLowerCase();
  const results = rows.filter((row) => {
    const date = row.data.investment_date;
    return (!query || [row.data.name, row.data.institution, row.data.reference].some((value) => value?.toLowerCase().includes(query)))
      && (filters.category === 'All' || row.category_name === filters.category)
      && (filters.source === 'All' || investmentSource(row) === filters.source)
      && (filters.status === 'All' || (row.valuation?.status ?? 'UNAVAILABLE') === filters.status)
      && (!filters.from || (date && date >= filters.from))
      && (!filters.to || (date && date <= filters.to));
  });
  if (filters.sort === 'value') results.sort((a, b) => Number(currentAmount(b) ?? -1) - Number(currentAmount(a) ?? -1));
  if (filters.sort === 'name') results.sort((a, b) => a.data.name.localeCompare(b.data.name));
  return results;
}

export function InvestmentManagement({ rows, categories, account, onEdit, onUpload, onDelete }) {
  const [filters, setFilters] = useState(listingDefaults);
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState(null);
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
  return <>
    <Heading label="Client Portal" title="Investment Management" description="Manage investment records and statement imports.">
      {onEdit && <button className="portal-primary" onClick={() => onEdit(null)}>＋ Add Investment</button>}
      {onUpload && <button onClick={onUpload}>⇧ Upload Statement PDF</button>}
    </Heading>
    <Metrics items={[
      ['Investment Records', rows.length], ['Known Current Value', currentTotalLabel(rows)],
      ['Categories', new Set(rows.map((row) => row.category)).size], ['Without Current Value', currentTotal(rows).missing],
    ]} />
    <Panel title="Investment Listing">
      <div className="portal-actions">
        <Field label="Search investments" type="search" {...set('search')} />
        <Select label="Category" choices={options(['All', ...names])} {...set('category')} />
        <Select label="Sort" choices={[[ 'newest', 'Recently updated' ], ['value', 'Highest value'], ['name', 'Name']]} {...set('sort')} />
        <Select label="Source" choices={options(['All', 'Manual entry', 'PDF import'])} {...set('source')} />
        <Select label="Valuation status" choices={[[ 'All', 'All' ], ...VALUATION_STATUSES.map((status) => [status, valuationLabel(status)])]} {...set('status')} />
        <Field label="From date" type="date" {...set('from')} /><Field label="To date" type="date" {...set('to')} />
        <button onClick={() => { setFilters(listingDefaults); setPage(1); }}>Clear filters</button>
      </div>
      <InvestmentTable rows={matched.slice((currentPage - 1) * size, currentPage * size)} account={account}
        showOwner={account.role === 'family'} listing onView={setDetail} onEdit={onEdit} onDelete={onDelete} />
      <Pager page={currentPage} setPage={setPage} total={matched.length} size={size} />
    </Panel>
    {detail && <InvestmentDetail row={detail} account={account} onClose={() => setDetail(null)} />}
  </>;
}

export function GoalsPage({ goals, investments, account, onEdit, onDelete, onUnassign, label = 'Client Portal', owner, createHint, children }) {
  const [detailId, setDetailId] = useState(null);
  const detail = goals.find((goal) => goal.id === detailId);
  const totals = goals.map((goal) => {
    const assigned = allocations(goal, investments);
    const total = currentTotal(assigned);
    const allocated = assigned.length ? total.value : '0.00';
    return { goal, allocated, missing: total.missing, percent: allocated == null ? null : Math.round(Number(allocated) / goal.data.target * 100) };
  });
  const target = add(goals, (goal) => goal.data.target);
  const assigned = investments.filter((row) => goals.some((goal) => goal.investments.includes(row.id)));
  const allocated = currentTotal(assigned).value;
  const measurable = totals.filter((item) => item.percent != null);
  const average = measurable.length ? Math.round(add(measurable, (item) => item.percent) / measurable.length) + '%' : 'Unavailable';
  return <>
    <Heading label={label} title="Financial Goals" description="Set a target and track the investments assigned to it.">
      {onEdit && <button className="portal-primary" onClick={() => onEdit(null)} disabled={Boolean(createHint)} title={createHint}>＋ Create Goal</button>}
    </Heading>
    {children}
    <Metrics items={[
      ['Total Goals', goals.length], ['Target Amount', money(target)], ['Allocated Value', assigned.length ? currentTotalLabel(assigned) : money(0)],
      ['Highest Goal', money(Math.max(0, ...goals.map((goal) => goal.data.target)))],
      ['Completed Goals', goals.filter((goal) => goal.data.status === 'Completed').length], ['Average Known Progress', average],
    ]} />
    <div className="portal-grid">
      <Donut title="Goal Target vs Allocated" rows={assigned.length && allocated == null ? [] : goalSplit(target, Number(allocated))}
        empty="No goal valuation available."
        progress={{ note: 'Target ' + money(target) }} />
      <Bars title="Goal Progress" rows={measurable.map(({ goal, percent }) => [goal.data.name, percent, percent + '% of target'])} currency={false} />
      <Donut title="Goal Category Distribution" rows={categoryTotals(goals, () => 1)} currency={false} empty="No financial goals yet." />
      <Donut title="Goal Allocation Summary" rows={measurable.map(({ goal, allocated: value }) => [goal.data.name, Number(value)])}
        empty="No goal valuation available." />
    </div>
    <Panel title={owner ? 'Client Financial Goals' : 'My Financial Goals'}>
      {!goals.length && <p className="portal-empty">No financial goals yet.</p>}
      <div className="portal-cards">{totals.map(({ goal, allocated: value, percent, missing }) => <article className="portal-account-card portal-goal-card" key={goal.id}>
        <div className="portal-panel-heading"><Badge>{goal.category_name}</Badge><Badge tone={goal.data.status === 'Completed' ? 'green' : 'gold'}>{goal.data.status}</Badge></div>
        <h3>{goal.data.name}</h3>
        {owner ? <small>{owner(goal)}</small> : goal.member && <small>{memberName(account, goal.member)}</small>}
        <p>{valuationMoney(value)}{value != null && missing ? ' known' : ''} of {money(goal.data.target)}
          {percent != null && ' · ' + percent + '%'}</p><p>Target date {dateLabel(goal.data.target_date)}</p>
        <div className="portal-actions"><button type="button" className="portal-primary portal-goal-card-view" onClick={() => setDetailId(goal.id)}>View Details</button>
          {onEdit && <button onClick={() => onEdit(goal)}>Assign / Edit</button>}
          {onDelete && <button className="portal-danger" onClick={() => onDelete(goal)}>Delete</button>}</div>
      </article>)}</div>
    </Panel>
    {detail && <Modal title={detail.data.name} onClose={() => setDetailId(null)}><div className="portal-form">
      <Details entries={[
        ['Category', detail.category_name], ['Status', detail.data.status], ['Target amount', money(detail.data.target)],
        ['Target date', dateLabel(detail.data.target_date)], ['Notes', detail.data.notes],
      ]} />
      <h3>Assigned Investments</h3>
      <Table headings={['Investment', 'Current value', ...(onUnassign ? ['Action'] : [])]}
        rows={allocations(detail, investments).map((row) => [row.id, [row.data.name, valuationMoney(currentAmount(row)),
          ...(onUnassign ? [<button onClick={() => onUnassign(detail, row)}>Unassign</button>] : []),
        ]])} empty="No investments assigned." />
    </div></Modal>}
  </>;
}
