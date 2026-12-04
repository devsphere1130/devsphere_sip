import { useEffect, useRef, useState } from 'react';
import { portalRequest } from './api.js';
import { AccountTypeBadge, Badge, ErrorText, Field, Modal, PasswordInput, Select, Table } from './components.jsx';
import { Details, HoldingTable } from './Portfolio.jsx';
import { FREQUENCIES, GOAL_STATUSES, INSURANCE_PAGES, POLICY_TYPES, annualPremium, fieldValue, isDateDetail, memberName, money, options, policyGroup } from './data.js';

const purchaseDate = 'Purchase date';
const minDate = '0001-01-01';
const maxDate = '9999-12-31';

const investmentFields = [
  ['name', 'Investment / Product Name', 'text', true], ['institution', 'Financial institution / AMC / Bank'],
  ['reference', 'Account reference'], ['investment_date', 'Investment date', 'date'],
  ['invested', 'Invested amount (₹)', 'number'], ['value', 'Current value (₹)', 'number'],
  ['maturity_date', 'Maturity date', 'date'],
];

const policyFields = [
  ['name', 'Product / Plan Name', 'text', true], ['number', 'Policy Number', 'text', true],
  ['insurer', 'Insurer', 'text', true], ['plan_type', 'Policy Type / Subtype'],
  ['cover', 'Cover / IDV (₹)', 'number', true], ['premium', 'Premium / Payment (₹)', 'number', true],
  ['frequency', 'Frequency', FREQUENCIES, true], ['renewal', 'Next Premium Due', 'date'],
  ['maturity_date', 'Maturity / Expiry', 'date'], ['start_date', 'Start date', 'date'],
];

const goalFields = [
  ['name', 'Goal Name', 'text', true], ['target', 'Target Amount (₹)', 'number', true],
  ['target_date', 'Target Date', 'date'], ['status', 'Status', GOAL_STATUSES, true],
];

const investmentExtras = {
  'Mutual Funds': ['Scheme name', 'AMC name', 'Folio number', 'Scheme category', 'Units', 'Purchase NAV', 'Current NAV'],
  'Fixed Deposit (FD)': ['FD reference number', 'Principal amount', 'Interest rate (%)', 'Start date', 'Interest payout frequency', 'Maturity amount'],
  'Kisan Vikas Patra (KVP)': ['Certificate number', 'Post office', 'Purchase amount', purchaseDate, 'Maturity amount'],
  'Public Provident Fund (PPF)': ['PPF account reference', 'Account opening date', 'Financial year', 'Total deposits', 'Current balance', 'Interest rate (%)', 'Interest rate effective date'],
  'Pension Schemes': ['Pension scheme name', 'PRAN / Account reference', 'Contribution amount', 'Contribution frequency', 'Total contributions', 'Expected retirement date'],
};

const policyExtras = {
  Life: ['Nominee details', 'Death benefit (₹)', 'Riders', 'Policy term (years)'],
  Health: ['Health plan type', 'Insured members', 'Room rent limit', 'Co-payment (%)', 'Deductible (₹)', 'Waiting period'],
  ULIP: ['ULIP fund name', 'Fund units', 'Current NAV (₹)', 'NAV date'],
  'Personal Accident': ['Accidental death benefit (₹)', 'Permanent total disability benefit (₹)', 'Permanent partial disability benefit (₹)', 'Temporary total disability (₹)', 'Nominee details'],
};

const kindNames = { holding: 'Mutual Fund CAS', policy: 'Insurance Policy', investment: 'Investment', goal: 'Financial Goal' };
const policyPageForType = (type) => 'insurance-' + policyGroup({ data: { policy_type: type } });

