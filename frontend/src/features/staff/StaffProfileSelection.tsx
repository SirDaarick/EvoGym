import { useEffect, useRef, useState, type FormEvent } from 'react';
import { selectTheme } from '../../shared/theme';
import { Button, Panel } from '../../shared/ui';
import { PwaInstallPrompt } from '../../shared/PwaInstallPrompt';
import logo from '../../assets/evogym-logo-128.webp';
import { useLocation, useNavigate } from 'react-router';
import CodeSlots, { type CodeSlotsStatus } from '../catalog/react-bits/CodeSlots';
import SwipeToast from '../catalog/react-bits/SwipeToast';
import { useAdminSession } from '../auth/AdminSessionProvider';
import { OfflineKeyEntry } from '../auth/OfflineKey';
import { useProductAccess } from '../auth/ProductAccessProvider';
import { ReceptionDialog } from '../reception/ReceptionDialog';
import { useOnlineHint } from '../../offline/connectivity';
import { AdminAuthHttpError, approvalCode } from '../../api/adminAuthApi';
import type { ProfileBranchChoice, ProfileIdentityChoice } from '../../api/profileAccessApi';
import { homePath } from '../../app/navigation';
import { setSelectedStaff, useStaff, type StaffProfile } from './staffStore';
import { ProfileEntryLayout } from './ProfileEntryLayout';
import { pairingCodeFromHash } from './devicePairingStore';

function SunIcon() {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41-1.41M19.07 4.93l-1.41-1.41" /></svg>;
}
function MoonIcon() {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></svg>;
}
function initials(name: string) { return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toUpperCase() || '?'; }

function signInErrorMessage(error: Error) {
  if (!(error instanceof AdminAuthHttpError)) return 'No hay conexión. Revisa tu internet e intenta de nuevo.';
  if (error.status === 401) return 'Usuario o contraseña incorrectos, o la sesión venció.';
  if (error.status === 429) return 'Demasiados intentos. Espera unos minutos.';
  return 'No se pudo iniciar sesión. Intenta de nuevo.';
}

