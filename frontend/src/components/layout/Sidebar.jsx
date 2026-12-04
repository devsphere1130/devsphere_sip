import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Calculator, ChevronDown, FileText, KeyRound, LayoutDashboard, LogOut, PieChart, Shield,
  SlidersHorizontal, TrendingUp, User, Users, Wallet } from 'lucide-react';
import logo from '../../assets/images/logo-small.png';
import { logout, getUserEmail } from '../../services/authService.js';
import { ADMIN_INVESTMENT_PAGES, ADMIN_PATH, INSURANCE_PAGES } from '../../pages/Portal/data.js';

import './Sidebar.css';

const dashboard = { to: ADMIN_PATH + '/dashboard', label: 'Dashboard', icon: LayoutDashboard };
const NAV_GROUPS = [
  { label: 'Accounts', items: [
    { to: ADMIN_PATH + '/clients', label: 'Individual Clients', icon: User },
    { to: ADMIN_PATH + '/families', label: 'Family Accounts', icon: Users, related: [ADMIN_PATH + '/family-detail'] },
    { to: ADMIN_PATH + '/permissions', label: 'Module Permissions', icon: KeyRound },
  ] },
  { label: 'Portfolios', items: [
    { to: ADMIN_PATH + '/funds', label: 'Mutual Fund Holdings', icon: TrendingUp },
    { to: ADMIN_PATH + '/investments-dashboard', label: 'Investment Portfolio', icon: Wallet,
      children: ADMIN_INVESTMENT_PAGES.map(([page, label]) => ({ to: ADMIN_PATH + '/' + page, label })) },
    { to: ADMIN_PATH + '/policies', label: 'Insurance Policies', icon: Shield,
      children: INSURANCE_PAGES.map(([page, label]) => ({ to: ADMIN_PATH + '/' + page, label })) },
  ] },
  { label: 'Tools', items: [
    { to: '/client-reports', label: 'Client Reports', icon: FileText },
    { to: '/calculators', label: 'Calculators', icon: Calculator },
    { to: '/fund-analyzer', label: 'Fund Analyzer', icon: PieChart },
    { to: ADMIN_PATH + '/masters', label: 'Masters', icon: SlidersHorizontal },
  ] },
];

export default function Sidebar({ open, onNavigate, sidebarRef }) {
  const navigate = useNavigate();
  const location = useLocation();
  const activePath = location.pathname.replace(/\/$/, '');
  const [collapsed, setCollapsed] = useState({});

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  function navItem({ to, label, icon: Icon, related = [], children }) {
    const activeChild = children?.some((child) => child.to === activePath);
    // A parent that opens one of its own sub-pages is highlighted through that sub-page instead.
    const active = !activeChild && (activePath === to || activePath.startsWith(to + '/') || related.includes(activePath)
      || (to === dashboard.to && activePath === ADMIN_PATH));
    const expanded = !collapsed[to];
    const subnavId = 'sidebar-pages-' + label.toLowerCase().replace(/\W+/g, '-');
    const highlighted = active || (activeChild && !expanded);
    const link = <Link key={to} to={to} onClick={onNavigate}
      aria-current={active ? 'page' : undefined} className={'sidebar__link' + (highlighted ? ' sidebar__link--active' : '')}>
      <Icon size={17} aria-hidden="true" /> <span>{label}</span>
    </Link>;

    if (!children) return link;

    return <div key={to}>
      <div className="sidebar__link-row">
        {link}
        <button type="button" className="sidebar__toggle" aria-label={'Toggle ' + label}
          aria-expanded={expanded} aria-controls={subnavId}
          onClick={() => setCollapsed((state) => ({ ...state, [to]: expanded }))}>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      <ul className="sidebar__subnav" id={subnavId} hidden={!expanded}>
        {children.map((child) => (
          <li key={child.to}>
            <Link to={child.to} onClick={onNavigate} aria-current={expanded && activePath === child.to ? 'page' : undefined}
              className={'sidebar__link' + (activePath === child.to ? ' sidebar__link--active' : '')}>{child.label}</Link>
          </li>
        ))}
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
      </div>

      <nav className="sidebar__nav" aria-label="Workspace">
        {navItem(dashboard)}
        {NAV_GROUPS.map(({ label, items }) => (
          <div className="sidebar__group" key={label} role="group" aria-label={label}>
            <span className="sidebar__group-title" aria-hidden="true">{label}</span>
            {items.map(navItem)}
          </div>
        ))}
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
