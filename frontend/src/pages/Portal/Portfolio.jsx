import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Badge, Bars, ErrorText, Field, Heading, Metrics, Modal, Panel, Select, Table } from './components.jsx';
import { ADMIN_PATH, POLICY_TYPES, add, annualPremium, dateLabel, holdingChange, known, latestValue, memberName, money, options, policyGroup, recordsOf, statementValue } from './data.js';
import { portalRequest } from './api.js';

export function HoldingTable({ rows, account }) {
  const family = account?.role === 'family';
  return <Table headings={[...(family ? ['Family member'] : []), 'Scheme / ISIN', 'Closing units', 'Statement NAV', 'Latest NAV',
    'NAV change', 'Statement value', 'Latest estimated value', 'Value change', 'NAV date', 'Source']}
    rows={rows.map((row) => [row.id, [
      ...(family ? [memberName(account, row.member)] : []),
      <><strong>{row.data.name}</strong><small>{row.data.isin || row.data.code || '—'}</small></>,
      row.data.units.toLocaleString('en-IN'), money(row.data.statement_nav), money(row.data.latest_nav),
      holdingChange(row) == null ? 'Pending' : ((row.data.latest_nav / row.data.statement_nav - 1) * 100).toFixed(2) + '%',
      money(statementValue(row)), money(latestValue(row)), money(holdingChange(row)), dateLabel(row.data.nav_date),
      <><Badge tone="gold">CAS extracted</Badge><small>{row.document_name}</small></>,
    ]])} empty="No mutual fund records imported." />;
}

export function HoldingPage({ rows, account, openUpload, admin, children }) {
  return <>
    <Heading label={admin ? undefined : 'Client Portal'} title={admin ? 'Mutual Fund Holdings' : 'Mutual Fund Analysis'}
      description="Compare statement NAV against the latest available NAV.">
      {openUpload && <button className="portal-primary" onClick={openUpload}>⇧ Upload MF CAS PDF</button>}
    </Heading>
    {children}
    <Panel title={'Mutual Fund Holdings · ' + rows.length + ' schemes'}>
      <p>{rows.filter((row) => holdingChange(row) == null).length} holdings awaiting NAV comparison</p>
      <HoldingTable rows={rows} account={account} />
      <p>Estimated values use the CAS closing units. NAV values remain pending when unavailable.</p>
    </Panel>
  </>;
}

export function DocumentTable({ documents, accountById, showAccount = true, onView }) {
  return <Table headings={[...(showAccount ? ['Client'] : []), 'Family member', 'Document', 'Type',
    'Imported rows', 'Uploaded', 'Status', ...(onView ? ['Action'] : [])]}
    rows={documents.map((document) => {
      const account = accountById(document.account_id);
      return [document.id, [
        ...(showAccount ? [account?.name || '—'] : []),
        document.member_id ? memberName(account, document.member_id) : 'Individual',
        document.name, { holding: 'Mutual Fund CAS', policy: 'Insurance Policy', investment: 'Investment statement' }[document.kind],
        document.count, dateLabel(document.created_at), <Badge tone="gold">Reviewed · Unverified</Badge>,
        ...(onView ? [<button onClick={() => onView(document)}>View Data →</button>] : []),
      ]];
    })} empty="No matching documents." />;
}

export function MemberCards({ account, workspace, onView, onEdit, onUpload }) {
  return <div className="portal-cards">{account.members.map((member) => {
    const rows = workspace.records.filter((row) => row.member === member.id);
    const holdings = recordsOf(rows, 'holding');
    const policies = recordsOf(rows, 'policy');
    const documents = workspace.documents.filter((row) => row.member_id === member.id);
    return <article className="portal-account-card" key={member.id}>
      <div className="portal-panel-heading"><h3>{member.name}</h3><Badge tone={member.active ? 'green' : 'gold'}>
        {member.active ? 'Active' : 'Inactive'}</Badge></div>
      <small>{member.relationship} · {dateLabel(member.birth_date)}</small>
      <p>{holdings.length} MF schemes · {policies.length} policies · {documents.length} PDFs</p>
      <p>MF estimated value <strong>{known(holdings, latestValue)}</strong></p>
      <p>Annual premium <strong>{money(add(policies, annualPremium))}</strong></p>
      <div className="portal-actions">
        <button className="portal-primary" onClick={() => onView(member.id)}>View Portfolio</button>
        {onEdit && <button onClick={() => onEdit(member)}>Edit</button>}
        {onUpload && <button onClick={() => onUpload(member.id)}>⇧ Upload</button>}
      </div>
    </article>;
  })}</div>;
}

