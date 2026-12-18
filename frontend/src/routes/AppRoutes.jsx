import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import LoginPage from '../pages/Login/LoginPage.jsx';
import AppLayout from '../components/layout/AppLayout.jsx';
import PageLoader from '../components/common/PageLoader.jsx';
import ProtectedRoute from './ProtectedRoute.jsx';
import { ADMIN_PATH } from '../pages/Portal/data.js';

const PortalApp = lazy(() => import('../pages/Portal/PortalApp.jsx'));

function LegacyAdministrationRoute() {
  const { '*': page } = useParams();
  return <Navigate to={page ? ADMIN_PATH + '/' + page : ADMIN_PATH} replace />;
}

export default function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/portal/admin/*" element={<LegacyAdministrationRoute />} />
      <Route path="/portal/*" element={<Suspense fallback={<PageLoader label="Opening your workspace…" />}><PortalApp /></Suspense>} />
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route path={ADMIN_PATH + '/*'} element={<Suspense fallback={<PageLoader label="Opening your workspace…" />}>
          <PortalApp administration />
        </Suspense>} />
      </Route>
      <Route path="*" element={<Navigate to={ADMIN_PATH} replace />} />
    </Routes>
  );
}
