import type { ReactNode } from 'react';
import { validPeriod, type ReportingPeriod } from '@/domain/reporting';
import { addDays, businessDate, DEFAULT_BUSINESS_TIME_ZONE } from '@/shared/formatters/date';
import { Field, Notice } from '../../shared/ui';
import './PeriodFields.css';

/** Quick ranges plus free dates, in one row above the results. `children` holds the page's own extra controls. */
export function PeriodFields({ period, onChange, timezone = DEFAULT_BUSINESS_TIME_ZONE, children }: {
  period: ReportingPeriod; onChange: (next: ReportingPeriod) => void; timezone?: string; children?: ReactNode;
}) {
  const today = businessDate(new Date(), timezone);
  const presets = [
    { label: 'Hoy', from: today },
    { label: '7 días', from: addDays(today, -6) },
    { label: '30 días', from: addDays(today, -29) },
    { label: 'Este mes', from: `${today.slice(0, 8)}01` },
  ];
  return <section className="period-bar clay-card" aria-label="Periodo">
    <div className="period-bar__presets" role="group" aria-label="Periodos rápidos">
      {presets.map(preset => <button key={preset.label} type="button" className="period-chip"
        aria-pressed={period.from === preset.from && period.to === today}
        onClick={() => onChange({ from: preset.from, to: today })}>{preset.label}</button>)}
    </div>
    <div className="period-bar__dates">
      <Field id="period-from" label="Desde" type="date" value={period.from} onChange={event => onChange({ ...period, from: event.target.value })} />
      <Field id="period-to" label="Hasta" type="date" value={period.to} onChange={event => onChange({ ...period, to: event.target.value })} />
    </div>
    {children && <div className="period-bar__extra">{children}</div>}
    {!validPeriod(period) && <div role="alert" className="period-bar__error"><Notice tone="error">Selecciona fechas válidas: «Desde» no puede ser después de «Hasta».</Notice></div>}
  </section>;
}
