import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, FileText, Plus, Search, TrendingUp, UserCheck, Users } from 'lucide-react';
import { AccountTypeBadge, Badge, ErrorText, Field, PasswordInput, Heading, Metrics, Modal, Pager, Panel, Select, Table } from './components.jsx';
import { ADMIN_PATH, ALL_PERMISSIONS, MODULES, MODULE_PAGES, RELATIONSHIPS, moduleCount, add, annualPremium, dateLabel, known, memberName, money, options, recordsOf, scoped } from './data.js';
import { portalRequest } from './api.js';
import { Details, DocumentTable, HoldingTable, MemberCards, PolicyPage, useHoldingValuations } from './Portfolio.jsx';
import { HoldingsWorkspace } from './HoldingsWorkspace.jsx';
import { GoalsPage, InvestmentDashboard, InvestmentDetail, InvestmentTable } from './Investments.jsx';
import { portfolioValueLabel, valuationMoney } from './valuation.js';
import { RecordForm, UploadForm } from './RecordForms.jsx';
import { Masters } from './Masters.jsx';
import { confirmAction, confirmDelete, errorAlert, successAlert } from './alerts.js';
import './dashboard.css';

const blankMember = { name: '', relationship: 'Other', birth_date: '', email: '', phone: '', active: true };

function mutualFundSummaryLabel(summary, holdingCount, ready = false) {
  if (!summary) return holdingCount === 0 ? money(0) : ready ? 'Pending' : 'Loading…';
  if (summary.pending_count > 0) {
    return summary.known_value == null ? 'Pending' : 'Pending · ' + valuationMoney(summary.known_value) + ' known';
  }
  return valuationMoney(summary.total_value ?? summary.known_value ?? '0.00');
}

function Permissions({ values, onChange }) {
  const toggle = (id) => {
    if (values.includes(id)) {
      const pages = (MODULE_PAGES[id] ?? []).map(([page]) => page);
      return onChange(values.filter((value) => value !== id && !pages.includes(value)));
    }
    const pages = (MODULE_PAGES[id] ?? []).map(([page]) => page);
    // Turning a module on with none of its pages selected enables every page.
    const added = pages.some((page) => values.includes(page)) ? [id] : [id, ...pages];
    onChange([...values, ...added]);
  };
  const togglePage = (module, page) => {
    const next = values.includes(page) ? values.filter((value) => value !== page) : [...values, page];
    const pages = MODULE_PAGES[module].map(([id]) => id);
    onChange(pages.some((id) => next.includes(id)) ? next : next.filter((value) => value !== module));
  };
  return <fieldset><legend>Visible Modules</legend>
    {MODULES.map(([id, label]) => <div key={id}>
      <label className="portal-check"><input type="checkbox" checked={values.includes(id)} onChange={() => toggle(id)} />{label}</label>
      {MODULE_PAGES[id] && values.includes(id) && <div className="portal-check-pages" role="group" aria-label={label + ' pages'}>
        {MODULE_PAGES[id].map(([page, pageLabel]) => <label className="portal-check" key={page}><input type="checkbox"
          checked={values.includes(page)} onChange={() => togglePage(id, page)} />{pageLabel}</label>)}
      </div>}
    </div>)}
  </fieldset>;
}

function MemberFields({ value, onChange }) {
  const set = (field) => ({ value: value[field] ?? '', onChange: (event) => onChange({ ...value, [field]: event.target.value }) });
  return <div className="portal-grid">
    <Field label="Full name" required maxLength={160} {...set('name')} />
    <Select label="Relationship" choices={options(RELATIONSHIPS)} {...set('relationship')} />
    <Field label="Date of birth (optional)" type="date" {...set('birth_date')} />
    <Field label="Email (optional)" type="email" {...set('email')} />
    <Field label="Phone (optional)" type="tel" maxLength={40} {...set('phone')} />
    <label className="portal-check"><input type="checkbox" checked={value.active}
      onChange={(event) => onChange({ ...value, active: event.target.checked })} /> Active member</label>
  </div>;
}

const memberPayload = ({ id, ...row }) => ({ ...row, birth_date: row.birth_date || null });

