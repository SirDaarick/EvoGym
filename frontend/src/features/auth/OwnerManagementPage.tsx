import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Add01Icon,
  Cancel01Icon,
  PencilEdit02Icon,
  Search01Icon,
  Tick02Icon,
} from '@hugeicons/core-free-icons';
import {
  assignRoleBundle,
  deactivateRoleBundle,
  getRoleManagementChoices,
  revokeRoleBundle,
  saveRoleBundle,
  setAdminRole,
  setReceptionRole,
  type RoleManagementChoices,
  type RoleManagementStaff,
} from '../../api/adminRoleManagementApi';
import {
  Badge,
  Button,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  SkeletonStatGrid,
  SkeletonTable,
} from '../../shared/ui';
import { StatTile } from '../../shared/StatTile';
import { AdminTotpCard } from './AdminTotpCard';
import './OwnerManagementPage.css';

type Request = (path: string, init?: RequestInit) => Promise<Response>;

type PermissionGroup =
  | 'Operación y socios'
  | 'Finanzas y auditoría'
  | 'Personal y turnos'
  | 'Otros permisos';

interface PermissionMeta {
  label: string;
  description: string;
  group: PermissionGroup;
}

const GROUP_ORDER: PermissionGroup[] = [
  'Operación y socios',
  'Finanzas y auditoría',
  'Personal y turnos',
  'Otros permisos',
];

const PERMISSION_META: Record<string, PermissionMeta> = {
  member_operational_read: {
    label: 'Consultar socios',
    description: 'Ver perfiles, membresías vigentes e historial operativo.',
    group: 'Operación y socios',
  },
  membership_access_manage: {
    label: 'Gestionar accesos',
    description: 'Pausar, reactivar o ajustar accesos de membresías.',
    group: 'Operación y socios',
  },
  finance_read: {
    label: 'Ver finanzas',
    description: 'Consultar ingresos, egresos, cortes de caja y reportes.',
    group: 'Finanzas y auditoría',
  },
  transfer_review: {
    label: 'Revisar transferencias',
    description: 'Conciliar o rechazar pagos por transferencia bancaria.',
    group: 'Finanzas y auditoría',
  },
  admin_audit_read: {
    label: 'Ver bitácora y alertas',
    description: 'Revisar eventos de auditoría y alertas administrativas.',
    group: 'Finanzas y auditoría',
  },
  staff_compensation_read: {
    label: 'Ver nómina y comisiones',
    description: 'Consultar pagos, tarifas y compensaciones del equipo.',
    group: 'Finanzas y auditoría',
  },
  staff_roster_read: {
    label: 'Ver horarios del personal',
    description: 'Consultar turnos programados y plantilla por sucursal.',
    group: 'Personal y turnos',
  },
  staff_roster_manage: {
    label: 'Editar horarios',
    description: 'Asignar y modificar turnos en la plantilla de personal.',
    group: 'Personal y turnos',
  },
  staff_attendance_record: {
    label: 'Registrar asistencia',
    description: 'Capturar entradas y salidas del personal en turno.',
    group: 'Personal y turnos',
  },
  staff_employee_manage: {
    label: 'Administrar empleados',
    description: 'Vincular cuentas, emitir PIN inicial y gestionar accesos.',
    group: 'Personal y turnos',
  },
};

function getPermissionMeta(permission: string): PermissionMeta {
  if (permission in PERMISSION_META) {
    return PERMISSION_META[permission];
  }
  const readable = permission.replaceAll('_', ' ').replaceAll(':', ' · ');
  return {
    label: readable,
    description: 'Permiso personalizado del sistema.',
    group: 'Otros permisos',
  };
}

