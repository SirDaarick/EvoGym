import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Documents } from './Documents';

const PDF = { id: 'doc-1', title: 'Reglamento general', category: 'Reglamento', file_name: 'reglamento.pdf', content_type: 'application/pdf', size_bytes: 204800, created_at: '2026-12-01T12:00:00Z' };
const XLSX = { id: 'doc-2', title: 'Lista de precios', category: 'Precios', file_name: 'precios.xlsx', content_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size_bytes: 2 * 1024 * 1024, created_at: '2026-12-02T12:00:00Z' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function server(documents: unknown[]) {
  let rows = documents;
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') { rows = [PDF, ...rows]; return json(PDF, 201); }
    if (init?.method === 'DELETE') { rows = []; return new Response(null, { status: 204 }); }
    if (path.endsWith('/file')) return new Response('contenido');
    return json({ documents: rows, categories: ['Procedimientos', 'Reglamento', 'Precios'] });
  });
}

describe('Documents', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:file'), revokeObjectURL: vi.fn() }));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('lets reception find and open a document without any way to change them', async () => {
    const tab = { location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    render(<Documents request={server([PDF, XLSX])} canManage={false} />);
    const list = await screen.findByRole('list', { name: 'Documentos' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Subir|Eliminar/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'reglaménto' } });
    expect(within(screen.getByRole('list', { name: 'Documentos' })).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Reglamento general' }));
    await waitFor(() => expect(tab.location.href).toBe('blob:file'));

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Precios' }));
    expect(screen.queryByText('Reglamento general')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descargar Lista de precios' })).toBeInTheDocument();
  });

  it('asks for a file and a name, then uploads it', async () => {
    const request = server([]);
    render(<Documents request={request} canManage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Subir documento' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar documento' }));
    expect(screen.getByText('Elige el archivo que quieres subir.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Archivo/), { target: { files: [new File(['%PDF-'], 'Reglamento general.pdf')] } });
    expect(screen.getByLabelText('Nombre del documento')).toHaveValue('Reglamento general');
    fireEvent.change(screen.getByLabelText('Categoría'), { target: { value: 'Reglamento' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar documento' }));
    expect(await screen.findByText(/ya está disponible para recepción/)).toBeInTheDocument();
    const upload = request.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(upload[0]).toBe('/api/v1/documents?title=Reglamento+general&category=Reglamento&file_name=Reglamento+general.pdf');
    expect(await screen.findByRole('button', { name: 'Abrir Reglamento general' })).toBeInTheDocument();
  });

  it('keeps the form open with a clear reason when the file is not accepted', async () => {
    const request = vi.fn(async (_path: string, init?: RequestInit) => init?.method === 'POST'
      ? json({ detail: 'x' }, 415) : json({ documents: [], categories: ['Otros'] }));
    render(<Documents request={request} canManage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Subir documento' }));
    fireEvent.change(screen.getByLabelText(/^Archivo/), { target: { files: [new File(['x'], 'raro.exe')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar documento' }));
    expect(await screen.findByText(/Usa PDF, imagen, Word/)).toBeInTheDocument();
    expect(screen.getByLabelText('Nombre del documento')).toHaveValue('raro');
  });

  it('confirms before deleting', async () => {
    const request = server([PDF]);
    render(<Documents request={request} canManage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar Reglamento general' }));
    expect(request.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(await screen.findByText('Todavía no hay documentos')).toBeInTheDocument();
  });
});
