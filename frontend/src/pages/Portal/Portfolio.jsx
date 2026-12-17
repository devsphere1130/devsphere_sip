import { isPolicyStatusDetail } from './recordSchemas.js';
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { Badge, Bars, ErrorText, Field, Heading, Metrics, Modal, Pager, Panel, Select, Table } from './components.jsx';
import { POLICY_GROUP_LABELS, POLICY_TYPES, add, annualPremium, dateLabel, detailEntries, holdingChange, latestValue, localDateKey, memberName, nextPremiumDue, PREMIUM_DUE_NOTE, money, policyGroup, recordsOf, statementValue, toCalendarDate } from './data.js';
import { portalRequest } from './api.js';
import { PolicyOverview } from './PolicyOverview.jsx';
import { ValuationNotes, ValuationStatus, valuationEntries } from './ValuationView.jsx';
import { formatNav, portfolioKpiValue, valuationMoney } from './valuation.js';

export function HoldingTable({ rows, account, ownerFor, onFieldChange, disabled, emptyMessage }) {
  const family = account?.role === 'family';
  return <div className="portal-holding-table"><Table scrollLabel="Holdings table" keepHeadings={Boolean(emptyMessage)}
    headings={[...(ownerFor ? ['Client account'] : family ? ['Family member'] : []), 'Scheme / ISIN', 'Closing units', 'Statement NAV', 'Latest NAV',
    'NAV change', 'Statement value', 'Latest estimated value', 'Value change', 'NAV date', 'Source']}
    rows={rows.map((row, index) => {
      const hasUnits = Number(row.data.units) > 0;
      const valuation = row.valuation;
      const change = valuation ? valuation.comparison : hasUnits ? holdingChange(row) : null;
      const tone = change > 0 ? 'portal-holding-gain' : change < 0 ? 'portal-holding-loss' : '';
      const navChange = change == null ? null : ((row.data.latest_nav - row.data.statement_nav) / row.data.statement_nav * 100);
      const edit = (key, label, props = {}) => {
        const proof = row.data.evidence?.[key];
        const uncertain = (key === 'name' || key === 'units') && (row.data[key] == null || row.data[key] === '')
          || proof?.embedded_check === 'conflict' || (proof?.ocr_confidence != null && proof.ocr_confidence < 60);
        return <input {...props} aria-label={label + ' for holding ' + (index + 1)} aria-invalid={uncertain || undefined}
          className={uncertain ? 'portal-extracted-field--uncertain' : undefined}
          value={row.data[key] ?? ''} disabled={disabled}
        onChange={(event) => onFieldChange(index, key, event.target.value)} />;
      };
      return [row.id, [
        ...(ownerFor ? [ownerFor(row)] : family ? [memberName(account, row.member)] : []),
        onFieldChange ? <div className="portal-ocr-scheme">
          {edit('name', 'Scheme name', { required: true, maxLength: 250 })}
          {edit('isin', 'ISIN', { maxLength: 12, placeholder: 'ISIN (optional)' })}
        </div> : <><strong>{row.data.name}</strong>
          <small>{row.data.isin || row.data.code || '—'}{row.data.folio ? ' · Folio ' + row.data.folio : ''}</small>
          {row.data.status === 'NEEDS_REVIEW' && <Badge tone="red">Needs review</Badge>}</>,
        onFieldChange ? edit('units', 'Closing units', { required: true, type: 'number', step: 'any', min: 0 })
          : row.data.units.toLocaleString('en-IN', { maximumFractionDigits: 12 }),
        onFieldChange ? edit('statement_nav', 'Statement NAV', { type: 'number', step: 'any', min: 0, placeholder: 'Pending' })
          : <>{formatNav(row.data.statement_nav)}{row.data.statement_nav > 0 && <small>CAS PDF</small>}</>,
        formatNav(row.data.latest_nav),
        <span className={tone}>{navChange == null ? 'Pending' : (navChange > 0 ? '+' : '') + navChange.toFixed(2) + '%'}</span>,
        <>{valuation ? valuationMoney(valuation.statement_value) : money(hasUnits ? statementValue(row) : null)}
          {valuation?.statement_date && <small>{dateLabel(valuation.statement_date)}</small>}</>,
        <><strong>{valuation ? valuationMoney(valuation.current_value) : money(hasUnits ? latestValue(row) : null)}</strong>
          {valuation?.current_value != null && <small>{valuation.method}</small>}</>,
        <span className={tone}>{change > 0 ? '+' : ''}{valuation ? valuationMoney(change) : money(change)}</span>,
        row.data.nav_date ? <>{dateLabel(row.data.nav_date)}{row.data.latest_nav_source && <small>{row.data.latest_nav_source}</small>}</> : 'Pending',
        <>{valuation ? <ValuationStatus status={valuation.status} />
          : <Badge tone="gold">{onFieldChange ? 'Review OCR' : 'CAS extracted'}</Badge>}<small>{row.document_name}</small>
          {(row.data.source_pages?.length || row.data.source_page) && <small>PDF page{row.data.source_pages?.length > 1 ? 's' : ''}{' '}
            {(row.data.source_pages ?? [row.data.source_page]).join(', ')}</small>}</>,
      ]];
    })} empty={emptyMessage || 'No mutual fund records imported.'} /></div>;
}

