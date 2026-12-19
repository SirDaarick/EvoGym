import type { AttendancePeriod } from '@/domain/attendance';
import { useMemo } from 'react';
import { barY, defineChart } from '@tanstack/charts';
import { Chart } from '@tanstack/charts/react';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { tooltip } from '@tanstack/charts/tooltip';
import { HugeiconsIcon } from '@hugeicons/react';
import { Calendar01Icon } from '@hugeicons/core-free-icons';

import type { AttendanceAnalyticsSummary, DayOfWeekTrafficBin, HourlyTrafficBin } from '@/domain/attendance';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { LiveAttendance } from './LiveAttendance';
import { EmptyState, PageHeader, Panel } from '../../shared/ui';
import { StatTile } from '../../shared/StatTile';
import './AttendanceAnalytics.css';

const PERIOD_OPTIONS: { id: AttendancePeriod; label: string; ariaLabel: string }[] = [
  { id: 'today', label: 'Hoy', ariaLabel: 'Filtrar hoy' },
  { id: 'week', label: 'Últimos 7 días', ariaLabel: 'Filtrar últimos 7 días' },
  { id: 'month', label: 'Últimos 30 días', ariaLabel: 'Filtrar últimos 30 días' },
];

export function AttendanceAnalytics({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  return <LiveAttendance apiRequest={apiRequest} />;
}

export function AttendanceAnalyticsView({ analytics, period, setPeriod, rangeLabel }: {
  analytics: AttendanceAnalyticsSummary;
  period: AttendancePeriod;
  setPeriod: (period: AttendancePeriod) => void;
  rangeLabel?: string;
}) {
  // Chart 1: Hourly Traffic (06:00 - 22:00, 16 operating hours)
  // Highlights peak hour in brand orange (#FC6C06)
  const hourlyChart = useMemo(() => {
    if (!analytics.hourlyBins.length) return null;
    return defineChart({
      marks: [
        barY(analytics.hourlyBins, {
          x: 'hourLabel',
          y: 'visits',
          fill: (d: HourlyTrafficBin) => (d.isPeak ? '#FC6C06' : '#2455A4'),
          radius: 4,
        }),
      ],
      scales: {
        x: {
          scale: () => scaleBand().padding(0.22),
        },
        y: {
          scale: scaleLinear,
          nice: true,
          grid: true,
          axis: {
            label: 'Visitas',
            ticks: { format: (val: number) => `${Math.round(val)}` },
          },
        },
      },
      tooltip,
      keyboard: true,
    });
  }, [analytics.hourlyBins]);

  // Chart 2: Day of Week Traffic (Lunes a Domingo)
  // Highlights busiest day in brand orange (#FC6C06)
  const dayOfWeekChart = useMemo(() => {
    if (!analytics.dayOfWeekBins.length) return null;
    return defineChart({
      marks: [
        barY(analytics.dayOfWeekBins, {
          x: 'dayName',
          y: 'visits',
          fill: (d: DayOfWeekTrafficBin) => (d.isBusiest ? '#FC6C06' : '#2455A4'),
          radius: 4,
        }),
      ],
      scales: {
        x: {
          scale: () => scaleBand().padding(0.28),
        },
        y: {
          scale: scaleLinear,
          nice: true,
          grid: true,
          axis: {
            label: 'Visitas',
            ticks: { format: (val: number) => `${Math.round(val)}` },
          },
        },
      },
      tooltip,
      keyboard: true,
    });
  }, [analytics.dayOfWeekBins]);

  return (
    <div className="attendance-analytics-page">
      <PageHeader
        eyebrow="PROPIETARIO · AFLUENCIA"
        title="Afluencia del gimnasio"
        description="Entradas registradas por hora y día de la semana."
      />

      {/* Period Filter Bar */}
      <div className="att-period-bar clay-card">
        <div className="att-period-info">
          <HugeiconsIcon icon={Calendar01Icon} size={18} className="att-period-icon" aria-hidden="true" />
          <span className="att-period-label">Período de análisis:</span>
        </div>
        <div className="att-period-pills" role="group" aria-label="Seleccionar período de análisis">
          {PERIOD_OPTIONS.map(opt => (
            <button
              key={opt.id}
              type="button"
              className={`att-period-pill ${!rangeLabel && period === opt.id ? 'active' : ''}`}
              aria-pressed={!rangeLabel && period === opt.id}
              aria-label={opt.ariaLabel}
              onClick={() => setPeriod(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <section className="stat-grid" aria-label="Indicadores clave de afluencia">
        <StatTile label="Total de visitas" value={analytics.totalVisits}
          detail={rangeLabel ?? (period === 'today' ? 'Hoy' : period === 'week' ? 'Últimos 7 días' : 'Últimos 30 días')} />
        <StatTile label="Hora pico" value={analytics.peakHour.label}
          detail={analytics.peakHour.visits > 0 ? `${analytics.peakHour.visits} visitas registradas` : 'Sin visitas registradas'} />
        <StatTile label="Día más concurrido" value={analytics.busiestDay.dayName}
          detail={analytics.busiestDay.visits > 0
            ? `${analytics.busiestDay.visits} visitas · ${analytics.busiestDay.percent}% del período` : 'Sin visitas registradas'} />
      </section>

      {/* Charts Grid (Hourly Traffic & Day of Week Traffic) */}
      <div className="att-charts-grid">
        {/* Hourly Traffic Chart (06:00 to 22:00) */}
        <Panel className="att-chart-panel clay-card">
          <div className="att-panel-head">
            <div>
              <h2 className="att-panel-title">Afluencia por hora operativa (06:00 a 22:00)</h2>
              <p className="att-panel-desc">
                Entradas registradas en cada hora del período
              </p>
            </div>
            <div className="att-chart-legend" aria-hidden="true">
              <span className="legend-item">
                <span className="legend-swatch peak" /> Hora pico ({analytics.peakHour.label})
              </span>
              <span className="legend-item">
                <span className="legend-swatch normal" /> Otras horas
              </span>
            </div>
          </div>
          <div className="att-chart-container">
            {hourlyChart ? (
              <Chart
                definition={hourlyChart}
                height={250}
                ariaLabel="Gráfico de barras de afluencia por hora operativa"
              />
            ) : (
              <EmptyState title="Sin datos de afluencia">
                No hay información de accesos para graficar en este período.
              </EmptyState>
            )}
          </div>
        </Panel>

        {/* Day of Week Traffic Chart (Lunes a Domingo) */}
        <Panel className="att-chart-panel clay-card">
          <div className="att-panel-head">
            <div>
              <h2 className="att-panel-title">Distribución semanal por día</h2>
              <p className="att-panel-desc">
                Entradas registradas de lunes a domingo
              </p>
            </div>
            <div className="att-chart-legend" aria-hidden="true">
              <span className="legend-item">
                <span className="legend-swatch peak" /> Día más concurrido ({analytics.busiestDay.dayName})
              </span>
              <span className="legend-item">
                <span className="legend-swatch normal" /> Otros días
              </span>
            </div>
          </div>
          <div className="att-chart-container">
            {dayOfWeekChart ? (
              <Chart
                definition={dayOfWeekChart}
                height={250}
                ariaLabel="Gráfico de barras de afluencia por día de la semana"
              />
            ) : (
              <EmptyState title="Sin datos semanales">
                No hay información suficiente para comparar días de la semana.
              </EmptyState>
            )}
          </div>
        </Panel>
      </div>

    </div>
  );
}
