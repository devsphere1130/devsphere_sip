import { useEffect, useRef, useState } from 'react';
import { PanelLeftOpen } from 'lucide-react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar.jsx';
import Navbar from './Navbar.jsx';
import './AppLayout.css';

export default function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const sidebarRef = useRef(null);
  const menuButton = useRef(null);
  const reopenButton = useRef(null);

  useEffect(() => {
    if (!menuOpen) return;
    const sidebar = sidebarRef.current;
    (sidebar.querySelector('[aria-current="page"]') || sidebar.querySelector('nav a'))?.focus();
    function handleEscape(event) {
      if (event.key === 'Escape' && window.matchMedia('(max-width: 900px)').matches) {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    }
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [menuOpen]);

  function closeMobileMenu() {
    setMenuOpen(false);
    menuButton.current?.focus();
  }

  function closeSidebar() {
    if (window.matchMedia('(max-width: 900px)').matches) {
      closeMobileMenu();
      return;
    }
    setSidebarOpen(false);
    requestAnimationFrame(() => reopenButton.current?.focus());
  }

  function reopenSidebar() {
    setSidebarOpen(true);
    requestAnimationFrame(() => sidebarRef.current?.querySelector('.sidebar__close')?.focus());
  }

  return (
    <div className={'app-layout' + (sidebarOpen ? '' : ' app-layout--sidebar-closed')}>
      <Sidebar sidebarRef={sidebarRef} open={menuOpen} onClose={closeSidebar} onNavigate={() => setMenuOpen(false)} />
      {menuOpen && <button type="button" className="app-layout__backdrop" tabIndex={-1} aria-label="Close menu" onClick={closeMobileMenu} />}
      <div className="app-layout__main">
        <Navbar menuButton={menuButton} menuOpen={menuOpen} onMenuClick={() => setMenuOpen(!menuOpen)} />
        {!sidebarOpen && <div className="app-layout__sidebar-bar">
          <button ref={reopenButton} type="button" className="app-layout__open-sidebar" onClick={reopenSidebar}
            aria-expanded={false} aria-controls="workspace-sidebar">
            <PanelLeftOpen size={18} aria-hidden="true" /> Open sidebar
          </button>
        </div>}
        <main className="app-layout__content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
