import type { ReactNode } from 'react';
import './charts.css';

export type ChartTone = 'money' | 'visits' | 'spend';
export interface ColumnDatum { key: string; label: string; value: number }

/** Magnitude over an ordered axis (days, hours). The whole column is the hover target; the table carries exact values. */
export function ColumnChart({ data, format, ariaLabel, tone = 'money', height = 168, highlightMax = false }: {
  data: ColumnDatum[]; format: (value: number) => string; ariaLabel: string; tone?: ChartTone; height?: number; highlightMax?: boolean;
}) {
  const max = Math.max(0, ...data.map(item => item.value));
  if (max <= 0) return <p className="chart-empty">Sin movimientos en este periodo.</p>;
  const step = Math.max(1, Math.ceil(data.length / 7));
  return <figure className="column-chart" data-tone={tone}>
    <div className="column-chart__plot" style={{ height }} aria-hidden="true">
      <span className="column-chart__max">{format(max)}</span>
      {data.map((item, index) => <div key={item.key} className="column-chart__slot"
        data-edge={index < data.length / 4 ? 'start' : index >= data.length * 3 / 4 ? 'end' : undefined}>
        <span className="column-chart__bar" data-max={highlightMax && item.value === max ? '' : undefined}
          style={{ height: `${Math.max(0, item.value) / max * 100}%` }} />
        <span className="chart-tooltip"><strong>{format(item.value)}</strong>{item.label}</span>
      </div>)}
    </div>
    <div className="column-chart__axis" aria-hidden="true">
      {data.map((item, index) => <span key={item.key}>{index % step === 0 ? item.label : ''}</span>)}
    </div>
    <div className="sr-only"><table>
      <caption>{ariaLabel}</caption>
      <tbody>{data.map(item => <tr key={item.key}><th scope="row">{item.label}</th><td>{format(item.value)}</td></tr>)}</tbody>
    </table></div>
  </figure>;
}

export interface BarListRow { key: string; label: ReactNode; value: number; display: string; detail?: ReactNode }

/** Compares a few named items; every value is printed, so it needs no legend or tooltip. */
export function BarList({ rows, label, tone = 'money', empty = 'Sin datos en este periodo.' }: {
  rows: BarListRow[]; label: string; tone?: ChartTone; empty?: string;
}) {
  if (!rows.length) return <p className="chart-empty">{empty}</p>;
  const max = Math.max(1, ...rows.map(row => row.value));
  return <ul className="bar-list" aria-label={label} data-tone={tone}>
    {rows.map(row => <li key={row.key}>
      <span className="bar-list__label">{row.label}</span><strong>{row.display}</strong>
      <span className="bar-list__track" aria-hidden="true"><span style={{ width: `${Math.max(0, row.value) / max * 100}%` }} /></span>
      {row.detail && <small>{row.detail}</small>}
    </li>)}
  </ul>;
}

export function ShareMeter({ value, total, label, alertAt }: { value: number; total: number; label: string; alertAt?: number }) {
  const percent = total > 0 ? Math.round(value / total * 100) : 0;
  const alert = alertAt !== undefined && percent >= alertAt;
  return <div className="share-meter" data-alert={alert || undefined}>
    <div className="share-meter__track" role="img" aria-label={`${label}: ${percent}%`}><span style={{ width: `${percent}%` }} /></div>
    <small>{label}: {percent}%{alert && ' · casi lleno'}</small>
  </div>;
}

/** Change against the previous window of the same length. Nothing to compare with reads as text, not as 0% or ∞. */
export function ChangeBadge({ current, previous }: { current: number; previous: number }) {
  if (previous <= 0) return <span className="change-badge">Sin datos anteriores para comparar</span>;
  const percent = Math.round((current - previous) / previous * 100);
  const trend = percent > 0 ? 'up' : percent < 0 ? 'down' : 'flat';
  return <span className="change-badge" data-trend={trend}>
    <span aria-hidden="true">{trend === 'up' ? '▲' : trend === 'down' ? '▼' : '='}</span>{' '}
    {trend === 'flat' ? 'Igual que el periodo anterior' : `${Math.abs(percent)}% ${trend === 'up' ? 'más' : 'menos'} que el periodo anterior`}
  </span>;
}

/** Gym hours, widened when something happened earlier or later, so a peak is never left out of its own chart. */
export function activeHours<T extends { hour: number }>(rows: T[], value: (row: T) => number): T[] {
  const active = rows.filter(row => value(row) > 0).map(row => row.hour);
  return rows.filter(row => row.hour >= Math.min(6, ...active) && row.hour <= Math.max(21, ...active));
}

export interface HeatCell { row: number; column: number; value: number }

/** Two ordered dimensions, one hue light to dark. */
export function Heatmap({ cells, rows, columns, ariaLabel, unit }: {
  cells: HeatCell[]; rows: string[]; columns: { id: number; label: string }[]; ariaLabel: string; unit: string;
}) {
  const values = new Map(cells.map(cell => [`${cell.row}:${cell.column}`, cell.value]));
  const max = Math.max(0, ...cells.map(cell => cell.value));
  if (max <= 0) return <p className="chart-empty">Sin movimientos en este periodo.</p>;
  return <div className="heatmap" role="region" aria-label={ariaLabel} tabIndex={0}>
    <table>
      <caption className="sr-only">{ariaLabel}</caption>
      <thead><tr><td />{columns.map(column => <th key={column.id} scope="col">{column.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={row}>
        <th scope="row">{row}</th>
        {columns.map(column => {
          const value = values.get(`${index}:${column.id}`) ?? 0;
          return <td key={column.id} data-level={value === 0 ? 0 : Math.ceil(value / max * 4)} title={`${row} ${column.label}: ${value} ${unit}`}>{value || ''}</td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}