function AccountEditor({ account, role, onClose, onSaved }) {
  const [permissions, setPermissions] = useState(account?.permissions ?? ALL_PERMISSIONS);
  const [members, setMembers] = useState([blankMember]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const family = role === 'family';
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = { name: form.get('name'), email: form.get('email'), username: form.get('username'), role, permissions };
    if (form.get('password')) data.password = form.get('password');
    if (!account && family) data.members = members.map(memberPayload);
    setBusy(true);
    setError('');
    try {
      const result = await portalRequest(account ? 'accounts/' + account.id + '/' : 'accounts/', {
        method: account ? 'PATCH' : 'POST', data,
      });
      onSaved(result);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <Modal title={account ? (family ? 'Edit Family Login' : 'Edit Individual / Credentials')
    : family ? 'Create Family Account' : 'Add Individual'} onClose={onClose}>
    <form className="portal-form" onSubmit={submit}>
      <div className="portal-grid">
        <Field label={family ? 'Family name' : 'Full name'} name="name" defaultValue={account?.name || ''} maxLength={160} required />
        <Field label="Email" type="email" name="email" defaultValue={account?.email || ''} required />
        <Field label="Username" name="username" defaultValue={account?.username || ''} maxLength={80} required />
        <Field label={account ? 'New password (optional)' : 'Initial password'}>
          <PasswordInput name="password" autoComplete="new-password" minLength={8} maxLength={128} required={!account} />
        </Field>
      </div>
      <Permissions values={permissions} onChange={setPermissions} />
      {!account && family && <>
        {members.map((value, index) => <fieldset key={index}><legend>Member {index + 1}</legend>
          <MemberFields value={value} onChange={(next) => setMembers(members.map((row, i) => i === index ? next : row))} />
          {members.length > 1 && <button type="button" className="portal-danger"
            onClick={() => setMembers(members.filter((_, i) => i !== index))}>Remove member</button>}
        </fieldset>)}
        <button type="button" onClick={() => setMembers([...members, blankMember])}>＋ Add member</button>
      </>}
      <ErrorText message={error} />
      <div className="portal-actions"><button className="portal-primary" disabled={busy}>{busy ? 'Saving…' : 'Save account'}</button>
        <button type="button" onClick={onClose}>Cancel</button></div>
    </form>
  </Modal>;
}

function MemberEditor({ account, member, onClose, onSaved }) {
  const [value, setValue] = useState(member ?? blankMember);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await portalRequest('accounts/' + account.id + '/members/' + (member ? member.id + '/' : ''), {
        method: 'POST', data: memberPayload(value),
      });
      onSaved();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <Modal title={member ? 'Edit Family Member' : 'Add Family Member'} onClose={onClose}>
    <form className="portal-form" onSubmit={submit}><MemberFields value={value} onChange={setValue} />
      <ErrorText message={error} /><button className="portal-primary" disabled={busy}>Save member</button></form>
  </Modal>;
}

const statusBadge = (row) => <Badge tone={row.active ? 'green' : 'red'}>{row.active ? 'Active' : 'Disabled'}</Badge>;
const preview = (row, label) => <Link className="portal-button" to={ADMIN_PATH + '/preview/' + row.id}>{label}</Link>;
const prefixFor = (row) => 'accounts/' + row.id + '/';

const documentPages = { holding: 'funds', policy: 'policies', investment: 'investments' };
const documentNames = { holding: 'Mutual fund CAS', policy: 'Insurance policy', investment: 'Investment statement' };
const quantity = (count, singular, plural = singular + 's') => count + ' ' + (count === 1 ? singular : plural);

function AdminDashboard({ accounts, workspace, onAdd, onPermissions, openDocument }) {
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const [page, setPage] = useState(1);
  const [selectedDocument, setSelectedDocument] = useState(null);
  const [navLookup, setNavLookup] = useState(null);
  const size = 8;
  const holdings = recordsOf(workspace.records, 'holding');
  const holdingsKey = JSON.stringify(holdings.map(({ id, updated_at }) => [id, updated_at]));
  useEffect(() => {
    let active = true;
    if (holdingsKey === '[]') {
      setNavLookup({ key: holdingsKey, status: 'ready', valuations: {} });
      return () => { active = false; };
    }
    setNavLookup({ key: holdingsKey, status: 'loading', valuations: {} });
    portalRequest('holding-valuations/', { method: 'POST', data: {} }).then((result) => {
      if (active) setNavLookup({
        key: holdingsKey, status: result.notice ? 'unavailable' : 'ready',
        notice: result.notice, valuations: result.valuations ?? {}, summary: result.summary,
      });
    }).catch(() => {
      if (active) setNavLookup({ key: holdingsKey, status: 'unavailable', valuations: {} });
    });
    return () => { active = false; };
  }, [holdingsKey]);
  const currentNavLookup = navLookup?.key === holdingsKey ? navLookup : null;
  const policies = recordsOf(workspace.records, 'policy');
  const active = accounts.filter((row) => row.active).length;
  const families = accounts.filter((row) => row.role === 'family').length;
  const mfSummary = currentNavLookup?.summary;
  const latestPending = mfSummary?.pending_count ?? holdings.length;
  const lookingUpNav = holdings.length > 0 && (!currentNavLookup || currentNavLookup.status === 'loading');
  const totalEstimatedValue = mutualFundSummaryLabel(mfSummary, holdings.length, Boolean(currentNavLookup));
  const navNote = lookingUpNav ? 'Looking up latest AMFI NAV'
    : currentNavLookup?.status === 'unavailable' ? 'Latest AMFI NAV is unavailable · retry from MF Holdings'
    : latestPending ? quantity(latestPending, 'holding') + ' awaiting NAV'
      : quantity(mfSummary?.valued_count ?? 0, 'holding');
  const stats = [
    [Users, 'Client accounts', accounts.length, (accounts.length - families) + ' individual · ' + families + ' family'],
    [UserCheck, 'Active accounts', active, (accounts.length - active) + ' disabled'],
    [TrendingUp, 'Estimated mutual fund value', lookingUpNav ? 'Loading…' : totalEstimatedValue, navNote],
    [FileText, 'Uploaded documents', workspace.documents.length, quantity(policies.length, 'insurance policy', 'insurance policies') + ' recorded'],
  ];
  const query = search.trim().toLowerCase();
  const filtered = accounts.filter((row) => (type === 'all' || row.role === type)
    && [row.name, row.email, row.username].some((value) => value.toLowerCase().includes(query)));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / size)));
  const recentDocuments = workspace.documents.slice(0, 4);
  const names = new Map(accounts.map((account) => [account.id, account.name]));
  const accountHeadings = ['Account', 'Mutual funds', 'Insurance', 'Module access', 'Status', 'Actions'];
  const accountRows = filtered.slice((currentPage - 1) * size, currentPage * size).map((row) => {
    const ownSummary = mfSummary?.accounts?.[row.id];
    const ownFundCount = ownSummary?.holding_count ?? holdings.filter((asset) => asset.account === row.id).length;
    const ownPolicies = policies.filter((asset) => asset.account === row.id);
    const ownFundValue = mutualFundSummaryLabel(ownSummary, ownFundCount, Boolean(currentNavLookup) && !lookingUpNav);
    return [row.id, [
      <><strong>{row.name}</strong><small>{row.role === 'family' ? 'Family' : 'Individual'} · {row.email}</small></>,
      <><strong>{ownFundValue}</strong><small>{quantity(ownFundCount, 'scheme')}</small></>,
      <><strong>{quantity(ownPolicies.length, 'policy', 'policies')}</strong><small>{money(add(ownPolicies, annualPremium))} annual premium</small></>,
      quantity(moduleCount(row.permissions), 'module'), statusBadge(row),
      <div className="portal-actions"><button onClick={() => onPermissions(row)}>Permissions</button>{preview(row, 'Preview')}</div>,
    ]];
  });

  return <div className="workspace-dashboard">
    <header className="workspace-dashboard__header">
      <div><h1>Dashboard</h1><p>Manage client accounts and review portfolio activity.</p></div>
      <div className="portal-actions">
        <button className="portal-primary" onClick={() => onAdd('client')}><Plus size={16} /> New Individual</button>
        <button onClick={() => onAdd('family')}><Users size={16} /> New Family</button>
      </div>
    </header>
    <dl className="workspace-dashboard__stats" aria-label="Workspace overview">
      {stats.map(([Icon, label, value, note]) => <div key={label} className="workspace-dashboard__stat">
        <dt><span className="workspace-dashboard__icon"><Icon size={17} aria-hidden="true" /></span>{label}</dt>
        <dd><strong>{value}</strong><small>{note}</small></dd>
      </div>)}
    </dl>
    <Panel title="Client Portfolio Summary">
      <div className="portal-actions workspace-dashboard__filters">
        <Field label="Search accounts" type="search" placeholder="Name, email, or username" value={search}
          onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        <Select label="Account type" choices={[[ 'all', 'All accounts' ], ['client', 'Individual'], ['family', 'Family']]}
          aria-label="Account type" value={type} onChange={(event) => { setType(event.target.value); setPage(1); }} />
      </div>
      {accountRows.length ? <>
        <div className="workspace-dashboard__account-table"><Table headings={accountHeadings} rows={accountRows} /></div>
        <ul className="workspace-dashboard__account-cards" aria-label="Client portfolios">
          {accountRows.map(([id, [account, funds, insurance, modules, status, actions]]) => (
            <li key={id}>
              <div className="workspace-dashboard__account-title"><div>{account}</div>{status}</div>
              <Details entries={[[accountHeadings[1], funds], [accountHeadings[2], insurance], [accountHeadings[3], modules]]} />
              {actions}
            </li>
          ))}
        </ul>
      </> : <p className="portal-empty">{accounts.length
        ? 'No accounts match your filters.'
        : 'No portal accounts yet. Create an individual or family account to begin.'}</p>}
      <Pager page={currentPage} setPage={setPage} total={filtered.length} size={size}
        showSinglePage itemLabel="accounts" />
    </Panel>
    <Panel title="Recent uploads" action={<Link className="portal-button" to={ADMIN_PATH + '/documents'}>
      All documents <ArrowRight size={15} aria-hidden="true" /></Link>}>
      {recentDocuments.length ? <ul className="workspace-dashboard__uploads">{recentDocuments.map((document) => (
        <li key={document.id}>
          <button onClick={() => setSelectedDocument(document)}>
            <span className="workspace-dashboard__icon"><FileText size={17} aria-hidden="true" /></span>
            <span><strong>{document.name}</strong><small>{names.get(document.account_id) || 'Client'} · {dateLabel(document.created_at)}</small></span>
            <ArrowRight className="workspace-dashboard__upload-arrow" size={16} aria-hidden="true" />
          </button>
        </li>
      ))}</ul> : <p>No statements or policies have been uploaded yet.</p>}
    </Panel>
    {selectedDocument && <Modal title={selectedDocument.name} onClose={() => setSelectedDocument(null)}>
      <div className="portal-form">
        <Details entries={[
          ['Account', names.get(selectedDocument.account_id)], ['Type', documentNames[selectedDocument.kind]],
          ['Uploaded', dateLabel(selectedDocument.created_at)], ['Imported rows', String(selectedDocument.count)],
        ]} />
        <div className="portal-actions"><button className="portal-primary" onClick={() => openDocument(selectedDocument)}>
          View client records <ArrowRight size={15} aria-hidden="true" /></button></div>
      </div>
    </Modal>}
  </div>;
}

