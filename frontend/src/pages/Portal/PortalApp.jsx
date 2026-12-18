import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Car, ChevronDown, FileText, Heart, HeartPulse, LayoutDashboard, LogOut, Shield, Target,
  TrendingUp, UsersRound, Wallet } from 'lucide-react';
import PageLoader from '../../components/common/PageLoader.jsx';
import logo from '../../assets/images/logo-small.png';
import { getAccessToken, logout as logoutAdvisor } from '../../services/authService.js';
import { clearPageData, readPage, readSession, tokenOwner, writePage, writeSession } from '../../services/pageCache.js';
import { clearPortalSession, hasPortalSession, portalAccessToken, portalRequest } from './api.js';
import { ADMIN_NAV, ADMIN_PATH, clientNav, pageModule } from './data.js';
import { ErrorText, Panel } from './components.jsx';
import { AdminWorkspace } from './AdminWorkspace.jsx';
import { ClientWorkspace } from './ClientWorkspace.jsx';
import './portal.css';

const PORTAL_NAV_ICONS = {
  dashboard: LayoutDashboard,
  members: UsersRound,
  mutual: TrendingUp,
  'investment-dashboard': LayoutDashboard,
  'investment-management': Wallet,
  'investment-goals': Target,
  insurance: Shield,
  'insurance-life': Heart,
  'insurance-health': HeartPulse,
  'insurance-general': Car,
  reports: FileText,
};

