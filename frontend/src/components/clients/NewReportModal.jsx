import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { createReport, listReportAccounts } from '../../services/clientService.js';
import './NewReportModal.css';

export default function NewReportModal({ onClose, onCreated }) {
  const dialog = useRef(null);
  const titleId = useId();
  const [accounts, setAccounts] = useState([]);
  const [role, setRole] = useState('');
  const [accountId, setAccountId] = useState('');
  const [memberId, setMemberId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const matchingAccounts = accounts.filter((account) => account.role === role);
  const account = matchingAccounts.find((item) => String(item.id) === accountId);
  const family = role === 'family';
  const member = account?.members.find((item) => String(item.id) === memberId);
  const owner = family ? member : account;

  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  useEffect(() => {
    let active = true;
    listReportAccounts().then((rows) => {
      if (active) setAccounts(rows);
    }).catch((error) => {
      if (active) setLoadError(error.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  function changeRole(event) {
    setRole(event.target.value);
    setAccountId('');
    setMemberId('');
    setSaveError('');
  }

  function changeAccount(event) {
    setAccountId(event.target.value);
    setMemberId('');
    setSaveError('');
  }

  async function submit(event) {
    event.preventDefault();
    if (!owner || submitting) return;

    setSaveError('');
    setSubmitting(true);
    try {
      const report = await createReport({ account_id: account.id, member_id: member?.id ?? null });
      onCreated(report);
    } catch (error) {
      setSaveError(error.message);
      setSubmitting(false);
    }
  }

  return <dialog ref={dialog} className="report-dialog" aria-labelledby={titleId} onCancel={(event) => {
    event.preventDefault();
    if (!submitting) onClose();
  }}>
    <form onSubmit={submit}>
      <header className="report-dialog__head">
        <div>
          <p>CLIENT REPORTS</p>
          <h2 id={titleId}>Create a report</h2>
        </div>
        <button type="button" className="report-dialog__close" aria-label="Close" onClick={onClose} disabled={submitting}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <div className="report-dialog__body">
        {loading && <p role="status">Loading accounts…</p>}
        {loadError && <p className="report-dialog__error" role="alert">{loadError}</p>}
        {!loading && !loadError && <>
          <label className="report-dialog__field">Account type
            <select autoFocus required value={role} onChange={changeRole} disabled={submitting}>
              <option value="">Select an account type</option>
              <option value="client">Individual</option>
              <option value="family">Family</option>
            </select>
          </label>
          {role && <label className="report-dialog__field">{family ? 'Family account' : 'Individual account'}
            <select required value={accountId} onChange={changeAccount} disabled={submitting || !matchingAccounts.length}>
              <option value="">{family ? 'Select a family' : 'Select an individual'}</option>
              {matchingAccounts.map((item) => <option key={item.id} value={item.id}>
                {item.name} · {item.username}{item.active ? '' : ' (Disabled)'}
              </option>)}
            </select>
          </label>}
          {role && !matchingAccounts.length && <p>{family ? 'No family accounts available.' : 'No individual accounts available.'}</p>}
          {family && account && <label className="report-dialog__field">Family member
            <select required value={memberId} onChange={(event) => { setMemberId(event.target.value); setSaveError(''); }}
              disabled={submitting || !account.members.length}>
              <option value="">Select a member</option>
              {account.members.map((item) => <option key={item.id} value={item.id}>
                {item.name} · {item.relationship}{item.active ? '' : ' (Inactive)'}
              </option>)}
            </select>
          </label>}
          {family && account && !account.members.length && <p>This family has no members available.</p>}
          {owner && <div className="report-dialog__owner">
            <small>Report for</small><strong>{owner.name}</strong>
            {family && <span>{account.name} · {member.relationship}</span>}
          </div>}
        </>}
        {saveError && <p className="report-dialog__error" role="alert">{saveError}</p>}
      </div>

      <footer className="report-dialog__foot">
        <button type="button" onClick={onClose} disabled={submitting}>Cancel</button>
        <button type="submit" disabled={!owner || submitting}>
          {submitting ? 'Opening report…' : 'Create & open report'} <ArrowRight size={15} aria-hidden="true" />
        </button>
      </footer>
    </form>
  </dialog>;
}
