import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { LiveGimiDashboard } from './LiveGimiDashboard';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';

// Mock scrollIntoView for jsdom
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const mockOverview = {
  kpis: {
    total_conversations: 42,
    whatsapp_count: 42,
    web_count: 0,
    pending_alerts: 1,
    autonomous_rate: 85,
    knowledge_chunks_count: 3,
  },
  outcomes: {
    answered: 36,
    unverified: 4,
    ignored: 2,
  },
  intents: {
    member_pending_balance: 20,
    member_membership_status: 16,
  },
  outbox: {
    total: 5,
    statuses: {
      sent: 4,
      pending: 1,
    },
  },
  recent_messages: [
    {
      id: 'msg-1',
      provider_message_id: 'wam_001',
      message_type: 'text',
      outcome: 'answered',
      tool: 'member_pending_balance',
      received_at: '2026-11-04T12:00:00Z',
    },
  ],
};

const mockChunks = [
  {
    id: 'chunk-1',
    source_kind: 'rule',
    source_ref: 'regulations/reglamento-toalla',
    title: 'Reglamento de Toalla',
    content: 'Uso obligatorio de toalla en el gimnasio.',
    content_hash: 'abc123456789',
    embedding_model: 'fake-hash-bow-v1',
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-01T10:00:00Z',
  },
];

const mockNotifications = [
  {
    id: 'notif-1',
    idempotency_key: 'key-1',
    channel: 'whatsapp',
    kind: 'welcome',
    recipient: '+525512345678',
    body: 'Bienvenido!',
    status: 'pending',
    attempts: 0,
    max_attempts: 6,
    next_attempt_at: '2026-11-04T12:00:00Z',
    sent_at: null,
    provider_message_id: null,
    last_error: null,
    created_at: '2026-11-04T11:59:00Z',
  },
];

describe('LiveGimiDashboard', () => {
  function createMockApiRequest() {
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/owner/gimi/overview')) {
        return { ok: true, json: async () => mockOverview } as Response;
      }
      if (url.includes('/api/v1/owner/gimi/chat') && init?.method === 'POST') {
        return new Response('{}');
      }
      if (url.includes('/api/v1/owner/gimi/knowledge') && init?.method === 'POST') {
        return { ok: true, json: async () => ({ inserted: 1, re_embedded: 0, unchanged: 0 }) } as Response;
      }
      if (url.includes('/api/v1/owner/gimi/knowledge') && init?.method === 'DELETE') {
        return { ok: true, json: async () => ({ ok: true }) } as Response;
      }
      if (url.includes('/api/v1/owner/gimi/knowledge')) {
        return { ok: true, json: async () => mockChunks } as Response;
      }
      if (url.includes('/api/v1/owner/gimi/notifications/deliver') && init?.method === 'POST') {
        return { ok: true, json: async () => ({ attempted: 1 }) } as Response;
      }
      if (url.includes('/api/v1/owner/gimi/notifications')) {
        return { ok: true, json: async () => mockNotifications } as Response;
      }
      return { ok: false, status: 404 } as Response;
    }) as unknown as AuthenticatedRequest;
  }

  it('shows WhatsApp activity in plain words', async () => {
    render(<LiveGimiDashboard apiRequest={createMockApiRequest()} />);
    await userEvent.click(screen.getByRole('tab', { name: 'WhatsApp' }));
    const received = await screen.findByRole('article', { name: 'Mensajes recibidos' });
    expect(within(received).getByText('42')).toBeVisible();
    expect(within(screen.getByRole('article', { name: 'Respondidos' })).getByText('36')).toBeVisible();
    expect(screen.getByText('Respondido')).toBeVisible();
    expect(screen.getByText('Bienvenida')).toBeVisible();
    expect(document.body.textContent).not.toMatch(/wam_001|member_pending_balance|outbox|RAG|bóveda|embedding/i);
  });

  it('moves focus and selection together across the tablist with arrows, Home, and End', async () => {
    render(<LiveGimiDashboard apiRequest={createMockApiRequest()} />);

    const chat = await screen.findByRole('tab', { name: 'Preguntar' });
    const info = screen.getByRole('tab', { name: 'Lo que sabe del gimnasio' });
    const whatsapp = screen.getByRole('tab', { name: 'WhatsApp' });
    chat.focus();

    await userEvent.keyboard('{ArrowRight}');
    expect(info).toHaveFocus();
    expect(info).toHaveAttribute('aria-selected', 'true');
    expect(info).toHaveAttribute('tabindex', '0');
    expect(chat).toHaveAttribute('tabindex', '-1');
    const infoPanel = screen.getByRole('tabpanel', { name: 'Lo que sabe del gimnasio' });
    expect(infoPanel).toBeVisible();
    expect(info).toHaveAttribute('aria-controls', infoPanel.id);
    expect(chat).not.toHaveAttribute('aria-controls');

    await userEvent.keyboard('{End}');
    expect(whatsapp).toHaveFocus();
    expect(whatsapp).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Home}');
    expect(chat).toHaveFocus();
    expect(chat).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowLeft}');
    expect(whatsapp).toHaveFocus();
    expect(whatsapp).toHaveAttribute('aria-selected', 'true');
  });

  it('adds and removes what Gimi knows about the gym', async () => {
    const apiRequest = createMockApiRequest();
    render(<LiveGimiDashboard apiRequest={apiRequest} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Lo que sabe del gimnasio' }));
    expect(await screen.findByText('Reglamento de Toalla')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Agregar información' }));
    await userEvent.type(screen.getByLabelText('Título'), 'Horario de Día Festivo');
    await userEvent.type(screen.getByLabelText('Qué debe responder Gimi'), 'Abrimos de 8 a 14.');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/Gimi ya puede responder/)).toBeVisible();
    const created = vi.mocked(apiRequest).mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(created?.[1]?.body))).toMatchObject({ ref: 'horario-de-dia-festivo', title: 'Horario de Día Festivo' });

    await userEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Eliminar información' })).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/api/v1/owner/gimi/knowledge/chunk-1', expect.objectContaining({ method: 'DELETE' })));
  });

  it('sends the pending messages on request', async () => {
    const apiRequest = createMockApiRequest();
    render(<LiveGimiDashboard apiRequest={apiRequest} />);
    await userEvent.click(screen.getByRole('tab', { name: 'WhatsApp' }));
    expect(await screen.findByText('+525512345678')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Enviar pendientes' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/api/v1/owner/gimi/notifications/deliver', expect.objectContaining({ method: 'POST' })));
  });
});
