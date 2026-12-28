import { useCallback, useEffect, useState } from 'react';
import {
  getSystemStatus, listEvents, listReports, setErrorResolved, updateReport,
  type ErrorItem, type EventLevel, type ProblemReport, type ReportStatus, type RouteStat, type SystemEventItem, type SystemStatus,
} from '../../api/developerApi';
import type { ApiRequest } from '../../api/http';
import { counted } from '../../shared/formatters/count';
import { BarList, ColumnChart, ShareMeter } from '../../shared/charts';
import { StatTile } from '../../shared/StatTile';
import { handleTabKeyDown } from '../../shared/tabNavigation';
import { Badge, Button, EmptyState, FormField, Notice, PageHeader, Panel, TableRegion, type Tone } from '../../shared/ui';
import { REPORT_STATUS } from '../support/reportStatus';
import { DeveloperAccess } from './DeveloperAccess';
import './Developer.css';

const PERIODS = [{ hours: 24, label: '24 horas' }, { hours: 168, label: '7 días' }, { hours: 720, label: '30 días' }];
const TABS = [['status', 'Estado'], ['errors', 'Errores'], ['reports', 'Reportes'], ['events', 'Registro'], ['access', 'Accesos y entrega']] as const;
type Tab = typeof TABS[number][0];
const EVENT_LABELS: Record<string, string> = {
  started: 'El servidor arrancó', stopped: 'El servidor se detuvo', failed: 'Petición con error',
  slow: 'Petición lenta', rejected: 'Petición rechazada',
};
const LEVELS: Record<EventLevel, { label: string; tone: Tone }> = {
  info: { label: 'Aviso', tone: 'neutral' }, warning: { label: 'Atención', tone: 'warning' }, error: { label: 'Error', tone: 'error' },
};
const KINDS = { error: 'Falla', duda: 'Duda', idea: 'Idea' };

const number = (value: number) => new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 }).format(value);
const duration = (ms: number | null) => ms === null ? '—' : ms >= 1000 ? `${number(ms / 1000)} s` : `${number(ms)} ms`;
const moment = (value: string) => new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const interval = (minutes: number) => minutes < 60 ? `${minutes} min` : `${number(minutes / 60)} h`;
const route = (item: Pick<RouteStat, 'method' | 'route'>) => item.route === 'unmatched' ? 'Direcciones que no existen' : `${item.method} ${item.route}`;

interface TrafficPoint { key: string; label: string; requests: number; averageMs: number }

/** One column per hour for a day; one per local day for longer periods. Hours without traffic show as zero, not as missing. */
export function trafficPoints(hourly: SystemStatus['traffic']['hourly'], byDay: boolean, until?: string): TrafficPoint[] {
  const groups = new Map<string, { label: string; requests: number; totalMs: number }>();
  const recorded = new Map(hourly.map(row => [Date.parse(row.hour), row]));
  const times = [...recorded.keys()].sort((a, b) => a - b);
  const last = Math.max(times[times.length - 1] ?? 0, until ? Date.parse(until) : 0);
  for (let time = times[0] ?? Infinity; time <= last; time += 3_600_000) {
    const row = recorded.get(time) ?? { requests: 0, average_ms: 0 };
    const date = new Date(time);
    const key = byDay ? date.toLocaleDateString('sv-SE') : date.toISOString();
    const label = new Intl.DateTimeFormat('es-MX', byDay ? { day: 'numeric', month: 'short' } : { hour: 'numeric', hourCycle: 'h23' }).format(date);
    const group = groups.get(key) ?? { label: byDay ? label : `${label}:00`, requests: 0, totalMs: 0 };
    group.requests += row.requests;
    group.totalMs += row.average_ms * row.requests;
    groups.set(key, group);
  }
  return [...groups].map(([key, group]) => ({ key, label: group.label, requests: group.requests, averageMs: group.requests ? Math.round(group.totalMs / group.requests) : 0 }));
}