export function useHoldingValuations(rows, { account, admin, member, preview }) {
  const [refresh, setRefresh] = useState(null);
  const [quotes, setQuotes] = useState(null);
  const holdings = rows.map((row) => [row.id, row.updated_at]);
  const endpoint = account && (admin || preview) ? 'accounts/' + account.id + '/holding-valuations/' : 'holding-valuations/';
  const scopeKey = JSON.stringify([endpoint, member, holdings, Boolean(preview)]);
  const requestKey = JSON.stringify([scopeKey, refresh?.scope === scopeKey ? refresh.count : 0]);
  const current = quotes?.key === requestKey ? quotes : null;
  useEffect(() => {
    const [scope, refreshCount] = JSON.parse(requestKey);
    const [url, owner, requestedHoldings, isPreview] = JSON.parse(scope);
    if (!requestedHoldings.length) return;
    let active = true;
    portalRequest(url, {
      method: 'POST', data: { member: owner ?? null, ...(refreshCount ? { refresh: true } : {}) },
      params: isPreview ? { preview: 1 } : undefined,
    }).then((result) => {
      if (active) setQuotes({ key: requestKey, ...result });
    }).catch((error) => {
      if (active) setQuotes({ key: requestKey, notice: error.message });
    });
    return () => { active = false; };
  }, [requestKey]);

  const valued = rows.map((row) => {
    const quote = current?.valuations?.[row.id];
    const valuation = current?.results?.[row.id] ?? row.valuation;
    return { ...row, valuation, data: { ...row.data, ...quote } };
  });
  return { valued, current, refreshQuotes: () => setRefresh((previous) => ({ scope: scopeKey, count: (previous?.count ?? 0) + 1 })) };
}

function HoldingsResults({ rows, account, admin, member, preview, emptyMessage, openUpload, ownerFor }) {
  const { valued, current, refreshQuotes } = useHoldingValuations(rows, { account, admin, member, preview });
  const missingStatementNav = valued.filter((row) => !(row.data.statement_nav > 0)).length;
  const missingLatestNav = valued.filter((row) => !(row.data.latest_nav > 0)).length;
  return <Panel title={'Holdings · ' + rows.length + (rows.length === 1 ? ' scheme' : ' schemes')}
    action={rows.length > 0 && <div className="portal-actions">
      {missingStatementNav > 0 && openUpload && <button onClick={openUpload}>Upload CAS for Statement NAV</button>}
      <button onClick={refreshQuotes} disabled={!current}>Refresh Latest NAV</button>
    </div>}>
    {missingStatementNav > 0 && <p>{missingStatementNav} {missingStatementNav === 1 ? 'holding is' : 'holdings are'} missing Statement NAV.
      {openUpload && ' Upload the original CAS PDF to update these holdings.'}</p>}
    {rows.length > 0 && (!current ? <p role="status">Looking up Latest NAV by ISIN…</p>
      : missingLatestNav > 0 && <p>{missingLatestNav} {missingLatestNav === 1 ? 'holding is' : 'holdings are'} missing Latest NAV from AMFI.</p>)}
    {current?.notice && <p role="status">{current.notice}</p>}
    <HoldingTable rows={valued} account={account} ownerFor={ownerFor} emptyMessage={emptyMessage} />
    {rows.length > 0 && <p>AMFI valuations use the closing units reported in the CAS. A stale valuation may omit later transactions.</p>}
  </Panel>;
}

