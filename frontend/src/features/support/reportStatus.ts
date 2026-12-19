import type { ReportStatus } from '../../api/developerApi';
import type { Tone } from '../../shared/ui';

export const REPORT_STATUS: Record<ReportStatus, { label: string; tone: Tone }> = {
  new: { label: 'Recibido', tone: 'warning' },
  in_progress: { label: 'En revisión', tone: 'neutral' },
  resolved: { label: 'Resuelto', tone: 'success' },
};
