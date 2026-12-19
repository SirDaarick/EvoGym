import { memberStatus } from '@/domain/membership';
import type { Member } from '../../domain/models';
import type { Tone } from '../../shared/ui';

export function getMemberStatusInfo(member: Member, referenceDate?: string) {
  const st = memberStatus(member, referenceDate);
  let badgeLabel = 'Sin confirmar';
  let tone: Tone = 'neutral';
  if (st.status === 'active') {
    if (st.provisional) {
      badgeLabel = 'Vence hoy';
      tone = 'warning';
    } else {
      badgeLabel = 'Activa';
      tone = 'success';
    }
  } else if (st.status === 'expired' || st.status === 'inactive') {
    badgeLabel = 'Vencida';
    tone = 'error';
  } else {
    badgeLabel = 'Sin confirmar';
    tone = 'neutral';
  }
  return { badgeLabel, tone, status: st.status, provisional: st.provisional };
}

export function rentalStatus(expiresAt: string | null | undefined, now: string): 'none' | 'active' | 'overdue' | 'eviction-status' {
  if (!expiresAt) return 'none';
  // A plain calendar day stays valid until it ends in the gym's zone.
  const expiry = Date.parse(expiresAt.length === 10 ? `${expiresAt}T23:59:59-06:00` : expiresAt), current = Date.parse(now);
  if (!Number.isFinite(expiry) || !Number.isFinite(current)) return 'none';
  if (current <= expiry) return 'active';
  return (current - expiry) / 86400000 > 14 ? 'eviction-status' : 'overdue';
}

