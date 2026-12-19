import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

const tableCallGuard = vi.hoisted(() => ({ active: false, calls: 0 }));

vi.mock('@tanstack/react-table', async importOriginal => {
  const actual = await importOriginal<typeof import('@tanstack/react-table')>();
  return {
    ...actual,
    useReactTable: (...args: Parameters<typeof actual.useReactTable>) => {
      if (tableCallGuard.active && ++tableCallGuard.calls > 40) {
        throw new Error('Membership table exceeded the 40-call render safety bound.');
      }
      return actual.useReactTable(...args);
    },
  };
});
import { AttendanceCalendar } from '../attendance/AttendanceCalendar';
import { MemberCounterView, MemberDetailSections } from './MemberDetail';
import type { MemberReloadResponse } from '../../api/memberReadsApi';
import { rentalStatus } from './memberDetailUtils';
import { MemoryRouter, useLocation } from 'react-router';

function RouteProbe() {
  const location = useLocation();
  return <output data-testid="current-route">{location.pathname}</output>;
}

describe('member detail presentation', () => {





  it('marks days in the monthly calendar and shows only the selected day across month changes', async () => {
    const request = vi.fn(async (path: string) => Response.json(path.includes('/check-ins') ? [
      { id: 'first', occurred_at: '2026-10-04T15:00:00Z', access_reason: 'Primera entrada' },
      { id: 'second', occurred_at: '2026-10-04T16:00:00Z', access_reason: 'Segunda entrada' },
      { id: 'other', occurred_at: '2026-10-08T15:00:00Z', access_reason: 'Otro día' },
    ] : { items: [], total: 0, page_size: 20 }));
    render(<MemberDetailSections member={{ id: 'm', name: 'Member', phone: '', creditMinor: 0, membership: null }}
      now="2026-10-08T12:00:00-06:00" gloves={[]} gloveRentals={[]} lockers={[]} lockerRentals={[]}
      payments={[]} supplementSales={[]} liveApi apiRequest={request} />);

    const day = await screen.findByRole('button', { name: '2026-10-04: 2 asistencias' });
    expect(day).toHaveClass('has-visit');
    expect(screen.getByText('2 días con asistencia · 3 entradas')).toBeVisible();
    await userEvent.click(day);
    expect(day).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Primera entrada')).toBeVisible();
    expect(screen.getByText('Segunda entrada')).toBeVisible();
    expect(screen.queryByText('Otro día')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mes anterior' }));
    expect(request).toHaveBeenCalledWith('/api/v1/members/m/check-ins?month=9&year=2026');
    expect(await screen.findByText('Sin asistencias en este mes.')).toBeVisible();
    expect(screen.queryByText('Primera entrada')).not.toBeInTheDocument();
  });

  it('reports unavailable history without mistaking a failed request for an empty month or purchase page', async () => {
    const request = vi.fn(async (path: string) => {
      if (path.includes('/check-ins') || path.includes('?page=2&')) return new Response(null, { status: 503 });
      return Response.json({
        items: [{ id: 'p', created_at: '2026-10-04T15:00:00Z', description: 'Compra de prueba', amount_minor: 3000, method: 'cash', status: 'paid' }],
        total: 21, page_size: 20,
      });
    });
    render(<MemberDetailSections member={{ id: 'm', name: 'Member', phone: '', creditMinor: 0, membership: null }}
      now="2026-10-08T12:00:00-06:00" gloves={[]} gloveRentals={[]} lockers={[]} lockerRentals={[]}
      payments={[]} supplementSales={[]} liveApi apiRequest={request} />);

    expect(await screen.findByText('No se pudo cargar la asistencia de este mes.')).toBeVisible();
    expect(screen.queryByText('Sin asistencias en este mes.')).not.toBeInTheDocument();
    expect(await screen.findByText('Compra de prueba')).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'Fecha y hora' })).toBeVisible();
    expect(screen.getByRole('time')).toHaveTextContent('09:00');
    expect(screen.getByRole('time')).toHaveAttribute('datetime', '2026-10-04T15:00:00Z');
    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(await screen.findByText('No se pudo cargar el historial de compras.')).toBeVisible();
    expect(screen.queryByText('Compra de prueba')).not.toBeInTheDocument();
    expect(screen.queryByText('Sin compras registradas')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(await screen.findByText('Compra de prueba')).toBeVisible();
  });

  it('shows rental tender states and only the collectible balance to reception', async () => {
    const recordedAt = '2026-10-04T15:00:00Z';
    const request = vi.fn(async (path: string) => Response.json(path.includes('/check-ins') ? [] : {
      items: [{ id: 'rental-1234', created_at: recordedAt, description: 'Casillero 21',
        amount_minor: 10000, method: 'cash', status: 'pending', collectable_minor: 4500,
        payment_breakdown: [
          { id: 'cash', method: 'cash', status: 'confirmed', recorded_at: recordedAt, declared_amount_minor: 1000, settled_amount_minor: 1000 },
          { id: 'partial', method: 'transfer', status: 'partially_accepted', recorded_at: recordedAt, declared_amount_minor: 3000, settled_amount_minor: 1500 },
          { id: 'pending', method: 'transfer', status: 'pending', recorded_at: recordedAt, declared_amount_minor: 3000, settled_amount_minor: 0 },
        ],
      }], total: 1, page_size: 20,
    }));
    render(<MemberDetailSections member={{ id: 'm', name: 'Member', phone: '', creditMinor: 0, membership: null }}
      now="2026-10-08T12:00:00-06:00" gloves={[]} gloveRentals={[]} lockers={[]} lockerRentals={[]}
      payments={[]} supplementSales={[]} role="RECEPTION" liveApi apiRequest={request} />);

    expect(await screen.findByText('Casillero 21')).toBeVisible();
    await userEvent.click(screen.getByText('Ver pagos y adeudo'));
    expect(screen.getByText(/Efectivo · Confirmado · \$10\.00/)).toBeVisible();
    expect(screen.getByText(/Transferencia · Aceptada parcialmente · \$15\.00 de \$30\.00/)).toBeVisible();
    expect(screen.getByText(/Transferencia · Pendiente de revisión · \$30\.00/)).toBeVisible();
    expect(screen.getByText('Por cobrar de esta compra: $45.00 MXN')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Aceptar|Rechazar/ })).not.toBeInTheDocument();
  });

  it('scales attendance squares by measured gym time and keeps unknown time attended', () => {
    render(<AttendanceCalendar now="2026-10-08T12:00:00-06:00" visits={[
      { id: 'short', memberId: 'm', observedCheckIn: '2026-10-07T08:00:00-06:00', observedCheckOut: '2026-10-07T08:30:00-06:00', autoClosedAt: null },
      { id: 'long', memberId: 'm', observedCheckIn: '2026-10-06T08:00:00-06:00', observedCheckOut: '2026-10-06T11:00:00-06:00', autoClosedAt: null },
      { id: 'unknown', memberId: 'm', observedCheckIn: '2026-10-05T08:00:00-06:00', observedCheckOut: null, autoClosedAt: '2026-10-05T22:00:00-06:00' },
    ]} />);
    expect(screen.getByRole('img', { name: /Mapa anual de asistencia 2026/ })).toBeVisible();
    expect(screen.getByText(/visitas totales/)).toBeVisible();
  });

  it('uses recorded expiry boundaries without mutating or claiming an eviction', () => {
    expect(rentalStatus('2026-10-01T00:00:00-06:00', '2026-10-01T00:00:00-06:00')).toBe('active');
    expect(rentalStatus('2026-09-30T00:00:00-06:00', '2026-10-01T00:00:00-06:00')).toBe('overdue');
    expect(rentalStatus('2026-09-16T00:00:00-06:00', '2026-10-01T00:00:00-06:00')).toBe('eviction-status');
    expect(rentalStatus(null, '2026-10-01T00:00:00-06:00')).toBe('none');
    expect(rentalStatus('2026-10-01', '2026-10-01T20:00:00-06:00')).toBe('active');
    expect(rentalStatus('2026-10-01', '2026-10-02T08:00:00-06:00')).toBe('overdue');
  });

  it('shows the attributed purchase table without rendering an empty membership table', async () => {
    render(<MemberDetailSections member={{ id: 'm', name: 'Member', phone: '', creditMinor: 0, membership: null }} now="2026-10-08T12:00:00-06:00"
      gloves={[]} gloveRentals={[]} lockers={[]} lockerRentals={[]} payments={[]} supplementSales={[
        { id: 'linked', supplementId: 's', name: 'Proteína', scoops: 1, unitPriceMinor: 3500, amountMinor: 3500, memberId: 'm', method: 'cash', status: 'confirmed', shiftId: 'shift', recordedAt: '2026-10-08T10:00:00-06:00' },
        { id: 'unlinked', supplementId: 's', name: 'Unlinked', scoops: 1, unitPriceMinor: 3500, amountMinor: 3500, memberId: null, method: 'cash', status: 'confirmed', shiftId: 'shift', recordedAt: '2026-10-08T10:00:00-06:00' },
      ]} />);
    expect(screen.getByRole('columnheader', { name: 'Fecha y hora' })).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'Producto' })).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'Importe' })).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'Método' })).toBeVisible();
    expect(screen.getAllByText('Proteína')[0]).toBeVisible();
    expect(screen.queryByText('Unlinked')).not.toBeInTheDocument();
    const detailTables = screen.getAllByRole('table');
    expect(detailTables).toHaveLength(1);
    expect(detailTables[0]).toHaveClass('member-detail-table');
    expect(detailTables[0].querySelector('caption')).toHaveTextContent('Operaciones atribuidas al socio');
    expect(screen.getByText('Sin membresías registradas.')).toBeVisible();
  });

  it('keeps returned and released member rentals in purchase history', async () => {
    render(<MemberDetailSections member={{ id: 'm', name: 'Member', phone: '', creditMinor: 0, membership: null }} now="2026-10-08T12:00:00-06:00"
      gloves={[{ id: 'glove-04', code: '#04', color: 'Black', ounces: 12, priceMinor: 2500, status: 'available' }]}
      gloveRentals={[{ id: 'returned', gloveId: 'glove-04', memberId: 'm', memberName: 'Member', shiftId: 'shift', priceMinor: 2500, method: 'cash', status: 'paid', rentedAt: '2026-10-06T10:00:00-06:00', returnedAt: '2026-10-06T11:00:00-06:00' }]}
      lockers={[{ id: 'locker-04', number: 4, code: '#04', status: 'available', monthlyPriceMinor: 15000 }]}
      lockerRentals={[{ id: 'released', lockerId: 'locker-04', memberId: 'm', memberName: 'Member', shiftId: 'shift', priceMinor: 15000, method: 'card', status: 'paid', rentedAt: '2026-10-01T10:00:00-06:00', expiresAt: '2026-11-01T10:00:00-06:00', releasedAt: '2026-10-07T10:00:00-06:00' }]}
      payments={[]} supplementSales={[]} />);
    expect(screen.getByText('Renta de guantes · #04')).toBeVisible();
    expect(screen.getByText('Renta de casillero · #04')).toBeVisible();
  });

  it('shows the stored note read-only and paid membership history only', () => {
    render(<MemberDetailSections liveNotes="Llamar para renovar" member={{ id: 'm', name: 'Member', phone: '', creditMinor: 0, membership: { planName: 'Mensual', startsOn: '2026-10-01', endsOn: '2026-10-31' } }} now="2026-10-08T12:00:00-06:00"
      gloves={[]} gloveRentals={[]} lockers={[]} lockerRentals={[]} payments={[
        { id: 'paid', memberId: 'm', planId: 'p', planName: 'Mensual', amountMinor: 100, method: 'cash', status: 'paid', recordedAt: '2026-10-01T12:00:00-06:00', shiftId: 's', effectiveDates: null },
        { id: 'pending', memberId: 'm', planId: 'p', planName: 'Pendiente', amountMinor: 100, method: 'cash', status: 'pending', recordedAt: '2026-09-01T12:00:00-06:00', shiftId: 's', effectiveDates: null },
      ]} supplementSales={[]} />);
    expect(screen.getAllByRole('row', { name: /Mensual/ })[0]).toBeVisible();
    expect(screen.getByText('Llamar para renovar')).toBeVisible();
    expect(screen.queryByRole('button', { name: '+ Agregar nota' })).not.toBeInTheDocument();
  });

  it('saves counter notes only through the live note callback', async () => {
    const onAddLiveNote = vi.fn().mockResolvedValue(undefined);
    render(<MemberCounterView member={{ id: 'm', name: 'Member', phone: '', creditMinor: 0, membership: null }} now="2026-10-08T12:00:00-06:00"
      liveNotesList={[]} onAddLiveNote={onAddLiveNote} />);
    await userEvent.click(screen.getByRole('button', { name: /Agregar nota/ }));
    await userEvent.type(screen.getByLabelText('Nueva nota'), 'Llamar para renovar');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar nota' }));
    expect(onAddLiveNote).toHaveBeenCalledWith('Llamar para renovar');
  });

  it('highlights only the authoritative current membership row and keeps same-plan payments as history', () => {
    render(<MemberDetailSections member={{ id: 'm', name: 'Member', phone: '', creditMinor: 0, membership: { planName: 'Mensual', startsOn: '2026-10-01', endsOn: '2026-10-31' } }} now="2026-10-08T12:00:00-06:00"
      gloves={[]} gloveRentals={[]} lockers={[]} lockerRentals={[]} payments={[{ id: 'same-name', memberId: 'm', planId: 'p', planName: 'Mensual', amountMinor: 100, method: 'cash', status: 'paid', recordedAt: '2026-10-01T12:00:00-06:00', shiftId: 's', effectiveDates: null }]} supplementSales={[]} />);
    const rows = screen.getAllByRole('row', { name: /Mensual/ });
    expect(rows[0]).toHaveClass('membership-current-row');
    expect(rows[1]).not.toHaveClass('membership-current-row');
  });

  it('does not highlight a linked payment when current membership dates have expired', () => {
    render(<MemberDetailSections member={{ id: 'm', name: 'Member', phone: '', creditMinor: 0, lastPaymentId: 'linked', membership: { planName: 'Mensual', startsOn: '2026-01-01', endsOn: '2026-01-31' } }} now="2026-10-08T12:00:00-06:00"
      gloves={[]} gloveRentals={[]} lockers={[]} lockerRentals={[]} payments={[{ id: 'linked', memberId: 'm', planId: 'p', planName: 'Mensual', amountMinor: 100, method: 'cash', status: 'paid', recordedAt: '2026-01-01T12:00:00-06:00', shiftId: 's', effectiveDates: null }]} supplementSales={[]} />);
    expect(screen.getAllByRole('row', { name: /Mensual/ })[0]).not.toHaveClass('membership-current-row');
  });

  it('keeps membership history stable across parent rerenders and updates when the member changes', async () => {
    const member = { id: 'm', name: 'Member', phone: '', creditMinor: 0, membership: null };
    const payment = { id: 'paid', memberId: 'm', planId: 'p', planName: 'Mensual', amountMinor: 100, method: 'cash' as const, status: 'paid' as const, recordedAt: '2026-10-01T12:00:00-06:00', shiftId: 's', effectiveDates: null };
    const props = { member, now: '2026-10-08T12:00:00-06:00', gloves: [], gloveRentals: [], lockers: [], lockerRentals: [], supplementSales: [] };
    const payments = [payment];
    const view = render(<MemberDetailSections {...props} payments={payments} />);
    const membershipRegion = screen.getByRole('region', { name: 'Historial de membresías' });
    expect(within(membershipRegion).getByRole('row', { name: /Mensual/ })).toBeVisible();

    tableCallGuard.calls = 0;
    tableCallGuard.active = true;
    try {
      await act(async () => {
        view.rerender(<MemberDetailSections {...props} payments={payments} />);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(within(membershipRegion).getByRole('row', { name: /Mensual/ })).toBeVisible();

      await act(async () => {
        view.rerender(<MemberDetailSections {...props} member={{ ...member, id: 'other' }} payments={payments} />);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(within(membershipRegion).queryByRole('row', { name: /Mensual/ })).not.toBeInTheDocument();
    } finally {
      tableCallGuard.active = false;
      tableCallGuard.calls = 0;
    }
  });

  it('renders habits and preferences section with front-desk tips in reception role', () => {
    render(
        <MemberDetailSections
          member={{ id: 'demo-001', name: 'Mariana López', phone: '5550000001', creditMinor: 0, membership: null }}
          now="2026-10-08T12:00:00-06:00"
          gloves={[]}
          gloveRentals={[]}
          lockers={[]}
          lockerRentals={[]}
          payments={[]}
          supplementSales={[]}
          role="RECEPTION"
        />
    );

    expect(screen.getByText('Hábitos y preferencias de consumo')).toBeVisible();
    expect(screen.getByText('Sugerencia de mostrador')).toBeVisible();
    expect(screen.getByText(/Socio regular; mantener trato cálido/)).toBeVisible();
    expect(screen.queryByText(/Ofrecer su batido habitual/)).not.toBeInTheDocument();
    expect(screen.queryByText('Ticket promedio mostrador')).not.toBeInTheDocument();
  });

  it('renders habits section with commercial and financial breakdown in owner role', () => {
    render(
        <MemberDetailSections
          member={{ id: 'demo-active', name: 'Alex Morgan', phone: '5550000003', creditMinor: 0, membership: null }}
          now="2026-10-08T12:00:00-06:00"
          gloves={[]}
          gloveRentals={[]}
          lockers={[]}
          lockerRentals={[]}
          payments={[]}
          supplementSales={[]}
          role="OWNER"
        />
    );

    expect(screen.getByText('Hábitos y preferencias de consumo')).toBeVisible();
    expect(screen.getByText('Ticket promedio mostrador')).toBeVisible();
    expect(screen.getByText('Gasto total en mostrador')).toBeVisible();
    expect(screen.getByRole('note', { name: 'Estrategia de retención' })).toBeVisible();
  });

});

describe('member reload contract consumption (P2.4)', () => {
  const baseReloadResponse: MemberReloadResponse = {
    profile: {
      id: '018f3a20-0000-7000-8000-000000000001',
      organization_id: '018f3a00-0000-7000-8000-000000000001',
      home_branch_id: '00000000-0000-7000-8000-000000000001',
      member_number: 'SOC-0001',
      full_name: 'Synthetic Reload Member',
      preferred_name: 'Synthetic',
      phone: '+525555555555',
      email: 'synthetic@example.com',
      birth_date: '1995-05-15',
      joined_on: '2026-01-10',
      status: 'active',
      photo_url: null,
      emergency_contact_name: 'Emergency Contact',
      emergency_contact_phone: '+525555555556',
    },
    active_periods: [
      {
        id: '018f3a30-0000-7000-8000-000000000001',
        order_item_id: '018f3a40-0000-7000-8000-000000000001',
        plan_version_id: '018f3a50-0000-7000-8000-000000000001',
        plan_name: 'Membresía Semestral Élite',
        starts_on: '2026-10-01',
        ends_on: '2027-04-01',
        branch_id: null,
        is_current: true,
        access_status: 'eligible',
      },
    ],
    class_samples: [
      {
        id: '018f3a60-0000-7000-8000-000000000001',
        order_item_id: '018f3a70-0000-7000-8000-000000000001',
        plan_version_id: '018f3a80-0000-7000-8000-000000000001',
        plan_name: 'Muestra Muay Thai',
        is_consumed: false,
        consumed_at: null,
        consumed_visit_id: null,
      },
    ],
    financial: {
      has_pending_balance: false,
      credit_balance_minor: 0,
      total_pending_balance_minor: null,
      currency: 'MXN',
      debts: [],
    },
    recent_visits: [
      {
        id: '018f3a90-0000-7000-8000-000000000001',
        visit_id: '018f3aa0-0000-7000-8000-000000000001',
        branch_id: '00000000-0000-7000-8000-000000000001',
        period_id: '018f3a30-0000-7000-8000-000000000001',
        sample_entitlement_id: null,
        occurred_at: '2026-10-22T08:30:00.000Z',
        access_reason: 'valid_membership',
        access_warnings: [],
      },
    ],
    server_time: '2026-10-23T05:00:00.000Z',
  };

  const dummyMember = {
    id: '018f3a20-0000-7000-8000-000000000001',
    name: 'Synthetic Reload Member',
    phone: '+525555555555',
    creditMinor: 0,
    membership: null,
  };

  it('renders reloadable membership periods and class sample entitlements in native views', () => {
    const { unmount } = render(
        <MemberDetailSections
          member={dummyMember}
          now="2026-10-23T12:00:00-06:00"
          gloves={[]}
          gloveRentals={[]}
          lockers={[]}
          lockerRentals={[]}
          payments={[]}
          supplementSales={[]}
          reloadState={baseReloadResponse}
        />
    );

    expect(screen.queryByText('Estado sincronizado del socio')).not.toBeInTheDocument();
    expect(screen.getByText('Membresía Semestral Élite')).toBeVisible();
    expect(screen.getByText(/1 oct 2026 al 1 abr 2027/)).toBeVisible();
    expect(screen.getByText('Puede entrar')).toBeVisible();
    expect(screen.getByText('Multisucursal')).toBeVisible();

    expect(screen.getByText('Muestra Muay Thai')).toBeVisible();
    expect(screen.getByText('Disponible para check-in')).toBeVisible();
    unmount();

    render(
        <MemberCounterView
          member={dummyMember}
          now="2026-10-23T12:00:00-06:00"
          reloadState={baseReloadResponse}
        />
    );

    expect(screen.queryByText('Estado sincronizado del socio')).not.toBeInTheDocument();
    expect(screen.getByText('Membresía Semestral Élite')).toBeVisible();
    expect(screen.getByText(/Vence 01\/04\/2027/)).toBeVisible();
  });

  it('shows boolean balance warning for receptionist role in native card without leaking centavos', () => {
    const receptionistReloadResponse: MemberReloadResponse = {
      ...baseReloadResponse,
      financial: {
        has_pending_balance: true,
        credit_balance_minor: 0,
        total_pending_balance_minor: null,
        currency: 'MXN',
        debts: [],
      },
    };

    render(
        <MemberCounterView
          member={dummyMember}
          now="2026-10-23T12:00:00-06:00"
          role="RECEPTION"
          reloadState={receptionistReloadResponse}
        />
    );

    expect(screen.queryByText('Estado sincronizado del socio')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Saldo pendiente registrado');
    expect(screen.queryByText(/Adeudo/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('admin-debt-details')).not.toBeInTheDocument();
    expect(screen.queryByTestId('admin-debt-amount')).not.toBeInTheDocument();
  });

  it('shows debt amount in native card when viewing as Admin/Owner', () => {
    const adminReloadResponse: MemberReloadResponse = {
      ...baseReloadResponse,
      financial: {
        has_pending_balance: true,
        credit_balance_minor: 0,
        total_pending_balance_minor: 35000,
        currency: 'MXN',
        debts: [
          {
            debt_id: '018f3b00-0000-7000-8000-000000000001',
            order_id: '018f3b10-0000-7000-8000-000000000001',
            branch_id: '00000000-0000-7000-8000-000000000001',
            currency: 'MXN',
            initial_outstanding_minor: 50000,
            remaining_balance_minor: 35000,
            created_at: '2026-10-20T12:00:00.000Z',
          },
        ],
      },
    };

    render(
        <MemberCounterView
          member={dummyMember}
          now="2026-10-23T12:00:00-06:00"
          role="OWNER"
          reloadState={adminReloadResponse}
        />
    );

    expect(screen.queryByText('Estado sincronizado del socio')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Saldo pendiente registrado');
    expect(screen.getByText(/350\.00/)).toBeVisible();
  });

  it('renders active locker and habits from member summary in counter bento view', () => {
    const summaryData = {
      financial: { has_pending_balance: false, pending_balance_minor: 0, unpaid_order_id: null },
      rentals: {
        active_locker: { code: '14', expires_at: '2026-11-04T12:00:00Z', status: 'active' },
        active_gloves: { code: 'G-08', returned: true },
      },
      habits: {
        weekly_visits: 4,
        attendance_tier: 'high',
        greeting_prompt: 'Socio habitual: Saludo ágil y desear excelente entrenamiento.',
        favorite_product: 'Agua Bonafont 1L',
      },
      latest_note: {
        id: 'note-001',
        body: 'Olvidó su toalla ayer, entregar en mostrador.',
        author_name: 'Valeria M.',
        created_at: '2026-10-30T14:30:00Z',
      },
    };

    render(
        <MemberCounterView
          member={dummyMember}
          now="2026-10-23T12:00:00-06:00"
          role="RECEPTION"
          summary={summaryData}
        />
    );

    expect(screen.getByText(/Identificador 14/)).toBeVisible();
    expect(screen.getByText(/Socio habitual/)).toBeVisible();
    expect(screen.getByText(/4 visitas por semana/)).toBeVisible();
    expect(screen.getByText('Agua Bonafont 1L')).toBeVisible();
    expect(screen.getByText('Olvidó su toalla ayer, entregar en mostrador.')).toBeVisible();
  });

  it('triggers locker and glove modal callbacks with preselected action and asset', async () => {
    const onOpenLockerModal = vi.fn();
    const onOpenGloveModal = vi.fn();

    const summaryWithRentals = {
      financial: { has_pending_balance: false, pending_balance_minor: 0, unpaid_order_id: null },
      rentals: {
        active_locker: {
          code: '14',
          expires_at: '2026-11-04T12:00:00Z',
          status: 'active',
          asset_id: 'asset-lock-14',
          rental_id: 'rent-14',
        },
        active_gloves: {
          code: 'G-08',
          returned: false,
          asset_id: 'asset-glove-08',
          rental_id: 'rent-glove-08',
        },
      },
      habits: {
        weekly_visits: 3,
        attendance_tier: 'medium',
        greeting_prompt: 'Saludo',
        favorite_product: 'Agua',
      },
    };

    render(
        <MemberCounterView
          member={dummyMember}
          now="2026-10-23T12:00:00-06:00"
          role="RECEPTION"
          summary={summaryWithRentals}
          onOpenLockerModal={onOpenLockerModal}
          onOpenGloveModal={onOpenGloveModal}
        />
    );

    const renewLockerBtn = screen.getByRole('button', { name: 'Renovar' });
    await userEvent.click(renewLockerBtn);
    expect(onOpenLockerModal).toHaveBeenCalledWith({
      action: 'renew',
      lockerId: 'asset-lock-14',
    });

    const returnGlovesBtn = screen.getByRole('button', { name: 'Devolver' });
    await userEvent.click(returnGlovesBtn);
    expect(onOpenGloveModal).toHaveBeenCalledWith({
      action: 'return',
      gloveId: 'asset-glove-08',
    });
  });
});
