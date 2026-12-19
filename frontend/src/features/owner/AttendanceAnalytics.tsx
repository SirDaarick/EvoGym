import type { AttendanceAnalyticsSummary, AttendancePeriod } from '@/domain/attendance';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { LiveAttendance } from './LiveAttendance';
import { PageHeader, Panel } from '../../shared/ui';
import { StatTile } from '../../shared/StatTile';
import { BarList, ChangeBadge, ColumnChart, Heatmap } from '../../shared/charts';
import './PeriodFields.css';
import './AttendanceAnalytics.css';

const PERIOD_OPTIONS: { id: AttendancePeriod; label: string; ariaLabel: string }[] = [
  { id: 'today', label: 'Hoy', ariaLabel: 'Filtrar hoy' },
  { id: 'week', label: '7 días', ariaLabel: 'Filtrar últimos 7 días' },
  { id: 'month', label: '30 días', ariaLabel: 'Filtrar últimos 30 días' },
];
const PERIOD_DETAIL: Record<AttendancePeriod, string> = { today: 'Hoy', week: 'Últimos 7 días', month: 'Últimos 30 días' };
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const visits = (value: number) => `${value.toLocaleString('es-MX')} ${value === 1 ? 'visita' : 'visitas'}`;

export function AttendanceAnalytics({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  return <LiveAttendance apiRequest={apiRequest} />;
}

export function AttendanceAnalyticsView({ analytics, period, setPeriod, rangeLabel }: {
  analytics: AttendanceAnalyticsSummary;
  period: AttendancePeriod;
  setPeriod: (period: AttendancePeriod) => void;
  rangeLabel?: string;
}) {
  const detail = rangeLabel ?? PERIOD_DETAIL[period];
  return (
    <div className="attendance-analytics-page">
      <PageHeader eyebrow="VISITAS" title="Visitas del gimnasio" description="Qué días y a qué horas viene más gente." />

      <div className="period-bar clay-card">
        <div className="period-bar__presets" role="group" aria-label="Elegir periodo">
          {PERIOD_OPTIONS.map(opt => <button key={opt.id} type="button" className="period-chip"
            aria-pressed={!rangeLabel && period === opt.id} aria-label={opt.ariaLabel} onClick={() => setPeriod(opt.id)}>{opt.label}</button>)}
        </div>
        <span className="muted">{detail}</span>
      </div>

      <section className="stat-grid" aria-label="Datos principales de visitas">
        <StatTile label="Total de visitas" value={analytics.totalVisits.toLocaleString('es-MX')}
          detail={analytics.previousVisits === null ? 'En el periodo elegido' : <ChangeBadge current={analytics.totalVisits} previous={analytics.previousVisits} />} />
        {analytics.uniqueMembers !== null && <StatTile label="Socios diferentes" value={analytics.uniqueMembers.toLocaleString('es-MX')}
          detail={analytics.uniqueMembers > 0 ? `${(analytics.totalVisits / analytics.uniqueMembers).toFixed(1)} visitas por socio` : 'Sin visitas registradas'} />}
        <StatTile label="Hora pico" value={analytics.peakHour.label}
          detail={analytics.peakHour.visits > 0 ? visits(analytics.peakHour.visits) : 'Sin visitas registradas'} />
        <StatTile label="Día con más gente" value={analytics.busiestDay.dayName}
          detail={analytics.busiestDay.visits > 0 ? `${visits(analytics.busiestDay.visits)} · ${analytics.busiestDay.percent}% del total` : 'Sin visitas registradas'} />
      </section>

      {analytics.daily.length > 1 && <Panel>
        <h2>Visitas por día</h2>
        <ColumnChart tone="visits" ariaLabel="Visitas por día" height={190} format={visits}
          data={analytics.daily.map(day => ({ key: day.date, label: day.date.slice(5).split('-').reverse().join('/'), value: day.visits }))} />
      </Panel>}

      <Panel>
        <h2>Cuándo se llena</h2>
        <p className="muted">Entre más fuerte el color, más gente entró a esa hora.</p>
        <Heatmap ariaLabel="Visitas por día de la semana y hora" unit="visitas" rows={DAYS}
          columns={analytics.hourlyBins.map(bin => ({ id: bin.hour, label: `${bin.hour}:00` }))}
          cells={analytics.heatmap.map(cell => ({ row: cell.dayIndex, column: cell.hour, value: cell.visits }))} />
      </Panel>

      <div className="att-charts-grid">
        <Panel>
          <h2>Visitas por hora</h2>
          <ColumnChart tone="visits" highlightMax ariaLabel="Gráfica de visitas por hora" height={220} format={visits}
            data={analytics.hourlyBins.map(bin => ({ key: bin.hourLabel, label: bin.hourLabel, value: bin.visits }))} />
        </Panel>
        <Panel>
          <h2>Visitas por día de la semana</h2>
          <BarList tone="visits" label="Gráfica de visitas por día de la semana" rows={analytics.dayOfWeekBins.map(bin => ({
            key: bin.dayName, label: bin.dayName, value: bin.visits, display: `${bin.visits.toLocaleString('es-MX')} · ${bin.percent}%` }))} />
        </Panel>
      </div>
    </div>
  );
}
