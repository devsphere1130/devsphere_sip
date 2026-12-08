import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Calculator, Car, ChevronDown, FileText, Heart, HeartPulse, KeyRound, LayoutDashboard, LogOut,
  PanelLeftClose, PieChart, Shield, Target, TrendingUp, UserRound, UsersRound, Wallet } from 'lucide-react';
import logo from '../../assets/images/logo-small.png';
import { logout, getUserEmail } from '../../services/authService.js';
import { ADMIN_INVESTMENT_PAGES, ADMIN_PATH, INSURANCE_PAGES } from '../../pages/Portal/data.js';

import './Sidebar.css';

const dashboard = { to: ADMIN_PATH + '/dashboard', label: 'Dashboard', icon: LayoutDashboard };
const SUBNAV_ICONS = {
  'Investment Dashboard': LayoutDashboard,
  'Investment Management': Wallet,
  'Financial Goals': Target,
  'Life Insurance': Heart,
  'Health Insurance': HeartPulse,
  'General Insurance': Car,
};
const NAV_GROUPS = [
  { id: 'accounts', label: 'Accounts', icon: UsersRound, items: [
    { to: ADMIN_PATH + '/clients', label: 'Individual Clients', icon: UserRound },
    { to: ADMIN_PATH + '/families', label: 'Family Accounts', icon: UsersRound, related: [ADMIN_PATH + '/family-detail'] },
    { to: '/client-reports', label: 'Client Reports', icon: FileText },
    { to: ADMIN_PATH + '/permissions', label: 'Module Permissions', icon: KeyRound },
  ] },
  { id: 'portfolios', label: 'Portfolios', icon: Wallet, items: [
    { to: ADMIN_PATH + '/funds', label: 'Mutual Fund Holdings', icon: TrendingUp },
    { to: ADMIN_PATH + '/investments-dashboard', label: 'Investment Portfolio', icon: Wallet,
      children: ADMIN_INVESTMENT_PAGES.map(([page, label]) => ({ to: ADMIN_PATH + '/' + page, label })) },
    { to: ADMIN_PATH + '/policies', label: 'Insurance Policies', icon: Shield,
      children: INSURANCE_PAGES.map(([page, label]) => ({ to: ADMIN_PATH + '/' + page, label })) },
  ] },
  { id: 'tools', label: 'Tools', icon: Calculator, items: [
    { to: '/calculators', label: 'Calculators', icon: Calculator },
    { to: '/fund-analyzer', label: 'Fund Analyzer', icon: PieChart },
  ] },
];

export default function Sidebar({ open, onClose, onNavigate, sidebarRef }) {
  const navigate = useNavigate();
  const location = useLocation();
  const activePath = location.pathname.replace(/\/$/, '');
  const [folderState, setFolderState] = useState({ path: activePath, overrides: {} });
  const folderOverrides = folderState.path === activePath ? folderState.overrides : {};

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const matchesPath = ({ to, related = [] }) => activePath === to || activePath.startsWith(to + '/') || related.includes(activePath);
  const toggle = (key, expanded) => setFolderState((state) => ({
    path: activePath,
    overrides: { ...(state.path === activePath ? state.overrides : {}), [key]: !expanded },
  }));

  function navItem({ to, label, icon: Icon, related = [], children }) {
    const activeChild = children?.some(matchesPath);
    // A parent that opens one of its own sub-pages is highlighted through that sub-page instead.
    const active = !activeChild && (matchesPath({ to, related })
      || (to === dashboard.to && activePath === ADMIN_PATH));
    const expanded = folderOverrides[to] ?? Boolean(activeChild || active);
    const subnavId = 'sidebar-pages-' + label.toLowerCase().replace(/\W+/g, '-');
    const highlighted = active || (activeChild && !expanded);
    const link = <Link key={to} to={to} onClick={onNavigate}
      aria-current={active ? 'page' : undefined} className={'sidebar__link' + (highlighted ? ' sidebar__link--active' : '')}>
      <Icon size={16} aria-hidden="true" /> <span>{label}</span>
    </Link>;

    if (!children) return link;

    return <div key={to}>
      <div className="sidebar__link-row">
        {link}
        <button type="button" className="sidebar__toggle" aria-label={'Toggle ' + label}
          aria-expanded={expanded} aria-controls={subnavId}
          onClick={() => toggle(to, expanded)}>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      <ul className="sidebar__subnav" id={subnavId} hidden={!expanded}>
        {children.map((child) => {
          const ChildIcon = child.icon ?? SUBNAV_ICONS[child.label] ?? FileText;
          return <li key={child.to}>
            <Link to={child.to} onClick={onNavigate} aria-current={expanded && activePath === child.to ? 'page' : undefined}
              className={'sidebar__link' + (activePath === child.to ? ' sidebar__link--active' : '')}>
              <ChildIcon size={14} aria-hidden="true" /><span>{child.label}</span>
            </Link>
          </li>;
        })}
      </ul>
    </div>;
  }

  return (
    <aside ref={sidebarRef} id="workspace-sidebar" className={`sidebar${open ? ' sidebar--open' : ''}`}>
      <div className="sidebar__brand">
        <img src={logo} alt="MNS" className="sidebar__logo" />
        <div>
          <strong>MNS</strong>
          <span>FINANCIAL SERVICES</span>
        </div>
        <button type="button" className="sidebar__close" aria-label="Close sidebar" onClick={onClose}>
          <PanelLeftClose size={18} aria-hidden="true" />
        </button>
      </div>

      <nav className="sidebar__nav" aria-label="Workspace">
        {navItem(dashboard)}
        {NAV_GROUPS.map(({ id, label, icon: Icon, items }) => {
          const groupId = 'sidebar-group-' + id;
          const active = items.some((item) => matchesPath(item) || item.children?.some(matchesPath));
          const expanded = folderOverrides[id] ?? active;
          return <div className="sidebar__group" key={id}>
            <button type="button" className="sidebar__group-title" aria-expanded={expanded} aria-controls={groupId}
              data-active={active || undefined} onClick={() => toggle(id, expanded)}>
              <Icon size={14} aria-hidden="true" /><span>{label}</span><ChevronDown size={15} aria-hidden="true" />
            </button>
            <div id={groupId} role="group" aria-label={label} hidden={!expanded}>
              {items.map(navItem)}
            </div>
          </div>;
        })}
      </nav>

      <div className="sidebar__footer">
        <p className="sidebar__email">{getUserEmail()}</p>
        <button type="button" className="sidebar__signout" onClick={handleLogout}>
          <LogOut size={16} /> Sign Out
        </button>
      </div>
    </aside>
  );
}
