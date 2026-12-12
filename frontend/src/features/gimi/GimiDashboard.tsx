import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { LiveGimiDashboard } from './LiveGimiDashboard';

export function GimiDashboard({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  return <LiveGimiDashboard apiRequest={apiRequest} />;
}