function getInitials(identifier: string): string {
  const clean = identifier.trim();
  if (!clean) return 'ST';
  const local = clean.split('@')[0] ?? clean;
  const parts = local.split(/[._\-\s]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return local.slice(0, 2).toUpperCase();
}

export function OwnerManagementPage({ request }: { request: Request }) {
  const [choices, setChoices] = useState<RoleManagementChoices | null>(null);
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [bundleName, setBundleName] = useState('');
  const [editingBundleId, setEditingBundleId] = useState('');
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);

  const [bundleId, setBundleId] = useState('');
  const [scope, setScope] = useState<'organization' | 'branch'>('organization');
  const [branchId, setBranchId] = useState('');

  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);

  const bundleNameInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await getRoleManagementChoices(request);
      setChoices(data);
      setError('');
      setSelectedStaffId((current) => {
        const nonOwner = data.staff.filter((item) => !item.is_owner);
        if (current && nonOwner.some((item) => item.id === current)) {
          return current;
        }
        return nonOwner[0]?.id ?? '';
      });
    } catch {
      setError('No se pudo cargar la configuración de permisos. Verifica tu sesión e inténtalo de nuevo.');
    }
  }, [request]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function mutate(action: () => Promise<unknown>, successMessage: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await action();
      await refresh();
      setFeedback(successMessage);
    } catch {
      setError('No se pudo guardar el cambio. Actualiza el estado actual antes de volver a intentarlo.');
    } finally {
      setBusy(false);
    }
  }

  function startNewBundle() {
    setEditingBundleId('');
    setBundleName('');
    setSelectedPermissions([]);
    bundleNameInputRef.current?.focus();
  }

  function startEditBundle(bundle: RoleManagementChoices['bundles'][number]) {
    setEditingBundleId(bundle.id);
    setBundleName(bundle.name);
    setSelectedPermissions(bundle.permissions);
    bundleNameInputRef.current?.focus();
  }

  const staff = useMemo(
    () => choices?.staff.filter((item) => !item.is_owner) ?? [],
    [choices],
  );

  const filteredStaff = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return staff;
    return staff.filter((item) => item.login_identifier.toLowerCase().includes(query));
  }, [staff, searchQuery]);

  const activeBundles = useMemo(
    () => choices?.bundles.filter((bundle) => bundle.is_active) ?? [],
    [choices],
  );

  const activeAssignments = useMemo(
    () => choices?.assignments.filter((assignment) => assignment.is_active) ?? [],
    [choices],
  );

  const groupedPermissions = useMemo(() => {
    const available = choices?.permissions ?? [];
    const map = new Map<PermissionGroup, string[]>();
    for (const group of GROUP_ORDER) {
      map.set(group, []);
    }
    for (const perm of available) {
      const meta = getPermissionMeta(perm);
      map.get(meta.group)?.push(perm);
    }
    return GROUP_ORDER.map((group) => ({
      group,
      items: map.get(group) ?? [],
    })).filter((entry) => entry.items.length > 0);
  }, [choices]);

  const renderStaffCard = (person: RoleManagementStaff) => {
    const isSelected = person.id === selectedStaffId;
    const personAssignments = activeAssignments.filter((item) => item.staff_id === person.id);
    const receptionCount = person.reception_branch_ids.length;

    return (
      <li
        key={person.id}
        className={`owner-staff-card ${isSelected ? 'is-selected' : ''}`.trim()}
      >
        <button
          type="button"
          className="owner-staff-summary"
          aria-expanded={isSelected}
          onClick={() => setSelectedStaffId(isSelected ? '' : person.id)}
        >
          <span className="owner-staff-identity">
            <span className="owner-avatar" aria-hidden="true">
              {getInitials(person.login_identifier)}
            </span>
            <span className="owner-staff-meta">
              <span className="owner-staff-name">{person.login_identifier}</span>
              <span className="owner-staff-badges">
                {person.is_admin && <Badge tone="success">Admin</Badge>}
                <Badge tone={receptionCount > 0 ? 'neutral' : 'warning'}>
                  Recepción: {receptionCount}
                </Badge>
                <span>
                  {personAssignments.length}{' '}
                  {personAssignments.length === 1 ? 'paquete' : 'paquetes'}
                </span>
              </span>
            </span>
          </span>
          <span className="owner-staff-action-pill">
            {isSelected ? 'Configurando' : 'Configurar'}
          </span>
        </button>

        {isSelected && choices && (
          <div className="owner-staff-details">
            {person.can_be_admin && (
              <div className="owner-detail-block">
                <div className="owner-detail-row">
                  <div>
                    <h3 className="owner-detail-heading">Acceso al panel administrativo</h3>
                    <p className="owner-detail-hint">
                      {person.is_admin
                        ? 'Puede iniciar sesión en el panel con su cuenta.'
                        : 'Solo tiene acceso operativo de empleado.'}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void mutate(
                        () => setAdminRole(request, person.id, !person.is_admin),
                        person.is_admin
                          ? 'Acceso de administrador revocado.'
                          : 'Acceso de administrador concedido.',
                      )
                    }
                  >
                    {person.is_admin ? 'Revocar acceso Admin' : 'Conceder acceso Admin'}
                  </Button>
                </div>
              </div>
            )}

            <div className="owner-detail-block">
              <div>
                <h3 className="owner-detail-heading">Estaciones de recepción por sucursal</h3>
                <p className="owner-detail-hint">
                  Activa o desactiva en qué sucursales puede operar la recepción.
                </p>
              </div>
              {choices.branches.length === 0 ? (
                <p className="owner-detail-hint">No hay sucursales registradas.</p>
              ) : (
                <div className="owner-branch-grid">
                  {choices.branches.map((branch) => {
                    const hasAccess = person.reception_branch_ids.includes(branch.id);
                    return (
                      <button
                        key={branch.id}
                        type="button"
                        className={`owner-branch-chip ${hasAccess ? 'is-active' : ''}`.trim()}
                        aria-pressed={hasAccess}
                        disabled={busy}
                        onClick={() =>
                          void mutate(
                            () => setReceptionRole(request, person.id, branch.id, !hasAccess),
                            hasAccess
                              ? `Acceso de recepción revocado en ${branch.name}.`
                              : `Acceso de recepción concedido en ${branch.name}.`,
                          )
                        }
                      >
                        {hasAccess && (
                          <HugeiconsIcon icon={Tick02Icon} size={16} aria-hidden="true" />
                        )}
                        <span>{branch.name}</span>
                        <span className="owner-branch-code">({branch.code})</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="owner-detail-block">
              <div>
                <h3 className="owner-detail-heading">Paquetes de permisos asignados</h3>
                <p className="owner-detail-hint">
                  Asigna funciones específicas para toda la organización o una sucursal.
                </p>
              </div>

              {personAssignments.length === 0 ? (
                <p className="owner-detail-hint">Sin paquetes asignados todavía.</p>
              ) : (
                <ul className="owner-assignment-list">
                  {personAssignments.map((assignment) => {
                    const bundle = choices.bundles.find((item) => item.id === assignment.bundle_id);
                    const branch = choices.branches.find((item) => item.id === assignment.branch_id);
                    return (
                      <li key={assignment.id} className="owner-assignment-row">
                        <div className="owner-assignment-info">
                          <strong>{bundle?.name ?? 'Paquete'}</strong>
                          <Badge tone="neutral">
                            {assignment.scope_kind === 'organization'
                              ? 'Toda la organización'
                              : `Sucursal · ${branch?.name ?? 'Sin nombre'}`}
                          </Badge>
                        </div>
                        <Button
                          variant="secondary"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void mutate(
                              () => revokeRoleBundle(request, assignment.id),
                              'Asignación revocada.',
                            )
                          }
                        >
                          Revocar
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="owner-assign-form">
                <div className="field">
                  <label htmlFor="role-bundle">Paquete</label>
                  <select
                    id="role-bundle"
                    aria-label="Paquete"
                    disabled={busy || activeBundles.length === 0}
                    value={bundleId}
                    onChange={(event) => setBundleId(event.target.value)}
                  >
                    <option value="">Selecciona un paquete</option>
                    {activeBundles.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="role-scope">Alcance</label>
                  <select
                    id="role-scope"
                    aria-label="Alcance"
                    disabled={busy}
                    value={scope}
                    onChange={(event) => setScope(event.target.value as 'organization' | 'branch')}
                  >
                    <option value="organization">Toda la organización</option>
                    <option value="branch">Una sucursal</option>
                  </select>
                </div>

                {scope === 'branch' && (
                  <div className="field owner-assign-full">
                    <label htmlFor="role-branch">Sucursal</label>
                    <select
                      id="role-branch"
                      disabled={busy}
                      value={branchId}
                      onChange={(event) => setBranchId(event.target.value)}
                    >
                      <option value="">Selecciona una sucursal</option>
                      {choices.branches.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.code})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="owner-assign-full">
                  <Button
                    variant="primary"
                    type="button"
                    loading={busy}
                    disabled={busy || !bundleId || (scope === 'branch' && !branchId)}
                    onClick={() =>
                      void mutate(async () => {
                        await assignRoleBundle(request, {
                          staff_id: person.id,
                          bundle_id: bundleId,
                          scope_kind: scope,
                          branch_id: scope === 'branch' ? branchId : null,
                        });
                        setBundleId('');
                        setBranchId('');
                      }, 'Paquete asignado.')
                    }
                  >
                    Asignar paquete
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <section aria-label="Permisos y accesos" className="owner-mgmt">
      <PageHeader
        eyebrow="PROPIETARIO · SEGURIDAD"
        title="Permisos y accesos"
        description="Define qué empleados pueden entrar al panel administrativo, operar recepción por sucursal o usar paquetes de permisos."
        action={
          choices ? (
            <Button variant="primary" type="button" onClick={startNewBundle}>
              <span className="owner-inline-icon">
                <HugeiconsIcon icon={Add01Icon} size={16} aria-hidden="true" />
                <span>Nuevo paquete</span>
              </span>
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div role="alert" className="owner-feedback-row">
          <Notice tone="error">{error}</Notice>
          {!choices && (
            <Button variant="secondary" type="button" onClick={() => void refresh()}>
              Reintentar
            </Button>
          )}
        </div>
      )}

      {feedback && (
        <div role="status" className="owner-feedback-row">
          <Notice tone="success">{feedback}</Notice>
          <Button
            variant="secondary"
            type="button"
            aria-label="Cerrar aviso"
            onClick={() => setFeedback('')}
          >
            <HugeiconsIcon icon={Cancel01Icon} size={16} aria-hidden="true" />
          </Button>
        </div>
      )}

      {!choices && !error && (
        <div role="status" aria-label="Cargando permisos y accesos" className="owner-panel-stack">
          <SkeletonStatGrid count={3} />
          <SkeletonTable rows={4} />
        </div>
      )}

      {choices && (
        <>
          <div className="owner-mgmt-stats">
            <StatTile
              label="Personal registrado"
              value={staff.length}
              detail={`${staff.filter((item) => item.is_admin).length} con acceso Admin`}
            />
            <StatTile
              label="Paquetes activos"
              value={activeBundles.length}
              detail={`${choices.bundles.length} en catálogo`}
            />
            <StatTile
              label="Asignaciones vigentes"
              value={activeAssignments.length}
              detail={`${choices.branches.length} ${choices.branches.length === 1 ? 'sucursal' : 'sucursales'}`}
            />
          </div>

          <AdminTotpCard request={request} />

          <div className="owner-mgmt-workspace">
            <Panel className="owner-staff-panel">
              <div className="owner-panel-stack">
                <div className="owner-section-head">
                  <div>
                    <h2 className="owner-section-title">Personal y accesos</h2>
                    <p className="owner-section-sub">
                      Selecciona una cuenta para configurar su acceso Admin, sucursales de recepción y paquetes.
                    </p>
                  </div>
                  {staff.length > 3 && (
                    <div className="owner-search-box">
                      <span className="owner-search-icon" aria-hidden="true">
                        <HugeiconsIcon icon={Search01Icon} size={16} />
                      </span>
                      <input
                        type="search"
                        aria-label="Buscar empleado"
                        placeholder="Buscar por usuario o correo..."
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                      />
                    </div>
                  )}
                </div>

                {staff.length === 0 ? (
                  <EmptyState title="No hay cuentas de personal todavía">
                    Crea o vincula empleados en la sección de Personal para asignarles permisos aquí.
                  </EmptyState>
                ) : filteredStaff.length === 0 ? (
                  <EmptyState title="Sin coincidencias">
                    No encontramos cuentas que coincidan con "{searchQuery}".
                  </EmptyState>
                ) : (
                  <ul className="owner-staff-list" aria-label="Personal">
                    {filteredStaff.map(renderStaffCard)}
                  </ul>
                )}
              </div>
            </Panel>

            <Panel className="owner-bundles-panel">
              <div className="owner-panel-stack">
                <div>
                  <h2 className="owner-section-title">Paquetes de permisos</h2>
                  <p className="owner-section-sub">
                    Agrupa permisos por puesto (por ejemplo, Encargado o Contador) para asignarlos rápido.
                  </p>
                </div>

                {choices.bundles.length === 0 ? (
                  <p className="owner-detail-hint">
                    Aún no hay paquetes creados. Usa el editor de abajo para crear el primero.
                  </p>
                ) : (
                  <ul className="owner-bundle-list" aria-label="Catálogo de paquetes">
                    {choices.bundles.map((bundle) => (
                      <li
                        key={bundle.id}
                        className={`owner-bundle-card ${editingBundleId === bundle.id ? 'is-editing' : ''} ${bundle.is_active ? '' : 'is-inactive'}`.trim()}
                      >
                        <div className="owner-bundle-head">
                          <div className="owner-bundle-title">
                            <span>{bundle.name}</span>
                            <Badge tone={bundle.is_active ? 'success' : 'neutral'}>
                              {bundle.is_active ? 'Activo' : 'Inactivo'}
                            </Badge>
                            <span className="owner-bundle-count">
                              ({bundle.permissions.length})
                            </span>
                          </div>
                          <div className="owner-bundle-actions">
                            {bundle.is_active && (
                              <Button
                                variant="secondary"
                                type="button"
                                disabled={busy}
                                onClick={() => startEditBundle(bundle)}
                              >
                                <span className="owner-inline-icon">
                                  <HugeiconsIcon icon={PencilEdit02Icon} size={15} aria-hidden="true" />
                                  <span>Editar</span>
                                </span>
                              </Button>
                            )}
                            <Button
                              variant="secondary"
                              type="button"
                              disabled={busy || !bundle.is_active}
                              onClick={() =>
                                void mutate(
                                  () => deactivateRoleBundle(request, bundle.id),
                                  `Paquete "${bundle.name}" desactivado.`,
                                )
                              }
                            >
                              Desactivar
                            </Button>
                          </div>
                        </div>

                        <div className="owner-perm-tags">
                          {bundle.permissions.map((perm) => (
                            <span key={perm} className="owner-perm-tag">
                              {getPermissionMeta(perm).label}
                            </span>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="owner-bundle-editor">
                  <div className="owner-section-head">
                    <h3 className="owner-section-title">
                      {editingBundleId ? `Editando: ${bundleName || 'paquete'}` : 'Crear paquete de permisos'}
                    </h3>
                    {editingBundleId && (
                      <Button variant="secondary" type="button" disabled={busy} onClick={startNewBundle}>
                        Cancelar edición
                      </Button>
                    )}
                  </div>

                  <fieldset disabled={busy}>
                    <legend className="sr-only">Editor de paquete de permisos</legend>

                    <div className="field">
                      <label htmlFor="role-bundle-name">Nombre del paquete</label>
                      <input
                        ref={bundleNameInputRef}
                        id="role-bundle-name"
                        value={bundleName}
                        onChange={(event) => setBundleName(event.target.value)}
                        placeholder="ej. Encargado de sucursal"
                      />
                    </div>

                    <div className="owner-perm-groups">
                      {groupedPermissions.map(({ group, items }) => (
                        <div key={group} className="owner-perm-group">
                          <p className="owner-perm-group-title">{group}</p>
                          <div className="owner-perm-grid">
                            {items.map((permission) => {
                              const meta = getPermissionMeta(permission);
                              const checked = selectedPermissions.includes(permission);
                              return (
                                <label
                                  key={permission}
                                  className={`owner-perm-option ${checked ? 'is-checked' : ''}`.trim()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(event) =>
                                      setSelectedPermissions((current) =>
                                        event.target.checked
                                          ? [...current, permission]
                                          : current.filter((item) => item !== permission),
                                      )
                                    }
                                  />
                                  <span className="owner-perm-option-text">
                                    <span className="owner-perm-option-label">{meta.label}</span>
                                    <span className="owner-perm-option-desc">{meta.description}</span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="owner-editor-footer">
                      <span className="owner-editor-count">
                        {selectedPermissions.length}{' '}
                        {selectedPermissions.length === 1 ? 'permiso seleccionado' : 'permisos seleccionados'}
                      </span>
                      <Button
                        variant="primary"
                        type="button"
                        loading={busy}
                        disabled={busy || !bundleName.trim() || selectedPermissions.length === 0}
                        onClick={() =>
                          void mutate(async () => {
                            await saveRoleBundle(
                              request,
                              { name: bundleName.trim(), permissions: selectedPermissions },
                              editingBundleId || undefined,
                            );
                            setBundleName('');
                            setSelectedPermissions([]);
                            setEditingBundleId('');
                          }, editingBundleId ? 'Cambios del paquete guardados.' : 'Paquete creado.')
                        }
                      >
                        {editingBundleId ? 'Guardar cambios' : 'Crear paquete'}
                      </Button>
                    </div>
                  </fieldset>
                </div>
              </div>
            </Panel>
          </div>
        </>
      )}
    </section>
  );
}
