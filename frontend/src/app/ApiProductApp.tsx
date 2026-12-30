import { useEffect, useState } from 'react';
import { listCashRegisters, SHIFT_CHANGED_EVENT, type ApiRequest, type CashRegisterDTO } from '../api/shiftsApi';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useProductAccess } from '../features/auth/ProductAccessProvider';
import { useAdminSession } from '../features/auth/AdminSessionProvider';
import { OfflineKeySetup } from '../features/auth/OfflineKey';
import { ReceptionLock } from '../features/auth/ReceptionLock';
import { MemberSearch } from '../features/members/MemberSearch';
import { ApiMembers, ApiMemberDetail, ApiNewMember } from './ApiMembers';
import { ApiStaffAttendance } from './ApiStaffAttendance';
import { ApiReceptionHome } from './ApiReceptionHome';
import { Shifts } from '../features/shifts/Shifts';
import { Inventory } from '../features/inventory/Inventory';
import { ChangePasswordModal } from '../features/auth/ChangePasswordModal';
import { OwnerManagementPage } from '../features/auth/OwnerManagementPage';
import { ApiStaffManagement } from '../features/owner/StaffManagement';
import { ReceptionStations } from '../features/owner/staff/ReceptionStations';
import { PlanCatalog } from '../features/owner/PlanCatalog';
import { ExpenseReport } from '../features/owner/ExpenseReport';
import { AlertCenter } from '../features/owner/AlertCenter';
import { Overview } from '../features/owner/Overview';
import { AttendanceAnalytics } from '../features/owner/AttendanceAnalytics';
import { History } from '../features/owner/History';
import { Documents } from '../features/documents/Documents';
import { Developer } from '../features/developer/Developer';
import { ReportProblem } from '../features/support/ReportProblem';
import { watchBrowserErrors } from '../features/support/browserErrors';
import { GimiDashboard } from '../features/gimi/GimiDashboard';
import { GimiChatWidget } from '../features/gimi/GimiChatWidget';
import { Button, EmptyState, PageHeader, Panel } from '../shared/ui';
import { OfflineStatusBadge } from '../offline/OfflineStatusBadge';
import { PendingCheckInLog } from '../offline/PendingCheckInLog';
import { ApplicationShell, type ProductNavigationItem, type ShellIconName } from './ApplicationShell';
import { homePath, navigation, rolePath } from './navigation';
import { AdminBranchProvider, BranchSwitcher } from './AdminBranchContext';
import type { Role } from '../domain/models';

function UnavailablePage({ title }: { title: string }) {
  return <>
    <PageHeader eyebrow="EVOGYM" title={title} description="Esta sección todavía no está disponible." />
    <Panel><EmptyState title="Aún no está lista">No se hizo ningún cambio. Elige otra sección del menú.</EmptyState></Panel>
  </>;
}

function ShiftHeaderButton({ role, request }: { role: Role; request: ApiRequest }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [registers, setRegisters] = useState<CashRegisterDTO[] | null>(null);
  useEffect(() => {
    let active = true;
    const load = () => void listCashRegisters(request)
      .then(rows => { if (active) setRegisters(rows.filter(row => row.status === 'active')); })
      .catch(() => { if (active) setRegisters(null); });
    load();
    window.addEventListener(SHIFT_CHANGED_EVENT, load);
    return () => { active = false; window.removeEventListener(SHIFT_CHANGED_EVENT, load); };
  }, [request, pathname]);

  const shiftsPath = rolePath(role, 'shifts');
  if (!registers?.length) return <Button variant="secondary" onClick={() => navigate(shiftsPath)}>Turno</Button>;
  const isOpen = registers.some(row => row.has_open_shift);
  const label = isOpen ? 'Caja abierta · Cerrar turno' : 'Caja cerrada · Abrir turno';
  // With several registers the user must pick one on the shifts page before acting.
  const target = registers.length === 1 ? `${shiftsPath}?action=${isOpen ? 'close' : 'open'}` : shiftsPath;
  return <Button variant="secondary" className={`header-action-control header-shift-control ${isOpen ? 'is-shift-open' : 'is-shift-closed'}`}
    aria-label={label} title={label} onClick={() => navigate(target)}>
    <span className="header-shift-dot" aria-hidden="true" /><span>{isOpen ? 'Caja abierta' : 'Caja cerrada'}</span>
  </Button>;
}

const pageTitles: Record<string, string> = {
  '/reception/home': 'Inicio de recepción',
  '/reception/staff': 'Personal',
  '/owner/overview': 'Resumen del negocio',
  '/owner/alerts': 'Alertas',
  '/owner/attendance': 'Visitas del gimnasio',
  '/owner/expenses': 'Finanzas del negocio',
  '/owner/members': 'Socios y membresías',
  '/reception/members': 'Socios y membresías',
  '/owner/shifts': 'Turno de trabajo',
  '/reception/shifts': 'Turno de trabajo',
  '/owner/inventory': 'Inventario y conteo físico',
  '/reception/inventory': 'Inventario y conteo físico',
  '/owner/history': 'Historial de movimientos',
  '/owner/plans': 'Catálogo de planes',
  '/owner/permissions': 'Permisos y accesos',
  '/owner/gimi': 'Asistente Gimi',
  '/owner/documents': 'Documentos',
  '/reception/documents': 'Documentos',
  '/owner/developer': 'Monitor del sistema',
};

