import { useEffect, useRef, useState } from 'react';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { Button } from '../../shared/ui';
import { GIMI_SUGGESTIONS, GimiDraft, GimiText, useGimiChat } from './useGimiChat';
import './GimiChatWidget.css';

export function LiveGimiChatPane({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  const { messages, sending, send, confirm, cancel, reset } = useGimiChat(apiRequest, 'OWNER');
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);

  // Scroll only the conversation, never the page around it.
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [messages, sending]);

  function submit(value: string) {
    if (!value.trim() || sending) return;
    setText('');
    void send(value);
  }

  return <section className="gimi-chat-pane panel" aria-label="Chat con Gimi">
    <div className="gimi-quick-prompts-bar">
      {GIMI_SUGGESTIONS.OWNER.map(suggestion => <button key={suggestion} type="button" className="gimi-chip" disabled={sending}
        onClick={() => submit(suggestion)}>{suggestion}</button>)}
      {messages.length > 1 && <Button variant="secondary" onClick={() => { reset(); setText(''); }}>Empezar de nuevo</Button>}
    </div>
    <div ref={log} className="gimi-messages-body" role="log" aria-label="Conversación con Gimi" aria-live="polite">
      {messages.map(message => <div key={message.id} className={`gimi-message-wrap ${message.role === 'user' ? 'user-side' : 'bot-side'}`}>
        <div className={`gimi-message-bubble ${message.role === 'user' ? 'user-bubble' : 'bot-bubble'}`}>
          <GimiText content={message.content} />
          <GimiDraft message={message} busy={sending} onConfirm={() => void confirm()} onCancel={cancel} />
          <span className="gimi-message-time">{message.timestamp}</span>
        </div>
      </div>)}
      {sending && <p className="muted" role="status">Gimi está buscando la respuesta…</p>}
    </div>
    <form className="gimi-input-container" onSubmit={event => { event.preventDefault(); submit(text); }}>
      <input className="gimi-input" aria-label="Mensaje para Gimi" placeholder="Escribe tu pregunta" value={text} maxLength={2000}
        onChange={event => setText(event.target.value)} />
      <Button type="submit" disabled={sending || !text.trim()}>Enviar</Button>
    </form>
  </section>;
}