function Sidebar({ account, base, page, nav, open, onClose, onLogout }) {
  const [expanded, setExpanded] = useState({});
  const topLevel = nav.filter(([id]) => id === 'dashboard');
  const sections = [
    ['accounts', 'Accounts', UsersRound, nav.filter(([id]) => id === 'members')],
    ['portfolios', 'Portfolios', Wallet, nav.filter(([id]) => !['dashboard', 'members'].includes(id))],
  ];

  function navItem([id, label, , children]) {
    const Icon = PORTAL_NAV_ICONS[id] ?? FileText;
    const childActive = children?.some(([child]) => child === page);
    const isOpen = expanded[id] ?? Boolean(childActive || page === id);
    const parentActive = childActive ? !isOpen : page === id;
    const target = base + '/' + id;
    return <div key={id}>
      <div className="portal-nav-row">
        <Link to={target} onClick={onClose} aria-current={parentActive ? 'page' : undefined}>
          <Icon className="portal-nav-icon" size={16} aria-hidden="true" /><span>{label}</span>
        </Link>
        {children && <button type="button" aria-expanded={isOpen} aria-label={'Toggle ' + label}
          onClick={() => setExpanded({ ...expanded, [id]: !isOpen })}>
          <ChevronDown size={15} aria-hidden="true" />
        </button>}
      </div>
      {children && isOpen && <ul>{children.map(([child, title]) => {
        const ChildIcon = PORTAL_NAV_ICONS[child] ?? FileText;
        return <li key={child}><Link to={base + '/' + child} aria-current={page === child ? 'page' : undefined} onClick={onClose}>
          <ChildIcon className="portal-nav-icon" size={14} aria-hidden="true" /><span>{title}</span>
        </Link></li>;
      })}</ul>}
    </div>;
  }

  return <aside id="portal-sidebar" className={'portal-sidebar' + (open ? ' is-open' : '')}>
    <div className="portal-brand"><img src={logo} alt="" /><div><strong>MNS</strong><small>FINANCIAL SERVICES</small></div></div>
    <div className="portal-kicker">My Portfolio</div>
    <nav aria-label="Portal navigation">
      {topLevel.map(navItem)}
      {sections.map(([id, label, GroupIcon, items]) => {
        if (!items.length) return null;
        const active = items.some(([item, , , children]) => item === page || children?.some(([child]) => child === page));
        const isOpen = expanded[id] ?? active;
        const groupId = 'portal-nav-group-' + id;
        return <section className="portal-nav-group" key={id}>
          <button type="button" className="portal-nav-group__heading" aria-expanded={isOpen} aria-controls={groupId}
            onClick={() => setExpanded({ ...expanded, [id]: !isOpen })}>
            <GroupIcon size={14} aria-hidden="true" /><span>{label}</span><ChevronDown size={15} aria-hidden="true" />
          </button>
          <div id={groupId} role="group" aria-label={label} hidden={!isOpen}>{items.map(navItem)}</div>
        </section>;
      })}
    </nav>
    <footer><strong>{account.name}</strong><small>{account.email}</small><button onClick={onLogout}><LogOut size={16} /> Sign Out</button></footer>
  </aside>;
}
function PortalWorkspace({ actor, owner, page, previewId, onLogout }) {
  const admin = actor.role === 'admin';
  const preview = admin && Boolean(previewId);
  const base = preview ? ADMIN_PATH + '/preview/' + previewId : admin ? ADMIN_PATH : '/portal/' + actor.role;
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState(() => (admin && readPage(owner, 'accounts')) || []);
  const [accountsReady, setAccountsReady] = useState(() => Boolean(admin && readPage(owner, 'accounts')));
  const [selected, setSelected] = useState('');
  const [member, setMember] = useState(null);
  const [loaded, setLoaded] = useState(null);
  const [mobile, setMobile] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => {
    clearPageData(); // A saved change can affect any page, so none may show its old data.
    setVersion((value) => value + 1);
  }, []);
  const target = preview ? accounts.find((account) => String(account.id) === previewId) : actor;
  const nav = admin && !preview ? ADMIN_NAV : target ? clientNav(target) : [];
  const available = nav.flatMap(([id, , , children]) => [id, ...(children || []).map(([child]) => child)]);
  if (admin && !preview) available.push('family-detail');
  const currentPage = available.includes(page) ? page : nav[0]?.[0];
  const module = currentPage ? pageModule(currentPage) : '';
  const clientMode = !admin || preview;
  const categoryOptions = clientMode && module === 'investment';
  const navValuationPage = module === 'investment' || currentPage?.startsWith('investments') ? currentPage : null;
  // The member directory and investment assignment form need the household's records.
  const resourceMember = ['members', 'investment'].includes(module) ? null : member;
  const view = [base, module].join(':');
  const dataKey = clientMode ? [view, resourceMember].join(':') : base;
  // A page opened before in this tab shows its last data at once, also after a reload, while fresh data loads.
  const workspace = loaded?.key === dataKey ? loaded : readPage(owner, dataKey) ?? loaded;
  const showWorkspace = workspace?.key === dataKey && (!admin || accountsReady);
  // Switching family member keeps the current page on screen (dimmed) until that member's data arrives.
  const refreshing = clientMode && !showWorkspace && !error && workspace?.view === view && (!admin || accountsReady);
  const displayed = showWorkspace || refreshing;
  const updating = showWorkspace && loaded?.key !== dataKey && !error;

  useEffect(() => {
    if (!admin) return;
    let active = true;
    portalRequest('accounts/').then((results) => {
      if (active) {
        writePage(owner, 'accounts', results);
        setAccounts(results);
        setAccountsReady(true);
      }
    }).catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [admin, owner, version]);

  useEffect(() => {
    if (!module) return;
    let active = true;
    setError('');
    const endpoint = preview ? 'accounts/' + previewId + '/workspace/' : 'workspace/';
    const params = clientMode ? { module, member: resourceMember, preview: preview ? 1 : undefined } : undefined;
    Promise.all([
      portalRequest(endpoint, { params }),
      categoryOptions ? portalRequest('categories/', { params: preview ? { preview: previewId } : undefined }) : [],
    ]).then(([results, master]) => {
      if (active) {
        const next = { ...results, key: dataKey, view, scopeMember: resourceMember, categories: master };
        writePage(owner, dataKey, next);
        setLoaded(next);
      }
    }).catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [categoryOptions, clientMode, dataKey, view, resourceMember, module, navValuationPage, preview, previewId, version, owner]);

  useEffect(() => {
    if (!mobile) return;
    function closeOnEscape(event) { if (event.key === 'Escape') setMobile(false); }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [mobile]);

  function go(destination) {
    navigate(base + '/' + destination);
  }

  if (preview && !target) {
    return <section className="portal portal-main portal-embedded">
      <Link to={ADMIN_PATH}>Back to administration</Link>
      <ErrorText message={error} /><p>{accountsReady ? 'Family or client account not found.' : 'Loading account…'}</p>
    </section>;
  }
  if (currentPage && currentPage !== page) return <Navigate to={base + '/' + currentPage} replace />;

  const account = clientMode ? (displayed ? workspace.account : target) : null;
  const content = <>
      {preview && <Panel><div className="portal-panel-heading portal-preview"><strong>Read-only preview · {target.name}</strong>
        <Link className="portal-button" to={ADMIN_PATH}>Back to administration</Link></div>
        <nav className="portal-actions portal-preview" aria-label="Preview navigation">
          {nav.flatMap(([id, label, , children = []]) => (
            children.some(([child]) => child === id) ? children : [[id, label], ...children]
          )).map(([id, label]) => (
            <Link className={'portal-button' + (id === currentPage ? ' portal-gold' : '')}
              to={base + '/' + id} key={id}>{label}</Link>
          ))}
        </nav>
      </Panel>}
      {updating && <p className="portal-updating" role="status">Updating…</p>}
      <ErrorText message={error} />
      {!currentPage && <Panel title="No modules available"><p>Ask your portal administrator to enable access.</p></Panel>}
      {currentPage && !displayed && !error && <PageLoader label="Loading page…" />}
      {currentPage && displayed && (clientMode ? <div className={'portal-workspace' + (refreshing ? ' is-refreshing' : '')} aria-busy={refreshing}>
        <ClientWorkspace page={currentPage} account={account} member={refreshing ? workspace.scopeMember : member}
          selectedMember={member} setMember={setMember} workspace={workspace} categories={workspace.categories} reload={reload} go={go} readonly={preview} />
      </div>
        : <AdminWorkspace page={currentPage} accounts={accounts} selected={selected} setSelected={setSelected}
          workspace={workspace} categories={workspace.categories} reload={reload} go={go} />)}
  </>;
  if (admin) return <section className="portal portal-main portal-embedded">{content}</section>;

  return <div className="portal portal-shell">
    <Sidebar account={actor} base={base} page={currentPage} nav={nav} open={mobile}
      onClose={() => setMobile(false)} onLogout={onLogout} />
    {mobile && <button className="portal-scrim" aria-label="Close portal menu" onClick={() => setMobile(false)} />}
    <main className="portal-main" id="portal-content">
      <button className="portal-mobile-menu" aria-controls="portal-sidebar" aria-expanded={mobile} onClick={() => setMobile(!mobile)}>☰ Menu</button>
      {content}
    </main>
  </div>;
}

export default function PortalApp({ administration = false }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [owner] = useState(() => tokenOwner(administration ? getAccessToken() : portalAccessToken()));
  const [actor, setActor] = useState(() => readSession(owner) ?? null);
  const hasSession = administration ? Boolean(getAccessToken()) : hasPortalSession();
  const [loading, setLoading] = useState(hasSession && !actor);
  const [error, setError] = useState('');
  const path = location.pathname.split('/');
  const role = administration ? 'admin' : path[2];
  const [, segment, previewId, previewPage] = path.slice(administration ? 1 : 2);
  const loginPath = '/login' + (['admin', 'client', 'family'].includes(role) ? '?role=' + role : '');

  useEffect(() => {
    let active = true;
    if (hasSession) {
      portalRequest('session/').then((session) => {
        if (!active) return;
        writeSession(owner, session);
        setActor(session);
      })
        .catch((failure) => { if (active) setError(failure.message); })
        .finally(() => { if (active) setLoading(false); });
    }
    function expired() {
      if (administration) logoutAdvisor();
      setActor(null);
      navigate(loginPath, { replace: true });
    }
    const eventName = administration ? 'mns-administration-expired' : 'mns-portal-expired';
    window.addEventListener(eventName, expired);
    return () => {
      active = false;
      window.removeEventListener(eventName, expired);
    };
  }, [administration, hasSession, loginPath, navigate, owner]);

  function logout() {
    clearPortalSession();
    setActor(null);
    navigate(loginPath, { replace: true });
  }

  if (role === 'login') return <Navigate to={'/login' + location.search} replace />;
  if (loading) return <PageLoader label="Opening your workspace…" />;
  if (!actor && error && hasSession) return <section className={'portal portal-main' + (administration ? ' portal-embedded' : '')}>
    <ErrorText message={error} /><Link to={loginPath}>Back to sign in</Link>
  </section>;
  if (!actor) return <Navigate to={loginPath} replace />;
  if (role !== actor.role) return <Navigate to={actor.role === 'admin' ? ADMIN_PATH : '/portal/' + actor.role} replace />;
  const preview = role === 'admin' && segment === 'preview' && /^\d+$/.test(previewId ?? '');
  return <PortalWorkspace key={actor.role + (preview ? previewId : '')} actor={actor} owner={owner} page={preview ? previewPage : segment}
    previewId={preview ? previewId : undefined} onLogout={logout} />;
}