export function ApiProductApp() {
  const access = useProductAccess();
  const admin = useAdminSession();
  const location = useLocation();
  const navigate = useNavigate();
  const principal = access.principal;
  const [reporting, setReporting] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [offlineKeyOpen, setOfflineKeyOpen] = useState(false);
  const errorRequest = !principal ? null : principal.kind === 'admin' ? admin.request : access.request;
  useEffect(() => errorRequest ? watchBrowserErrors(errorRequest) : undefined, [errorRequest]);
  if (!principal) return <Navigate to="/" replace />;

  const isAdmin = principal.kind === 'admin';
  const isPhoneEmployee = principal.kind === 'employee' && principal.session.purpose === 'phone';
  const role: Role = isAdmin ? 'OWNER' : 'RECEPTION';
  const apiRequest = isAdmin ? admin.request : access.request;
  const canManageEmployees = isAdmin && principal.identity.can_manage_employees;
  const isOwner = isAdmin && principal.identity.is_owner;
  const isDeveloper = isAdmin && principal.identity.is_developer === true;
  // An account created only to monitor the system never sees the business.
  const monitorOnly = isDeveloper && principal.identity.has_business_access === false;
  const home = monitorOnly ? '/owner/developer' : homePath(role);

  const items: ProductNavigationItem[] = monitorOnly ? [] : navigation
    .filter(item => item.roles.includes(role))
    .filter(item => !isAdmin || canManageEmployees || item.slug !== 'staff')
    .map(item => ({
      label: isAdmin && item.slug === 'staff' ? 'Personal' : item.roleLabels?.[role] ?? item.label,
      to: rolePath(role, item.slug),
      icon: item.slug as ShellIconName,
    }));
  if (isOwner) items.push({ label: 'Permisos', to: '/owner/permissions', icon: 'components' });

  if (isDeveloper) items.push({ label: 'Desarrollador', to: '/owner/developer', icon: 'developer' });

  async function signOut() {
    try {
      await (isAdmin ? access.exit() : access.leaveProfile());
    } finally {
      navigate('/profiles');
    }
  }
  async function switchProfile() {
    // On a shared device the next person must not find the Admin session open. Elsewhere it stays, because it is
    // what lists the profiles; entering any of them still needs its PIN or the Admin password.
    await (isAdmin && access.device ? access.exit() : access.leaveProfile());
    navigate('/profiles');
  }
  async function unlinkDevice() {
    if (!isPhoneEmployee || access.loading) return;
    const confirmed = window.confirm('Desvincular este dispositivo cerrará esta sesión del teléfono. Para volver a usarlo, un administrador deberá generar un nuevo código de vinculación. ¿Continuar?');
    if (!confirmed) return;
    try {
      await access.unlinkPairedDevice();
      navigate('/profiles');
    } catch {
      // The provider keeps the current session and exposes the failure for retry.
    }
  }
  const appSidebarItems = [
    isAdmin
      ? { label: 'Cambiar contraseña', icon: 'key' as const, onClick: () => setChangingPassword(true) }
      : { label: 'Clave sin internet', icon: 'key' as const, onClick: () => setOfflineKeyOpen(true) },
    { label: 'Reportar un problema', icon: 'report' as const, onClick: () => setReporting(true) },
    { label: 'Cambiar perfil', icon: 'switch' as const, onClick: () => void switchProfile() },
    { label: 'Cerrar sesión', icon: 'logout' as const, onClick: () => void signOut() },
  ];

  const pathname = location.pathname;
  const requestedRole = pathname.startsWith('/owner/') ? 'OWNER' : pathname.startsWith('/reception/') ? 'RECEPTION' : role;
  if (requestedRole !== role || (monitorOnly && pathname !== home)) return <Navigate to={home} replace />;

  let content = <UnavailablePage title={pageTitles[pathname] ?? 'Función no disponible'} />;
  if (pathname === '/reception/home' && principal.kind === 'employee') {
    content = <ApiReceptionHome request={apiRequest} actorId={principal.identity.id} />;
  } else if (pathname === '/owner/overview' && isAdmin && admin.status === 'authenticated') {
    content = <Overview apiRequest={apiRequest} />;
  } else if (pathname === '/owner/history' && isAdmin && admin.status === 'authenticated') {
    content = <History apiRequest={apiRequest} />;
  } else if (pathname === '/owner/attendance' && isAdmin && admin.status === 'authenticated') {
    content = <AttendanceAnalytics apiRequest={apiRequest} />;
  } else if (pathname === '/owner/alerts' && isAdmin && admin.status === 'authenticated') {
    content = <AlertCenter apiRequest={apiRequest} />;
  } else if (pathname === '/owner/plans' && isAdmin && admin.status === 'authenticated') {
    content = <PlanCatalog apiRequest={apiRequest} />;
  } else if (pathname === '/owner/developer' && isDeveloper && admin.status === 'authenticated') {
    content = <Developer request={admin.request} />;
  } else if ((pathname === '/owner/documents' && isAdmin && admin.status === 'authenticated') || (pathname === '/reception/documents' && principal.kind === 'employee')) {
    content = <Documents request={apiRequest} canManage={isAdmin} />;
  } else if (pathname === '/owner/gimi' && isAdmin && admin.status === 'authenticated') {
    content = <GimiDashboard apiRequest={apiRequest} />;
  } else if (pathname === '/owner/expenses' && isAdmin && admin.status === 'authenticated') {
    content = <ExpenseReport apiRequest={apiRequest} canVoid={isOwner} />;
  } else if (pathname === '/owner/staff' && canManageEmployees && admin.status === 'authenticated') {
    content = <><ApiStaffManagement /><ReceptionStations /></>;
  } else if (pathname === '/owner/permissions' && isOwner && admin.status === 'authenticated') {
    content = <OwnerManagementPage request={admin.request} />;
  } else if ((pathname === '/owner/members' || pathname === '/reception/members') && (isAdmin || principal.kind === 'employee')) {
    content = <ApiMembers role={role} request={apiRequest} />;
  } else if ((pathname === '/owner/members/new' || pathname === '/reception/members/new') && (isAdmin || principal.kind === 'employee')) {
    content = <ApiNewMember role={role} request={apiRequest} />;
  } else if ((pathname.startsWith('/owner/members/') || pathname.startsWith('/reception/members/')) && (isAdmin || principal.kind === 'employee')) {
    content = <ApiMemberDetail role={role} request={apiRequest} isAdmin={isAdmin} />;
  } else if (pathname === '/reception/staff' && principal.kind === 'employee') {
    content = <ApiStaffAttendance />;
  } else if ((pathname === '/owner/shifts' || pathname === '/reception/shifts') && (isAdmin || principal.kind === 'employee')) {
    content = <Shifts role={role} apiRequest={apiRequest} actorId={principal.identity.id} actorName={principal.identity.display_name} />;
  } else if ((pathname === '/owner/inventory' || pathname === '/reception/inventory') && (isAdmin || principal.kind === 'employee')) {
    content = <Inventory role={role} apiRequest={apiRequest} staffId={principal.identity.id} />;
  } else if (pathname === '/owner/staff' && !canManageEmployees) {
    content = <UnavailablePage title="Personal" />;
  }

  return <AdminBranchProvider request={isAdmin && !monitorOnly && admin.status === 'authenticated' ? admin.request : null}><ApplicationShell
    items={items}
    brandTo={home}
    caption={principal.identity.display_name}
    headerContent={monitorOnly ? undefined : <>
      {pathname === '/reception/home' && <span id="reception-register-slot" className="reception-register-slot" />}
      <MemberSearch key={role} role={role} request={apiRequest} />
      <Link to={rolePath(role, 'members/new')} className="button button-primary header-new-btn" aria-label="Agregar socio" title="Registrar socio">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
        <span>Nuevo</span>
      </Link>
    </>}
    headerActionsBeforeTheme={monitorOnly ? undefined : <>
      {isAdmin && <BranchSwitcher />}
      <OfflineStatusBadge />
      {role === 'RECEPTION' && <PendingCheckInLog />}
      <ShiftHeaderButton role={role} request={apiRequest} />
    </>}
    headerActionsAfterTheme={isPhoneEmployee ? <>
      <Button variant="secondary" disabled={access.loading} onClick={() => void unlinkDevice()}>Desvincular este dispositivo</Button>
      {access.error && <span role="alert">{access.error}</span>}
    </> : isAdmin ? undefined : <Button variant="secondary" title="Bloquear la pantalla y pedir el PIN" onClick={access.lock}>Bloquear</Button>}
    sidebarBottomItems={appSidebarItems}
    afterMain={<>{!monitorOnly && pathname !== '/owner/gimi' && <GimiChatWidget key={principal.identity.id} role={role} request={apiRequest} />}
      {reporting && <ReportProblem request={apiRequest} page={pathname} onClose={() => setReporting(false)} />}
      {isAdmin && changingPassword && <ChangePasswordModal request={apiRequest} onClose={() => setChangingPassword(false)} />}<ReceptionLock onLeave={switchProfile} /></>}
  >{!isAdmin && <OfflineKeySetup key={principal.identity.id} staffId={principal.identity.id} open={offlineKeyOpen} onOpen={() => setOfflineKeyOpen(true)} onClose={() => setOfflineKeyOpen(false)} />}{content}</ApplicationShell></AdminBranchProvider>;
}
