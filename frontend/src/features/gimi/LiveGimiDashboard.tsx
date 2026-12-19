import React, { useState, useEffect, useCallback, useId } from 'react';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import {
  getGimiOverview,
  listKnowledgeChunks,
  createKnowledgeRule,
  deleteKnowledgeChunk,
  listNotificationsOutbox,
  deliverOutboxBatch,
  type GimiOverviewResponse,
  type KnowledgeChunk,
  type NotificationOutboxItem,
  type CreateRulePayload,
} from '../../api/ownerGimiApi';
import { Badge, Button, EmptyState, Notice, PageHeader, Panel, TableRegion } from '../../shared/ui';
import { ConfirmDialog } from '../../shared/components/ui/ConfirmDialog';
import { StatTile } from '../../shared/StatTile';
import { Dialog } from '../../shared/components/ui/Dialog';
import { handleTabKeyDown } from '../../shared/tabNavigation';
import { LiveGimiChatPane } from './LiveGimiChatPane';
import './GimiDashboard.css';

const CATEGORY_LABELS: Record<string, string> = {
  schedules_classes: 'Horarios y clases',
  regulations: 'Reglamento',
  tariffs_promos: 'Promociones',
  supplements_store: 'Tienda',
};
const OUTCOMES: Record<string, { label: string; tone: 'success' | 'warning' | 'neutral' }> = {
  answered: { label: 'Respondido', tone: 'success' },
  unverified: { label: 'Número sin registrar', tone: 'warning' },
  ignored: { label: 'Sin respuesta', tone: 'neutral' },
};
const DELIVERY: Record<string, { label: string; tone: 'success' | 'warning' | 'error' }> = {
  sent: { label: 'Enviado', tone: 'success' },
  pending: { label: 'Por enviar', tone: 'warning' },
  sending: { label: 'Enviando', tone: 'warning' },
  failed: { label: 'Se intentará de nuevo', tone: 'warning' },
  dead: { label: 'No se pudo enviar', tone: 'error' },
};
const NOTICE_KINDS: Record<string, string> = { welcome: 'Bienvenida', staff_human_handoff: 'Pide hablar con una persona', gimi_reply: 'Respuesta de Gimi' };
const when = (value: string | null) => value ? new Date(value).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const slug = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120);

