import { HttpError, parseErrorEnvelope, requestJson, resolveErrorMessage, type ApiRequest } from './http';

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.pptx';

export interface DocumentItem {
  id: string;
  title: string;
  category: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
}

const MESSAGES = {
  404: 'Este documento ya no existe. Actualiza la página.',
  413: 'El archivo pesa más de 10 MB. Elige uno más ligero.',
  415: 'Ese tipo de archivo no se puede guardar. Usa PDF, imagen, Word, Excel o PowerPoint.',
  422: 'Escribe un nombre y elige una categoría.',
};

async function documentError(response: Response): Promise<HttpError> {
  const parsed = await parseErrorEnvelope(response);
  return new HttpError(response.status, resolveErrorMessage(response.status, parsed.code, MESSAGES), parsed.code, parsed.requestId);
}

export function listDocuments(request: ApiRequest) {
  return requestJson<{ documents: DocumentItem[]; categories: string[] }>(request, '/api/v1/documents');
}

export async function uploadDocument(request: ApiRequest, input: { title: string; category: string; file: File }): Promise<DocumentItem> {
  const query = new URLSearchParams({ title: input.title, category: input.category, file_name: input.file.name });
  const response = await request(`/api/v1/documents?${query}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: input.file,
  });
  if (!response.ok) throw await documentError(response);
  return await response.json() as DocumentItem;
}

export function deleteDocument(request: ApiRequest, id: string) {
  return requestJson<void>(request, `/api/v1/documents/${encodeURIComponent(id)}`, { method: 'DELETE', messages: MESSAGES });
}

export async function readDocumentFile(request: ApiRequest, id: string): Promise<Blob> {
  const response = await request(`/api/v1/documents/${encodeURIComponent(id)}/file`);
  if (!response.ok) throw await documentError(response);
  return response.blob();
}
