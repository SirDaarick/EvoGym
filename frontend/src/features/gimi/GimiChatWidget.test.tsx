import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GimiChatRequestPayload, GimiChatResponsePayload } from '../../api/ownerGimiApi';
import { GimiChatWidget } from './GimiChatWidget';

const reply = (patch: Partial<GimiChatResponsePayload>): GimiChatResponsePayload => ({
  reply_text: 'Listo', tool_called: 'none', status: 'success', confidence: 1, needs_confirmation: false, draft_action: null, data: {}, ...patch,
});
const draft = reply({
  reply_text: '¿Guardo este gasto de $200.00 MXN?', tool_called: 'staff_record_expense', status: 'needs_confirmation', needs_confirmation: true,
  draft_action: { amount_minor: 20000, concept: 'Cloro', _key: 'k1' },
  data: { details: [{ label: 'Monto', value: '$200.00 MXN' }, { label: 'Concepto', value: 'Cloro' }] },
});

function open(answers: (GimiChatResponsePayload | 'error' | 'never')[] = [], role: 'OWNER' | 'RECEPTION' = 'RECEPTION') {
  const sent: GimiChatRequestPayload[] = [];
  const request = vi.fn(async (_path: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    const answer = answers.shift() ?? reply({});
    if (answer === 'never') return new Promise<Response>(() => {});
    if (answer === 'error') throw new Error('offline');
    return new Response(JSON.stringify(answer));
  });
  const view = render(<GimiChatWidget role={role} request={request} />);
  fireEvent.click(screen.getByRole('button', { name: 'Abrir asistente Gimi' }));
  return { sent, view, input: screen.getByRole('textbox', { name: 'Mensaje para Gimi' }) };
}

afterEach(() => vi.unstubAllGlobals());

describe('GimiChatWidget', () => {
  it('is a labelled non-modal dialog with a live log and no technical words', () => {
    open();
    expect(screen.getByRole('dialog', { name: 'Asistente Gimi' })).not.toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('log', { name: 'Conversación con Gimi' })).toHaveAttribute('aria-live', 'polite');
    expect(document.body.textContent).not.toMatch(/IA\b|bóveda|RAG|Vault|Propietario/i);
  });

  it('leaves composing Enter to the keyboard and sends on ordinary Enter', async () => {
    const { input, sent } = open();
    fireEvent.change(input, { target: { value: 'precios' } });
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      expect(fireEvent.keyDown(input, { key: 'Enter', ...composition })).toBe(true);
      expect(input).toHaveValue('precios');
    }
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('');
    expect(await screen.findByText('Listo')).toBeVisible();
    expect(sent).toEqual([{ message: 'precios', confirmed: false }]);
  });

  it('sends a suggestion for the role and then hides the list', async () => {
    const { sent } = open();
    await userEvent.click(screen.getByRole('button', { name: '¿Quién vence esta semana?' }));
    expect(await screen.findByText('Listo')).toBeVisible();
    expect(sent[0].message).toBe('¿Quién vence esta semana?');
    expect(screen.queryByRole('button', { name: '¿Hay casilleros libres?' })).not.toBeInTheDocument();
  });

  it('shows the data in plain words and saves only after Guardar', async () => {
    const { input, sent } = open([draft, reply({ reply_text: 'Listo, guardé el gasto.', tool_called: 'staff_record_expense' })]);
    await userEvent.type(input, 'registra un gasto de 200 de cloro{enter}');
    expect(await screen.findByText('Concepto')).toBeVisible();
    expect(screen.getByText('Cloro')).toBeVisible();
    expect(screen.queryByText(/amount_minor|_key/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Listo, guardé el gasto.')).toBeVisible();
    expect(sent[1]).toEqual({ message: 'Sí, guardar', confirmed: true, cached_draft: draft.draft_action, cached_tool: 'staff_record_expense' });
    expect(screen.getByText('Guardado')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument();
  });

  it('cancels without calling the server and forgets the draft', async () => {
    const { input, sent } = open([draft, reply({})]);
    await userEvent.type(input, 'registra un gasto de 200 de cloro{enter}');
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(screen.getByText('De acuerdo, no guardé nada.')).toBeVisible();
    expect(screen.getByText('No se guardó')).toBeVisible();
    await userEvent.type(input, 'hola{enter}');
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ message: 'hola', confirmed: false });
  });

  it('keeps the same draft when saving fails, so retrying cannot save twice', async () => {
    const { input, sent } = open([draft, 'error', reply({ tool_called: 'staff_record_expense' })]);
    await userEvent.type(input, 'registra un gasto de 200 de cloro{enter}');
    await userEvent.click(await screen.findByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/No pude responder/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Guardado')).toBeVisible();
    expect(sent[2].cached_draft).toEqual(sent[1].cached_draft);
  });

  it('sends the answer to a missing detail together with what it already has', async () => {
    const { input, sent } = open([
      reply({ reply_text: '¿De qué monto fue el gasto?', tool_called: 'staff_record_expense', status: 'needs_parameters', draft_action: { concept: 'Cloro' } }), draft]);
    await userEvent.type(input, 'registra un gasto de cloro{enter}');
    expect(await screen.findByText('¿De qué monto fue el gasto?')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument();
    await userEvent.type(input, '200 pesos{enter}');
    expect(await screen.findByRole('button', { name: 'Guardar' })).toBeVisible();
    expect(sent[1]).toMatchObject({ message: '200 pesos', cached_draft: { concept: 'Cloro' }, cached_tool: 'staff_record_expense' });
  });

  it('drops a late answer after starting over', async () => {
    let answer: (response: Response) => void = () => {};
    render(<GimiChatWidget role="OWNER" request={() => new Promise(resolve => { answer = resolve; })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir asistente Gimi' }));
    await userEvent.click(screen.getByRole('button', { name: '¿Cuánto vendimos hoy?' }));
    await userEvent.click(screen.getByRole('button', { name: 'Reiniciar conversación' }));
    await act(async () => answer(new Response(JSON.stringify(reply({ reply_text: 'tarde' })))));
    expect(screen.queryByText('tarde')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '¿Cuánto vendimos hoy?' })).toBeVisible();
  });

  it('closes on Escape, restores launcher focus and keeps the conversation', async () => {
    const { input } = open();
    await userEvent.type(input, 'precios{enter}');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir asistente Gimi' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir asistente Gimi' }));
    expect(within(screen.getByRole('log')).getByText('precios')).toBeVisible();
  });

  it('reports microphone errors inline and disconnects recognition on close', () => {
    const recognition = { start: vi.fn(), abort: vi.fn(), onerror: null as null | (() => void) };
    vi.stubGlobal('SpeechRecognition', class { constructor() { return recognition; } });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Hablar por micrófono' }));
    expect(recognition.start).toHaveBeenCalledOnce();
    act(() => recognition.onerror?.());
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo usar el micrófono');
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar asistente' }));
    expect(recognition.abort).toHaveBeenCalledOnce();
    expect(recognition.onerror).toBeNull();
  });
});
