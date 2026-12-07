import { useState } from 'react';
import { Badge, ErrorText, Heading } from './components.jsx';
import { investmentPages, memberName, recordsOf, scoped } from './data.js';
import { portalRequest } from './api.js';
import { HoldingPage, MemberCards, Overview, PolicyPage } from './Portfolio.jsx';
import { GoalsPage, InvestmentDashboard, InvestmentManagement } from './Investments.jsx';
import { RecordForm, UploadForm } from './RecordForms.jsx';
import { confirmDelete, errorAlert, successAlert } from './alerts.js';

const initialOf = (name) => (name.trim()[0] || '?').toUpperCase();

function FamilyScope({ account, member, setMember, go }) {
  const count = account.members.length;
  const current = account.members.find((row) => row.id === member);
  const choices = [{ id: null, name: 'Entire Family', relationship: count + (count === 1 ? ' member' : ' members') }, ...account.members];
  return <section className="portal-scope portal-family-scope" aria-label="Family portfolio view">
    <div className="portal-family-scope-head">
      <span className="portal-family-scope-avatar" aria-hidden="true">{initialOf(account.name)}</span>
      <div className="portal-family-scope-title">
        <small>Family Portfolio</small>
        <h2>{account.name}</h2>
        <p>{count} registered {count === 1 ? 'member' : 'members'} · Viewing {current ? current.name : 'entire family'}</p>
      </div>
      <button type="button" className="portal-family-scope-link" onClick={() => go('members')}>View Members →</button>
    </div>
    <div className="portal-family-scope-members" role="group" aria-label="Choose whose portfolio to view">
      {choices.map((row) => <button type="button" key={row.id ?? 'all'} aria-pressed={member === row.id} onClick={() => setMember(row.id)}>
        <span className="portal-family-scope-chip" aria-hidden="true">{row.id === null ? '★' : initialOf(row.name)}</span>
        <span><strong>{row.name}</strong><small>{row.relationship}</small></span>
      </button>)}
    </div>
  </section>;
}

export function ClientWorkspace({ page, account, member, selectedMember = member, setMember, workspace, categories, reload, go, readonly }) {
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');
  const family = account.role === 'family';
  const canUpload = (module) => !readonly && account.permissions.includes('upload') && account.permissions.includes(module);
  const rows = scoped(workspace.records, member);
  const documents = member ? workspace.documents.filter((row) => row.member_id === member) : workspace.documents;
  const investments = recordsOf(workspace.records, 'investment');
  const ownInvestments = scoped(investments, member);
  const investmentSummary = member ? workspace.investment_summary?.members?.[member] : workspace.investment_summary;
  const goals = recordsOf(rows, 'goal');
  const holdings = recordsOf(rows, 'holding');
  const policies = recordsOf(rows, 'policy');
  const coverage = recordsOf(rows, 'coverage')[0];
  const open = (kind, row = null) => setModal({ kind, row, member });
  const upload = (kind, owner = kind === 'holding' ? selectedMember : member) => setModal({ kind, member: owner, upload: true });
  const onSaved = () => { setModal(null); setError(''); reload(); };

  async function remove(row) {
    if (!await confirmDelete(row.data.name)) return;
    try {
      await portalRequest('records/' + row.kind + '/' + row.id + '/', { method: 'DELETE' });
      await successAlert('Deleted successfully', row.data.name);
      reload();
    } catch (failure) {
      await errorAlert(failure.message);
    }
  }

  async function unassign(goal, row) {
    if (!await confirmDelete(row.data.name + ' from this goal')) return;
    try {
      await portalRequest('records/goal/' + goal.id + '/investments/' + row.id + '/', { method: 'DELETE' });
      await successAlert('Removed from goal', row.data.name);
      reload();
    } catch (failure) {
      await errorAlert(failure.message);
    }
  }

  let content;
  switch (page) {
    case 'members':
      content = <>
        <Heading label="Family Portal" title="My Family Members" description="View each member’s financial profile.">
          {canUpload('mutual') && <button className="portal-primary" onClick={() => upload('holding')}>⇧ Upload Member CAS</button>}
        </Heading>
        <div className="portal-hero"><div><Badge tone="gold">{account.members.length} registered members</Badge><h2>{account.name}</h2></div></div>
        <MemberCards account={account} workspace={workspace} onView={(id) => {
          setMember(id);
          if (account.permissions.includes('dashboard')) go('dashboard');
          else if (account.permissions.includes('mutual')) go('mutual');
          else if (account.permissions.includes('insurance')) go('insurance');
          else if (investmentPages(account).length) go(investmentPages(account)[0][0]);
          else if (account.permissions.includes('reports')) go('reports');
        }} onUpload={canUpload('mutual') ? (id) => upload('holding', id) : undefined} />
      </>;
      break;
    case 'mutual':
      content = <HoldingPage rows={holdings} account={account} member={member} preview={readonly}
        openUpload={canUpload('mutual') ? () => upload('holding') : undefined} />;
      break;
    case 'insurance':
    case 'insurance-life':
    case 'insurance-health':
    case 'insurance-general':
      content = <PolicyPage key={page} rows={policies} coverage={coverage} page={page} account={account} member={member} readonly={readonly}
        go={go} reload={reload} onEdit={!readonly ? (row) => open('policy', row) : undefined}
        onDelete={!readonly ? remove : undefined} onUpload={canUpload('insurance') ? () => upload('policy') : undefined} />;
      break;
    case 'investment-dashboard':
      content = <InvestmentDashboard rows={ownInvestments} goals={goals} account={account} go={go} summary={investmentSummary} />;
      break;
    case 'investment-management':
      content = <InvestmentManagement rows={ownInvestments} categories={categories} account={account}
        summary={investmentSummary}
        onEdit={!readonly ? (row) => open('investment', row) : undefined}
        onUpload={canUpload('investment') ? () => upload('investment') : undefined} onDelete={!readonly ? remove : undefined} />;
      break;
    case 'investment-goals':
      content = <GoalsPage goals={goals} investments={ownInvestments} account={account} summary={investmentSummary}
        onEdit={!readonly ? (row) => open('goal', row) : undefined}
        onDelete={!readonly ? remove : undefined} onUnassign={!readonly ? unassign : undefined} />;
      break;
    case 'reports':
      content = <div className="portal-report">
        {family && <p>{member ? memberName(account, member) : 'Entire Family'}</p>}
        <Overview account={account} rows={rows} documents={documents} go={go} member={member} preview={readonly} report />
      </div>;
      break;
    default:
      content = <Overview account={account} rows={rows} documents={documents} go={go} member={member} preview={readonly}
        onUpload={canUpload('mutual') ? () => upload('holding') : undefined} />;
  }
  return <>
    {family && page !== 'members' && <FamilyScope account={account} member={selectedMember} setMember={setMember} go={go} />}
    <ErrorText message={error} />
    {content}
    {modal && (modal.upload
      ? <UploadForm kind={modal.kind} account={account} initialMember={modal.member} categories={categories}
        prefix="" onClose={() => setModal(null)} onSaved={onSaved} />
      : <RecordForm kind={modal.kind} row={modal.row} account={account} initialMember={modal.member} categories={categories}
        policyPage={page} investments={investments} prefix="" onClose={() => setModal(null)} onSaved={onSaved} />)}
  </>;
}
