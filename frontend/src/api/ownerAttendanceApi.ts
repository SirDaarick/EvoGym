import type { AuthenticatedRequest } from './membershipCheckoutApi';

export interface OwnerAttendanceHour { hour: number; label: string; visits: number }
export interface OwnerAttendanceHourBin {
  hour: number; hourLabel: string; timeRange: string; rawVisits: number; isPeak: boolean;
}
export interface OwnerAttendanceDayBin {
  dayIndex: number; dayName: string; shortName: string; rawVisits: number; percent: number; isBusiest: boolean;
}
export interface OwnerAttendance {
  period: { from: string; to: string; branchId: string; timezone: string };
  totalCheckIns: number;
  memberCheckIns: number;
  classSampleCheckIns: number;
  peakHour: OwnerAttendanceHour | null;
  busiestDay: { dayIndex: number; dayName: string; visits: number; percent: number } | null;
  hourlyBins: OwnerAttendanceHourBin[];
  dayOfWeekBins: OwnerAttendanceDayBin[];
  previousCheckIns: number | null;
  uniqueMembers: number | null;
  daily: { date: string; visits: number }[];
  heatmap: { dayIndex: number; hour: number; visits: number }[];
}

interface Raw {
  period: { from: string; to: string; branch_id: string; timezone: string };
  total_check_ins: number;
  member_check_ins: number;
  class_sample_check_ins: number;
  peak_hour: OwnerAttendanceHour | null;
  busiest_day: { day_index: number; day_name: string; visits: number; percent: number } | null;
  hourly_bins: { hour: number; hour_label: string; time_range: string; raw_visits: number; is_peak: boolean }[];
  day_of_week_bins: { day_index: number; day_name: string; short_name: string; raw_visits: number; percent: number; is_busiest: boolean }[];
  previous_check_ins?: number;
  unique_members?: number;
  daily?: { date: string; visits: number }[];
  heatmap?: { day_index: number; hour: number; visits: number }[];
}

export async function getOwnerAttendance(request: AuthenticatedRequest, period?: { from: string; to: string; branchId?: string }): Promise<OwnerAttendance> {
  const params = new URLSearchParams();
  if (period) {
    params.set('from', period.from);
    params.set('to', period.to);
    if (period.branchId) params.set('branch_id', period.branchId);
  }
  const query = params.toString();
  const response = await request(`/api/v1/owner/attendance${query ? `?${query}` : ''}`);
  if (response.status === 403) throw new Error('No tienes permiso para ver las visitas de esta sucursal.');
  if (response.status === 422) throw new Error('El periodo seleccionado no es válido.');
  if (!response.ok) throw new Error('No se pudieron cargar las visitas.');
  const raw = await response.json() as Raw;
  return {
    period: { from: raw.period.from, to: raw.period.to, branchId: raw.period.branch_id, timezone: raw.period.timezone },
    totalCheckIns: raw.total_check_ins,
    memberCheckIns: raw.member_check_ins,
    classSampleCheckIns: raw.class_sample_check_ins,
    peakHour: raw.peak_hour,
    busiestDay: raw.busiest_day && { dayIndex: raw.busiest_day.day_index, dayName: raw.busiest_day.day_name,
      visits: raw.busiest_day.visits, percent: raw.busiest_day.percent },
    hourlyBins: raw.hourly_bins.map(bin => ({ hour: bin.hour, hourLabel: bin.hour_label, timeRange: bin.time_range,
      rawVisits: bin.raw_visits, isPeak: bin.is_peak })),
    dayOfWeekBins: raw.day_of_week_bins.map(bin => ({ dayIndex: bin.day_index, dayName: bin.day_name, shortName: bin.short_name,
      rawVisits: bin.raw_visits, percent: bin.percent, isBusiest: bin.is_busiest })),
    previousCheckIns: raw.previous_check_ins ?? null,
    uniqueMembers: raw.unique_members ?? null,
    daily: raw.daily ?? [],
    heatmap: (raw.heatmap ?? []).map(cell => ({ dayIndex: cell.day_index, hour: cell.hour, visits: cell.visits })),
  };
}
