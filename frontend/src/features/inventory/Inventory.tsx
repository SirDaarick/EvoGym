import type { Role } from '../../domain/models';
import { InventoryAnalytics } from '../owner/InventoryAnalytics';
import type { AuthenticatedRequest } from '../../api/inventoryApi';
import { LiveReceptionInventory } from './LiveReceptionInventory';
import './Inventory.css';

export function Inventory({ role, apiRequest, staffId }: { role: Role; apiRequest?: AuthenticatedRequest; staffId?: string }) {
  if (role === 'OWNER') {
    return <InventoryAnalytics apiRequest={apiRequest} />;
  }

  return apiRequest ? <LiveReceptionInventory apiRequest={apiRequest} staffId={staffId} /> : null;
}
