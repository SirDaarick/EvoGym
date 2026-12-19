import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { chatWithGimi, type GimiChatResponsePayload } from '../../api/ownerGimiApi';
import type { Role } from '../../domain/models';
import { Button } from '../../shared/ui';

export interface GimiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  details?: { label: string; value: string }[];
  /** Only the last message can be pending; answering or cancelling resolves it. */
  state?: 'pending' | 'saved' | 'cancelled';
}

export const GIMI_SUGGESTIONS: Record<Role, string[]> = {
  OWNER: ['¿Cuánto vendimos hoy?', '¿Qué necesita mi atención?', '¿Quién debe dinero?', '¿Qué está por agotarse?'],
  RECEPTION: ['¿Quién vence esta semana?', '¿Cuánto cuesta la mensualidad?', '¿Hay casilleros libres?', '¿Cómo registro un gasto?'],
};

const now = () => new Intl.DateTimeFormat('es-MX', { timeStyle: 'short' }).format(new Date());

const welcome = (role: Role): GimiMessage => ({
  id: 'welcome', role: 'assistant', timestamp: now(),
  content: role === 'OWNER'
    ? 'Hola, soy **Gimi**. Pregúntame por ventas, visitas, socios o inventario. También puedo registrar gastos y mercancía: siempre te enseño los datos antes de guardar.'
    : 'Hola, soy **Gimi**. Puedo buscar socios, decirte precios y existencias, o explicarte cómo hacer algo. También registro entradas, gastos y mermas: siempre te enseño los datos antes de guardar.',
});

function readDetails(data: Record<string, unknown>): GimiMessage['details'] {
  return Array.isArray(data?.details)
    ? data.details.filter((row): row is { label: string; value: string } => typeof row?.label === 'string' && typeof row?.value === 'string')
    : undefined;
}

export function useGimiChat(request: AuthenticatedRequest, role: Role) {
  const [messages, setMessages] = useState<GimiMessage[]>(() => [welcome(role)]);
  const [sending, setSending] = useState(false);
  // What Gimi is waiting for: a missing detail or a yes. The next message continues it.
  const pending = useRef<{ tool: string; draft: Record<string, unknown> } | null>(null);
  const turn = useRef(0);
  const busy = useRef(false);

  useEffect(() => () => { turn.current += 1; }, []);

  const add = (message: Omit<GimiMessage, 'id' | 'timestamp'>) =>
    setMessages(previous => [...previous, { ...message, id: crypto.randomUUID(), timestamp: now() }]);
  const resolve = (state: 'saved' | 'cancelled') =>
    setMessages(previous => previous.map(message => message.state === 'pending' ? { ...message, state } : message));

  async function send(text: string, confirmed = false) {
    const message = text.trim();
    if (!message || busy.current) return;
    busy.current = true;
    const current = ++turn.current;
    const waiting = pending.current;
    add({ role: 'user', content: message });
    setSending(true);
    try {
      const response: GimiChatResponsePayload = await chatWithGimi(request, {
        message, confirmed, ...(waiting && { cached_draft: waiting.draft, cached_tool: waiting.tool }),
      });
      if (current !== turn.current) return;
      pending.current = response.draft_action ? { tool: response.tool_called, draft: response.draft_action } : null;
      resolve(waiting && response.tool_called === waiting.tool && response.status === 'success' ? 'saved' : 'cancelled');
      add({ role: 'assistant', content: response.reply_text, details: readDetails(response.data),
        state: response.needs_confirmation ? 'pending' : undefined });
    } catch {
      // The draft stays: its key makes "Guardar" safe to press again even if the first try did arrive.
      if (current === turn.current) add({ role: 'assistant', content: 'No pude responder. Revisa la conexión e intenta de nuevo.' });
    } finally {
      if (current === turn.current) { busy.current = false; setSending(false); }
    }
  }

  function cancel() {
    if (busy.current) return;
    pending.current = null;
    resolve('cancelled');
    add({ role: 'assistant', content: 'De acuerdo, no guardé nada.' });
  }

  function reset() {
    turn.current += 1;
    busy.current = false;
    pending.current = null;
    setSending(false);
    setMessages([welcome(role)]);
  }

  return { messages, sending, send, confirm: () => send('Sí, guardar', true), cancel, reset };
}

export function GimiText({ content }: { content: string }) {
  return <>{content.split('\n').filter(line => line.trim()).map((line, index) => {
    const parts: ReactNode[] = line.split(/(\*\*.*?\*\*)/g).map((part, key) =>
      part.startsWith('**') && part.endsWith('**') ? <strong key={key}>{part.slice(2, -2)}</strong> : part);
    return <p key={index} className={`gimi-msg-line${/^(•|\d+\.) /.test(line) ? ' gimi-msg-item' : ''}`}>{parts}</p>;
  })}</>;
}

export function GimiDraft({ message, busy, onConfirm, onCancel }:
  { message: GimiMessage; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  if (!message.state) return null;
  return <div className="gimi-draft">
    {message.details && <dl>{message.details.map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>}
    {message.state === 'pending'
      ? <div className="gimi-draft-actions">
          <Button variant="secondary" disabled={busy} onClick={onCancel}>Cancelar</Button>
          <Button disabled={busy} onClick={onConfirm}>Guardar</Button>
        </div>
      : <p className="gimi-draft-state" data-state={message.state}>{message.state === 'saved' ? 'Guardado' : 'No se guardó'}</p>}
  </div>;
}