function DataFields({ fields, values, prefix = '' }) {
  return <div className="portal-grid">{fields.map(([key, label, type = 'text', required]) => Array.isArray(type)
    ? <Select key={key} name={prefix + key} label={label} choices={[['', 'Select…'], ...options(type)]}
      defaultValue={values[key] ?? ''} required={required} />
    : <Field key={key} name={prefix + key} label={label} defaultValue={values[key] ?? ''} required={required}
      type={type} maxLength={type === 'text' ? 250 : undefined}
      min={type === 'date' ? minDate : type === 'number' ? (key === 'target' ? '0.01' : 0) : undefined}
      max={type === 'date' ? maxDate : undefined}
      step={type === 'number' ? 'any' : undefined} />)}</div>;
}

function readFields(form, fields, prefix = '') {
  return Object.fromEntries(fields.map(([key, , type]) => [key, fieldValue(form.get(prefix + key) ?? '', type)]));
}

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < minDate || value > maxDate) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Older detail dates were typed as free text (usually DD-MM-YYYY); convert them for the date picker.
function toCalendarDate(value) {
  const text = String(value ?? '').trim();
  if (isCalendarDate(text)) return text;
  const match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  const iso = match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : '';
  return isCalendarDate(iso) ? iso : '';
}

function categoryChoices(categories, kind, row) {
  const choices = categories.filter((item) => item.kind === kind && item.active).map((item) => [item.id, item.name]);
  if (row?.category && !choices.some(([id]) => id === row.category)) {
    choices.push([row.category, row.category_name + ' (Inactive)']);
  }
  return [['', 'Select a category'], ...choices];
}

function useCurrentCategories(initial, needed) {
  const [categories, setCategories] = useState(initial);
  const [loading, setLoading] = useState(needed);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!needed) return;
    let mounted = true;
    portalRequest('categories/').then((rows) => {
      if (mounted) setCategories(rows);
    }).catch((failure) => {
      if (mounted) setError(failure.message);
    }).finally(() => {
      if (mounted) setLoading(false);
    });
    return () => { mounted = false; };
  }, [needed]);
  return { categories, loading, error };
}

export function OwnerSelect({ account, member, onChange, disabled = false }) {
  if (account.role !== 'family') return null;
  return <Select name="member" label="Family member" aria-label="Family member" value={member || ''} onChange={(event) => onChange(Number(event.target.value) || null)}
    disabled={disabled} required choices={[[ '', 'Select family member' ], ...account.members.map((item) => [item.id, item.name + ' · ' + item.relationship])]} />;
}

function GoalAssignments({ investments, row, member, account, selected, setSelected }) {
  return <fieldset><legend>Assign Investments</legend><Table headings={['Use', 'Investment', 'Known value', 'Availability']}
    rows={investments.map((item) => {
      const otherGoal = item.assigned_goal && item.assigned_goal !== row?.id;
      const otherMember = account.role === 'family' && item.member !== member;
      const assigned = selected.includes(item.id);
      return [item.id, [
        <input type="checkbox" aria-label={'Assign ' + item.data.name} checked={assigned} disabled={otherGoal || otherMember}
          onChange={() => setSelected(assigned ? selected.filter((id) => id !== item.id) : [...selected, item.id])} />,
        <>{item.data.name}<small>{memberName(account, item.member)}</small></>, money(item.data.value),
        <Badge tone={otherGoal || otherMember ? 'gold' : ''}>{otherGoal ? 'Already Assigned' : otherMember ? 'Other Member' : assigned ? 'Assigned Here' : 'Available'}</Badge>,
      ]];
    })} empty="No investment records are available." /></fieldset>;
}

