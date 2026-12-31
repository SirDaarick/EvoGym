import { Navigate, useLocation } from 'react-router';
import { StaffProfileSelection } from '../features/staff/StaffProfileSelection';
import { AdminTotpGate } from '../features/auth/AdminTotpGate';
import { useProductAccess } from '../features/auth/ProductAccessProvider';
import { ApiProductApp } from './ApiProductApp';

export function ProductRoutes() {
  const location = useLocation();
  const access = useProductAccess();
  const principal = access.principal;
  const isAuthRoute = location.pathname === '/' || location.pathname === '/login' || location.pathname === '/profiles';

  if (isAuthRoute) {
    if (principal) {
      return <Navigate to={principal.kind === 'admin' ? '/owner/overview' : '/reception/home'} replace />;
    }
    return <StaffProfileSelection />;
  }

  if (!principal) return <Navigate to="/" replace />;
  if (principal.kind === 'admin') return <AdminTotpGate key={principal.identity.id}><ApiProductApp /></AdminTotpGate>;
  return <ApiProductApp />;
}
