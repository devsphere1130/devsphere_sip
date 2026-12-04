import { useState } from 'react';
import { Badge, ErrorText, Heading, Panel } from './components.jsx';
import { memberName, recordsOf, scoped } from './data.js';
import { portalRequest } from './api.js';
import { HoldingPage, MemberCards, Overview, PolicyPage } from './Portfolio.jsx';
import { GoalsPage, InvestmentDashboard, InvestmentManagement } from './Investments.jsx';
import { RecordForm, UploadForm } from './RecordForms.jsx';

function FamilyScope({ account, member, setMember, go }) {
  return <div className="portal-scope"><Panel title="Family portfolio view" action={<button onClick={() => go('members')}>View Members →</button>}>
    <div className="portal-actions" aria-label="Family portfolio view">
      {[[null, 'Entire Family'], ...account.members.map((row) => [row.id, row.name])].map(([id, label]) => (
        <button key={id ?? 'all'} className={member === id ? 'portal-gold' : ''} aria-pressed={member === id}
          onClick={() => setMember(id)}>{label}</button>
      ))}
    </div>
  </Panel></div>;
}

export function ClientWorkspace({ page, account, member, setMember, workspace, categories, reload, go, readonly }) {
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');
  const family = account.role === 'family';
  const canUpload = (module) => !readonly && account.permissions.includes('upload') && account.permissions.includes(module);
  const rows = scoped(workspace.records, member);
  const documents = member ? workspace.documents.filter((row) => row.member_id === member) : workspace.documents;
  const investments = recordsOf(workspace.records, 'investment');
  const ownInvestments = scoped(investments, member);
  const goals = recordsOf(rows, 'goal');
  const holdings = recordsOf(rows, 'holding');
  const policies = recordsOf(rows, 'policy');
  const coverage = recordsOf(rows, 'coverage')[0];
  const open = (kind, row = null) => setModal({ kind, row, member });
  const upload = (kind, owner = member) => setModal({ kind, member: owner, upload: true });
  const onSaved = () => { setModal(null); setError(''); reload(); };

  async function remove(row) {
    if (!window.confirm('Delete ' + row.data.name + '?')) return;
    try {
      await portalRequest('records/' + row.kind + '/' + row.id + '/', { method: 'DELETE' });
      reload();
    } catch (failure) {
      setError(failure.message);
    }
  }

  async function unassign(goal, row) {
    try {
      await portalRequest('records/goal/' + goal.id + '/investments/' + row.id + '/', { method: 'DELETE' });
      reload();
    } catch (failure) {
      setError(failure.message);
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
          else if (account.permissions.includes('investment')) go('investment-dashboard');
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
      content = <InvestmentDashboard rows={ownInvestments} goals={goals} account={account} go={go} />;
      break;
    case 'investment-management':
      content = <InvestmentManagement rows={ownInvestments} categories={categories} account={account}
        onEdit={!readonly ? (row) => open('investment', row) : undefined}
        onUpload={canUpload('investment') ? () => upload('investment') : undefined} onDelete={!readonly ? remove : undefined} />;
      break;
    case 'investment-goals':
      content = <GoalsPage goals={goals} investments={ownInvestments} account={account} onEdit={!readonly ? (row) => open('goal', row) : undefined}
        onDelete={!readonly ? remove : undefined} onUnassign={!readonly ? unassign : undefined} />;
      break;
    case 'reports':
      content = <div className="portal-report">
        {family && <p>{member ? memberName(account, member) : 'Entire Family'}</p>}
        <Overview account={account} rows={rows} documents={documents} go={go} report />
      </div>;
      break;
    default:
      content = <Overview account={account} rows={rows} documents={documents} go={go}
        onUpload={canUpload('mutual') ? () => upload('holding') : undefined} />;
  }
  return <>
    {family && page !== 'members' && <FamilyScope account={account} member={member} setMember={setMember} go={go} />}
    <ErrorText message={error} />
    {content}
    {modal && (modal.upload
      ? <UploadForm kind={modal.kind} account={account} initialMember={modal.member} categories={categories}
        prefix="" onClose={() => setModal(null)} onSaved={onSaved} />
      : <RecordForm kind={modal.kind} row={modal.row} account={account} initialMember={modal.member} categories={categories}
        investments={investments} prefix="" onClose={() => setModal(null)} onSaved={onSaved} />)}
  </>;
}