export function RecordForm({ kind, row, account, initialMember, policyPage, categories: initialCategories, investments, prefix, onClose, onSaved }) {
  const values = row?.data ?? {};
  const policyTypes = !row && policyPage?.startsWith('insurance-')
    ? POLICY_TYPES.filter((type) => policyPageForType(type) === policyPage) : POLICY_TYPES;
  const [member, setMember] = useState(row?.member ?? initialMember ?? null);
  const [category, setCategory] = useState(row?.category || '');
  const [policyType, setPolicyType] = useState(values.policy_type ?? (policyPage === 'insurance-general' ? '' : policyTypes[0]));
  const [payment, setPayment] = useState({ premium: values.premium ?? '', frequency: values.frequency ?? 'Yearly' });
  const [selected, setSelected] = useState(row?.investments ?? []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const master = useCurrentCategories(initialCategories, kind !== 'policy');
  const categories = master.categories;
  const choices = categoryChoices(categories, kind, row);
  const categoryName = categories.find((item) => item.id === Number(category))?.name ?? row?.category_name;
  const fields = kind === 'policy' ? policyFields : kind === 'goal' ? goalFields : investmentFields;
  const extraNames = kind === 'policy' && policyType ? (policyExtras[policyType] ?? ['Insured persons / details', 'Additional coverage notes'])
    : kind === 'investment' ? (investmentExtras[categoryName] ?? []) : [];
  const details = values.details ?? {};
  const extra = [...new Set([...extraNames, ...Object.keys(details)])].map((name) => [
    name, name, isDateDetail(name) ? 'date' : 'text',
  ]);
  const detailValues = { ...details };
  const legacyDates = {};
  extra.filter(([, , type]) => type === 'date').forEach(([name]) => {
    if (!details[name]) return;
    detailValues[name] = toCalendarDate(details[name]);
    if (!detailValues[name]) legacyDates[name] = details[name];
  });
  const policyCategory = policyType && INSURANCE_PAGES.find(([page]) => page === policyPageForType(policyType))?.[1];
  const annualised = payment.premium === '' || payment.frequency === 'Single' ? '—' : money(annualPremium({ data: payment }));

  function updatePayment({ target }) {
    const { name, value } = target;
    if (name === 'premium' || name === 'frequency') {
      setPayment((previous) => ({ ...previous, [name]: value }));
    }
  }

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = { ...readFields(form, fields), notes: form.get('notes') };
    if (kind === 'policy') data.policy_type = policyType;
    if (extra.length) {
      data.details = readFields(form, extra, 'detail:');
      Object.entries(legacyDates).forEach(([name, value]) => { data.details[name] ??= value; });
    }
    setError('');
    setBusy(true);
    try {
      await portalRequest(prefix + 'records/' + kind + '/' + (row ? row.id + '/' : ''), {
        method: 'POST', data: { data, member, category: Number(category) || null, investments: selected },
      });
      onSaved();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={(row ? 'Edit ' : kind === 'goal' ? 'Create ' : 'Add ') + kindNames[kind]} onClose={busy ? undefined : onClose}>
    <form className="portal-form" onSubmit={submit} onChange={kind === 'policy' ? updatePayment : undefined}>
      {kind === 'policy' && <Details entries={[[ 'Client', account.name ], [ 'Insurance group', policyCategory ]]} />}
      <OwnerSelect account={account} member={member} disabled={Boolean(row)} onChange={(value) => { setMember(value); setSelected([]); }} />
      {kind !== 'policy' && <Select label={kind === 'goal' ? 'Goal category' : 'Investment category'} value={category}
        onChange={(event) => setCategory(event.target.value)} choices={choices} disabled={master.loading || Boolean(master.error)} required />}
      {kind !== 'policy' && !master.loading && !master.error && choices.length === 1 && <p>No active categories available.</p>}
      {kind === 'policy' && <Select label="Policy Category" value={policyType} onChange={(event) => setPolicyType(event.target.value)}
        choices={[[ '', 'Select a policy category' ], ...options(policyTypes)]} required />}
      <DataFields fields={fields} values={{ frequency: 'Yearly', status: 'Not Started', ...values }} />
      {kind === 'policy' && <Details entries={[
        ['Annualised Premium', annualised], ['Verification', <Badge tone="gold">Unverified</Badge>],
      ]} />}
      {extra.length > 0 && <fieldset><legend>{kind === 'policy' ? 'Policy details' : categoryName + ' Details'}</legend>
        <DataFields fields={extra} values={detailValues} prefix="detail:" />
        {Object.entries(legacyDates).map(([name, value]) => <small key={name}>{name} was saved as {value}. Select a date to replace it.</small>)}
      </fieldset>}
      <Field label="Notes"><textarea name="notes" rows={3} defaultValue={values.notes || ''} maxLength={2000} /></Field>
      {kind === 'goal' && <GoalAssignments investments={investments} row={row} member={member} account={account}
        selected={selected} setSelected={setSelected} />}
      <ErrorText message={error || master.error} />
      <div className="portal-actions"><button className="portal-primary" disabled={busy || master.loading || Boolean(master.error)}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={onClose} disabled={busy}>Cancel</button></div>
    </form>
  </Modal>;
}

export function UploadForm({ kind, account, initialMember, categories: initialCategories, prefix, onClose, onSaved }) {
  const [member, setMember] = useState(initialMember || null);
  const [category, setCategory] = useState('');
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [scanRequested, setScanRequested] = useState(false);
  const passwordInput = useRef(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const master = useCurrentCategories(initialCategories, kind === 'investment');
  const [progress, setProgress] = useState('');
  const categories = master.categories;
  const activeName = categories.find((item) => item.id === Number(category))?.name;
  const holding = kind === 'holding';
  const fields = kind === 'policy' ? [['policy_type', 'Policy Category', POLICY_TYPES, true], ...policyFields] : investmentFields;
  const canExtract = Boolean(file && (kind !== 'investment' || (category && !master.loading && !master.error))
    && (account.role !== 'family' || member));

  useEffect(() => {
    if (passwordOpen && !busy && !draft) passwordInput.current?.focus();
  }, [passwordOpen, busy, draft]);

  async function extract(event, forceScan = false) {
    event.preventDefault();
    if (!canExtract || busy) return;
    setBusy(true);
    setScanRequested(forceScan);
    setProgress('');
    setError('');
    setDraft(null);
    try {
      const { extractPortalPdf } = await import('./pdf.js');
      const result = await extractPortalPdf(file, password, kind, activeName, {
        forceScan, onScan: (page, total) => setProgress('Scanning page ' + page + ' of ' + total + '…'),
      });
      setDraft(result);
      setPasswordOpen(false);
      if (result.emptyReason) setError(result.emptyReason);
    } catch (failure) {
      if (failure.name === 'PasswordException') {
        setPasswordOpen(true);
        setError(password ? 'That password did not open the PDF. Try again.' : 'This PDF is password-protected. Enter its opening password.');
      } else {
        setError(failure.message);
      }
    } finally {
      setBusy(false);
      setPassword('');
      setProgress('');
    }
  }

  async function confirm(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const rows = holding ? draft.rows.map((row) => ({
      ...row, name: row.name.trim(), isin: row.isin.trim().toUpperCase(), units: Number(row.units),
      statement_nav: row.statement_nav === '' || row.statement_nav == null ? null : Number(row.statement_nav),
    }))
      : draft.rows.map((initial, index) => ({ ...initial, ...readFields(form, fields, index + ':') }));
    try {
      const result = await portalRequest(prefix + 'imports/' + kind + '/', { method: 'POST', data: {
        rows, name: file.name, fingerprint: draft.fingerprint, member, category: Number(category) || null,
      } });
      onSaved({ ...result, member, name: file.name });
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function chooseFile(next) {
    setFile(next);
    setDraft(null);
    setError('');
    setPassword('');
    setPasswordOpen(false);
    setScanRequested(false);
  }

  function editScannedField(index, key, value) {
    setDraft((previous) => ({
      ...previous,
      rows: previous.rows.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value } : row),
    }));
  }

  return <Modal title={'Upload ' + kindNames[kind] + ' PDF'} onClose={busy ? undefined : onClose} wide={holding && draft?.rows.length > 0}>
    <form className="portal-form" onSubmit={(event) => extract(event, scanRequested)}>
      <div className="portal-upload-owner">
        <div><small>Statement owner</small><strong>{account.name}</strong>
          {member && <span>{memberName(account, member)}</span>}</div>
        <AccountTypeBadge role={account.role} />
      </div>
      <OwnerSelect account={account} member={member} onChange={(value) => {
        setMember(value);
        setDraft(null);
        setError('');
        setScanRequested(false);
      }} disabled={busy} />
      {account.role === 'family' && !member && <small>Select the family member whose name is on the document.</small>}
      {kind === 'investment' && <Select label="Investment category" choices={categoryChoices(categories, kind)}
        value={category} onChange={(event) => { setCategory(event.target.value); setDraft(null); }} disabled={busy || master.loading || Boolean(master.error)} />}
      {kind === 'investment' && !master.loading && !master.error && !categories.some((item) => item.kind === kind) && <p>No active categories available.</p>}
      {kind === 'holding' && <p>Choose the account holder’s Consolidated Account Statement (CAS) with scheme names and closing unit balances. Image-only pages are scanned in your browser.</p>}
      <div className="portal-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
        event.preventDefault();
        if (!busy) chooseFile(event.dataTransfer.files[0]);
      }}>
        <Field label="Choose or drop a PDF (up to 10 MB)" type="file" accept=".pdf,application/pdf" disabled={busy}
          onChange={(event) => chooseFile(event.target.files[0])} />
        {file && <small>{file.name}</small>}
      </div>
      {passwordOpen ? <Field label="PDF opening password">
        <PasswordInput ref={passwordInput} autoComplete="off" value={password}
          onChange={(event) => setPassword(event.target.value)} disabled={busy} />
      </Field> : <div><button type="button" onClick={() => setPasswordOpen(true)} disabled={busy}>Add PDF password</button></div>}
      {passwordOpen && <small>The password opens the PDF in your browser.</small>}
      <div className="portal-actions">
        {draft?.canRescan ? <button type="button" disabled={!canExtract || busy} onClick={(event) => extract(event, true)}>Rescan PDF</button>
          : <button className="portal-primary" disabled={!canExtract || busy}>
            {busy && !draft ? scanRequested ? 'Rescanning PDF…' : 'Extracting PDF…'
              : passwordOpen && !draft ? scanRequested ? 'Unlock & Rescan PDF' : 'Open & Extract PDF' : 'Extract PDF'}
          </button>}
      </div>
      {progress && <p role="status">{progress}</p>}
      {draft && <details><summary>PDF preview · {draft.pages} pages ({draft.limit} processed)</summary>
        <img className="portal-pdf-preview" src={draft.preview} alt="First page of the selected PDF" /></details>}
      <ErrorText message={error || master.error} />
    </form>
    {draft?.rows.length > 0 && <form className="portal-form" onSubmit={confirm}>
      <Badge tone="gold">Document-extracted · Unverified</Badge>
      {holding ? <>
        <h3>Review extracted holdings</h3>
        {draft.scannedPages > 0 && <p>Check the scanned scheme names, ISINs, units, and NAV against the PDF. You can correct the fields in the table.</p>}
        <HoldingTable rows={draft.rows.map((data, index) => ({ id: index, data, member, document_name: file.name }))}
          account={account} disabled={busy} onFieldChange={draft.scannedPages > 0 ? editScannedField : undefined} />
        <p>Statement value uses the closing units and statement NAV. Latest values and changes show Pending when the latest NAV is unavailable.</p>
      </> : draft.rows.map((values, index) => <fieldset key={index}><legend>{index + 1}. {values.name || 'Review record'}</legend>
        <DataFields fields={fields} values={values} prefix={index + ':'} />
      </fieldset>)}
      <div className="portal-actions"><button className="portal-primary" disabled={busy}>
        {busy ? 'Importing…' : 'Confirm & Import ' + draft.rows.length + ' Record(s)'}</button>
      <button type="button" onClick={onClose} disabled={busy}>Cancel Import</button></div>
    </form>}
  </Modal>;
}
