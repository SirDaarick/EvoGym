import { useEffect, useState, type FormEvent } from 'react';
import { listOwnReports, sendReport, type OwnReport, type ReportKind } from '../../api/developerApi';
import type { ApiRequest } from '../../api/http';
import { Badge, Button, FormField, Modal, Notice } from '../../shared/ui';
import { REPORT_STATUS } from './reportStatus';
import './ReportProblem.css';

const KINDS: { value: ReportKind; label: string }[] = [
  { value: 'error', label: 'Algo no funciona' },
  { value: 'duda', label: 'Tengo una duda' },
  { value: 'idea', label: 'Tengo una idea' },
];

export function ReportProblem({ request, page, onClose }: { request: ApiRequest; page: string; onClose: () => void }) {
  const [kind, setKind] = useState<ReportKind>('error');
  const [description, setDescription] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [reports, setReports] = useState<OwnReport[]>([]);

  useEffect(() => {
    let active = true;
    // The history is a courtesy: without it the form still works.
    listOwnReports(request).then(rows => { if (active) setReports(rows); }).catch(() => {});
    return () => { active = false; };
  }, [request, sent]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (description.trim().length < 5) { setError('Cuéntanos un poco más: escribe al menos 5 letras.'); return; }
    setSending(true);
    setError('');
    try {
      await sendReport(request, { kind, page, description: description.trim() });
      setSent(true);
      setDescription('');
    } catch (reason) {
      setError((reason as Error).message);
    } finally { setSending(false); }
  }

  return <Modal isOpen onClose={onClose} title="Reportar un problema" maxWidth="520px" isSubmitting={sending}
    actions={sent
      ? <><Button variant="secondary" onClick={() => setSent(false)}>Enviar otro</Button><Button onClick={onClose}>Listo</Button></>
      : <><Button variant="secondary" disabled={sending} onClick={onClose}>Cancelar</Button>
        <Button type="submit" form="report-problem-form" loading={sending}>Enviar reporte</Button></>}>
    {sent ? <div role="status"><Notice tone="success">Gracias, recibimos tu reporte. Aquí mismo verás la respuesta.</Notice></div>
      : <form id="report-problem-form" className="report-form" onSubmit={submit} noValidate>
        <FormField id="report-kind" label="¿Qué pasa?">
          <select value={kind} onChange={event => setKind(event.target.value as ReportKind)}>
            {KINDS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </FormField>
        <FormField id="report-description" label="Cuéntanos qué hacías y qué pasó" error={error}>
          <textarea rows={5} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)}
            placeholder="Ejemplo: quise cobrar una membresía y el botón no respondió." />
        </FormField>
        <p className="report-form__hint">También enviamos en qué pantalla estás. No escribas contraseñas ni datos de tarjetas.</p>
      </form>}
    {reports.length > 0 && <section className="own-reports" aria-labelledby="own-reports-title">
      <h3 id="own-reports-title">Tus últimos reportes</h3>
      <ul>{reports.map(report => <li key={report.id}>
        <Badge tone={REPORT_STATUS[report.status].tone}>{REPORT_STATUS[report.status].label}</Badge>
        <p>{report.description}</p>
        {report.reply && <p><strong>Respuesta:</strong> {report.reply}</p>}
      </li>)}</ul>
    </section>}
  </Modal>;
}