export function HoldingPage({ rows, account, openUpload, admin, member, preview, children, ownerFor }) {
  const emptyMessage = openUpload ? 'No holdings yet. Upload a CAS PDF to populate this table.'
    : 'No holdings imported for this selection.';
  return <>
    <Heading label={admin ? undefined : 'Client Portal'} title={admin ? 'Mutual Fund Holdings' : 'Mutual Fund Analysis'}
      description="Compare statement NAV against the latest available NAV.">
      {openUpload && <button className="portal-primary" onClick={openUpload}>⇧ Upload MF CAS PDF</button>}
    </Heading>
    {children}
    <HoldingsResults key={account?.id ?? 'all'} rows={rows} account={account} member={member} preview={preview}
      admin={admin} emptyMessage={emptyMessage} openUpload={openUpload} ownerFor={ownerFor} />
  </>;
}

// Saves a stored original (decrypted by the server for its owner) to the user's device.
export async function downloadStoredFile(prefix, fileId, name) {
  const blob = await portalRequest(prefix + 'files/' + fileId + '/', { responseType: 'blob' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name || 'document.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function DocumentTable({ documents, accountById, showAccount = true, onView, filePrefix }) {
  return <Table headings={[...(showAccount ? ['Client'] : []), 'Family member', 'Document', 'Type',
    'Imported rows', 'Uploaded', 'Status', ...(filePrefix ? ['Original'] : []), ...(onView ? ['Action'] : [])]}
    rows={documents.map((document) => {
      const account = accountById(document.account_id);
      return [document.id, [
        ...(showAccount ? [account?.name || '—'] : []),
        document.member_id ? memberName(account, document.member_id) : 'Individual',
        document.name, { holding: 'Mutual Fund CAS', policy: 'Insurance Policy', investment: 'Investment statement' }[document.kind],
        document.count, dateLabel(document.created_at), <Badge tone="gold">Reviewed · Unverified</Badge>,
        ...(filePrefix ? [document.stored_file_id
          ? <button onClick={() => downloadStoredFile(filePrefix(document), document.stored_file_id, document.name).catch((error) => window.alert(error.message))}>Original PDF</button>
          : <small>Not stored</small>] : []),
        ...(onView ? [<button onClick={() => onView(document)}>View Data →</button>] : []),
      ]];
    })} empty="No matching documents." />;
}

export function MemberCards({ account, workspace, onView, onEdit, onUpload, viewLabel = 'View Portfolio', valuationSummaries, valuationsReady }) {
  return <div className="portal-cards">{account.members.map((member) => {
    const rows = workspace.records.filter((row) => row.member === member.id);
    const holdings = recordsOf(rows, 'holding');
    const valuationSummary = valuationSummaries?.[member.id];
    const estimatedValue = valuationSummary
      ? valuationSummary.pending_count > 0
        ? valuationSummary.known_value == null ? 'Pending' : 'Pending · ' + valuationMoney(valuationSummary.known_value) + ' known'
        : valuationMoney(valuationSummary.total_value ?? valuationSummary.known_value ?? '0.00')
      : holdings.length ? (valuationsReady ? 'Pending' : 'Loading…') : money(0);
    const policies = recordsOf(rows, 'policy');
    const documents = workspace.documents.filter((row) => row.member_id === member.id);
    return <article className="portal-account-card" key={member.id}>
      <div className="portal-panel-heading"><h3>{member.name}</h3><Badge tone={member.active ? 'green' : 'gold'}>
        {member.active ? 'Active' : 'Inactive'}</Badge></div>
      <small>{member.relationship} · {dateLabel(member.birth_date)}</small>
      <p>{holdings.length} MF schemes · {policies.length} policies · {documents.length} PDFs</p>
      <p>MF estimated value <strong>{estimatedValue}</strong></p>
      <p>Annual premium <strong>{money(add(policies, annualPremium))}</strong></p>
      <div className="portal-actions">
        <button className="portal-primary" onClick={() => onView(member.id)}>{viewLabel}</button>
        {onEdit && <button onClick={() => onEdit(member)}>Edit</button>}
        {onUpload && <button onClick={() => onUpload(member.id)}>⇧ Upload</button>}
      </div>
    </article>;
  })}</div>;
}

export function Overview({ account, rows, documents, go, onUpload, member, preview, report = false }) {
  const allowed = (module) => account.permissions.includes(module);
  const { valued: holdings, current } = useHoldingValuations(
    allowed('mutual') ? recordsOf(rows, 'holding') : [], { account, member, preview },
  );
  const policies = recordsOf(rows, 'policy');
  const estimate = (row) => row.valuation ? row.valuation.current_value : latestValue(row);
  const change = (row) => row.valuation ? row.valuation.comparison : holdingChange(row);
  const summary = current?.summary;
  const estimatedTotal = summary
    ? summary.pending_count > 0
      ? summary.known_value == null ? 'Pending' : 'Pending · ' + valuationMoney(summary.known_value) + ' known'
      : valuationMoney(summary.total_value ?? summary.known_value ?? '0.00')
    : holdings.length ? 'Pending' : money(0);
  const metrics = [
    ...(allowed('mutual') ? [
      ['Mutual Fund Est. Value', estimatedTotal, 'Latest NAV × statement units'],
      ['Change Since CAS', holdings.some((row) => change(row) == null) ? 'Pending NAV' : money(add(holdings, (row) => Number(change(row)))), 'Assumes units unchanged',
        holdings.some((row) => change(row) == null) ? null : add(holdings, (row) => Number(change(row)))],
      ['Mutual Fund Schemes', holdings.length],
    ] : []),
    ...(allowed('insurance') ? [
      ['Insurance Policies', policies.length],
      ['Life Insurance Cover', money(add(policies.filter((row) => row.data.policy_type === 'Life'), (row) => row.data.cover))],
      ['Health Insurance Cover', money(add(policies.filter((row) => row.data.policy_type === 'Health'), (row) => row.data.cover))],
      ['Annual Premium', money(add(policies, annualPremium)), 'Recurring premiums'],
    ] : []),
    ['Statements Uploaded', documents.length],
  ];
  return <>
    <Heading label="Client Portal" title={report ? 'Financial Analysis Report' : 'Welcome, ' + (account.role === 'family' ? account.name : account.name.split(' ')[0])}
      description={report ? account.name : 'Your financial portfolio at a glance.'}>
      {report && <button className="portal-primary" onClick={() => window.print()}>Print / Save as PDF</button>}
      {!report && onUpload && <button className="portal-primary" onClick={onUpload}>⇧ Upload Mutual Fund CAS</button>}
    </Heading>
    <Metrics items={metrics} />
    <div className="portal-grid">
      {allowed('mutual') && <Panel title="Mutual Fund Snapshot" action={!report && <button onClick={() => go('mutual')}>View all →</button>}>
        {holdings.length > 0 && !current && <p role="status">Looking up Latest NAV…</p>}
        {current?.notice && <p role="status">{current.notice}</p>}
        <Table headings={['Scheme', 'Statement NAV', 'Latest NAV', 'Est. value']}
          rows={holdings.map((row) => {
            const value = estimate(row);
            return [row.id, [
              <>{row.data.name}{row.member && <small>{memberName(account, row.member)}</small>}</>,
              money(row.data.statement_nav), formatNav(row.data.latest_nav),
              row.valuation && value != null ? valuationMoney(value) : money(value),
            ]];
          })} />
      </Panel>}
      {allowed('insurance') && <Panel title="Insurance Overview by Policy Type" action={!report && <button onClick={() => go('insurance')}>View all →</button>}>
        <Table headings={['Policy', 'Type', 'Stated cover', 'Annual premium']}
          rows={policies.map((row) => [row.id, [
            <>{row.data.name}{row.member && <small>{memberName(account, row.member)}</small>}</>,
            row.data.policy_type, money(row.data.cover), money(annualPremium(row)),
          ]])} />
      </Panel>}
    </div>
    {report && allowed('investment') && <Panel title="Investment and Goal Summary"><Metrics items={[
      ['Investments', recordsOf(rows, 'investment').length], ['Current value', portfolioKpiValue(null, recordsOf(rows, 'investment'))],
      ['Financial goals', recordsOf(rows, 'goal').length], ['Total target amount', money(add(recordsOf(rows, 'goal'), (row) => row.data.target))],
    ]} /></Panel>}
    {report && <Panel title="Uploaded Documents"><DocumentTable documents={documents} accountById={() => account} showAccount={false} filePrefix={() => ''} /></Panel>}
  </>;
}

// Next payment date; a worked-out date is labelled so it is not mistaken for one printed on the policy.
function PremiumDue({ data }) {
  const { date, kind } = nextPremiumDue(data);
  if (!date) return '—';
  return <>{dateLabel(date)}{PREMIUM_DUE_NOTE[kind] && <small>{PREMIUM_DUE_NOTE[kind]}</small>}</>;
}

export function Details({ entries }) {
  return <dl className="portal-details">{entries.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || '—'}</dd></div>)}</dl>;
}