export function StaffProfileSelection() {
  const navigate = useNavigate();
  const location = useLocation();
  const admin = useAdminSession();
  const access = useProductAccess();
  const online = useOnlineHint();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [totpError, setTotpError] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [showPairing, setShowPairing] = useState(false);
  const [linkCode, setLinkCode] = useState('');
  const [adminFormOpen, setAdminFormOpen] = useState(false);
  const [pairStatus, setPairStatus] = useState<CodeSlotsStatus>('idle');
  const [activeIdentity, setActiveIdentity] = useState<ProfileIdentityChoice | null>(null);
  const [activeBranches, setActiveBranches] = useState<ProfileBranchChoice[]>([]);
  const [branch, setBranch] = useState<ProfileBranchChoice | null>(null);
  const [pin, setPin] = useState('');
  const [setupPin, setSetupPin] = useState('');
  const [confirmSetupPin, setConfirmSetupPin] = useState('');
  const [temporaryPin, setTemporaryPin] = useState('');
  const [setupRequired, setSetupRequired] = useState(false);
  const [changedButNotEntered, setChangedButNotEntered] = useState(false);
  const [pinStatus, setPinStatus] = useState<CodeSlotsStatus>('idle');
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const flowEpoch = useRef(0);
  const [toast, setToast] = useState<{ open: boolean; type: 'success' | 'error'; title: string; description: string } | null>(null);

  useEffect(() => {
    const code = pairingCodeFromHash(location.hash);
    if (!code) return;
    setLinkCode(code); setPairStatus('idle'); setShowPairing(true);
    navigate(location.pathname, { replace: true });
  }, [location.hash, location.pathname, navigate]);
  useEffect(() => { setPassword(''); setTotpCode(''); setTotpError(''); }, [admin.status]);
  const identitySnapshot = JSON.stringify(access.identities);
  useEffect(() => { flowEpoch.current += 1; setPin(''); setSetupPin(''); setConfirmSetupPin(''); setTemporaryPin(''); setSetupRequired(false); setChangedButNotEntered(false); setPinStatus('idle'); setBranch(null); setActiveIdentity(null); setActiveBranches([]); }, [identitySnapshot, access.currentIdentityId]);

  const adminIdentity = access.identities.find(identity => identity.kind === 'admin' && identity.id === access.currentIdentityId);

  useEffect(() => {
    if (admin.status === 'pendingapproval' && admin.approval?.method !== 'totp') {
      const pollTimer = window.setTimeout(() => {
        void admin.pollApproval();
      }, 1000);
      return () => window.clearTimeout(pollTimer);
    }
  }, [admin.status, admin.approval?.method, admin.pollApproval]);

  function clearPinFlow() { flowEpoch.current += 1; setActiveIdentity(null); setActiveBranches([]); setBranch(null); setPin(''); setSetupPin(''); setConfirmSetupPin(''); setTemporaryPin(''); setSetupRequired(false); setChangedButNotEntered(false); setPinStatus('idle'); }
  function selectIdentity(identity: ProfileIdentityChoice) {
    if (identity.kind === 'admin') {
      // The Admin session may have been left open for reception, so the card always asks for the password.
      setAdminFormOpen(true);
      return;
    }
    if (identity.kind === 'unlinked') return;
    clearPinFlow(); setPinStatus('idle'); setActiveIdentity(identity); setActiveBranches(identity.branch_profiles);
    if (identity.branch_profiles.length === 1) setBranch(identity.branch_profiles[0]);
  }

  async function submitTotpApproval(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !totpCode.trim()) return;
    inFlight.current = true; setSubmitting(true); setTotpError('');
    try { await admin.verifyTotpApproval(totpCode); setTotpCode(''); }
    catch { setTotpError('Código inválido o vencido. Revisa Google Authenticator o usa un código de respaldo.'); }
    finally { setSubmitting(false); inFlight.current = false; }
  }

  async function submitAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !username.trim() || !password) return;
    inFlight.current = true; setSubmitting(true);
    try {
      await admin.signIn(username, password, 'computer');
    } finally {
      setSubmitting(false);
      inFlight.current = false;
    }
  }

  async function completePair(code: string) {
    if (!/^\d{6}$/.test(code) || inFlight.current) return;
    inFlight.current = true; setSubmitting(true); setPairStatus('idle');
    try { await access.pair(code); setPairingCode(''); setPairStatus('success'); setShowPairing(false); }
    catch { setPairStatus('error'); }
    finally { setPairingCode(''); setLinkCode(''); setSubmitting(false); inFlight.current = false; }
  }

  /** `code` is the PIN, or the longer offline key while there is no internet. */
  async function submitPin(code: string) {
    if (!activeIdentity || !branch || inFlight.current) return;
    if (online && !/^\d{6}$/.test(code)) { setPinStatus('error'); return; }
    inFlight.current = true; setSubmitting(true); setPinStatus('idle');
    const currentFlow = flowEpoch.current;
    try {
      const outcome = await access.enter(activeIdentity, branch, code);
      if (currentFlow !== flowEpoch.current) return;
      if (outcome?.kind === 'setup_required') {
        setTemporaryPin(code); setPin(''); setSetupRequired(true); setPinStatus('idle');
        return;
      }
      setPin(''); setPinStatus('success'); clearPinFlow();
      navigate('/reception/home');
    } catch { setPin(''); setPinStatus('error'); }
    finally { setSubmitting(false); inFlight.current = false; }
  }

  async function saveInitialPin() {
    if (!activeIdentity || !branch || !temporaryPin || !/^\d{6}$/.test(setupPin) || setupPin !== confirmSetupPin || inFlight.current) {
      setPinStatus('error'); return;
    }
    inFlight.current = true; setSubmitting(true); setPinStatus('idle');
    const currentFlow = flowEpoch.current;
    try {
      await access.changeInitialPin(activeIdentity, branch, temporaryPin, setupPin);
      if (currentFlow !== flowEpoch.current) return;
      setTemporaryPin(''); setSetupRequired(false); setChangedButNotEntered(true);
      const outcome = await access.enter(activeIdentity, branch, setupPin);
      if (currentFlow !== flowEpoch.current) return;
      if (outcome && 'accessToken' in outcome) {
        clearPinFlow(); navigate('/reception/home');
      } else {
        setPinStatus('error');
      }
    } catch {
      setPinStatus('error');
    } finally { setSubmitting(false); inFlight.current = false; }
  }

  async function enterWithChangedPin() {
    if (!activeIdentity || !branch || !changedButNotEntered || !/^\d{6}$/.test(setupPin) || inFlight.current) return;
    inFlight.current = true; setSubmitting(true);
    const currentFlow = flowEpoch.current;
    try {
      const outcome = await access.enter(activeIdentity, branch, setupPin);
      if (currentFlow !== flowEpoch.current) return;
      if (outcome && 'accessToken' in outcome) { clearPinFlow(); navigate('/reception/home'); }
      else setPinStatus('error');
    } catch { setPinStatus('error'); }
    finally { setSubmitting(false); inFlight.current = false; }
  }

  async function signOut() {
    if (inFlight.current) return;
    inFlight.current = true; setSubmitting(true);
    try { await access.exit(); setUsername(''); setPassword(''); setPairingCode(''); }
    catch { /* The provider reports a safe error and retains no operating principal. */ }
    finally { setSubmitting(false); inFlight.current = false; }
  }

  const employeeIdentities = access.identities.filter(identity => identity.kind === 'employee');
  const station = access.device?.kind === 'station' ? access.device : null;
  const canChooseProfile = employeeIdentities.length > 0 || admin.status === 'authenticated';
  const verifying = !access.principal && admin.status === 'pendingapproval';
  const showAdminSignIn = !access.principal && !access.loading && admin.status !== 'restoring' && admin.status !== 'pendingapproval' && (adminFormOpen || !canChooseProfile);
  const unlinkedIdentities = admin.status === 'authenticated' ? access.identities.filter(identity => identity.kind === 'unlinked') : [];
  const cards = [...(adminIdentity ? [adminIdentity] : []), ...employeeIdentities, ...unlinkedIdentities];
  const currentName = access.principal?.identity.display_name;
  const canPair = !station && !access.canUnlinkPairedDevice;
  const pairingFlowVisible = showPairing && canPair;

  return <ProfileEntryLayout>
    <>
      <main className="staff-selection-main" id="main-content" tabIndex={-1}>
        <div className="staff-selection-heading">
          <h1>{access.principal ? 'Perfil activo' : pairingFlowVisible ? 'Vincula este teléfono' : showAdminSignIn || verifying ? 'Inicia sesión' : 'Elige tu perfil'}</h1>
          <p className="muted">{access.principal ? `Sesión activa para ${currentName}.` : pairingFlowVisible ? 'Quedará vinculado solo a tu perfil.' : showAdminSignIn || verifying ? 'Accede con tu cuenta de administrador para continuar.' : station ? `Recepción de ${station.branchName}. Toca tu nombre e ingresa tu PIN.` : 'Selecciona tu cuenta de personal para comenzar el turno u operaciones'}</p>
          {access.error && pairStatus !== 'error' && <p className="staff-pin-error" role="alert">{access.error}</p>}
          {admin.status === 'restoring' || access.loading ? <p role="status">Verificando acceso…</p> : null}
          {admin.status === 'pendingapproval' && admin.approval?.method === 'totp' && <form className="staff-access-panel" onSubmit={event => void submitTotpApproval(event)} aria-label="Confirma que eres tú">
            <h2>Verifica este dispositivo</h2>
            <p className="muted">Ingresa el código de 6 dígitos de Google Authenticator (o un código de respaldo).</p>
            <label className="staff-access-field">
              <span>Código de verificación</span>
              <input id="admin-totp-code" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" value={totpCode} onChange={event => setTotpCode(event.target.value)} disabled={submitting} autoFocus />
            </label>
            {totpError && <p className="staff-pin-error" role="alert">{totpError}</p>}
            <Button variant="primary" type="submit" disabled={submitting || totpCode.trim().length < 6}>{submitting ? 'Verificando…' : 'Verificar y entrar'}</Button>
            <Button variant="secondary" type="button" disabled={submitting} onClick={() => { setTotpCode(''); setTotpError(''); admin.cancelPendingApproval(); }}>Cancelar</Button>
          </form>}
          {admin.status === 'pendingapproval' && admin.approval?.method !== 'totp' && <section className="staff-access-panel" aria-label="Aprobación de dispositivo"><p role="status">Autorizando este dispositivo…</p>{admin.approval && <p>Abre el enlace de tu correo y escribe este código: <strong>{approvalCode(admin.approval.approvalId)}</strong></p>}<Button variant="primary" disabled={submitting} onClick={() => void admin.pollApproval()}>Verificar aprobación</Button></section>}
          {showAdminSignIn && !pairingFlowVisible && admin.error && <p className="staff-pin-error" role="alert">{signInErrorMessage(admin.error)}</p>}
          {showAdminSignIn && !pairingFlowVisible && <form className="staff-access-panel" onSubmit={event => void submitAdmin(event)} aria-label="Acceso de administrador">
            <label className="staff-access-field"><span>Usuario Admin</span><input autoComplete="username" name="login_identifier" value={username} onChange={event => setUsername(event.target.value)} disabled={submitting} /></label>
            <label className="staff-access-field"><span>Contraseña</span><input type="password" autoComplete="current-password" name="password" value={password} onChange={event => setPassword(event.target.value)} disabled={submitting} /></label>
            <Button variant="primary" type="submit" disabled={submitting || !username.trim() || !password}>{submitting ? 'Ingresando…' : 'Iniciar sesión Admin'}</Button>
            <a href="/admin/recovery">¿Olvidaste tu contraseña?</a>
            {canChooseProfile
              ? <Button variant="secondary" type="button" disabled={submitting} onClick={() => { setAdminFormOpen(false); setPassword(''); }}>Volver a los perfiles</Button>
              : canPair && <p className="muted">¿Eres parte del personal? Pide a tu administrador un código para este teléfono.</p>}
          </form>}
          {!access.principal && !verifying && !pairingFlowVisible && access.canUnlinkPairedDevice && <div className="staff-login-link-container">
            <Button variant="secondary" className="staff-login-link" disabled={submitting || access.loading} onClick={() => {
              if (window.confirm('Desvincular este dispositivo? Para volver a entrar, un administrador tendrá que generar un nuevo código de vinculación.')) {
                void access.unlinkPairedDevice().catch(() => undefined);
              }
            }}>Desvincular este dispositivo</Button>
          </div>}
          {!access.principal && !verifying && !pairingFlowVisible && canPair && !access.loading && <div className="staff-login-link-container">
            <Button variant="secondary" className="staff-login-link" onClick={() => { setShowPairing(true); setPairingCode(''); setPairStatus('idle'); }}>Vincular dispositivo con código</Button>
          </div>}
          {pairingFlowVisible && linkCode && <section className="staff-access-panel" aria-label="Confirmar vinculación">
            <p>Código de tu administrador: <strong>{`${linkCode.slice(0, 3)}-${linkCode.slice(3)}`}</strong></p>
            <Button variant="primary" disabled={submitting || access.loading} onClick={() => void completePair(linkCode)}>{submitting ? 'Vinculando…' : 'Vincular este teléfono'}</Button>
            <Button variant="secondary" disabled={submitting} onClick={() => { setLinkCode(''); setShowPairing(false); }}>Cancelar</Button>
          </section>}
          {pairingFlowVisible && !linkCode && <section className="staff-access-panel" aria-label="Vincular dispositivo">
            <p>Ingresa el código de seis dígitos entregado por tu administrador.</p>
            <CodeSlots length={6} value={pairingCode} onChange={value => setPairingCode(value)} onComplete={value => void completePair(value)} status={pairStatus} mask autoFocus ariaLabel="Código de vinculación de seis dígitos" accentColor="var(--color-primary)" slotColor="var(--color-canvas)" inkColor="var(--color-ink)" digitColor="var(--color-ink)" />
            {pairStatus === 'error' && <p role="alert">El código no pudo verificarse. Compruébalo e intenta de nuevo.</p>}
            <Button variant="secondary" onClick={() => { setShowPairing(false); setPairingCode(''); setPairStatus('idle'); }}>Cancelar</Button>
          </section>}
        </div>

        {access.principal ? <section className="staff-access-panel" aria-label="Sesión autenticada">
          <div className="staff-avatar staff-avatar-modal" aria-hidden="true">{initials(access.principal.identity.display_name)}</div>
          <strong>{access.principal.identity.display_name}</strong>
          {access.principal.kind === 'employee' && <p>{access.principal.branch.branch_name}</p>}
          <p role="status">Acceso confirmado.</p>
          <Button variant="secondary" disabled={submitting} onClick={() => void signOut()}>Cerrar sesión</Button>
        </section> : <>
          {admin.status === 'authenticated' && !adminIdentity && <p role="alert">No pudimos confirmar tu cuenta. Vuelve a iniciar sesión.</p>}
          {!showAdminSignIn && !verifying && !access.loading && cards.length > 0 && <section className="staff-reception-section" aria-label="Perfiles disponibles"><div className="staff-grid-row staff-grid-row-1">
            {cards.map(identity => <Button key={`${identity.kind}:${identity.id}`} variant="secondary" className={`staff-card ${identity.kind === 'admin' ? 'staff-admin-card' : 'staff-recep-card'}`} onClick={() => selectIdentity(identity)} disabled={identity.kind === 'unlinked'} aria-label={`${identity.display_name}${identity.kind === 'admin' ? ' · Admin' : identity.kind === 'unlinked' ? ` · Pendiente de vincular cuenta · ${identity.branch_profiles[0]?.branch_name ?? ''}` : ' · Personal'}`}>
              <div className={`staff-avatar ${identity.kind === 'admin' ? 'staff-avatar-admin' : 'staff-avatar-recep'}`} aria-hidden="true">{initials(identity.display_name)}</div><strong className="staff-name">{identity.display_name}</strong>{identity.kind === 'admin' && <span>Admin</span>}{identity.kind === 'unlinked' && <span>Pendiente de vincular cuenta · {identity.branch_profiles[0]?.branch_name}</span>}
            </Button>)}
          </div></section>}
          {admin.status === 'authenticated' && !showAdminSignIn && <Button variant="secondary" disabled={submitting} onClick={() => void signOut()}>Cerrar sesión</Button>}
          {station && !showAdminSignIn && !verifying && !access.loading && <Button variant="secondary" className="staff-login-link" onClick={() => setAdminFormOpen(true)}>Entrar como Admin</Button>}
          {!showAdminSignIn && !verifying && !cards.length && !access.loading && <p className="muted">No hay perfiles disponibles para esta sesión.</p>}
        </>}
      </main>

    {activeIdentity && <ReceptionDialog labelledBy="modal-staff-title" onClose={clearPinFlow} dismissible={!submitting} dismissOnBackdrop={false}>
      <div className="staff-modal-card"><div className="staff-modal-header"><div className="staff-avatar staff-avatar-modal" aria-hidden="true">{initials(activeIdentity.display_name)}</div><h2 id="modal-staff-title">{activeIdentity.display_name}</h2><p className="muted">{changedButNotEntered ? 'PIN actualizado' : setupRequired ? 'Configura tu nuevo PIN de seis dígitos' : online ? 'Ingresa tu PIN de seis dígitos' : 'No hay internet: entra con tu clave sin internet'}</p></div>
        {activeBranches.length > 1 && !setupRequired && <label className="staff-access-field"><span>Sucursal</span><select disabled={submitting} value={branch?.profile_id ?? ''} onChange={event => { flowEpoch.current += 1; setBranch(activeBranches.find(item => item.profile_id === event.target.value) ?? null); setPin(''); setSetupPin(''); setConfirmSetupPin(''); setTemporaryPin(''); setSetupRequired(false); setChangedButNotEntered(false); setPinStatus('idle'); }}><option value="">Selecciona una sucursal</option>{activeBranches.map(item => <option key={item.profile_id} value={item.profile_id}>{item.branch_name}</option>)}</select></label>}
        {branch && !online && !setupRequired && !changedButNotEntered && <OfflineKeyEntry name={activeIdentity.display_name} busy={submitting} error={pinStatus === 'error' ? access.error || 'La clave no pudo verificarse.' : ''} onSubmit={submitPin} />}
        {branch && online && !setupRequired && !changedButNotEntered && <div className="staff-pin-container"><CodeSlots length={6} value={pin} onChange={value => { setPin(value); setPinStatus('idle'); }} onComplete={value => void submitPin(value)} status={pinStatus} mask autoFocus ariaLabel={`Ingresa el PIN de seis dígitos para ${activeIdentity.display_name}`} accentColor="var(--color-primary)" slotColor="var(--color-canvas)" inkColor="var(--color-ink)" digitColor="var(--color-ink)" />{pinStatus === 'error' && <p className="staff-pin-error" role="alert">El PIN no pudo verificarse. Inténtalo de nuevo.</p>}</div>}
        {branch && setupRequired && <div className="staff-pin-container">
          <CodeSlots length={6} value={setupPin} onChange={value => { setSetupPin(value); setPinStatus('idle'); }} status={pinStatus} mask autoFocus ariaLabel="Nuevo PIN de seis dígitos" accentColor="var(--color-primary)" slotColor="var(--color-canvas)" inkColor="var(--color-ink)" digitColor="var(--color-ink)" />
          <CodeSlots length={6} value={confirmSetupPin} onChange={value => { setConfirmSetupPin(value); setPinStatus('idle'); }} status={pinStatus} mask ariaLabel="Confirma el nuevo PIN de seis dígitos" accentColor="var(--color-primary)" slotColor="var(--color-canvas)" inkColor="var(--color-ink)" digitColor="var(--color-ink)" />
          {pinStatus === 'error' && <p className="staff-pin-error" role="alert">Verifica que ambos PIN coincidan y vuelve a intentarlo.</p>}
        </div>}
        {branch && changedButNotEntered && pinStatus === 'error' && <p className="staff-pin-error" role="alert">El PIN se actualizó, pero no se pudo iniciar la sesión. Intenta entrar con tu nuevo PIN.</p>}
        <div className="staff-modal-actions"><Button variant="secondary" disabled={submitting} onClick={clearPinFlow}>Cancelar</Button>{branch && changedButNotEntered
          ? <Button variant="primary" disabled={submitting || setupPin.length !== 6} onClick={() => void enterWithChangedPin()}>Entrar con el nuevo PIN</Button>
          : branch && setupRequired
            ? <Button variant="primary" disabled={submitting || setupPin.length !== 6 || confirmSetupPin.length !== 6} onClick={() => void saveInitialPin()}>{submitting ? 'Guardando…' : 'Guardar nuevo PIN'}</Button>
            : branch && online && <Button variant="primary" disabled={pin.length !== 6 || submitting} onClick={() => void submitPin(pin)}>{submitting ? 'Verificando…' : 'Entrar'}</Button>}</div>
      </div>
    </ReceptionDialog>}
    {toast && <div className="staff-toast-wrapper"><SwipeToast open={toast.open} title={toast.title} description={toast.description} duration={3200} fuse={toast.type === 'error' ? 'none' : 'bottom'} closeButton closeLabel="Cerrar notificación" background="var(--color-surface)" color="var(--color-ink)" fuseColor={toast.type === 'error' ? 'var(--catalog-field-error, #A32222)' : 'var(--color-primary)'} onClose={() => setToast(null)} /></div>}
    </>
  </ProfileEntryLayout>;
}