export function Developer({ request }: { request: ApiRequest }) {
  const [tab, setTab] = useState<Tab>('status');
  const [hours, setHours] = useState(24);
  const [status, setStatus] = useState<{ hours: number; data: SystemStatus } | null>(null);
  const [failed, setFailed] = useState('');

  const load = useCallback(() => getSystemStatus(request, hours)
    .then(data => { setStatus({ hours, data }); setFailed(''); })
    .catch((reason: Error) => setFailed(reason.message)), [request, hours]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const data = status?.data;
  const openErrors = data?.errors.filter(item => !item.resolved_at).length ?? 0;
  return <div className="developer-page">
    <PageHeader eyebrow="DESARROLLADOR" title="Monitor del sistema"
      description="Tiempo en línea, velocidad, errores, consumo y reportes de las personas que usan EvoGym."
      action={<Button variant="secondary" onClick={() => void load()}>Actualizar</Button>} />
    <div className="developer-toolbar">
      <div className="page-chips" role="tablist" aria-label="Secciones del monitor" onKeyDown={handleTabKeyDown}>
        {TABS.map(([id, label]) => {
          const count = id === 'errors' ? openErrors : id === 'reports' ? data?.reports_open ?? 0 : 0;
          return <button key={id} type="button" role="tab" id={`developer-tab-${id}`} aria-selected={tab === id}
            aria-controls="developer-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>{label}{count > 0 && ` (${count})`}</button>;
        })}
      </div>
      {(tab === 'status' || tab === 'errors') && <div className="page-chips" role="group" aria-label="Periodo">
        {PERIODS.map(item => <button key={item.hours} type="button" aria-pressed={hours === item.hours}
          onClick={() => setHours(item.hours)}>{item.label}</button>)}
      </div>}
    </div>
    {failed && <div role="alert"><Notice tone="error">{data ? `${failed} Se muestran los últimos datos recibidos.` : failed}</Notice></div>}
    <div id="developer-panel" role="tabpanel" aria-labelledby={`developer-tab-${tab}`} className="developer-panel">
      {tab === 'reports' ? <Reports request={request} onChanged={load} />
        : tab === 'events' ? <Events request={request} />
        : tab === 'access' ? <DeveloperAccess request={request} />
          : !data ? !failed && <Panel><p role="status">Cargando el estado del sistema…</p></Panel>
            : tab === 'errors' ? <Errors request={request} items={data.errors} onChanged={load} />
              : <Status data={data} byDay={status.hours > 48} />}
    </div>
  </div>;
}

function Status({ data, byDay }: { data: SystemStatus; byDay: boolean }) {
  const { uptime, traffic, resources, tables, ai, services } = data;
  const points = trafficPoints(traffic.hourly, byDay, data.generated_at);
  const openErrors = data.errors.filter(item => !item.resolved_at).length;
  const now = resources.now;
  const tokens = (row: SystemStatus['ai'][number]) => row.prompt_tokens + row.completion_tokens;
  const models = [...new Set(ai.map(row => row.model))].map(model => {
    const rows = ai.filter(row => row.model === model);
    return { model, tokens: rows.reduce((sum, row) => sum + tokens(row), 0), calls: rows.reduce((sum, row) => sum + row.calls, 0),
      failures: rows.reduce((sum, row) => sum + row.failures, 0) };
  }).sort((a, b) => b.tokens - a.tokens);
  return <>
    <div className="stat-grid">
      <StatTile label="Tiempo en línea" value={uptime.percent === null ? '—' : `${uptime.percent}%`}
        detail={uptime.minutes_down ? `${interval(uptime.minutes_down)} sin servicio` : 'Sin interrupciones'} />
      <StatTile label="Peticiones" value={number(traffic.requests)}
        detail={traffic.failed ? `${number(traffic.failed)} con error` : 'Ninguna con error'} />
      <StatTile label="Velocidad" value={duration(traffic.p95_ms)} detail={`95 de cada 100 tardan menos. Promedio: ${duration(traffic.average_ms)}`} />
      <StatTile label="Por atender" value={number(openErrors + data.reports_open)}
        detail={`${counted(openErrors, 'error', 'errores')} · ${counted(data.reports_open, 'reporte', 'reportes')}`} />
    </div>
    <div className="developer-grid">
      <Panel className="developer-span-8"><h2>Peticiones por {byDay ? 'día' : 'hora'}</h2>
        <ColumnChart tone="visits" ariaLabel="Peticiones recibidas" format={number}
          data={points.map(point => ({ key: point.key, label: point.label, value: point.requests }))} /></Panel>
      <Panel className="developer-span-4"><h2>Servidor ahora</h2>
        {now ? <>
          {now.load_percent !== null && <ShareMeter alertAt={85} label="Procesador" value={Math.min(now.load_percent, 100)} total={100} />}
          {now.memory_percent !== null && <ShareMeter alertAt={85} label="Memoria" value={now.memory_percent} total={100} />}
          {now.disk_percent !== null && <ShareMeter alertAt={85} label="Disco" value={now.disk_percent} total={100} />}
          <ul className="developer-facts">
            <li>Base de datos <strong>{now.database_mb === null ? '—' : `${number(now.database_mb)} MB`}</strong></li>
            <li>Conexiones abiertas <strong>{now.database_connections ?? '—'}</strong></li>
            <li>Respuesta de la base <strong>{duration(now.database_ping_ms)}</strong></li>
            <li>Memoria de la API <strong>{now.process_memory_mb === null ? '—' : `${number(now.process_memory_mb)} MB`}</strong></li>
          </ul></> : <p className="chart-empty">La primera medición aparece un minuto después de arrancar.</p>}</Panel>
      <Panel className="developer-span-8"><h2>Tiempo de respuesta promedio</h2>
        <ColumnChart tone="spend" ariaLabel="Tiempo de respuesta promedio" format={duration}
          data={points.map(point => ({ key: point.key, label: point.label, value: point.averageMs }))} /></Panel>
      <Panel className="developer-span-4"><h2>Interrupciones</h2>
        {uptime.started_at && <p className="developer-note">Funcionando desde: {moment(uptime.started_at)}</p>}
        {uptime.outages.length === 0 ? <p className="chart-empty">Sin interrupciones en este periodo.</p>
          : <ul className="developer-facts">{uptime.outages.map(item => <li key={item.from}><span>{moment(item.from)}</span><strong>{interval(item.minutes)}</strong></li>)}</ul>}</Panel>
      <Panel className="developer-span-8"><h2>Lo más lento</h2>
        {traffic.slowest.length === 0 ? <p className="chart-empty">Sin peticiones en este periodo.</p>
          : <TableRegion label="Peticiones más lentas"><table className="developer-table">
            <thead><tr><th scope="col">Petición</th><th scope="col">Veces</th><th scope="col">Promedio</th><th scope="col">95%</th><th scope="col">Máximo</th></tr></thead>
            <tbody>{traffic.slowest.map(item => <tr key={route(item)}><td className="developer-code">{route(item)}</td><td>{number(item.requests)}</td>
              <td>{duration(item.average_ms)}</td><td>{duration(item.p95_ms)}</td><td>{duration(item.max_ms)}</td></tr>)}</tbody>
          </table></TableRegion>}</Panel>
      <Panel className="developer-span-4"><h2>Servicios conectados</h2>
        <ul className="developer-facts">{services.map(item => <li key={item.name}>{item.name}
          <Badge tone={item.configured ? 'success' : 'neutral'}>{item.configured ? 'Configurado' : 'Sin configurar'}</Badge></li>)}</ul></Panel>
      <Panel className="developer-span-4"><h2>Lo más usado</h2>
        <BarList tone="visits" label="Peticiones más usadas" rows={traffic.busiest.map(item => ({ key: route(item),
          label: <span className="developer-code">{route(item)}</span>, value: item.requests, display: number(item.requests) }))} /></Panel>
      <Panel className="developer-span-4"><h2>Consumo de Gimi</h2>
        <BarList tone="spend" label="Consumo por modelo" empty="Gimi no ha usado inteligencia artificial en este periodo."
          rows={models.map(item => ({ key: item.model, label: <span className="developer-code">{item.model}</span>, value: item.tokens,
            display: `${number(item.tokens)} tokens`, detail: `${number(item.calls)} consultas · ${number(item.failures)} fallidas` }))} /></Panel>
      <Panel className="developer-span-4"><h2>Espacio en la base</h2>
        <BarList label="Tablas más grandes" empty="Disponible solo en el servidor." rows={tables.slice(0, 5).map(item => ({ key: item.name,
          label: <span className="developer-code">{item.name}</span>, value: item.size_mb, display: `${number(item.size_mb)} MB`,
          detail: `${number(item.rows)} filas` }))} /></Panel>
    </div>
    <p className="developer-updated">Se actualiza cada minuto. Última vez: {moment(data.generated_at)}</p>
  </>;
}

function Errors({ request, items, onChanged }: { request: ApiRequest; items: ErrorItem[]; onChanged: () => Promise<void> }) {
  const [saving, setSaving] = useState('');
  const [failed, setFailed] = useState('');
  if (items.length === 0) return <Panel><EmptyState title="Sin errores">No se registró ninguna falla en este periodo.</EmptyState></Panel>;
  async function toggle(item: ErrorItem) {
    setSaving(item.id);
    setFailed('');
    try { await setErrorResolved(request, item.id, !item.resolved_at); await onChanged(); }
    catch (reason) { setFailed((reason as Error).message); }
    finally { setSaving(''); }
  }
  return <>
    {failed && <div role="alert"><Notice tone="error">{failed}</Notice></div>}
    <ul className="developer-list" aria-label="Errores">{items.map(item => <li key={item.id} className="panel">
      <div className="developer-row">
        <div><Badge tone={item.resolved_at ? 'success' : 'error'}>{item.resolved_at ? 'Resuelto' : 'Abierto'}</Badge>
          <Badge>{item.source === 'server' ? 'Servidor' : 'Pantalla'}</Badge><h2>{item.kind}</h2></div>
        <Button variant="secondary" loading={saving === item.id} disabled={Boolean(saving)} onClick={() => void toggle(item)}>
          {item.resolved_at ? 'Volver a abrir' : 'Marcar resuelto'}</Button>
      </div>
      <p className="developer-code">{item.location}</p>
      <p className="developer-note">{number(item.occurrences)} {item.occurrences === 1 ? 'vez' : 'veces'} · Primera: {moment(item.first_seen_at)} · Última: {moment(item.last_seen_at)}
        {item.last_request_id && <> · Petición {item.last_request_id}</>}</p>
      {item.trace && <details><summary>Ver dónde ocurrió</summary><pre>{item.trace}</pre></details>}
    </li>)}</ul>
  </>;
}

function Reports({ request, onChanged }: { request: ApiRequest; onChanged: () => Promise<void> }) {
  const [items, setItems] = useState<ProblemReport[] | null>(null);
  const [failed, setFailed] = useState('');
  const load = useCallback(() => listReports(request).then(rows => { setItems(rows); setFailed(''); })
    .catch((reason: Error) => setFailed(reason.message)), [request]);
  useEffect(() => { void load(); }, [load]);
  if (failed) return <div role="alert"><Notice tone="error">{failed}</Notice><Button variant="secondary" onClick={() => void load()}>Intentar de nuevo</Button></div>;
  if (!items) return <Panel><p role="status">Cargando reportes…</p></Panel>;
  if (items.length === 0) return <Panel><EmptyState title="Sin reportes">Cuando alguien use “Reportar un problema”, aparecerá aquí.</EmptyState></Panel>;
  return <ul className="developer-list" aria-label="Reportes">{items.map(item =>
    <ReportRow key={item.id} item={item} request={request} onSaved={async () => { await Promise.all([load(), onChanged()]); }} />)}</ul>;
}

function ReportRow({ item, request, onSaved }: { item: ProblemReport; request: ApiRequest; onSaved: () => Promise<void> }) {
  const [status, setStatus] = useState<ReportStatus>(item.status);
  const [reply, setReply] = useState(item.reply ?? '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      await updateReport(request, item.id, { status, reply: reply.trim() || null });
      await onSaved();
      setMessage({ tone: 'success', text: 'Guardado. La persona ya puede ver tu respuesta.' });
    } catch (reason) { setMessage({ tone: 'error', text: (reason as Error).message }); }
    finally { setSaving(false); }
  }
  return <li className="panel">
    <div className="developer-row"><div><Badge tone={REPORT_STATUS[item.status].tone}>{REPORT_STATUS[item.status].label}</Badge>
      <Badge>{KINDS[item.kind]}</Badge><h2>{item.reporter}</h2></div><span className="developer-note">{moment(item.created_at)}</span></div>
    <p>{item.description}</p>
    <p className="developer-note">{item.reporter_role === 'admin' ? 'Administración' : 'Recepción'}{item.branch && ` · ${item.branch}`} · <span className="developer-code">{item.page}</span></p>
    <details><summary>Ver navegador</summary><p className="developer-code">{item.browser || 'Sin datos'}</p></details>
    <div className="developer-answer">
      <FormField id={`report-status-${item.id}`} label="Estado"><select value={status} onChange={event => setStatus(event.target.value as ReportStatus)}>
        {Object.entries(REPORT_STATUS).map(([value, meta]) => <option key={value} value={value}>{meta.label}</option>)}</select></FormField>
      <FormField id={`report-reply-${item.id}`} label="Respuesta para la persona"><input maxLength={1000} value={reply} onChange={event => setReply(event.target.value)} /></FormField>
      <Button loading={saving} onClick={() => void save()}>Guardar</Button>
    </div>
    {message && <div role={message.tone === 'error' ? 'alert' : 'status'}><Notice tone={message.tone}>{message.text}</Notice></div>}
  </li>;
}