function Accounts({ family, accounts, workspace, go, open, toggle, onPermissions, onFamily }) {
  const [search, setSearch] = useState('');
  const matches = accounts.filter((row) => (row.role === 'family') === family);
  const display = matches.filter((row) => [row.name, row.email, row.username].some((value) => value.toLowerCase().includes(search.trim().toLowerCase())));
  const familyIds = new Set(matches.map((row) => row.id));
  const familyAssets = workspace.records.filter((row) => familyIds.has(row.account));
  const holdings = recordsOf(workspace.records, 'holding');
  const holdingsKey = JSON.stringify(holdings.map(({ id, updated_at }) => [id, updated_at]));
  const [navLookup, setNavLookup] = useState(null);
  useEffect(() => {
    let active = true;
    if (!family || holdings.length === 0) {
      setNavLookup({ key: holdingsKey, status: 'ready', summary: { accounts: {} } });
      return () => { active = false; };
    }
    setNavLookup({ key: holdingsKey, status: 'loading' });
    portalRequest('holding-valuations/', { method: 'POST', data: {} }).then((result) => {
      if (active) setNavLookup({ key: holdingsKey, status: result.notice ? 'unavailable' : 'ready', summary: result.summary });
    }).catch(() => {
      if (active) setNavLookup({ key: holdingsKey, status: 'unavailable' });
    });
    return () => { active = false; };
  }, [family, holdingsKey]);
  const currentNavLookup = navLookup?.key === holdingsKey ? navLookup : null;
  const lookingUpNav = family && holdings.length > 0 && (!currentNavLookup || currentNavLookup.status === 'loading');
  return <>
    <Heading title={family ? 'Family Accounts' : 'Individual Client Accounts'}
      description={family ? 'One household login with separate member portfolios.' : 'Manage clients with independent portal accounts.'}>
      <button className="portal-primary" onClick={() => open(null, family ? 'family' : 'client')}>{family ? '＋ Create Family Account' : '＋ Add Individual'}</button>
    </Heading>
    <div className="portal-actions">
      <button className={!family ? 'portal-gold' : ''} onClick={() => go('clients')}>Individual Clients</button>
      <button className={family ? 'portal-gold' : ''} onClick={() => go('families')}>Family Accounts</button>
    </div>
    {family && <Metrics items={[
      ['Family Accounts', matches.length], ['Total Members', add(matches, (row) => row.members.length)],
      ['MF Holdings', recordsOf(familyAssets, 'holding').length], ['Insurance Policies', recordsOf(familyAssets, 'policy').length],
    ]} />}
    <Panel><Field label={family ? 'Search family accounts' : 'Search individual clients'} type="search" value={search}
      onChange={(event) => setSearch(event.target.value)} /></Panel>
    {!display.length && <p className="portal-empty">No matching accounts.</p>}
    <div className="portal-cards">{display.map((row) => {
      const assets = workspace.records.filter((asset) => asset.account === row.id);
      const funds = recordsOf(assets, 'holding');
      const fundSummary = currentNavLookup?.summary?.accounts?.[row.id];
      return <article className="portal-account-card" key={row.id}>
        <div className="portal-panel-heading"><h3>{row.name}</h3><div className="portal-actions">
          <AccountTypeBadge role={row.role} />{statusBadge(row)}
        </div></div>
        <small>{row.email}</small><p>Client ID {row.id} · Username {row.username}</p>
        {family && <p>{row.members.length} members · {funds.length} schemes · {recordsOf(assets, 'policy').length} policies<br />
          Estimated MF value <strong>{mutualFundSummaryLabel(fundSummary, funds.length, !lookingUpNav && Boolean(currentNavLookup))}</strong></p>}
        <p>{moduleCount(row.permissions)} enabled modules</p>
        <div className="portal-actions">
          {family && <button className="portal-primary" onClick={() => onFamily(row)}>View Family →</button>}
          <button onClick={() => open(row, row.role)}>{family ? 'Edit Family Login' : 'Edit / Credentials'}</button>
          <button onClick={() => onPermissions(row)}>Permissions</button>
          <button onClick={() => toggle(row)}>{row.active ? 'Disable' : 'Enable'}</button>
          {family && preview(row, 'Preview')}
        </div>
      </article>;
    })}</div>
  </>;
}