export function Overview({ account, rows, documents, go, onUpload, report = false }) {
  const allowed = (module) => account.permissions.includes(module);
  const holdings = recordsOf(rows, 'holding');
  const policies = recordsOf(rows, 'policy');
  const metrics = [
    ...(allowed('mutual') ? [
      ['Mutual Fund Est. Value', known(holdings, latestValue), 'Latest NAV × statement units'],
      ['Change Since CAS', holdings.some((row) => holdingChange(row) == null) ? 'Pending NAV' : money(add(holdings, holdingChange)), 'Assumes units unchanged'],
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
        <Table headings={['Scheme', 'Statement NAV', 'Latest NAV', 'Est. value']}
          rows={holdings.map((row) => [row.id, [
            <>{row.data.name}{row.member && <small>{memberName(account, row.member)}</small>}</>,
            money(row.data.statement_nav), money(row.data.latest_nav), money(latestValue(row)),
          ]])} />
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
      ['Investments', recordsOf(rows, 'investment').length], ['Current value', known(recordsOf(rows, 'investment'), (row) => row.data.value)],
      ['Financial goals', recordsOf(rows, 'goal').length], ['Total target amount', money(add(recordsOf(rows, 'goal'), (row) => row.data.target))],
    ]} /></Panel>}
    {report && <Panel title="Uploaded Documents"><DocumentTable documents={documents} accountById={() => account} showAccount={false} /></Panel>}
  </>;
}

const policyTabs = ['Overview', 'Coverage Details', 'Premium Details', 'Insured Members', 'Nominee Details', 'Documents', 'Policy History'];

export function Details({ entries }) {
  return <dl className="portal-details">{entries.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || '—'}</dd></div>)}</dl>;
}

