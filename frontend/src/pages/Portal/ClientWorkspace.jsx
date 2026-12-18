import { useState } from 'react';
import { UsersRound } from 'lucide-react';
import { Badge, ErrorText, Heading, Metrics, Panel } from './components.jsx';
import { add, annualPremium, dateLabel, investmentPages, memberName, money, recordsOf, scoped } from './data.js';
import { portalRequest } from './api.js';
import { Details, HoldingPage, MemberCards, Overview, PolicyPage } from './Portfolio.jsx';
import { GoalsPage, InvestmentDashboard, InvestmentManagement } from './Investments.jsx';
import { RecordForm, UploadForm } from './RecordForms.jsx';
import { confirmDelete, errorAlert, successAlert } from './alerts.js';

const initialOf = (name) => (name.trim()[0] || '?').toUpperCase();

function memberPortfolioPage(account) {
  if (account.permissions.includes('dashboard')) return 'dashboard';
  if (account.permissions.includes('mutual')) return 'mutual';
  if (account.permissions.includes('insurance')) return 'insurance';
  const investments = investmentPages(account);
  if (investments.length) return investments[0][0];
  if (account.permissions.includes('reports')) return 'reports';
  return null;
}

function FamilyMemberDetails({ member, workspace, onBack, onViewPortfolio }) {
  const rows = workspace.records.filter((row) => row.member === member.id);
  const holdings = recordsOf(rows, 'holding');
  const policies = recordsOf(rows, 'policy');
  const documents = workspace.documents.filter((row) => row.member_id === member.id);
  return <>
    <Heading label="Family Portal" title={member.name} description="Family member profile and portfolio summary.">
      <button type="button" onClick={onBack}>Back to family members</button>
    </Heading>
    <Panel title="Member details">
      <Details entries={[
        ['Relationship', member.relationship], ['Date of birth', dateLabel(member.birth_date)],
        ['Email', member.email], ['Phone', member.phone], ['Status', member.active ? 'Active' : 'Inactive'],
      ]} />
    </Panel>
    <Panel title="Portfolio summary">
      <Metrics items={[
        ['Mutual fund schemes', holdings.length], ['Insurance policies', policies.length],
        ['Investments and goals', rows.filter((row) => ['investment', 'goal'].includes(row.kind)).length],
        ['Documents', documents.length], ['Annual premium', money(add(policies, annualPremium))],
      ]} />
      {onViewPortfolio && <div className="portal-actions"><button type="button" className="portal-primary" onClick={onViewPortfolio}>
        View Portfolio
      </button></div>}
    </Panel>
  </>;
}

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
  const [memberDetailId, setMemberDetailId] = useState(null);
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
  const memberDetail = account.members.find((item) => item.id === memberDetailId);
  const open = (kind, row = null) => setModal({ kind, row, member });
  const upload = (kind, owner = kind === 'holding' ? selectedMember : member) => setModal({ kind, member: owner, upload: true });
  const uploadInvestmentStatement = canUpload('investment') && account.permissions.includes('investment_management')
    ? (row) => setModal({ kind: 'investment', upload: true, member: row.member, category: row.category }) : undefined;
  const onSaved = () => { setModal(null); setError(''); reload(); };
  const apiPrefix = readonly ? 'accounts/' + account.id + '/' : '';
  const canEditTransactions = !readonly && account.permissions.includes('investment_management');

  function openMemberPortfolio(id) {
    const destination = memberPortfolioPage(account);
    if (!destination) return;
    setMember(id);
    go(destination);
  }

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
      content = memberDetail ? <FamilyMemberDetails member={memberDetail} workspace={workspace}
        onBack={() => setMemberDetailId(null)}
        onViewPortfolio={memberPortfolioPage(account) ? () => openMemberPortfolio(memberDetail.id) : undefined} />
        : <>
          <Heading label="Family Portal" title="My Family Members" description="View each member's financial profile." />
          <div className="portal-hero portal-family-hero">
            <div className="portal-family-hero__identity">
              <span className="portal-family-hero__avatar" aria-hidden="true">{initialOf(account.name)}</span>
              <div><small>Family account</small><h2>{account.name}</h2></div>
            </div>
            <Badge tone="gold"><UsersRound size={15} aria-hidden="true" />
              {account.members.length} registered {account.members.length === 1 ? 'member' : 'members'}
            </Badge>
          </div>
          <MemberCards account={account} workspace={workspace} viewLabel="View Details" onView={setMemberDetailId} />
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
        onTransactionsChanged={reload}
        onEdit={!readonly ? (row) => open('investment', row) : undefined}
        onUpload={canUpload('investment') ? () => upload('investment') : undefined} onUploadInvestment={uploadInvestmentStatement} onDelete={!readonly ? remove : undefined}
        prefix={apiPrefix} canEditTransactions={canEditTransactions}
        goals={recordsOf(workspace.records, 'goal')}
        onOpenGoal={account.permissions.includes('investment_goals') ? (id) => go('investment-goals?goal=' + id) : undefined} />;
      break;
    case 'investment-goals':
      content = <GoalsPage goals={goals} investments={ownInvestments} account={account} summary={investmentSummary}
        onEdit={!readonly ? (row) => open('goal', row) : undefined}
        onDelete={!readonly ? remove : undefined} onUnassign={!readonly ? unassign : undefined}
        onAssigned={!readonly ? reload : undefined} accountScoped={readonly} onUploadInvestment={uploadInvestmentStatement}
        canEditTransactions={canEditTransactions} />;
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
      ? <UploadForm kind={modal.kind} account={account} initialMember={modal.member} initialCategory={modal.category} categories={categories}
        prefix="" onClose={() => setModal(null)} onSaved={onSaved} />
      : <RecordForm kind={modal.kind} row={modal.row} account={account} initialMember={modal.member} categories={categories}
        policyPage={page} investments={investments} prefix="" onClose={() => setModal(null)} onSaved={onSaved} />)}
  </>;
}