function accountMatches(row, query) {
  const terms = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const values = [row.name, row.email, row.username, row.id].map((value) => String(value ?? '').toLowerCase());
  return terms.every((term) => values.some((value) => value.includes(term)));
}

function AccountPicker({ accounts, selected, setSelected, label = 'Select client account', all = false, autoSelectSingle = false, inlineOptions = false }) {
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLowerCase();
  const matching = accounts.filter((row) => accountMatches(row, normalizedQuery));
  const current = accounts.find((row) => String(row.id) === String(selected));
  const visibleAccounts = current && !matching.some((row) => row.id === current.id) ? [current, ...matching] : matching;
  const emptyChoice = normalizedQuery && !matching.length ? 'No matching accounts' : all ? 'All Clients' : 'Choose an account';
  const choices = [
    [[ '', emptyChoice ]],
    ...visibleAccounts.map((row) => [row.id, row.name + ' · ' + row.id]),
  ];
  const updateQuery = (value) => {
    setQuery(value);
    if (!autoSelectSingle || !value.trim()) return;
    const results = accounts.filter((row) => accountMatches(row, value.trim()));
    if (results.length === 1) setSelected(String(results[0].id));
    else if (selected && !results.some((row) => String(row.id) === String(selected))) setSelected('');
  };
  const searchFeedback = normalizedQuery && (matching.length === 0 ? 'No matching client accounts.'
    : matching.length === 1 ? autoSelectSingle ? matching[0].name + ' selected.' : '1 matching account. Choose it from the list.'
      : `${matching.length} matching accounts. Choose one from the list.`);
  const searchField = <Field label="Search clients"><span className="portal-account-search">
    <span className="portal-search-input"><Search size={16} aria-hidden="true" />
      <input type="search" placeholder="Name, email, or ID (e.g. jay-1)" value={query}
        onChange={(event) => updateQuery(event.target.value)} />
    </span>
    {searchFeedback && <small role="status">{searchFeedback}</small>}
  </span></Field>;
  if (inlineOptions) return <div className="portal-account-picker portal-account-picker--inline">
    {searchField}
    <div className="portal-account-results" role="group" aria-label="Matching client accounts">
      {matching.length ? matching.map((row) => <button key={row.id} type="button" className="portal-account-result"
        aria-pressed={String(selected) === String(row.id)} onClick={() => setSelected(String(row.id))}>
        <span>{row.name} · {row.id}</span>{row.email && <small>{row.email}</small>}
      </button>) : <p className="portal-empty">No matching client accounts.</p>}
    </div>
  </div>;
  return <div className="portal-account-picker">
    {searchField}
    <Select label={label} value={selected} title={current ? current.name + ' · ' + current.id : all ? 'All Clients' : 'Choose an account'}
      onChange={(event) => { setSelected(event.target.value); setQuery(''); }} choices={choices} />
  </div>;
}