const displayAnnualPremium = (row) => {
  if (row.data.frequency === 'Single') return 'One-time';
  const premium = row.valuation?.policy?.annual_premium;
  return premium == null ? money(annualPremium(row)) : valuationMoney(premium);
};

function PolicyDetails({ row, client, onClose }) {
  const data = row.data;
  const additional = detailEntries(data.details).filter(([name, value]) => value && !isPolicyStatusDetail(name) && !/^(?:last )?policy document date$/i.test(name.trim()));
  return <Modal title={data.name} onClose={onClose}>
    <div className="portal-form">
      <h3>Policy Overview</h3>
      <Details entries={[
        ['Client', client], ['Insurance group', POLICY_GROUP_LABELS[policyGroup(row)]],
        ['Category', data.policy_type], ['Policy Type', data.plan_type],
        ['Insurer', data.insurer], ['Policy Number', data.number],
        ['Start date', dateLabel(data.start_date)], ['Maturity / Expiry', dateLabel(data.maturity_date)],
      ]} />
      <h3>Coverage and Payments</h3>
      <Details entries={[
        ['Cover / IDV', money(data.cover)], ['Premium / Payment', money(data.premium)],
        ['Frequency', data.frequency], ['Annualised Premium', displayAnnualPremium(row)],
        ['Next Premium Due', <PremiumDue data={data} />],
      ]} />
      {additional.length > 0 && <><h3>Policy-specific Details</h3><Details entries={additional} /></>}
      {data.policy_type === 'ULIP' && <><h3>ULIP Fund Valuation</h3>
        <Details entries={valuationEntries(row.valuation)} /><ValuationNotes result={row.valuation} /></>}
      <h3>Source and Verification</h3>
      <Details entries={[
        ['Source', row.document ? 'Reviewed PDF extraction' : 'Manual entry'], ['Document', row.document_name],
        ['Last updated', dateLabel(row.updated_at)],
      ]} />
      {data.notes && <><h3>Notes</h3><p className="portal-policy-notes">{data.notes}</p></>}
    </div>
  </Modal>;
}