function Events({ request }: { request: ApiRequest }) {
  const [level, setLevel] = useState<EventLevel | ''>('');
  const [result, setResult] = useState<{ items: SystemEventItem[]; next: number | null } | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let active = true;
    setResult(null);
    listEvents(request, level).then(page => { if (active) { setResult({ items: page.events, next: page.next_before }); setFailed(''); } })
      .catch((reason: Error) => { if (active) setFailed(reason.message); });
    return () => { active = false; };
  }, [request, level]);
  const more = () => void listEvents(request, level, result?.next ?? undefined)
    .then(page => setResult(current => ({ items: [...(current?.items ?? []), ...page.events], next: page.next_before })))
    .catch((reason: Error) => setFailed(reason.message));
  return <>
    <div className="page-chips" role="group" aria-label="Tipo de evento">
      {([['', 'Todo'], ['error', 'Errores'], ['warning', 'Atención'], ['info', 'Avisos']] as const).map(([value, label]) =>
        <button key={label} type="button" aria-pressed={level === value} onClick={() => setLevel(value)}>{label}</button>)}
    </div>
    {failed && <div role="alert"><Notice tone="error">{failed}</Notice></div>}
    <Panel>
      {!result ? !failed && <p role="status">Cargando registro…</p>
        : result.items.length === 0 ? <EmptyState title="Sin eventos">No hay nada registrado con este filtro.</EmptyState>
          : <TableRegion label="Registro del sistema"><table className="developer-table">
            <thead><tr><th scope="col">Qué pasó</th><th scope="col">Cuándo</th><th scope="col">Nivel</th><th scope="col">Código</th><th scope="col">Duración</th></tr></thead>
            <tbody>{result.items.map(item => <tr key={item.id}>
              <td>{EVENT_LABELS[item.kind] ?? item.kind}{item.route && <small className="developer-code"><br />{item.method} {item.route}</small>}</td>
              <td>{moment(item.occurred_at)}</td><td><Badge tone={LEVELS[item.level].tone}>{LEVELS[item.level].label}</Badge></td>
              <td>{item.status ?? '—'}</td><td>{duration(item.duration_ms)}</td></tr>)}</tbody>
          </table></TableRegion>}
      {result?.next && <Button variant="secondary" onClick={more}>Ver más</Button>}
    </Panel>
  </>;
}
