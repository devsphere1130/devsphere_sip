import { useEffect, useRef, useState } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar.jsx';
import Navbar from './Navbar.jsx';
import './AppLayout.css';

export default function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const sidebarRef = useRef(null);
  const menuButton = useRef(null);

  useEffect(() => {
    if (!menuOpen) return;
    const sidebar = sidebarRef.current;
    (sidebar.querySelector('[aria-current="page"]') || sidebar.querySelector('nav a'))?.focus();
    function handleEscape(event) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    }
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [menuOpen]);

  return (
    <div className="app-layout">
      <Sidebar sidebarRef={sidebarRef} open={menuOpen} onNavigate={() => setMenuOpen(false)} />
      {menuOpen && <button type="button" className="app-layout__backdrop" tabIndex={-1} aria-label="Close menu" onClick={() => {
        setMenuOpen(false);
        menuButton.current?.focus();
      }} />}
      <div className="app-layout__main">
        <Navbar menuButton={menuButton} menuOpen={menuOpen} onMenuClick={() => setMenuOpen(!menuOpen)} />
        <main className="app-layout__content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
