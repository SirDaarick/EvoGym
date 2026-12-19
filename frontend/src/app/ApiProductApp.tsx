import { useEffect, useState } from 'react';
import { listCashRegisters, SHIFT_CHANGED_EVENT, type ApiRequest, type CashRegisterDTO } from '../api/shiftsApi';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useProductAccess } from '../features/auth/ProductAccessProvider';
import { useAdminSession } from '../features/auth/AdminSessionProvider';
import { ReceptionLock } from '../features/auth/ReceptionLock';
import { MemberSearch } from '../features/members/MemberSearch';
import { ApiMembers, ApiMemberDetail, ApiNewMember } from './ApiMembers';
import { ApiStaffAttendance } from './ApiStaffAttendance';
import { ApiReceptionHome } from './ApiReceptionHome';
import { Shifts } from '../features/shifts/Shifts';
import { Inventory } from '../features/inventory/Inventory';
import { OwnerManagementPage } from '../features/auth/OwnerManagementPage';
import { ApiStaffManagement } from '../features/owner/StaffManagement';
import { ReceptionStations } from '../features/owner/staff/ReceptionStations';
import { PlanCatalog } from '../features/owner/PlanCatalog';
import { ExpenseReport } from '../features/owner/ExpenseReport';
import { AlertCenter } from '../features/owner/AlertCenter';
import { Overview } from '../features/owner/Overview';
import { AttendanceAnalytics } from '../features/owner/AttendanceAnalytics';
import { History } from '../features/owner/History';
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
    <PageHeader eyebrow="API · DISPONIBILIDAD" title={title} description="Esta pantalla conserva su acceso, pero la operación todavía no está conectada a la API." />
    <Panel><EmptyState title="Función no disponible">No se ejecutaron cambios ni se cargaron datos locales. Vuelve a intentarlo cuando la integración esté habilitada.</EmptyState></Panel>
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
  '/owner/alerts': 'Centro de alertas operativas',
  '/owner/attendance': 'Afluencia y capacidad del gimnasio',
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
  '/owner/gimi': 'Monitor y Conocimiento de Gimi',
};

export function ApiProductApp() {
  const access = useProductAccess();
  const admin = useAdminSession();
  const location = useLocation();
  const navigate = useNavigate();
  const principal = access.principal;
  if (!principal) return <Navigate to="/" replace />;

  const isAdmin = principal.kind === 'admin';
  const isPhoneEmployee = principal.kind === 'employee' && principal.session.purpose === 'phone';
  const role: Role = isAdmin ? 'OWNER' : 'RECEPTION';
  const apiRequest = isAdmin ? admin.request : access.request;
  const canManageEmployees = isAdmin && principal.identity.can_manage_employees;
  const isOwner = isAdmin && principal.identity.is_owner;

  const items: ProductNavigationItem[] = navigation
    .filter(item => item.roles.includes(role))
    .filter(item => !isAdmin || canManageEmployees || item.slug !== 'staff')
    .map(item => ({
      label: isAdmin && item.slug === 'staff' ? 'Personal' : item.roleLabels?.[role] ?? item.label,
      to: rolePath(role, item.slug),
      icon: item.slug as ShellIconName,
    }));
  if (isOwner) items.push({ label: 'Permisos', to: '/owner/permissions', icon: 'components' });

  const shellItems: ProductNavigationItem[] = items.map(item => item);

  async function signOut() {
    try {
      await (isAdmin ? access.exit() : access.leaveProfile());
    } finally {
      navigate('/profiles');
    }
  }
  async function switchProfile() {
    // Where reception has its own authorization, nothing depends on the Admin session staying open.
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
    { label: 'Cambiar perfil', icon: 'switch' as const, onClick: () => void switchProfile() },
    { label: 'Cerrar sesión', icon: 'logout' as const, onClick: () => void signOut() },
  ];

  const pathname = location.pathname;
  const requestedRole = pathname.startsWith('/owner/') ? 'OWNER' : pathname.startsWith('/reception/') ? 'RECEPTION' : role;
  if (requestedRole !== role) return <Navigate to={homePath(role)} replace />;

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
  } else if (pathname === '/owner/gimi' && isAdmin && admin.status === 'authenticated') {
    content = <GimiDashboard apiRequest={apiRequest} />;
  } else if (pathname === '/owner/expenses' && isAdmin && admin.status === 'authenticated') {
    content = <ExpenseReport apiRequest={apiRequest} />;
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
    content = <Inventory role={role} apiRequest={apiRequest} />;
  } else if (pathname === '/owner/staff' && !canManageEmployees) {
    content = <UnavailablePage title="Personal" />;
  }

  return <AdminBranchProvider request={isAdmin && admin.status === 'authenticated' ? admin.request : null}><ApplicationShell
    items={shellItems}
    brandTo={homePath(role)}
    caption={principal.identity.display_name}
    headerContent={<>
      {pathname === '/reception/home' && <span id="reception-register-slot" className="reception-register-slot" />}
      <MemberSearch key={role} role={role} request={apiRequest} />
      <Link to={rolePath(role, 'members/new')} className="button button-primary header-new-btn" aria-label="Agregar socio" title="Registrar socio">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
        <span>Nuevo</span>
      </Link>
    </>}
    headerActionsBeforeTheme={<>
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
    afterMain={<><GimiChatWidget role={role} request={apiRequest} /><ReceptionLock onLeave={switchProfile} /></>}
  >{content}</ApplicationShell></AdminBranchProvider>;
}