export function LiveGimiDashboard({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  const tabsId = useId();
  const [activeTab, setActiveTab] = useState<'chat' | 'vault' | 'whatsapp'>('chat');
  const [overview, setOverview] = useState<GimiOverviewResponse | null>(null);
  const [chunks, setChunks] = useState<KnowledgeChunk[]>([]);
  const [notifications, setNotifications] = useState<NotificationOutboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionNotice, setActionNotice] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [deleting, setDeleting] = useState<KnowledgeChunk | null>(null);
  const [formCategory, setFormCategory] = useState<CreateRulePayload['category']>('regulations');
  const [formTitle, setFormTitle] = useState('');
  const [formContent, setFormContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Filter State
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [delivering, setDelivering] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ovData, chData, notifData] = await Promise.all([
        getGimiOverview(apiRequest),
        listKnowledgeChunks(apiRequest),
        listNotificationsOutbox(apiRequest),
      ]);
      setOverview(ovData);
      setChunks(chData);
      setNotifications(notifData);
    } catch {
      setError('No se pudo cargar la información de Gimi. Intenta de nuevo.');
    } finally {
      setLoading(false);
    }
  }, [apiRequest]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slug(formTitle) || !formContent.trim()) return;

    setSubmitting(true);
    try {
      await createKnowledgeRule(apiRequest, {
        ref: slug(formTitle), // the same title replaces its earlier text
        category: formCategory,
        title: formTitle.trim(),
        content: formContent.trim(),
      });
      setIsModalOpen(false);
      setFormTitle('');
      setFormContent('');
      setActionNotice({ message: 'Listo. Gimi ya puede responder con esta información.', tone: 'success' });
      await loadAll();
    } catch {
      setActionNotice({ message: 'No se pudo guardar. Intenta de nuevo.', tone: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteChunk = async (id: string) => {
    setDeleting(null);
    try {
      await deleteKnowledgeChunk(apiRequest, id);
      setActionNotice({ message: 'Información eliminada. Gimi ya no la usará.', tone: 'success' });
      await loadAll();
    } catch {
      setActionNotice({ message: 'No se pudo eliminar. Intenta de nuevo.', tone: 'error' });
    }
  };

  const handleDeliverOutbox = async () => {
    setDelivering(true);
    try {
      const result = await deliverOutboxBatch(apiRequest, 10);
      setActionNotice({
        message: result.attempted ? `Se procesaron ${result.attempted} mensajes.` : 'No hay mensajes por enviar o WhatsApp no está conectado.',
        tone: 'success',
      });
      await loadAll();
    } catch {
      setActionNotice({ message: 'No se pudieron enviar los mensajes. Intenta de nuevo.', tone: 'error' });
    } finally {
      setDelivering(false);
    }
  };

  const filteredChunks = chunks.filter(c => sourceFilter === 'all' || c.source_kind === sourceFilter);
  const tabs = [
    { id: 'chat', label: 'Preguntar' },
    { id: 'vault', label: 'Lo que sabe del gimnasio' },
    { id: 'whatsapp', label: 'WhatsApp' },
  ] as const;
  const panelProps = { id: `${tabsId}-panel-${activeTab}`, role: 'tabpanel', 'aria-labelledby': `${tabsId}-${activeTab}` };

  return (
    <div className="gimi-dashboard-root">
      <PageHeader eyebrow="ASISTENTE" title="Gimi"
        description="Tu asistente: responde sobre el negocio y contesta a los socios con la información que agregues aquí." />

      {error && <Notice tone="error">{error}</Notice>}
      {actionNotice && (
        <Notice tone={actionNotice.tone}>
          {actionNotice.message}
        </Notice>
      )}

      {/* Tabs */}
      <div className="page-chips" role="tablist" aria-label="Secciones de Gimi" onKeyDown={handleTabKeyDown}>
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${tabsId}-${tab.id}`}
            aria-selected={activeTab === tab.id}
            aria-controls={activeTab === tab.id ? `${tabsId}-panel-${tab.id}` : undefined}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'chat' ? (
        <div {...panelProps}>
          <LiveGimiChatPane apiRequest={apiRequest} />
        </div>
      ) : loading && !overview ? (
        <div {...panelProps} tabIndex={0}>
          <Panel>
            <div className="p-8 text-center text-muted">Cargando…</div>
          </Panel>
        </div>
      ) : (
        <div {...panelProps} tabIndex={activeTab === 'whatsapp' ? 0 : undefined}>
          {activeTab === 'whatsapp' && overview && (
            <div className="space-y-6">
              <div className="stat-grid">
                <StatTile label="Mensajes recibidos" value={overview.kpis.total_conversations} detail="De socios por WhatsApp" />
                <StatTile label="Respondidos" value={overview.outcomes.answered || 0} detail="Por Gimi, sin ayuda" />
                <StatTile label="Números sin registrar" value={overview.outcomes.unverified || 0} detail="No coinciden con ningún socio" />
                <StatTile label="Por enviar" value={overview.outbox.statuses.pending || 0} detail="Mensajes en espera" />
              </div>
              <Panel>
                <h2>Mensajes recibidos</h2>
                {overview.recent_messages.length === 0
                  ? <EmptyState title="Sin mensajes">Aquí verás los mensajes que lleguen por WhatsApp.</EmptyState>
                  : <TableRegion label="Mensajes recibidos"><table className="gimi-table">
                      <thead><tr><th>Fecha</th><th>Resultado</th></tr></thead>
                      <tbody>{overview.recent_messages.map(message => {
                        const outcome = OUTCOMES[message.outcome] ?? OUTCOMES.ignored;
                        return <tr key={message.id}><td>{when(message.received_at)}</td><td><Badge tone={outcome.tone}>{outcome.label}</Badge></td></tr>;
                      })}</tbody>
                    </table></TableRegion>}
              </Panel>
              <Panel>
                <div className="gimi-vault-head-row">
                  <h2>Mensajes a socios</h2>
                  <Button variant="secondary" onClick={handleDeliverOutbox} disabled={delivering}>{delivering ? 'Enviando…' : 'Enviar pendientes'}</Button>
                </div>
                {notifications.length === 0
                  ? <EmptyState title="Sin mensajes">Aquí verás las respuestas y los avisos que se envían a los socios.</EmptyState>
                  : <TableRegion label="Mensajes a socios"><table className="gimi-table">
                      <thead><tr><th>Teléfono</th><th>Motivo</th><th>Mensaje</th><th>Estado</th><th>Fecha</th></tr></thead>
                      <tbody>{notifications.map(item => {
                        const delivery = DELIVERY[item.status] ?? DELIVERY.pending;
                        return <tr key={item.id}><td>{item.recipient}</td><td>{NOTICE_KINDS[item.kind] ?? 'Aviso'}</td>
                          <td className="gimi-summary-cell">{item.body}</td><td><Badge tone={delivery.tone}>{delivery.label}</Badge></td><td>{when(item.created_at)}</td></tr>;
                      })}</tbody>
                    </table></TableRegion>}
              </Panel>
            </div>
          )}

          {activeTab === 'vault' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="page-chips" role="group" aria-label="Mostrar">
                  <button
                    type="button"
                    aria-pressed={sourceFilter === 'all'}
                    onClick={() => setSourceFilter('all')}
                  >
                    Todos ({chunks.length})
                  </button>
                  <button
                    type="button"
                    aria-pressed={sourceFilter === 'rule'}
                    onClick={() => setSourceFilter('rule')}
                  >
                    Agregados por ti ({chunks.filter(c => c.source_kind === 'rule').length})
                  </button>
                  <button
                    type="button"
                    aria-pressed={sourceFilter === 'plan'}
                    onClick={() => setSourceFilter('plan')}
                  >
                    Planes ({chunks.filter(c => c.source_kind === 'plan').length})
                  </button>
                </div>
                <Button variant="primary" onClick={() => setIsModalOpen(true)}>
                  Agregar información
                </Button>
              </div>

              {filteredChunks.length === 0 ? (
                <Panel>
                  <EmptyState title="Sin información">
                    Agrega horarios, reglas o promociones para que Gimi pueda responderlas.
                  </EmptyState>
                </Panel>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {filteredChunks.map(chunk => (
                    <Panel key={chunk.id} className="relative flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                            {chunk.source_kind === 'plan' ? 'Plan a la venta' : (CATEGORY_LABELS[chunk.source_ref.split('/')[0]] || 'Información')}
                          </span>
                        </div>
                        <h3 className="text-lg font-bold mb-2">{chunk.title}</h3>
                        <p className="text-sm text-muted whitespace-pre-line line-clamp-4">{chunk.content}</p>
                      </div>
                      <div className="mt-4 pt-3 border-t flex items-center justify-between">
                        {chunk.source_kind === 'rule' && (
                          <button
                            type="button"
                            className="text-xs text-danger hover:underline"
                            onClick={() => setDeleting(chunk)}
                          >
                            Eliminar
                          </button>
                        )}
                      </div>
                    </Panel>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>
      )}

      {/* Add Document Modal */}
      <Dialog
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Agregar información"
      >
        <form onSubmit={handleAddRule} className="space-y-4">
          <div className="field">
            <label htmlFor="rule-category">Tema</label>
            <select
              id="rule-category"
              value={formCategory}
              onChange={e => setFormCategory(e.target.value as CreateRulePayload['category'])}
              className="gimi-select w-full"
            >
              {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="rule-title">Título</label>
            <input
              id="rule-title"
              type="text"
              required
              placeholder="Ej. Horario de domingo" maxLength={200}
              value={formTitle}
              onChange={e => setFormTitle(e.target.value)}
              className="gimi-date-input w-full"
            />
          </div>
          <div className="field">
            <label htmlFor="rule-content">Qué debe responder Gimi</label>
            <textarea
              id="rule-content"
              required
              rows={5}
              placeholder="Ej. Los domingos abrimos de 8:00 a 14:00." maxLength={10000}
              value={formContent}
              onChange={e => setFormContent(e.target.value)}
              className="gimi-textarea w-full"
            />
          </div>
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="secondary" type="button" onClick={() => setIsModalOpen(false)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={submitting}>
              {submitting ? 'Guardando…' : 'Guardar'}
            </Button>
          </div>
        </form>
      </Dialog>
      {deleting && <ConfirmDialog open title="Eliminar información" message={`Gimi dejará de usar «${deleting.title}».`} confirmLabel="Eliminar"
        onConfirm={() => void handleDeleteChunk(deleting.id)} onCancel={() => setDeleting(null)} />}
    </div>
  );
}
