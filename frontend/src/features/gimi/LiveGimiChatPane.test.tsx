import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { LiveGimiChatPane } from './LiveGimiChatPane';

it('keeps the newest message in view without moving the page, and can start over', async () => {
  const request = vi.fn(async () => new Response(JSON.stringify({ reply_text: 'Cobros del 3 de mayo: **$10.00 MXN**', tool_called: 'owner_financial_overview',
    status: 'success', confidence: 1, needs_confirmation: false, draft_action: null, data: {} })));
  render(<LiveGimiChatPane apiRequest={request} />);
  const log = screen.getByRole('log', { name: 'Conversación con Gimi' });
  Object.defineProperty(log, 'scrollHeight', { value: 900 });
  await userEvent.click(screen.getByRole('button', { name: '¿Cuánto vendimos hoy?' }));
  expect(await screen.findByText('$10.00 MXN')).toBeVisible();
  expect(log.scrollTop).toBe(900);
  await userEvent.click(screen.getByRole('button', { name: 'Empezar de nuevo' }));
  expect(screen.queryByText('$10.00 MXN')).not.toBeInTheDocument();
});
