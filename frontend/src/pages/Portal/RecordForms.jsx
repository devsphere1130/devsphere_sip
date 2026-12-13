import { useEffect, useRef, useState } from 'react';
import { portalRequest } from './api.js';
import { SearchAccountPicker } from './AccountPicker.jsx';
import { AccountTypeBadge, Badge, ErrorText, Field, Modal, PasswordInput, Select, Table } from './components.jsx';
import { Details, HoldingTable } from './Portfolio.jsx';
import { agreesWithSelection } from './documentType.js';
import { POLICY_DETAILS, investmentDetailNames, investmentDetailsAfterEdit, investmentFields, investmentValues, isPolicyStatusDetail } from './recordSchemas.js';
import { valuationFields } from './valuation.js';
import { FREQUENCIES, GOAL_STATUSES, INSURANCE_PAGES, POLICY_TYPES, annualPremium, fieldValue, isDateDetail, memberName, money, options, policyGroup, toCalendarDate } from './data.js';
import { InvestmentValue } from './ValuationView.jsx';
import { successAlert } from './alerts.js';

const purchaseDate = 'Purchase date';
const minDate = '0001-01-01';
const maxDate = '9999-12-31';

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

// Detail fields per policy type and investment category come from the shared schemas.
const policyExtras = POLICY_DETAILS;

const kindNames = { holding: 'Mutual Fund CAS', policy: 'Insurance Policy', investment: 'Investment', goal: 'Financial Goal' };
const policyPageForType = (type) => 'insurance-' + policyGroup({ data: { policy_type: type } });
const mutualFundIdentity = (data) => ({
  isin: (data.details?.ISIN ?? '').trim().toUpperCase(),
  folio: (data.reference || data.details?.['Folio number'] || data.details?.Folio || '').replace(/\s+/g, '').toUpperCase(),
  name: (data.name ?? '').trim().toLowerCase(),
});

// optional: no field is required (an extracted record the user has not ticked must not block the form).
function DataFields({ fields, values, prefix = '', optional = false }) {
  return <div className="portal-grid">{fields.map(([key, label, type = 'text', mandatory]) => { const required = mandatory && !optional; return Array.isArray(type)
    ? <Select key={key} name={prefix + key} label={label} choices={[['', 'Select…'], ...options(type)]}
      defaultValue={values[key] ?? ''} required={required} />
    : <Field key={key} name={prefix + key} label={label} defaultValue={values[key] ?? ''} required={required}
      placeholder={key === 'Statement NAV' ? 'Pending' : undefined}
      type={type} maxLength={type === 'text' ? 250 : undefined}
      min={type === 'date' ? minDate : type === 'number' ? (key === 'target' ? '0.01' : 0) : undefined}
      max={type === 'date' ? maxDate : undefined}
      step={type === 'number' ? 'any' : undefined} />; })}</div>;
}

function readFields(form, fields, prefix = '') {
  return Object.fromEntries(fields.map(([key, , type]) => [key, fieldValue(form.get(prefix + key) ?? '', type)]));
}

// Details are stored as strings. In particular, an empty date must stay an empty string rather than the null
// used by core date fields, because the backend's versioned detail map is intentionally text-only.
function readDetailFields(form, fields, prefix = '') {
  return Object.fromEntries(Object.entries(readFields(form, fields, prefix)).map(([key, value]) => [key, value ?? '']));
}

const savedPolicyStatus = (details) => Object.fromEntries(
  Object.entries(details ?? {}).filter(([name]) => isPolicyStatusDetail(name)),
);

function investmentFormDetails(category, details = {}) {
  const terms = new Map(valuationFields('investment', category));
  return investmentDetailNames(category, details, [...terms.keys()]).map((name) => {
    const choices = terms.get(name);
    return [name, name, choices ? [...new Set([...choices, details[name]].filter(Boolean))] : isDateDetail(name) ? 'date' : 'text'];
  });
}

