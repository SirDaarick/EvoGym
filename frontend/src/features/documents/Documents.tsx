import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  deleteDocument, DOCUMENT_ACCEPT, DOCUMENT_MAX_BYTES, listDocuments, readDocumentFile, uploadDocument, type DocumentItem,
} from '../../api/documentsApi';
import type { ApiRequest } from '../../api/http';
import { Badge, Button, EmptyState, Field, FormField, Modal, Notice, PageHeader, Panel } from '../../shared/ui';
import './Documents.css';

const TYPE_LABELS: [RegExp, string][] = [[/pdf/, 'PDF'], [/^image\//, 'Imagen'], [/word/, 'Word'], [/sheet/, 'Excel'], [/presentation/, 'PowerPoint']];
const typeLabel = (type: string) => TYPE_LABELS.find(([pattern]) => pattern.test(type))?.[1] ?? 'Archivo';
const opensInBrowser = (type: string) => type === 'application/pdf' || type.startsWith('image/');
const sizeLabel = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const dateLabel = (value: string) => new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
const searchable = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function Documents({ request, canManage }: { request: ApiRequest; canManage: boolean }) {
  const [documents, setDocuments] = useState<DocumentItem[] | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [failed, setFailed] = useState('');
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [opening, setOpening] = useState('');
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState<DocumentItem | null>(null);

  useEffect(() => {
    let active = true;
    listDocuments(request).then(body => {
      if (!active) return;
      setDocuments(body.documents);
      setCategories(body.categories);
      setFailed('');
    }).catch((reason: Error) => { if (active) setFailed(reason.message); });
    return () => { active = false; };
  }, [request, reload]);

  const used = categories.filter(name => documents?.some(item => item.category === name));
  const activeCategory = used.includes(category) ? category : '';
  const visible = useMemo(() => (documents ?? []).filter(item => (!activeCategory || item.category === activeCategory)
    && searchable(`${item.title} ${item.file_name}`).includes(searchable(search.trim()))), [documents, activeCategory, search]);

  async function open(item: DocumentItem) {
    // The tab must open during the click; browsers block it once the download has finished.
    const tab = opensInBrowser(item.content_type) ? window.open('', '_blank') : null;
    setOpening(item.id);
    setNotice(null);
    try {
      const url = URL.createObjectURL(await readDocumentFile(request, item.id));
      if (tab) tab.location.href = url;
      else {
        const link = document.createElement('a');
        link.href = url;
        link.download = item.file_name;
        link.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (reason) {
      tab?.close();
      setNotice({ tone: 'error', text: (reason as Error).message || 'No se pudo abrir el documento. Intenta de nuevo.' });
    } finally { setOpening(''); }
  }

  return <div className="documents-page">
    <PageHeader eyebrow="DOCUMENTOS" title="Documentos"
      description={canManage ? 'Sube aquí lo que recepción necesita tener a la mano: reglamentos, formatos, listas de precios.'
        : 'Reglamentos, formatos y guías que puedes abrir o imprimir cuando los necesites.'}
      action={canManage && documents ? <Button onClick={() => setUploading(true)}>Subir documento</Button> : undefined} />
    {notice && <div role={notice.tone === 'error' ? 'alert' : 'status'}><Notice tone={notice.tone}>{notice.text}</Notice></div>}
    {failed && <div role="alert"><Notice tone="error">{failed}</Notice>
      <Button variant="secondary" onClick={() => setReload(value => value + 1)}>Intentar de nuevo</Button></div>}
    {!documents && !failed && <Panel><p role="status">Cargando documentos…</p></Panel>}
    {documents?.length === 0 && <Panel><EmptyState title="Todavía no hay documentos">
      {canManage ? 'Sube el primero y recepción lo verá al momento.' : 'Cuando administración suba uno, aparecerá aquí.'}</EmptyState></Panel>}
    {documents && documents.length > 0 && <>
      <Panel className="documents-filters">
        <Field id="documents-search" type="search" label="Buscar documento" placeholder="Escribe el nombre" value={search}
          onChange={event => setSearch(event.target.value)} />
        <div className="documents-chips" role="group" aria-label="Categoría">
          {['', ...used].map(name => <button key={name || 'all'} type="button" aria-pressed={activeCategory === name}
            onClick={() => setCategory(name)}>{name || 'Todos'}</button>)}
        </div>
      </Panel>
      {visible.length === 0 ? <Panel><EmptyState title="Sin resultados">Prueba con otra palabra o categoría.</EmptyState></Panel>
        : <ul className="documents-grid" aria-label="Documentos">{visible.map(item => {
          const action = opensInBrowser(item.content_type) ? 'Abrir' : 'Descargar';
          return <li key={item.id} className="panel document-card">
            <div className="document-card__top"><span className="document-card__type">{typeLabel(item.content_type)}</span>
              <Badge>{item.category}</Badge></div>
            <h2>{item.title}</h2>
            <p>{sizeLabel(item.size_bytes)} · {dateLabel(item.created_at)}</p>
            <div className="document-card__actions">
              <Button loading={opening === item.id} disabled={Boolean(opening)} onClick={() => void open(item)}
                aria-label={`${action} ${item.title}`}>{action}</Button>
              {canManage && <Button variant="secondary" aria-label={`Eliminar ${item.title}`} onClick={() => setRemoving(item)}>Eliminar</Button>}
            </div>
          </li>;
        })}</ul>}
    </>}
    {uploading && <UploadDocument request={request} categories={categories} onClose={() => setUploading(false)} onSaved={title => {
      setUploading(false);
      setNotice({ tone: 'success', text: `“${title}” ya está disponible para recepción.` });
      setReload(value => value + 1);
    }} />}
    {removing && <RemoveDocument request={request} item={removing} onClose={() => setRemoving(null)} onRemoved={() => {
      setNotice({ tone: 'success', text: `Se eliminó “${removing.title}”.` });
      setRemoving(null);
      setReload(value => value + 1);
    }} />}
  </div>;
}

function UploadDocument({ request, categories, onClose, onSaved }: {
  request: ApiRequest; categories: string[]; onClose: () => void; onSaved: (title: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(categories[0] ?? '');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ file?: string; title?: string; form?: string }>({});

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = {
      file: !file ? 'Elige el archivo que quieres subir.'
        : file.size > DOCUMENT_MAX_BYTES ? 'El archivo pesa más de 10 MB. Elige uno más ligero.' : undefined,
      title: title.trim() ? undefined : 'Escribe un nombre para reconocerlo.',
    };
    setErrors(found);
    if (!file || found.file || found.title) return;
    setSaving(true);
    try {
      await uploadDocument(request, { title: title.trim(), category, file });
      onSaved(title.trim());
    } catch (reason) {
      setErrors({ form: (reason as Error).message || 'No se pudo subir el documento. Intenta de nuevo.' });
      setSaving(false);
    }
  }

  return <Modal isOpen onClose={onClose} title="Subir documento" maxWidth="520px" isSubmitting={saving}
    actions={<><Button variant="secondary" disabled={saving} onClick={onClose}>Cancelar</Button>
      <Button type="submit" form="upload-document-form" loading={saving}>Guardar documento</Button></>}>
    <form id="upload-document-form" className="document-form" onSubmit={submit} noValidate>
      {errors.form && <div role="alert"><Notice tone="error">{errors.form}</Notice></div>}
      <Field id="document-file" type="file" label="Archivo (PDF, imagen, Word, Excel o PowerPoint, hasta 10 MB)" accept={DOCUMENT_ACCEPT}
        error={errors.file} onChange={event => {
          const chosen = event.target.files?.[0] ?? null;
          setFile(chosen);
          if (chosen && !title.trim()) setTitle(chosen.name.replace(/\.[^.]+$/, '').slice(0, 120));
        }} />
      <Field id="document-title" label="Nombre del documento" maxLength={120} value={title} error={errors.title}
        onChange={event => setTitle(event.target.value)} />
      <FormField id="document-category" label="Categoría">
        <select value={category} onChange={event => setCategory(event.target.value)}>
          {categories.map(name => <option key={name}>{name}</option>)}
        </select>
      </FormField>
    </form>
  </Modal>;
}

function RemoveDocument({ request, item, onClose, onRemoved }: {
  request: ApiRequest; item: DocumentItem; onClose: () => void; onRemoved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const remove = () => {
    setSaving(true);
    setError('');
    deleteDocument(request, item.id).then(onRemoved).catch((reason: Error) => { setError(reason.message); setSaving(false); });
  };
  return <Modal isOpen onClose={onClose} title="¿Eliminar este documento?" isSubmitting={saving}
    actions={<><Button variant="secondary" disabled={saving} onClick={onClose}>Cancelar</Button>
      <Button loading={saving} onClick={remove}>Eliminar</Button></>}>
    {error && <div role="alert"><Notice tone="error">{error}</Notice></div>}
    <p>“{item.title}” dejará de estar disponible para recepción y no se puede recuperar.</p>
  </Modal>;
}
