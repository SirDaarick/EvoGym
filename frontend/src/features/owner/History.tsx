import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { LiveHistory } from './LiveHistory';

export function History({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  return <LiveHistory apiRequest={apiRequest} />;
}