function reviewDetailFields(kind, values, categoryName) {
  if (kind === 'investment') return investmentFormDetails(categoryName, values.details);
  const configured = POLICY_DETAILS[values.policy_type] ?? [];
  return [...new Set([...configured, ...Object.keys(values.details ?? {})])].map((name) => [name, name, isDateDetail(name) ? 'date' : 'text']);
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
        <>{item.data.name}<small>{memberName(account, item.member)}</small></>, <InvestmentValue row={item} />,
        <Badge tone={otherGoal || otherMember ? 'gold' : ''}>{otherGoal ? 'Already Assigned' : otherMember ? 'Other Member' : assigned ? 'Assigned Here' : 'Available'}</Badge>,
      ]];
    })} empty="No investment records are available." /></fieldset>;
}

export function RecordForm({ kind, row, account, initialMember, policyPage, categories: initialCategories, investments, prefix, onClose, onSaved }) {
  const recordData = row?.data ?? {};
  const policyTypes = !row && policyPage?.startsWith('insurance-')
    ? POLICY_TYPES.filter((type) => policyPageForType(type) === policyPage) : POLICY_TYPES;
  const [member, setMember] = useState(row?.member ?? initialMember ?? null);
  const [category, setCategory] = useState(row?.category || '');
  const [policyType, setPolicyType] = useState(recordData.policy_type ?? (policyPage === 'insurance-general' ? '' : policyTypes[0]));
  const [payment, setPayment] = useState({ premium: recordData.premium ?? '', frequency: recordData.frequency ?? 'Yearly' });
  const [selected, setSelected] = useState(row?.investments ?? []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const master = useCurrentCategories(initialCategories, kind !== 'policy');
  const categories = master.categories;
  const choices = categoryChoices(categories, kind, row);
  const categoryName = categories.find((item) => item.id === Number(category))?.name
    ?? (Number(category) === row?.category ? row.category_name : undefined);
  const values = kind === 'investment' ? investmentValues(categoryName, recordData) : recordData;
  const fields = kind === 'policy' ? policyFields : kind === 'goal' ? goalFields : investmentFields(categoryName, values);
  const extraNames = kind === 'policy' && policyType ? (policyExtras[policyType] ?? ['Insured persons / details', 'Additional coverage notes']) : [];
  const details = values.details ?? {};
  const terms = new Map(valuationFields(kind, categoryName, policyType));
  const extra = kind === 'investment' ? (categoryName ? investmentFormDetails(categoryName, details) : [])
    : [...new Set([...extraNames, ...terms.keys(), ...Object.keys(details)])].filter((name) => kind !== 'policy' || !isPolicyStatusDetail(name)).map((name) => {
    const choices = terms.get(name);
    const options = choices && [...new Set([...choices, details[name]].filter(Boolean))];
    return [name, name, options ?? (isDateDetail(name) ? 'date' : 'text')];
  });
  const showLedger = kind === 'investment' && categoryName === 'Public Provident Fund (PPF)';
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
    if (extra.length || kind === 'investment') {
      data.details = readDetailFields(form, extra, 'detail:');
      Object.entries(legacyDates).forEach(([name, value]) => { if (!data.details[name]) data.details[name] = value; });
      if (kind === 'investment') investmentDetailsAfterEdit(categoryName, values, data, data.details);
      data.details = Object.fromEntries(Object.entries(data.details).filter(([, value]) => value !== ''));
      if (kind === 'policy') Object.assign(data.details, savedPolicyStatus(details));
    }
    if (kind === 'investment' && recordData.source_pages) data.source_pages = recordData.source_pages;
    if (showLedger) data.ppf_transactions = form.get('ppf_transactions');
    setError('');
    setBusy(true);
    try {
      await portalRequest(prefix + 'records/' + kind + '/' + (row ? row.id + '/' : ''), {
        method: 'POST', data: { data, member, category: Number(category) || null, investments: selected },
      });
      const itemName = kindNames[kind] === 'Insurance Policy' ? 'Insurance policy'
        : kindNames[kind] === 'Financial Goal' ? 'Financial goal' : 'Investment';
      await successAlert(`${itemName} ${row ? 'updated' : 'added'}`, data.name);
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
        ['Annualised Premium', annualised],
      ]} />}
      {extra.length > 0 && <fieldset key={kind === 'investment' ? categoryName : kind}><legend>{kind === 'policy' ? 'Policy details' : categoryName + ' Details'}</legend>
        <DataFields fields={extra} values={detailValues} prefix="detail:" />
        {Object.entries(legacyDates).map(([name, value]) => <small key={name}>{name} was saved as {value}. Select a date to replace it.</small>)}
      </fieldset>}
      {showLedger && <Field label="PPF statement transactions">
        <textarea name="ppf_transactions" rows={4} maxLength={40000} defaultValue={values.ppf_transactions || ''} />
        <small>Enter one line per transaction in date order. Use YYYY-MM-DD, contribution / withdrawal / interest, and an amount without grouping commas. Use the complete ledger from the opening balance through the month-end statement.</small>
      </Field>}
      <Field label="Notes"><textarea name="notes" rows={3} defaultValue={values.notes || ''} maxLength={2000} /></Field>
      {kind === 'goal' && <GoalAssignments investments={investments} row={row} member={member} account={account}
        selected={selected} setSelected={setSelected} />}
      <ErrorText message={error || master.error} />
      <div className="portal-actions"><button className="portal-primary" disabled={busy || master.loading || Boolean(master.error)}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={onClose} disabled={busy}>Cancel</button></div>
    </form>
  </Modal>;
}

