import { useState } from 'react';
import { FileText, UserRound, Users } from 'lucide-react';
import { AccountTypeBadge, Badge, Field, Modal, Panel, Select, Table } from './components.jsx';
import { dateLabel, memberName } from './data.js';
import { HoldingPage } from './Portfolio.jsx';
import { SearchAccountPicker } from './AccountPicker.jsx';
import { UploadForm } from './RecordForms.jsx';
import './holdings.css';

export function HoldingsWorkspace({ accounts, account, onSelectAccount, rows, documents, reload }) {
  const [member, setMember] = useState(null);
  const [upload, setUpload] = useState(false);
  const [choosingAccount, setChoosingAccount] = useState(false);
  const [uploadAccountId, setUploadAccountId] = useState('');
  const [notice, setNotice] = useState(null);
  const uploadAccounts = accounts.filter((item) => item.role !== 'family' || item.members.length > 0);
  const uploadAccount = uploadAccounts.find((item) => String(item.id) === uploadAccountId);
  const family = account?.role === 'family';
  const OwnerIcon = family ? Users : UserRound;
  const memberSelected = account?.members.some((person) => person.id === member) ? member : null;
  const accountsById = new Map(accounts.map((item) => [item.id, item]));
  function holdingOwner(row) {
    const owner = accountsById.get(row.account);
    return <><strong>{owner?.name ?? '—'}</strong>{row.member && <small>{memberName(owner, row.member)}</small>}</>;
  }
  const visibleRows = rows.filter((row) => !memberSelected || row.member === memberSelected);
  const visibleDocuments = documents.filter((document) => !memberSelected || document.member_id === memberSelected);

  function selectAccount(id) {
    onSelectAccount(id);
    setMember(null);
    setNotice(null);
  }

  function requestUpload() {
    setUploadAccountId(account && uploadAccounts.includes(account) ? String(account.id) : '');
    setChoosingAccount(true);
  }

  function continueUpload() {
    if (!uploadAccount) return;
    if (account?.id !== uploadAccount.id) selectAccount(uploadAccountId);
    setChoosingAccount(false);
    setUpload(true);
  }

  function saved(result) {
    setUpload(false);
    setMember(result.member);
    setNotice(result);
    reload();
  }

  return <>
    <HoldingPage rows={visibleRows} account={account} member={memberSelected} admin
      openUpload={requestUpload} ownerFor={account ? undefined : holdingOwner}>
      <Panel title="Statement owner">
        <div className="portal-holdings-fields">
          <Field label="Client account"><select aria-label="Client account" value={account?.id ?? ''}
            onChange={(event) => selectAccount(event.target.value)} disabled={!accounts.length}>
            <option value="">All Clients</option>
            {[['client', 'Individual accounts'], ['family', 'Family accounts']].map(([role, label]) => {
              const group = accounts.filter((item) => item.role === role);
              return group.length > 0 && <optgroup label={label} key={role}>
                {group.map((item) => <option key={item.id} value={item.id}>
                  {item.name} · {item.username}{item.active ? '' : ' (disabled)'}
                </option>)}
              </optgroup>;
            })}
          </select></Field>
          {family && <Select label="Filter by family member" aria-label="Filter by family member"
            value={memberSelected ?? ''} choices={[[ '', 'All family members' ], ...account.members.map((person) => [
              person.id, person.name + ' · ' + person.relationship,
            ])]} onChange={(event) => { setMember(Number(event.target.value) || null); setNotice(null); }} />}
        </div>
        {account ? <div className="portal-statement-owner">
          <OwnerIcon size={20} aria-hidden="true" />
          <div><strong>{account.name}</strong><div>
            {family ? memberSelected ? memberName(account, memberSelected)
              : account.members.length + (account.members.length === 1 ? ' member' : ' members') : account.email}
          </div></div>
          <AccountTypeBadge role={account.role} />
        </div> : !accounts.length && <p>Create an individual or family account before uploading a statement.</p>}
        {family && !memberSelected && <p>{account.members.length ? 'Choose the member who owns the statement when uploading.'
          : 'Add a member to this family account before uploading a statement.'}</p>}
        {notice && <p className="portal-statement-success" role="status">
          {notice.updated ? 'Updated statement NAV for' : 'Imported'} {notice.count} {notice.count === 1 ? 'holding' : 'holdings'} from {notice.name} for {notice.member
            ? memberName(account, notice.member) : account.name}.
        </p>}
      </Panel>
    </HoldingPage>
    {visibleDocuments.length > 0 && <Panel title="CAS document history">
      <Table headings={['Statement', ...(family ? ['Family member'] : []), 'Holdings imported', 'Uploaded', 'Status']}
        rows={visibleDocuments.map((document) => [document.id, [
          <span className="portal-statement-name"><FileText size={16} aria-hidden="true" />{document.name}</span>,
          ...(family ? [memberName(account, document.member_id)] : []),
          document.count, dateLabel(document.created_at), <Badge tone="gold">Reviewed · Unverified</Badge>,
        ]])} />
    </Panel>}
    {choosingAccount && <Modal title="Choose account for MF CAS upload" onClose={() => setChoosingAccount(false)}>
      <div className="portal-form">
        {uploadAccounts.length > 0 ? <>
          <SearchAccountPicker accounts={uploadAccounts} selected={uploadAccountId} setSelected={setUploadAccountId} />
          <div className="portal-actions">
            <button type="button" className="portal-primary" disabled={!uploadAccount} onClick={continueUpload}>
              Continue to Upload MF CAS PDF
            </button>
          </div>
        </> : <p>Add an individual account or a family account with a member to upload a statement.</p>}
      </div>
    </Modal>}
    {upload && account && <UploadForm kind="holding" account={account} initialMember={memberSelected} categories={[]}
      accountOptions={uploadAccounts} onAccountChange={selectAccount}
      prefix={'accounts/' + account.id + '/'} onClose={() => setUpload(false)} onSaved={saved} />}
  </>;
}
