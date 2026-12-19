import type { AttendancePeriod } from '@/domain/attendance';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useBranchFilter } from '../../app/AdminBranchContext';
import { validPeriod, type ReportingPeriod } from '@/domain/reporting';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { getOwnerAttendance, type OwnerAttendance } from '../../api/ownerAttendanceApi';
import type { AttendanceAnalyticsSummary } from '@/domain/attendance';
import { addDays, businessDate, DEFAULT_BUSINESS_TIME_ZONE, formatDateKey } from '../../shared/formatters/date';
import { Notice, PageHeader, SkeletonBentoOverview, Spinner } from '../../shared/ui';
import { activeHours } from '../../shared/charts';
import { AttendanceAnalyticsView } from './AttendanceAnalytics';

const DAYS_BACK: Record<AttendancePeriod, number> = { today: 0, week: 6, month: 29 };

/** from/to in the branch business date (never UTC). */
export function attendanceRange(period: AttendancePeriod, timeZone: string, now = new Date()) {
  const to = businessDate(now, timeZone);
  return { from: addDays(to, -DAYS_BACK[period]), to };
}

export function toAttendanceSummary(data: OwnerAttendance): AttendanceAnalyticsSummary {
  return {
    totalVisits: data.totalCheckIns,
    peakHour: data.peakHour ?? { label: 'Sin datos', visits: 0 },
    busiestDay: data.busiestDay ?? { dayName: 'Sin datos', visits: 0, percent: 0 },
    hourlyBins: activeHours(data.hourlyBins, bin => bin.rawVisits).map(bin => ({
      hour: bin.hour, hourLabel: bin.hourLabel, timeRange: bin.timeRange, visits: bin.rawVisits, isPeak: bin.isPeak,
    })),
    dayOfWeekBins: data.dayOfWeekBins.map(bin => ({
      dayIndex: bin.dayIndex, dayName: bin.dayName, shortName: bin.shortName, visits: bin.rawVisits,
      percent: bin.percent, isBusiest: bin.isBusiest,
    })),
    previousVisits: data.previousCheckIns,
    uniqueMembers: data.uniqueMembers,
    daily: data.daily,
    heatmap: data.heatmap,
  };
}

export function LiveAttendance({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  const [params, setParams] = useSearchParams();
  const branchId = useBranchFilter() || undefined;
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const range = validPeriod({ from, to }) ? { from, to } : undefined;
  return <BranchAttendance key={branchId} apiRequest={apiRequest} branchId={branchId} range={range}
    clearRange={() => setParams(current => {
      const next = new URLSearchParams(current);
      next.delete('from');
      next.delete('to');
      return next;
    }, { replace: true })} />;
}

function BranchAttendance({ apiRequest, branchId, range, clearRange }: {
  apiRequest: AuthenticatedRequest;
  branchId?: string;
  range?: ReportingPeriod;
  clearRange: () => void;
}) {
  const [period, setPeriod] = useState<AttendancePeriod>('month');
  const [timeZone, setTimeZone] = useState(DEFAULT_BUSINESS_TIME_ZONE);
  const [data, setData] = useState<OwnerAttendance | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const from = range?.from;
  const to = range?.to;
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const dates = from && to ? { from, to } : attendanceRange(period, timeZone);
    void getOwnerAttendance(apiRequest, { ...dates, branchId }).then(result => {
      if (!active) return;
      if (branchId && result.period.branchId !== branchId) {
        throw new Error('No se pudieron cargar las visitas de esta sucursal.');
      }
      // The branch zone is only known from the response; refetch once if it differs from the assumed one.
      if (result.period.timezone && result.period.timezone !== timeZone) {
        setTimeZone(result.period.timezone);
        if (!from || !to) return;
      }
      setData(result);
      setLoading(false);
    }).catch(err => {
      if (!active) return;
      setError(err instanceof Error ? err.message : 'No se pudieron cargar las visitas.');
      setLoading(false);
    });
    return () => { active = false; };
  }, [apiRequest, branchId, from, to, period, timeZone]);

  if (!data) return <div className="attendance-analytics-page">
    <PageHeader eyebrow="VISITAS" title="Visitas del gimnasio"
      description="Qué días y a qué horas viene más gente." />
    {loading && <SkeletonBentoOverview label="Cargando visitas…" />}
    {error && <div role="alert"><Notice tone="error">{error}</Notice></div>}
  </div>;
  return <>
    {loading && <p role="status" className="muted"><Spinner size="sm" /> Actualizando visitas…</p>}
    {error && <div role="alert"><Notice tone="error">{error}</Notice></div>}
    <AttendanceAnalyticsView analytics={toAttendanceSummary(data)} period={period}
      rangeLabel={range ? `${formatDateKey(data.period.from)} – ${formatDateKey(data.period.to)}` : undefined}
      setPeriod={value => { if (range) clearRange(); setPeriod(value); }} />
  </>;
}