function ExtractionWarnings({ draft, kind, categoryName }) {
  const { suggestion, validation } = draft;
  const mismatch = suggestion && agreesWithSelection(suggestion, kind, categoryName) === false;
  const findings = [...(validation?.errors ?? []), ...(validation?.warnings ?? [])];
  if (!mismatch && !findings.length) return null;
  return <div className="portal-extraction-notes">
    {mismatch && <small>Check that the PDF matches the upload type you selected.</small>}
    {findings.length > 0 && <details><summary>{findings.length} check{findings.length === 1 ? '' : 's'} to review</summary>
      <ul>{findings.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}
  </div>;
}

function RecordReview({ index, values, fields, kind, categoryName, done, busy, match, approved, onApprove, fieldsOnly = false }) {
  const needsReview = values.status === 'NEEDS_REVIEW';
  const formValues = kind === 'investment' ? investmentValues(categoryName, values) : values;
  const formFields = kind === 'investment' ? investmentFields(categoryName, formValues) : fields;
  const detailFields = reviewDetailFields(kind, values, categoryName);
  return <fieldset className="portal-record-review" disabled={done || busy}>
    <legend>{index + 1}. {values.name || values.number || values.reference || 'Review record'}</legend>
    {!fieldsOnly && <>
      {done ? <div><Badge tone="green">Imported</Badge></div>
        : needsReview && <div><Badge tone="red">Needs review</Badge></div>}
      {needsReview && values.issues?.length > 0 && <ul className="portal-record-issues">{values.issues.map((issue, item) => <li key={item}>{issue}</li>)}</ul>}
      {match && <p className="portal-record-match">Already in the portfolio as {match.data.name}. Importing updates that record; its earlier values are kept in its history.</p>}
    </>}
    <DataFields fields={formFields} values={formValues} prefix={index + ':'} optional={!approved} />
    {detailFields.length > 0 && <div className="portal-record-details">{!fieldsOnly && <strong>Category-specific details</strong>}
      <DataFields fields={detailFields} values={formValues.details ?? {}} prefix={index + ':detail:'} optional />
    </div>}
    {!fieldsOnly && !done && <label className="portal-check"><input type="checkbox" checked={approved} onChange={(event) => onApprove(event.target.checked)} />
      {needsReview ? 'I checked this record against the PDF. Import it.' : 'Import this record.'}</label>}
  </fieldset>;
}

// Scheme-level view of the folio-level rows. For reading only: each folio is still imported as its own holding.
function SchemeSummary({ schemes, folios }) {
  return <details><summary>By scheme: {schemes.length} scheme{schemes.length === 1 ? '' : 's'} across {folios} folio{folios === 1 ? '' : 's'}</summary>
    <Table headings={['Scheme', 'Folios', 'Total units', 'Statement NAV']} rows={schemes.map((scheme) => [scheme.isin || scheme.name, [
      <>{scheme.name}{scheme.needs_review && <Badge tone="red">Needs review</Badge>}<small>{scheme.isin}</small></>,
      scheme.folios.length, scheme.units.toLocaleString('en-IN', { maximumFractionDigits: 6 }), scheme.statement_nav ?? 'Pending',
    ]])} />
  </details>;
}

export function UploadForm({ kind, account, initialMember, initialCategory, categories: initialCategories, prefix, onClose, onSaved, accountOptions, onAccountChange }) {
  const [choosingOwner, setChoosingOwner] = useState(false);
  const [member, setMember] = useState(initialMember || null);
  const [category, setCategory] = useState(initialCategory ? String(initialCategory) : '');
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
  const quickImport = kind === 'investment' && activeName === 'Mutual Funds';
  const family = account.role === 'family';
  const fields = kind === 'policy' ? [['policy_type', 'Policy Category', POLICY_TYPES, true], ...policyFields] : [];
  const canExtract = Boolean(file && !choosingOwner && (kind !== 'investment' || (category && !master.loading && !master.error))
    && (!family || member));
  const [storageOn, setStorageOn] = useState(false);
  const [keepCopy, setKeepCopy] = useState(false);
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const flagged = holding ? (draft?.rows ?? []).filter((row) => row.status === 'NEEDS_REVIEW').length : 0;
  // Policies and investments are approved record by record; imported ones lock while the rest stay open.
  const [approved, setApproved] = useState({});
  const [imported, setImported] = useState(() => new Set());
  const extractionLocked = busy || imported.size > 0;
  const [existing, setExisting] = useState([]);
  const [lastResult, setLastResult] = useState(null);
  const [storedFile, setStoredFile] = useState(null);
  const [notice, setNotice] = useState('');
  const selectedRows = (draft?.rows ?? []).map((initial, index) => ({ initial, index }))
    .filter(({ index }) => approved[index] && !imported.has(index));
  const selectedCount = selectedRows.length;
  const finish = () => onSaved({ ...lastResult, member, name: file?.name });

  useEffect(() => {
    if (holding || quickImport || !draft?.rows.length) return undefined;
    let active = true;
    portalRequest(prefix + 'workspace/', { params: { module: kind === 'policy' ? 'insurance' : 'investment', member: member || undefined } })
      .then((workspace) => { if (active) setExisting(workspace.records.filter((record) => record.kind === kind)); })
      .catch(() => {});
    return () => { active = false; };
  }, [draft?.fingerprint, member, holding, kind, prefix, quickImport]);

  const sameId = (a, b) => Boolean(a) && String(a).replace(/[^0-9A-Za-z]/g, '').toUpperCase() === String(b ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  function matchFor(row) {
    if (kind === 'policy') return existing.find((record) => sameId(row.number, record.data.number));
    const categoryRecords = existing.filter((record) => record.category === (Number(category) || null));
    if (activeName !== 'Mutual Funds') return categoryRecords.find((record) => sameId(row.reference, record.data.reference));
    const identity = mutualFundIdentity(row);
    const matches = categoryRecords.filter(({ data }) => {
      const fund = mutualFundIdentity(data);
      const sameScheme = identity.isin && fund.isin ? identity.isin === fund.isin : identity.name === fund.name;
      return sameScheme && (!identity.folio || !fund.folio || identity.folio === fund.folio);
    });
    if (matches.length === 1 && mutualFundIdentity(matches[0].data).folio === identity.folio) return matches[0];
  }

  useEffect(() => {
    if (passwordOpen && !busy && !draft) passwordInput.current?.focus();
  }, [passwordOpen, busy, draft]);

  useEffect(() => {
    let active = true;
    portalRequest('session/').then((session) => { if (active) setStorageOn(Boolean(session.document_storage)); }).catch(() => {});
    return () => { active = false; };
  }, []);

  // Every attempt is recorded, including failures; a failed record never creates holdings or investments.
  async function recordAttempt(status, { result, failureReason = '' } = {}) {
    try {
      const saved = await portalRequest(prefix + 'extractions/', { method: 'POST', data: {
        kind, status, member, category: Number(category) || null, file_name: file.name,
        fingerprint: result?.fingerprint ?? '', extraction: result?.extraction,
        schema_version: result?.candidate?.schema_version, candidate: result?.candidate ?? {},
        failure_reason: failureReason.slice(0, 300),
      } });
      return saved.id;
    } catch {
      return null; // Recording is best effort; it must not block the user's own review.
    }
  }

  async function extract(event, forceScan = false) {
    event.preventDefault();
    if (!canExtract || extractionLocked) return;
    setBusy(true);
    setScanRequested(forceScan);
    setProgress('');
    setError('');
    setDraft(null);
    try {
      const { extractPortalPdf } = await import('./pdf.js');
      const result = await extractPortalPdf(file, password, kind, activeName, {
        forceScan, onScan: (page, total, position, count, phase) => {
          const label = phase === 'locate' ? 'Finding holdings pages' : 'OCR page';
          setProgress(label + " " + position + " of " + count + " (PDF page " + page + " of " + total + ")");
        },
      });
      if (quickImport && result.rows.some((row) => row.status === 'OK')) {
        const workspace = await portalRequest(prefix + 'workspace/', { params: { module: 'investment', member: member || undefined } });
        setExisting(workspace.records.filter((record) => record.kind === 'investment'));
      }
      setDraft(result);
      setReviewConfirmed(false);
      setApproved(Object.fromEntries(result.rows.map((row, index) => [index, !holding && row.status === 'OK'])));
      setImported(new Set());
      setNotice('');
      setPasswordOpen(false);
      if (result.emptyReason) setError(result.emptyReason);
      const status = !result.rows.length ? (result.suggestion?.status === 'UNKNOWN' ? 'unsupported' : 'failed')
        : result.rows.some((row) => row.status === 'NEEDS_REVIEW') || result.validation?.errors.length ? 'needs_review' : 'extracted';
      const attemptId = await recordAttempt(status, { result, failureReason: result.emptyReason ?? '' });
      setDraft((current) => (current === result ? { ...result, attemptId } : current));
    } catch (failure) {
      if (failure.name === 'PasswordException') {
        setPasswordOpen(true);
        setError(password ? 'That password did not open the PDF. Try again.' : 'This PDF is password-protected. Enter its opening password.');
        recordAttempt('password_required', { failureReason: password ? 'Incorrect password.' : 'Password required.' });
      } else {
        setError(failure.message);
        recordAttempt('failed', { failureReason: failure.message });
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
    if (flagged && !reviewConfirmed) {
      setBusy(false);
      setError('Check the rows marked Needs review against the statement, then tick the confirmation box.');
      return;
    }
    // Evidence, issues and status stay in the extraction record; only reviewed values are imported.
    const rows = holding ? draft.rows.map(({ status: rowStatus, issues, evidence, source, ...row }) => ({
      ...row, name: row.name.trim(), isin: row.isin.trim().toUpperCase(), units: Number(row.units),
      statement_nav: row.statement_nav === '' || row.statement_nav == null ? null : Number(row.statement_nav),
      ...(rowStatus === 'NEEDS_REVIEW' ? { review_status: 'confirmed' } : {}),
    }))
      : selectedRows.map(({ initial, index }) => {
          const { status: rowStatus, issues, evidence, schema, candidate_index: candidateIndex, ...values } = initial;
          const detailFields = reviewDetailFields(kind, initial, activeName);
          const formValues = kind === 'investment' ? investmentValues(activeName, values) : values;
          const formFields = kind === 'investment' ? investmentFields(activeName, formValues) : fields;
          const submitted = readFields(form, formFields, index + ':');
          const details = readDetailFields(form, detailFields, index + ':detail:');
          if (kind === 'policy') Object.assign(details, savedPolicyStatus(values.details));
          if (kind === 'investment') {
            investmentDetailsAfterEdit(activeName, formValues, submitted, details);
          }
          const initialMatch = matchFor(initial);
          const editedMatch = initialMatch && matchFor({ ...values, ...submitted, details });
          return {
            ...values, ...submitted,
            ...(detailFields.length ? { details } : {}),
            ...(draft.attemptId ? { candidate_index: candidateIndex ?? index } : {}),
            ...(rowStatus === 'NEEDS_REVIEW' ? { review_status: 'confirmed' } : {}),
            ...(initialMatch && editedMatch?.id === initialMatch.id ? { update_existing: true } : {}),
          };
        });
    if (!rows.length) {
      setBusy(false);
      setError('Tick at least one record to import.');
      return;
    }
    let stored = storedFile;
    let uploadedNow = false;
    try {
      if (keepCopy && storageOn && !stored) {
        const upload = new FormData();
        upload.append('file', file);
        upload.append('kind', kind);
        if (member) upload.append('member', member);
        if (Number(category)) upload.append('category', category);
        stored = await portalRequest(prefix + 'files/', { method: 'POST', data: upload });
        uploadedNow = !stored.duplicate;
      }
      const result = await portalRequest(prefix + 'imports/' + kind + '/', { method: 'POST', data: {
        rows, name: file.name, fingerprint: draft.fingerprint, member, category: Number(category) || null,
        extraction: draft.extraction, attempt: draft.attemptId ?? null, stored_file: stored?.id ?? null,
      } });
      setStoredFile(stored);
      if (holding || quickImport) {
        onSaved({ ...result, member, name: file.name });
        return;
      }
      const done = new Set(imported);
      draft.rows.forEach((_, index) => { if (approved[index]) done.add(index); });
      setImported(done);
      setLastResult(result);
      if (done.size === draft.rows.length) {
        onSaved({ ...result, member, name: file.name });
        return;
      }
      setNotice(`${rows.length} record${rows.length === 1 ? '' : 's'} imported. ${draft.rows.length - done.size} left to review; tick them when checked, or close.`);
    } catch (failure) {
      // Do not leave a newly stored original behind when the import itself was refused.
      if (uploadedNow) portalRequest(prefix + 'files/' + stored.id + '/', { method: 'DELETE' }).catch(() => {});
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function changeOwner(id) {
    setChoosingOwner(!id);
    if (!id || id === String(account.id)) return;
    onAccountChange(id);
    setMember(null);
    setDraft(null);
    setError('');
    setPassword('');
    setPasswordOpen(false);
    setScanRequested(false);
    setKeepCopy(false);
  }

  function changeMember(value) {
    if (value === member) return;
    setMember(value);
    setDraft(null);
    setError('');
    setScanRequested(false);
    setKeepCopy(false);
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

  const canScanMore = Boolean(draft?.canRescan && !scanRequested && (
    !draft.rows.length || draft.deferredOcrPageCount || draft.unreadPageCount || draft.skippedOcrPageCount
    || draft.validation?.errors.length || draft.rows.some((row) => row.status === 'NEEDS_REVIEW')
  ));
  const updateCount = quickImport ? selectedRows.filter(({ initial }) => matchFor(initial)).length : 0;
  const skippedCount = quickImport ? (draft?.rows.length ?? 0) - selectedCount : 0;
  const confirmLabel = holding ? (draft?.rows.length ?? 0) + ' Record(s)'
    : quickImport ? selectedCount + (selectedCount === 1 ? ' Investment' : ' Investments')
      : selectedCount + ' Selected';

  return <Modal title={'Upload ' + kindNames[kind] + ' PDF'} onClose={busy ? undefined : imported.size ? finish : onClose}
    wide={!quickImport && draft?.rows.length > 0}>
    <form className="portal-form" onSubmit={(event) => extract(event, scanRequested)}>
      {accountOptions && <SearchAccountPicker label="Select client account" accounts={accountOptions}
        selected={choosingOwner ? '' : String(account.id)} setSelected={changeOwner} disabled={extractionLocked} />}
      {!choosingOwner && <div className="portal-upload-owner">
        <div><small>{holding ? family ? "Family account" : "Client account" : "Statement owner"}</small><strong>{account.name}</strong>
          {member && <span>{memberName(account, member)}</span>}</div>
        <AccountTypeBadge role={account.role} />
      </div>}
      {!choosingOwner && family && holding && account.members.length > 0 && (
        <SearchAccountPicker familyMember label="Select family member" accounts={account.members} selected={String(member ?? '')}
          setSelected={(id) => changeMember(Number(id) || null)} disabled={extractionLocked} />
      )}
      {!choosingOwner && family && !holding && (
        <OwnerSelect account={account} member={member} onChange={changeMember} disabled={extractionLocked} />
      )}
      {!choosingOwner && family && !member && <small>{account.members.length
        ? "Select the family member whose name is on the document." : "Add a family member before uploading a statement."}</small>}
      {kind === 'investment' && <Select label="Investment category" choices={categoryChoices(categories, kind)}
        value={category} onChange={(event) => { setCategory(event.target.value); setDraft(null); }} disabled={extractionLocked || master.loading || Boolean(master.error)} />}
      {kind === 'investment' && !master.loading && !master.error && !categories.some((item) => item.kind === kind) && <p>No active categories available.</p>}
      {kind === 'holding' && <p>Choose the account holder’s Consolidated Account Statement (CAS) with scheme names and closing unit balances. Image-only pages are scanned in your browser.</p>}
      <div className="portal-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
        event.preventDefault();
        if (!extractionLocked) chooseFile(event.dataTransfer.files[0]);
      }}>
        <Field label="Choose or drop a PDF (up to 10 MB)" type="file" accept=".pdf,application/pdf" disabled={extractionLocked}
          onChange={(event) => chooseFile(event.target.files[0])} />
        {file && <small>{file.name}</small>}
      </div>
      {passwordOpen ? <Field label="PDF opening password">
        <PasswordInput ref={passwordInput} autoComplete="off" value={password}
          onChange={(event) => setPassword(event.target.value)} disabled={busy} />
      </Field> : <div><button type="button" onClick={() => setPasswordOpen(true)} disabled={busy}>Add PDF password</button></div>}
      {passwordOpen && <small>The password opens the PDF in your browser.</small>}
      {(!draft?.canRescan || canScanMore) && <div className="portal-actions">
        {!draft?.canRescan && <button className="portal-primary" disabled={!canExtract || extractionLocked}>
          {busy && !draft ? (progress || scanRequested) ? 'Scanning PDF…' : 'Extracting PDF…'
            : passwordOpen && !draft ? scanRequested ? 'Unlock & Scan PDF' : 'Open & Extract PDF' : 'Extract PDF'}
        </button>}
        {canScanMore && <button type="button" disabled={!canExtract || extractionLocked} onClick={(event) => extract(event, true)}>
          Scan more pages with OCR
        </button>}
      </div>}
      {progress && <p role="status">{progress}</p>}
      {draft?.scannedPages > 0 && <p role="status">{draft.ocrPagesUsed
        ? "OCR used on " + draft.ocrPagesUsed + (draft.ocrPagesUsed === 1 ? " page." : " pages.")
        : "OCR did not recover additional data."}</p>}
      {draft?.deferredOcrPageCount > 0 && <p role="status">
        The quick scan checked likely holdings pages. If any holdings are missing, choose Scan more pages with OCR.
      </p>}
      {draft?.unreadPageCount > 0 && <p role="status">{draft.unreadPageCount}
        {draft.unreadPageCount === 1 ? " PDF page could" : " PDF pages could"} not be read. Results may be incomplete.</p>}
      {draft?.skippedOcrPageCount > 0 && <p role="status">OCR reached its scan limit.
        {" "}{draft.skippedOcrPageCount} {draft.skippedOcrPageCount === 1 ? "page was" : "pages were"} not scanned.</p>}
      <ErrorText message={error || master.error} />
    </form>
    {!choosingOwner && draft?.rows.length > 0 && <form className="portal-form" onSubmit={confirm}>
      {!quickImport && <>
        <ExtractionWarnings draft={draft} kind={kind} categoryName={activeName} />
        {!canScanMore && <div className="portal-actions"><button type="button" disabled={!file || extractionLocked}
          onClick={(event) => extract(event, scanRequested)}>Retry extraction from this PDF</button></div>}
      </>}
      {holding ? <>
        <h3>Review extracted holdings</h3>
        {draft.scannedPages > 0 && <p>Check the scanned scheme names, ISINs, units, and NAV against the PDF. You can correct the fields in the table.</p>}
        <HoldingTable rows={draft.rows.map((data, index) => ({ id: index, data, member, document_name: file.name }))}
          account={account} disabled={busy} onFieldChange={draft.scannedPages > 0 || flagged > 0 ? editScannedField : undefined} />
        <p>Statement value uses the closing units and statement NAV. Latest values and changes show Pending when the latest NAV is unavailable.</p>
        {draft.candidate?.aggregated && <SchemeSummary schemes={draft.candidate.aggregated} folios={draft.rows.length} />}
        {flagged > 0 && <label className="portal-check"><input type="checkbox" checked={reviewConfirmed} disabled={busy}
          onChange={(event) => setReviewConfirmed(event.target.checked)} />
          I checked the {flagged} row{flagged === 1 ? '' : 's'} marked Needs review against the statement.</label>}
      </> : quickImport ? <>
        {updateCount > 0 && <p>{updateCount} extracted {updateCount === 1 ? 'record matches an existing investment' : 'records match existing investments'}.</p>}
        {skippedCount > 0 && <p>{skippedCount} {skippedCount === 1 ? 'record needs' : 'records need'} correction and will be skipped.</p>}
        {selectedRows.map(({ initial, index }) => <RecordReview key={index} index={index} values={initial}
          kind={kind} categoryName={activeName} fields={fields} busy={busy} approved fieldsOnly />)}
      </> : <>
        {draft.rows.map((values, index) => <RecordReview key={index} index={index} values={values} fields={fields}
          kind={kind} categoryName={activeName}
          done={imported.has(index)} busy={busy} match={matchFor(values)} approved={Boolean(approved[index])}
          onApprove={(checked) => setApproved((current) => ({ ...current, [index]: checked }))} />)}
      </>}
      {notice && <p role="status" className="portal-record-notice">{notice}</p>}
      {storageOn && <label className="portal-check"><input type="checkbox" checked={keepCopy} disabled={busy}
        onChange={(event) => setKeepCopy(event.target.checked)} />
        Keep an encrypted copy of the original PDF (private to this account; it can be deleted later).</label>}
      <div className="portal-actions"><button className="portal-primary" disabled={busy || (quickImport && !selectedCount)}>
        {busy ? 'Importing…' : 'Confirm & Import ' + confirmLabel}</button>
      <button type="button" onClick={imported.size ? finish : onClose} disabled={busy}>{imported.size ? 'Close' : 'Cancel Import'}</button></div>
    </form>}
  </Modal>;
}
