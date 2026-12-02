import { Menu } from 'lucide-react';
import logo from '../../assets/images/logo-small.png';
import './Navbar.css';

// Top bar shown on small screens only; on desktop the sidebar handles navigation.
export default function Navbar({ onMenuClick, menuButton, menuOpen }) {
  return (
    <header className="navbar">
      <button ref={menuButton} type="button" className="navbar__menu" onClick={onMenuClick}
        aria-label={menuOpen ? 'Close navigation' : 'Open menu'} aria-expanded={menuOpen} aria-controls="workspace-sidebar">
        <Menu size={22} />
      </button>
      <img src={logo} alt="MNS" className="navbar__logo" />
      <strong>MNS Financial Services</strong>
    </header>
  );
}
