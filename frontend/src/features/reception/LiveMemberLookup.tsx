import { useEffect, useRef, useState } from 'react';
import { clearOperationalToken, getReceptionMember, getReceptionConfig, readOperationalToken, searchReceptionMembers, type OperationalMember, type OperationalMemberDetail } from '../../api/receptionApi';
import { OperationalLogin } from '../auth/OperationalLogin';
import { LiveMembershipCheckout } from './LiveMembershipCheckout';
import { LiveMemberRegistration } from './LiveMemberRegistration';
import { MemberAssignmentField } from './home/MemberAssignmentField';
import { MEMBER_SEARCH_DEBOUNCE_MS } from '@/features/members/memberSearchMatching';

function money(minor: number) { return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(minor / 100); }

export function LiveMemberLookup() {
  const [token, setToken] = useState<string | null>(() => readOperationalToken());
  const [query, setQuery] = useState('');
  const [members, setMembers] = useState<OperationalMember[]>([]);
  const [selected, setSelected] = useState<OperationalMemberDetail | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [registrationUnresolved, setRegistrationUnresolved] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const searchGeneration = useRef(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const detailGeneration = useRef(0);
  const previousToken = useRef(token);
  let configError = '';
  try { getReceptionConfig(); } catch (reason) { configError = reason instanceof Error ? reason.message : 'Configuración operativa inválida.'; }

  useEffect(() => {
    if (previousToken.current === token) return;
    previousToken.current = token;
    searchGeneration.current += 1;
    detailGeneration.current += 1;
    setMembers([]); setSelected(null); setCheckoutOpen(false); setRegistrationOpen(false); setError(''); setLoading(false);
  }, [token]);

  useEffect(() => {
    const generation = ++searchGeneration.current;
    if (!token || !query.trim() || configError) { setMembers([]); return; }
    const timer = window.setTimeout(() => {
      setLoading(true); setError('');
      void searchReceptionMembers(query, token).then(rows => {
        if (generation === searchGeneration.current) setMembers(rows);
      }).catch(reason => {
        if (generation === searchGeneration.current) setError(reason instanceof Error ? reason.message : 'No se pudo buscar.');
      }).finally(() => {
        if (generation === searchGeneration.current) setLoading(false);
      });
    }, MEMBER_SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      if (generation === searchGeneration.current) searchGeneration.current += 1;
    };
  }, [query, token, configError]);

  async function selectMember(member: Pick<OperationalMember, 'id'>) {
    if (!token) return;
    searchGeneration.current += 1;
    const generation = ++detailGeneration.current;
    setSelected(null); setError(''); setLoading(true);
    try {
      const result = await getReceptionMember(member.id, token);
      if (generation === detailGeneration.current) setSelected(result);
    } catch (reason) {
      if (generation === detailGeneration.current) setError(reason instanceof Error ? reason.message : 'No se pudo consultar el saldo.');
    } finally {
      if (generation === detailGeneration.current) setLoading(false);
    }
  }
  async function refresh() { if (selected) await selectMember(selected); }
  function changeQuery(value: string) {
    searchGeneration.current += 1;
    detailGeneration.current += 1;
    setQuery(value); setSelected(null); setCheckoutOpen(false); setRegistrationOpen(false); setMembers([]); setError(''); setLoading(false);
  }
  function logout() {
    searchGeneration.current += 1;
    detailGeneration.current += 1;
    clearOperationalToken(); setToken(null); setSelected(null); setCheckoutOpen(false); setRegistrationOpen(false); setMembers([]); setQuery(''); setError(''); setLoading(false);
  }

  if (configError) return <main className="panel" role="alert" style={{ margin: '2rem', padding: '2rem' }}><h1>Recepción operativa no disponible</h1><p>{configError}</p><p>El modo de demostración sigue separado en su acceso habitual.</p></main>;
  if (!token) return <OperationalLogin onAuthenticated={() => setToken(readOperationalToken())} />;
  return <main className="panel" style={{ maxWidth: 760, margin: '2rem auto', padding: '2rem' }}>
    <header style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}><div><h1>Recepción operativa</h1><p>Socios y saldos actuales del backend.</p></div><button type="button" onClick={logout} disabled={checkoutOpen || registrationUnresolved}>Cerrar sesión</button></header>
    <MemberAssignmentField label="Buscar por número, nombre o teléfono" inputRef={searchInput}
      member={null} query={query} locked={checkoutOpen || registrationUnresolved} keepOpenOnSelect
      results={members.map(member => ({
        id: member.id, full_name: `${member.member_number} · ${member.preferred_name || member.full_name}`, phone: member.phone,
      }))}
      onQueryChange={changeQuery} onSelect={member => void selectMember(member)} onClear={() => changeQuery('')} />
    <button type="button" onClick={() => setRegistrationOpen(value => !value)} disabled={checkoutOpen || registrationUnresolved}>Registrar socio nuevo</button>
    {loading && <p role="status">Consultando backend…</p>}
    {error && <p role="alert">{error}</p>}
    {selected && <section aria-live="polite"><h2>{selected.preferred_name || selected.full_name}</h2><p>Número {selected.member_number} · {selected.phone}</p>
      {selected.has_pending_balance && selected.pending_balance_minor > 0
        ? <div role="alert" style={{ border: '2px solid #b45309', padding: '1rem', fontWeight: 700 }}>Saldo pendiente de pago parcial: {money(selected.pending_balance_minor)}. Aviso informativo; no bloquea el acceso.</div>
        : <p>Sin saldo pendiente de pagos parciales.</p>}
      <button type="button" onClick={() => void refresh()}>Actualizar saldo</button>
      <button type="button" onClick={() => setCheckoutOpen(true)}>Vender o renovar membresía</button>
    </section>}
    {selected && checkoutOpen && <LiveMembershipCheckout
      member={{ id: selected.id, name: selected.preferred_name || selected.full_name }}
      onClose={() => setCheckoutOpen(false)}
      onCompleted={() => void refresh()}
    />}
    {registrationOpen && <LiveMemberRegistration onFindLater={memberNumber => { setRegistrationOpen(false); changeQuery(memberNumber); searchInput.current?.focus(); }} onSelectMember={member => { setRegistrationOpen(false); void selectMember(member); }} onUnresolvedChange={setRegistrationUnresolved} />}
  </main>;
}