function CoveragePanel({ row, member, readonly, policies, onSaved }) {
  const [values, setValues] = useState(row?.data || { income: 0, years: 10, loans: 0, assets: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const required = Math.max(0, values.income * values.years + values.loans - values.assets);
  const life = add(policies.filter((policy) => policy.data.policy_type === 'Life'), (policy) => policy.data.cover);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await portalRequest('records/coverage/', { method: 'POST', data: { member, data: values } });
      onSaved();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Indicative Life Coverage Need"><p>Planning estimate based on customer-supplied income, loans, and assets.</p>
    <form className="portal-form" onSubmit={save}>
      <div className="portal-grid">{[['income', 'Annual income (₹)'], ['years', 'Replacement years'],
        ['loans', 'Outstanding loans (₹)'], ['assets', 'Available assets (₹)']].map(([field, label]) => (
        <Field key={field} label={label} type="number" min={0} step={field === 'years' ? 1 : 'any'} value={values[field]}
          readOnly={readonly} required onChange={(event) => setValues({ ...values, [field]: Number(event.target.value) })} />
      ))}</div>
      {!readonly && <div><button className="portal-primary" disabled={busy}>Calculate &amp; Save</button></div>}
      <ErrorText message={error} />
    </form>
    <Metrics items={[
      ['Estimated Required Cover', money(required)], ['Existing Life Cover', money(life)], ['Estimated Coverage Gap', money(Math.max(0, required - life))],
    ]} />
  </Panel>;
}

const policyFilters = { search: '', category: '', type: '', due: '' };
const dueDateChoices = [['', 'Any due date'], ['soon', 'Next 30 days'], ['past', 'Past dates'], ['missing', 'No due date']];
const policyPageSize = 10;

function PolicyListing({ rows, clientFor, actionsFor }) {
  const columns = [
    ['Client', clientFor],
    ['Category', ({ data }) => data.policy_type],
    ['Policy Type', ({ data }) => data.plan_type || '—'],
    ['Product / Plan Name', ({ data }) => <strong>{data.name}</strong>],
    ['Policy Number', ({ data }) => data.number],
    ['Insurer', ({ data }) => data.insurer],
    ['Cover / IDV', ({ data }) => money(data.cover)],
    ['Premium / Payment', ({ data }) => money(data.premium)],
    ['Frequency', ({ data }) => data.frequency],
    ['Annualised Premium', displayAnnualPremium],
    ['Policy start', ({ data }) => dateLabel(data.start_date)],
    ['Next Premium Due', ({ data }) => <PremiumDue data={data} />],
    ['Maturity / Expiry', ({ data }) => dateLabel(data.maturity_date)],
    ['Source PDF', (row) => (row.document ? <span title="Imported from this PDF after review">{row.document_name}</span> : 'Manual entry')],
  ];
  const listed = rows.map((row) => ({
    id: row.id,
    fields: columns.map(([label, valueFor]) => [label, valueFor(row)]),
    actions: actionsFor(row),
  }));
  const emptyMessage = 'No matching policies.';

  return <>
    <div className="portal-policy-desktop">
      <Table headings={[...columns.map(([label]) => label), 'Actions']} scrollLabel="Policy listing" keepHeadings
        rows={listed.map(({ id, fields, actions }) => [id, [...fields.map(([, value]) => value), actions]])} empty={emptyMessage} />
    </div>
    <div className="portal-policy-mobile portal-cards">
      {listed.length ? listed.map(({ id, fields, actions }) => <article className="portal-account-card" key={id}>
        <Details entries={fields} />
        {actions}
      </article>) : <p className="portal-empty">{emptyMessage}</p>}
    </div>
  </>;
}

export function PolicyPage({ rows, page, account, member, admin, readonly, coverage, onUpload, onEdit, onDelete, go, reload, nameFor, children }) {
  const [filters, setFilters] = useState(policyFilters);
  const [listingPage, setListingPage] = useState(1);
  const [viewId, setViewId] = useState(null);
  const view = rows.find((row) => row.id === viewId);
  const group = page.startsWith('insurance-') ? page.slice(10) : null;
  const groupRows = group ? rows.filter((row) => policyGroup(row) === group) : rows;
  const today = new Date();
  const localDate = localDateKey(today);
  const dueLimit = localDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30));
  const isDueSoon = (date) => Boolean(date && date >= localDate && date < dueLimit);
  const clientName = (row) => nameFor?.(row)
    || [account?.name, row.member && memberName(account, row.member)].filter(Boolean).join(' · ') || '—';
  const query = filters.search.trim().toLowerCase();
  const matchingRows = groupRows.filter((row) => {
    const { data } = row;
    if (filters.category && policyGroup(row) !== filters.category) return false;
    if (filters.due === 'soon' && !isDueSoon(nextPremiumDue(data, localDate).date)) return false;
    if (filters.due === 'past' && !(data.renewal && data.renewal < localDate)) return false;
    if (filters.due === 'missing' && nextPremiumDue(data, localDate).date) return false;
    return !query || [data.name, data.insurer, data.number, data.plan_type, data.policy_type, clientName(row)]
      .some((value) => value?.toLowerCase().includes(query));
  });
  const selected = filters.type ? matchingRows.filter(({ data }) => data.policy_type === filters.type) : matchingRows;
  const summaryRows = group ? groupRows : selected;
  const annualisedTotal = group ? add(summaryRows, annualPremium) : 0;
  const upcomingRenewals = group ? summaryRows.map((row) => nextPremiumDue(row.data, localDate).date)
    .filter((date) => date && date >= localDate) : [];
  const nextRenewal = upcomingRenewals.sort()[0];
  const nextRenewalCount = nextRenewal ? upcomingRenewals.filter((date) => date === nextRenewal).length : 0;
  const policyEndDates = group ? summaryRows.map((row) => toCalendarDate(row.data.maturity_date)).filter(Boolean).sort() : [];
  const upcomingEndDate = policyEndDates.find((date) => date >= localDate);
  const policyEndDate = upcomingEndDate ?? policyEndDates.at(-1);
  const endDateType = group === 'life' ? 'maturity' : 'expiry';
  const endDateLabel = upcomingEndDate ? 'Nearest ' + endDateType : policyEndDate ? 'Last ' + endDateType : endDateType[0].toUpperCase() + endDateType.slice(1);
  const singlePremiumPolicies = group ? summaryRows.filter((row) => row.data.frequency === 'Single') : [];
  const typeCounts = new Map();
  for (const { data } of matchingRows) {
    const type = data.policy_type;
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
  }
  const policyTypes = POLICY_TYPES.filter((type) => !filters.category || policyGroup({ data: { policy_type: type } }) === filters.category);
  const typeChips = [['', 'All Policies', matchingRows.length], ...policyTypes.map((type) => [type, type, typeCounts.get(type) ?? 0])];
  const currentPage = Math.min(listingPage, Math.max(1, Math.ceil(selected.length / policyPageSize)));
  const start = (currentPage - 1) * policyPageSize;
  const displayedRows = selected.slice(start, start + policyPageSize);

  function updateFilters(changes) {
    setFilters((previous) => ({ ...previous, ...changes }));
    setListingPage(1);
  }

  const filtersPanel = <Panel title="Filter Policies" action={<a className="portal-button" href="#policy-listing">View listing ↓</a>}>
    <div className="portal-actions portal-policy-filters">
      <Field label="Search policies" type="search" value={filters.search} onChange={(event) => updateFilters({ search: event.target.value })} />
      {!group && <>
        <Select label="Insurance group" choices={[[ '', 'All groups' ], ...Object.entries(POLICY_GROUP_LABELS)]}
          value={filters.category} onChange={(event) => updateFilters({ category: event.target.value, type: '' })} />
        <Select label="Next premium due" choices={dueDateChoices} value={filters.due}
          onChange={(event) => updateFilters({ due: event.target.value })} />
      </>}
      <button type="button" disabled={!Object.values(filters).some(Boolean)} onClick={() => updateFilters(policyFilters)}>Clear filters</button>
    </div>
    {!group && <div className="portal-actions" role="group" aria-label="Filter by policy category">
      {typeChips.map(([type, label, count]) => <button key={type} type="button" className="portal-policy-chip"
        aria-pressed={filters.type === type} aria-label={label + ', ' + count + (count === 1 ? ' policy' : ' policies')}
        onClick={() => updateFilters({ type })}>
        {label} <Badge>{count}</Badge>
      </button>)}
    </div>}
  </Panel>;
  const listingSearch = group && <div className="portal-actions portal-policy-filters portal-policy-listing-search">
    <Field label="Search policies"><span className="portal-search-input">
      <Search size={16} aria-hidden="true" />
      <input type="search" placeholder="Plan, insurer, or policy number" value={filters.search}
        onChange={(event) => updateFilters({ search: event.target.value })} />
    </span></Field>
    <button type="button" disabled={!filters.search} onClick={() => updateFilters(policyFilters)}>Clear search</button>
  </div>;

  const action = (row) => <div className="portal-actions"><button onClick={() => setViewId(row.id)}>View</button>
    {onEdit && <button onClick={() => onEdit(row)}>Edit</button>}
    {onDelete && <button className="portal-danger" onClick={() => onDelete(row)}>Delete</button>}</div>;

  return <>
    <Heading label={admin ? 'Administration' : 'Client Portal'}
      title={group ? POLICY_GROUP_LABELS[group] : admin ? 'Insurance Policies' : 'Insurance Policy Analysis'}
      description="Policy coverage, recurring premiums, and renewal dates.">
      {group && !admin && <button onClick={() => go('insurance')}>← All Policies</button>}
      {onEdit && <button className="portal-primary" onClick={() => onEdit(null)}>＋ Add Insurance Policy</button>}
      {onUpload && <button onClick={onUpload}>⇧ Upload Policy PDF</button>}
    </Heading>
    {children}
    {group ? <>
      <Metrics items={[
        [group === 'life' ? 'Life / ULIP Policies' : POLICY_GROUP_LABELS[group] + ' Policies', summaryRows.length],
        [group === 'general' ? 'Coverage / IDV' : 'Stated Cover', money(add(summaryRows, (row) => row.data.cover))],
        ['Annualised Premium', money(annualisedTotal), 'Recurring premiums only'],
        ['Upcoming Renewal', dateLabel(nextRenewal), nextRenewal
          ? `${nextRenewalCount} ${nextRenewalCount === 1 ? 'policy' : 'policies'} due on this date`
          : 'No upcoming renewal date found'],
      ]} />
      <div className="portal-grid portal-policy-comparisons">
        <Bars title="Stated cover comparison" rows={summaryRows.map((row) => [row.data.name, row.data.cover])} />
        <Bars title="Annual premium comparison" rows={summaryRows.filter((row) => annualPremium(row) > 0).map((row) => [row.data.name, annualPremium(row)])} />
      </div>
      <Panel title="Policy Quick Facts"><Details entries={[[endDateLabel, policyEndDate ? dateLabel(policyEndDate) : 'No date recorded'],
        ['Annualised Premium', money(annualisedTotal)],
        ...(singlePremiumPolicies.length ? [['Single premiums', money(add(singlePremiumPolicies, (row) => row.data.premium))]] : []),
        ['Categories represented', new Set(summaryRows.map((row) => row.data.policy_type)).size]]} /></Panel>
    </> : <PolicyOverview rows={selected} dueSoonCount={selected.filter(({ data }) => isDueSoon(nextPremiumDue(data, localDate).date)).length}
      activeGroup={filters.category || (filters.type ? policyGroup({ data: { policy_type: filters.type } }) : null)}>
      {filtersPanel}
    </PolicyOverview>}
    <Panel id="policy-listing" title="Policy Listing" action={listingSearch}>
      <PolicyListing rows={displayedRows} clientFor={clientName} actionsFor={action} />
      <Pager page={currentPage} setPage={setListingPage} total={selected.length} size={policyPageSize}
        showSinglePage itemLabel="policies" />
    </Panel>
    {!admin && (!group || group === 'life') && (account.role !== 'family' || member) && <CoveragePanel
      key={member || 'individual'} row={coverage} member={member} readonly={readonly} policies={rows} onSaved={reload} />}
    {view && <PolicyDetails row={view} client={clientName(view)} onClose={() => setViewId(null)} />}
  </>;
}