export function PolicyDetails({ row, account, onClose }) {
  const [tab, setTab] = useState('Overview');
  const data = row.data;
  const additional = Object.entries(data.details ?? {});
  const byTab = {
    Overview: [['Policy type', data.policy_type], ['Plan type', data.plan_type], ['Insurer', data.insurer], ['Policy number', data.number],
      ['Owner', row.member ? memberName(account, row.member) : account?.name], ['Notes', data.notes]],
    'Coverage Details': [['Stated cover', money(data.cover)], ...additional.filter(([key]) => !/insured|nominee/i.test(key))],
    'Premium Details': [['Premium', money(data.premium)], ['Frequency', data.frequency], ['Annual premium', money(annualPremium(row))],
      ['Single premium', data.frequency === 'Single' ? money(data.premium) : '—']],
    'Insured Members': additional.filter(([key]) => /insured/i.test(key)),
    'Nominee Details': additional.filter(([key]) => /nominee/i.test(key)),
    Documents: [['Source', row.document ? 'PDF extraction · Reviewed, unverified' : 'Manual entry'], ['Document', row.document_name]],
    'Policy History': [['Starts', dateLabel(data.start_date)], ['Renews', dateLabel(data.renewal)],
      ['Matures', dateLabel(data.maturity_date)], ['Last updated', dateLabel(row.updated_at)]],
  };
  return <Modal title={data.name} onClose={onClose}>
    <div className="portal-form"><div className="portal-actions" aria-label="Policy details">
      {policyTabs.map((name) => <button key={name} className={tab === name ? 'portal-gold' : ''} aria-pressed={tab === name}
        onClick={() => setTab(name)}>{name}</button>)}
    </div>{byTab[tab].length ? <Details entries={byTab[tab]} /> : <p>No details recorded.</p>}</div>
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

const GROUP_LABEL = { life: 'Life Insurance', health: 'Health Insurance', general: 'General Insurance' };

export function PolicyPage({ rows, page, account, member, admin, readonly, coverage, onUpload, onEdit, onDelete, go, reload, nameFor, children }) {
  const [search, setSearch] = useState('');
  const [type, setType] = useState('All');
  const [view, setView] = useState(null);
  const group = page.startsWith('insurance-') ? page.slice(10) : null;
  const groupRows = rows.filter((row) => !group || policyGroup(row) === group);
  const query = search.trim().toLowerCase();
  const selected = groupRows.filter(({ data }) => (group || type === 'All' || data.policy_type === type)
    && [data.name, data.insurer, data.number, data.plan_type, data.policy_type].some((value) => value?.toLowerCase().includes(query)));
  const today = new Date();
  const localDate = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  const nextRenewal = groupRows.map((row) => row.data.renewal).filter((date) => date && date >= localDate).sort()[0];
  const nextMaturity = groupRows.map((row) => row.data.maturity_date).filter((date) => date && date >= localDate).sort()[0];
  const single = add(groupRows.filter((row) => row.data.frequency === 'Single'), (row) => row.data.premium);
  const ownerColumn = admin || account?.role === 'family';
  const owner = (row) => nameFor?.(row) || memberName(account, row.member);
  const action = (row) => <div className="portal-actions"><button onClick={() => setView(row)}>View</button>
    {onEdit && <button onClick={() => onEdit(row)}>Edit</button>}
    {onDelete && <button className="portal-danger" onClick={() => onDelete(row)}>Delete</button>}</div>;

  return <>
    <Heading label={admin ? undefined : 'Client Portal'}
      title={admin ? 'Insurance Policies' : group ? GROUP_LABEL[group] : 'Insurance Policy Analysis'}
      description="Policy coverage, recurring premiums, and renewal dates.">
      {group && !admin && <button onClick={() => go('insurance')}>← All Policies</button>}
      {onEdit && <button className="portal-primary" onClick={() => onEdit(null)}>＋ Add Insurance Policy</button>}
      {onUpload && <button onClick={onUpload}>⇧ Upload Policy PDF</button>}
    </Heading>
    {admin && <nav className="portal-policy-nav" aria-label="Policy categories">
      <NavLink to={ADMIN_PATH + '/policies'} end>All policies</NavLink>
      {Object.entries(GROUP_LABEL).map(([id, label]) => (
        <NavLink key={id} to={ADMIN_PATH + '/insurance-' + id} end>{label}</NavLink>
      ))}
    </nav>}
    {children}
    {group ? <>
      <Metrics items={[
        [group === 'life' ? 'Life / ULIP Policies' : GROUP_LABEL[group] + ' Policies', groupRows.length],
        [group === 'general' ? 'Coverage / IDV' : 'Stated Cover', money(add(groupRows, (row) => row.data.cover))],
        ['Annualised Premium', money(add(groupRows, annualPremium)), 'Recurring premiums only'],
        ['Upcoming Renewal', dateLabel(nextRenewal)],
      ]} />
      <div className="portal-grid">
        <Bars title="Stated cover comparison" rows={groupRows.map((row) => [row.data.name, row.data.cover])} />
        <Bars title="Annual premium comparison" rows={groupRows.filter((row) => annualPremium(row) > 0).map((row) => [row.data.name, annualPremium(row)])} />
      </div>
      <Panel title="Policy Quick Facts"><Details entries={[[ 'Nearest maturity', dateLabel(nextMaturity) ],
        ['Single premiums', money(single)], ['Categories represented', new Set(groupRows.map((row) => row.data.policy_type)).size]]} /></Panel>
    </> : <div className="portal-cards">{Object.entries(GROUP_LABEL).map(([id, label]) => {
      const subset = rows.filter((row) => policyGroup(row) === id);
      return <article className="portal-account-card" key={id}><h3>{label}</h3><p>{subset.length} policies · {money(add(subset, annualPremium))} annual premium</p>
        {!admin && <button onClick={() => go('insurance-' + id)}>Explore {label} →</button>}</article>;
    })}</div>}
    <Panel title="Policy Listing">
      <div className="portal-actions"><Field label="Search policies" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        {!group && <Select label="Policy type" choices={options(['All', ...POLICY_TYPES])} value={type} onChange={(event) => setType(event.target.value)} />}</div>
      <div className="portal-policy-desktop"><Table headings={[...(ownerColumn ? ['Owner'] : []), 'Policy', 'Type', 'Stated cover', 'Premium', 'Annual premium', 'Renewal', 'Actions']}
        rows={selected.map((row) => [row.id, [
          ...(ownerColumn ? [owner(row)] : []), <><strong>{row.data.name}</strong><small>{row.data.insurer} · {row.data.number}</small></>,
          row.data.policy_type, money(row.data.cover), money(row.data.premium) + ' · ' + row.data.frequency,
          money(annualPremium(row)), dateLabel(row.data.renewal), action(row),
        ]])} empty="No matching policies." /></div>
      <div className="portal-cards portal-policy-mobile">{selected.map((row) => <article key={row.id} className="portal-account-card">
        <strong>{row.data.name}</strong><small>{row.data.insurer} · {row.data.policy_type}{ownerColumn ? ' · ' + owner(row) : ''}</small>
        <p>{money(row.data.cover)} stated cover · {money(annualPremium(row))} annual premium</p>{action(row)}
      </article>)}</div>
    </Panel>
    {!admin && (!group || group === 'life') && (account.role !== 'family' || member) && <CoveragePanel
      key={member || 'individual'} row={coverage} member={member} readonly={readonly} policies={rows} onSaved={reload} />}
    {view && <PolicyDetails row={view} account={account} onClose={() => setView(null)} />}
  </>;
}
