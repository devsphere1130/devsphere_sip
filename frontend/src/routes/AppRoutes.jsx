import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import LoginPage from '../pages/Login/LoginPage.jsx';
import ClientReportsPage from '../pages/ClientReports/ClientReportsPage.jsx';
import CalculatorPage from '../pages/Calculator/CalculatorPage.jsx';
import FundAnalyzerPage from '../pages/FundAnalyzer/FundAnalyzerPage.jsx';
import ClientPlanPage from '../pages/ClientReports/ClientPlan/ClientPlanPage.jsx';
import AppLayout from '../components/layout/AppLayout.jsx';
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
      <Route path="/portal/*" element={<Suspense fallback={<p role="status">Loading portal…</p>}><PortalApp /></Suspense>} />
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/client-reports" element={<ClientReportsPage />} />
        <Route path="/calculators" element={<CalculatorPage />} />
        <Route path="/client-reports/:id" element={<ClientPlanPage />} />
        <Route path="/fund-analyzer" element={<FundAnalyzerPage />} />
        <Route path={ADMIN_PATH + '/*'} element={<Suspense fallback={<p role="status">Loading administration…</p>}>
          <PortalApp administration />
        </Suspense>} />
      </Route>
      <Route path="*" element={<Navigate to="/client-reports" replace />} />
    </Routes>
  );
}