function PermissionEditor({ account, reload }) {
  const [permissions, setPermissions] = useState(account.permissions);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await portalRequest(prefixFor(account), { method: 'PATCH', data: { permissions } });
      setNotice('Permissions saved.');
      reload();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <Panel title={'Visible Modules for ' + account.name}>
    <form className="portal-form" onSubmit={save}><Permissions values={permissions} onChange={setPermissions} />
      <ErrorText message={error} />{notice && <p role="status">{notice}</p>}
      <div className="portal-actions"><button className="portal-primary" disabled={busy}>Save Permissions</button>{preview(account, 'Preview Client View')}</div>
    </form>
  </Panel>;
}

function AdminDocuments({ workspace, byId, go, onView, canUpload, openUpload }) {
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const documents = workspace.documents;
  const results = documents.filter((row) => (!type || row.kind === type)
    && [row.name, byId(row.account_id)?.name].some((value) => value?.toLowerCase().includes(search.trim().toLowerCase())));
  return <>
    <Heading title="Uploaded Documents" description="Review imported documents and the records they produced.">
      <button className="portal-primary" onClick={canUpload ? openUpload : () => go('funds')}>⇧ Upload MF CAS</button>
    </Heading>
    <Metrics items={[
      ['Total Documents', documents.length], ['Mutual Fund CAS', documents.filter((row) => row.kind === 'holding').length],
      ['Insurance Policies', documents.filter((row) => row.kind === 'policy').length], ['Imported Rows', add(documents, (row) => row.count)],
    ]} />
    <Panel title="Document Listing"><div className="portal-actions">
      <Field label="Search client or document name" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
      <Select label="Document type" value={type} onChange={(event) => setType(event.target.value)}
        choices={[[ '', 'All types' ], ['holding', 'Mutual Fund CAS'], ['policy', 'Insurance Policy'], ['investment', 'Investment statement']]} />
    </div><DocumentTable documents={results} accountById={byId} onView={onView} filePrefix={(row) => 'accounts/' + row.account_id + '/'} /></Panel>
  </>;
}

function ExtractionQuality() {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    portalRequest('extraction-quality/').then((result) => { if (active) setReport(result); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, []);
  return <>
    <Heading title="Extraction Quality" description="Aggregate PDF extraction outcomes. This report contains counts only, without client or document details." />
    <ErrorText message={error} />
    {!report && !error && <p role="status">Loading extraction report…</p>}
    {report && <>
      <Metrics items={[
        ['PDF Imports', report.total_pdf_imports], ['Successfully Extracted', report.successfully_extracted],
        ['Needs Review', report.requiring_review], ['Failed', report.failed_extractions],
        ['OCR Documents', report.ocr_documents, `${report.ocr_pages} pages scanned`], ['Unknown Formats', report.unknown_formats],
        ['Validation Failures', report.validation_failures], ['Duplicate Detections', report.duplicate_detections],
        ['AI Fallback Uses', report.ai_fallback_usage],
      ]} />
      <Panel title="Category Processing">
        <Table headings={['Category', 'Imports', 'Successful', 'Needs review', 'Failed']}
          rows={report.category_processing.map((item) => [item.category, [item.category, item.total, item.successful, item.needs_review, item.failed]])} />
      </Panel>
      <p className="portal-muted">AI fallback is disabled unless privacy approval, an approved category, and a provider are configured.</p>
    </>}
  </>;
}

function FamilyDetail({ account, workspace, edit, onMember, onUpload, go }) {
  const [member, setMember] = useState(null);
  const rows = workspace.records.filter((row) => row.account === account.id);
  const docs = workspace.documents.filter((row) => row.account_id === account.id);
  const policies = recordsOf(scoped(rows, member), 'policy');
  const allFunds = recordsOf(rows, 'holding');
  const { valued: valuedFunds, current: fundLookup } = useHoldingValuations(allFunds, { account, admin: true });
  const valuedById = new Map(valuedFunds.map((row) => [row.id, row]));
  const funds = recordsOf(scoped(rows, member), 'holding').map((row) => valuedById.get(row.id) ?? row);
  const fundSummary = fundLookup?.summary;
  return <>
    <Heading label="Family Accounts" title={account.name} description="Manage member profiles and inspect household records.">
      <button onClick={() => go('families')}>← All Families</button>
    </Heading>
    <div className="portal-hero"><div><Badge tone="gold">Family account · {account.id}</Badge><h2>{account.name}</h2>
      <p>{account.members.length} members · {account.username} · {account.email}</p></div>
      <div className="portal-actions"><button className="portal-gold" onClick={() => onMember(null)}>＋ Add Family Member</button>
        <button onClick={edit}>Edit Family Login</button>{preview(account, 'Preview Family Portal')}</div>
    </div>
    <Metrics items={[
      ['Family Members', account.members.length], ['MF Estimated Value', mutualFundSummaryLabel(fundSummary, allFunds.length, Boolean(fundLookup))],
      ['Insurance Policies', recordsOf(rows, 'policy').length], ['Annual Premium', money(add(recordsOf(rows, 'policy'), annualPremium))],
    ]} />
    <Panel title="Member Directory"><MemberCards account={account} workspace={{ records: rows, documents: docs }} onView={setMember}
      onEdit={onMember} onUpload={onUpload} valuationSummaries={fundSummary?.members} valuationsReady={Boolean(fundLookup)} /></Panel>
    <Panel title="Member-wise Records" action={<button onClick={() => onUpload(member)}>⇧ Upload Member PDF</button>}>
      <Select label="View records of" value={member || ''} onChange={(event) => setMember(Number(event.target.value) || null)}
        choices={[[ '', 'Entire Family' ], ...account.members.map((row) => [row.id, row.name + ' · ' + row.relationship])]} />
      <h3>Mutual Fund Holdings ({funds.length})</h3><HoldingTable rows={funds} account={account} />
      <h3>Insurance Policies ({policies.length})</h3>
      <Table headings={['Family member', 'Policy', 'Type', 'Cover', 'Annual premium']}
        rows={policies.map((row) => [row.id, [memberName(account, row.member), row.data.name, row.data.policy_type,
          money(row.data.cover), money(annualPremium(row))]])} />
      <h3>Documents</h3><DocumentTable documents={member ? docs.filter((row) => row.member_id === member) : docs}
        accountById={() => account} showAccount={false} filePrefix={() => 'accounts/' + account.id + '/'} />
    </Panel>
  </>;
}

export function AdminWorkspace({ page, accounts, selected, setSelected, workspace, categories, reload, go }) {
  const [modal, setModal] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [investmentSearch, setInvestmentSearch] = useState('');
  const [investmentPage, setInvestmentPage] = useState(1);
  const [investmentAccountAction, setInvestmentAccountAction] = useState(null);
  const [investmentAccountSelection, setInvestmentAccountSelection] = useState('');
  const byId = (id) => accounts.find((row) => row.id === Number(id));
  const account = byId(selected);
  const ownerName = (row) => {
    const owner = byId(row.account);
    return owner ? owner.name + (row.member ? ' · ' + memberName(owner, row.member) : '') : '—';
  };
  const openAccount = (row, role) => setModal({ account: row, role, type: 'account' });
  const onSaved = () => { setModal(null); setError(''); reload(); };
  const goAccount = (row, next) => { setSelected(String(row.id)); go(next); };
  const openDocument = (row) => goAccount({ id: row.account_id }, documentPages[row.kind]);
  const openUpload = (kind, member = null) => account && setModal({ account, kind, member, type: 'upload' });
  const requestInvestmentAction = (action) => {
    setInvestmentAccountSelection(selected || '');
    setInvestmentAccountAction(action);
  };
  const continueInvestmentAction = () => {
    const owner = byId(investmentAccountSelection);
    if (!owner || !investmentAccountAction) return;
    setSelected(String(owner.id));
    setInvestmentSearch('');
    setInvestmentPage(1);
    setInvestmentAccountAction(null);
    setModal(investmentAccountAction === 'upload'
      ? { account: owner, kind: 'investment', type: 'upload' }
      : { account: owner, row: null, kind: 'investment', type: 'record' });
  };
  const onPolicy = (row) => setModal({ account: row ? byId(row.account) : account, row, policyPage: page, kind: 'policy', type: 'record' });
  const records = account ? workspace.records.filter((row) => row.account === account.id) : workspace.records;

  async function changeAccount(row) {
    const action = row.active ? 'Disable ' : 'Enable ';
    if (!await confirmAction(action + row.name + '?', 'Change this account access setting?', row.active ? 'Disable' : 'Enable')) return;
    try {
      await portalRequest(prefixFor(row), { method: 'PATCH', data: { active: !row.active } });
      await successAlert(row.active ? 'Account disabled' : 'Account enabled', row.name);
      reload();
    } catch (failure) {
      await errorAlert(failure.message);
    }
  }

  async function adminDelete(path, name = 'Record') {
    try {
      await portalRequest(path, { method: 'DELETE' });
      await successAlert('Deleted successfully', name);
      reload();
    } catch (failure) {
      await errorAlert(failure.message);
    }
  }

  async function deleteGoal(row) {
    if (await confirmDelete(row.data.name)) {
      await adminDelete('accounts/' + row.account + '/records/goal/' + row.id + '/', row.data.name);
    }
  }

  async function unassignGoal(goal, row) {
    if (await confirmAction(`Remove ${row.data.name} from this goal?`, 'The investment record will remain in the portfolio.', 'Remove')) {
      await adminDelete('accounts/' + goal.account + '/records/goal/' + goal.id + '/investments/' + row.id + '/', row.data.name + ' removed from goal');
    }
  }

  async function deletePolicy(row) {
    if (await confirmDelete(row.data.name)) {
      await adminDelete('accounts/' + row.account + '/records/policy/' + row.id + '/', row.data.name);
    }
  }

  async function deleteInvestment(row) {
    if (await confirmDelete(row.data.name)) {
      await adminDelete('accounts/' + row.account + '/records/investment/' + row.id + '/', row.data.name);
    }
  }

  let content;
  switch (page) {
    case 'extraction-quality':
      content = <ExtractionQuality />;
      break;
    case 'clients':
    case 'families':
      content = <Accounts key={page} family={page === 'families'} accounts={accounts} workspace={workspace} go={go}
        open={openAccount} toggle={changeAccount} onPermissions={(row) => goAccount(row, 'permissions')} onFamily={(row) => goAccount(row, 'family-detail')} />;
      break;
    case 'family-detail':
      content = account?.role === 'family'
        ? <FamilyDetail key={account.id} account={account} workspace={workspace} go={go}
          edit={() => openAccount(account, account.role)} onMember={(member) => setModal({ type: 'member', account, member })}
          onUpload={(member) => openUpload('policy', member)} />
        : <Panel title="Family Accounts"><button onClick={() => go('families')}>Choose a family</button></Panel>;
      break;
    case 'permissions':
      content = <>
        <Heading label="Access Control" title="Module Permissions" description="Choose which modules each account can access." />
        <Panel><AccountPicker accounts={accounts} selected={selected} setSelected={setSelected} /></Panel>
        {account && <PermissionEditor key={account.id} account={account} reload={reload} />}
      </>;
      break;
    case 'documents':
      content = <AdminDocuments workspace={workspace} byId={byId} go={go} canUpload={Boolean(account)} openUpload={() => openUpload('holding')}
        onView={openDocument} />;
      break;
    case 'funds':
      content = <HoldingsWorkspace key={account?.id ?? 'none'} accounts={accounts} account={account} onSelectAccount={setSelected}
        rows={account ? recordsOf(records, 'holding') : []}
        documents={workspace.documents.filter((row) => row.kind === 'holding' && row.account_id === account?.id)}
        reload={reload} />;
      break;
    case 'investments-dashboard': {
      const dashboardInvestmentSummary = selected
        ? workspace.investment_summary?.accounts?.[selected] : workspace.investment_summary;
      content = <InvestmentDashboard key={selected} rows={recordsOf(records, 'investment')} goals={recordsOf(records, 'goal')}
        account={account} go={go} label="Administration" links={{ management: 'investments', goals: 'investments-goals' }}
        owner={ownerName} accountFor={(row) => byId(row.account)} summary={dashboardInvestmentSummary}>
        <Panel><AccountPicker accounts={accounts} selected={selected} setSelected={setSelected} all /></Panel>
      </InvestmentDashboard>;
      break;
    }
    case 'investments-goals': {
      const goalInvestmentSummary = selected
        ? workspace.investment_summary?.accounts?.[selected] : workspace.investment_summary;
      content = <GoalsPage key={selected} goals={recordsOf(records, 'goal')} investments={recordsOf(records, 'investment')}
        account={account} label="Administration" owner={ownerName}
        summary={goalInvestmentSummary}
        createHint={account ? undefined : 'Select a client account first'}
        onEdit={(row) => setModal({ account: row ? byId(row.account) : account, row, kind: 'goal', type: 'record' })}
        onDelete={deleteGoal} onUnassign={unassignGoal}>
        <Panel><AccountPicker accounts={accounts} selected={selected} setSelected={setSelected} all /></Panel>
      </GoalsPage>;
      break;
    }
    case 'investments': {
      const investments = recordsOf(records, 'investment');
      const searchTerm = investmentSearch.trim().toLowerCase();
      const matchingInvestments = investments.filter((row) => !searchTerm
        || [row.data.name, row.data.institution, row.data.reference, row.category_name, ownerName(row)]
          .some((value) => String(value ?? '').toLowerCase().includes(searchTerm)));
      const investmentPageSize = 10;
      const investmentPages = Math.max(1, Math.ceil(matchingInvestments.length / investmentPageSize));
      const currentInvestmentPage = Math.min(investmentPage, investmentPages);
      const displayedInvestments = matchingInvestments.slice(
        (currentInvestmentPage - 1) * investmentPageSize, currentInvestmentPage * investmentPageSize,
      );
      const investmentSummary = selected ? workspace.investment_summary?.accounts?.[selected] : workspace.investment_summary;
      const docs = workspace.documents.filter((row) => row.kind === 'investment' && (!account || row.account_id === account.id));
      const investmentSearchControl = <div className="portal-actions portal-investment-listing-search">
        <Field label="Search investments"><span className="portal-search-input">
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Name, owner, category, or institution" value={investmentSearch}
            onChange={(event) => { setInvestmentSearch(event.target.value); setInvestmentPage(1); }} />
        </span></Field>
      </div>;
      content = <>
        <Heading title="Client Investment Portfolios" description="Inspect client investments, sources, and member ownership.">
          <button className="portal-primary" type="button" onClick={() => requestInvestmentAction('manual')}>
            <Plus size={16} aria-hidden="true" /> Add Manually
          </button>
          <button type="button" onClick={() => requestInvestmentAction('upload')}>
            <FileText size={16} aria-hidden="true" /> Upload Statement PDF
          </button>
        </Heading>
        <Metrics items={[
          ['Investments', investments.length], ['Total Invested', known(investments, (row) => row.data.invested)],
          ['Current Value', portfolioValueLabel(investmentSummary, investments),
            investmentSummary?.statement_value_count ? investmentSummary.statement_value_count + ' statement value(s) included' : undefined],
          ['Categories', new Set(investments.map((row) => row.category)).size],
        ]} />
        <Panel title="Investment Listing" action={investmentSearchControl}>
          <AccountPicker accounts={accounts} selected={selected} setSelected={(value) => {
            setSelected(value);
            setInvestmentSearch('');
            setInvestmentPage(1);
          }} all />
          <InvestmentTable rows={displayedInvestments} showOwner listing owner={ownerName} onView={setDetail}
            onEdit={(row) => setModal({ account: byId(row.account), row, kind: 'investment', type: 'record' })}
            onDelete={deleteInvestment} />
          <Pager page={currentInvestmentPage} setPage={setInvestmentPage} total={matchingInvestments.length}
            size={investmentPageSize} showSinglePage itemLabel="investments" />
        </Panel>
        <Panel title="Investment Documents"><DocumentTable documents={docs} accountById={byId} /></Panel>
      </>;
      break;
    }
    case 'masters':
      content = <Masters categories={categories} reload={reload} />;
      break;
    case 'policies':
    case 'insurance-life':
    case 'insurance-health':
    case 'insurance-general':
      content = <PolicyPage key={page + selected} page={page} rows={recordsOf(records, 'policy')} account={account} admin
          onEdit={onPolicy} onDelete={deletePolicy} onUpload={account ? () => openUpload('policy') : undefined}
          nameFor={ownerName} go={go} reload={reload}>
        <Panel><AccountPicker accounts={accounts} selected={selected} setSelected={setSelected} all /></Panel>
      </PolicyPage>;
      break;
    default:
      content = <AdminDashboard accounts={accounts} workspace={workspace} onAdd={(role) => openAccount(null, role)}
        openDocument={openDocument} onPermissions={(row) => goAccount(row, 'permissions')} />;
  }
  return <>
    <ErrorText message={error} />
    {content}
    {detail && <InvestmentDetail row={detail} account={byId(detail.account)} onClose={() => setDetail(null)} />}
    {investmentAccountAction && <Modal title={investmentAccountAction === 'upload' ? 'Choose account for statement upload' : 'Choose account for manual entry'}
      onClose={() => setInvestmentAccountAction(null)}>
      <div className="portal-form">
        {accounts.length ? <>
          <p>Choose the client account that owns this investment. Search by client name, email, or ID.</p>
          <AccountPicker accounts={accounts} selected={investmentAccountSelection}
            setSelected={setInvestmentAccountSelection} autoSelectSingle inlineOptions />
          <div className="portal-actions">
            <button type="button" className="portal-primary" disabled={!byId(investmentAccountSelection)}
              onClick={continueInvestmentAction}>
              Continue to {investmentAccountAction === 'upload' ? 'Upload Statement PDF' : 'Add Manually'}
            </button>
          </div>
        </> : <p>Create a client account before adding or uploading an investment.</p>}
      </div>
    </Modal>}
    {modal?.type === 'account' && <AccountEditor account={modal.account} role={modal.role} onClose={() => setModal(null)}
      onSaved={(row) => { onSaved(); if (!modal.account && row.role === 'family') goAccount(row, 'family-detail'); }} />}
    {modal?.type === 'member' && <MemberEditor account={modal.account} member={modal.member} onClose={() => setModal(null)} onSaved={onSaved} />}
    {modal?.type === 'upload' && <UploadForm kind={modal.kind} initialMember={modal.member} account={modal.account}
      categories={categories} prefix={prefixFor(modal.account)} onClose={() => setModal(null)} onSaved={onSaved} />}
    {modal?.type === 'record' && (modal.account ? <RecordForm kind={modal.kind} row={modal.row} account={modal.account}
      policyPage={modal.policyPage} categories={categories}
      investments={modal.kind === 'goal' ? recordsOf(workspace.records, 'investment').filter((row) => row.account === modal.account.id) : []}
      prefix={prefixFor(modal.account)}
      onClose={() => setModal(null)} onSaved={onSaved} />
      : <Modal title="Add Insurance Policy" onClose={() => setModal(null)}><div className="portal-form">
        {modal.row || !accounts.length ? <p>{modal.row ? 'The policy account could not be found.' : 'Create a client account before adding a policy.'}</p>
          : <AccountPicker accounts={accounts} selected="" setSelected={(id) => {
            const owner = byId(id);
            if (owner) setModal({ ...modal, account: owner });
          }} />}
      </div></Modal>)}
  </>;
}
