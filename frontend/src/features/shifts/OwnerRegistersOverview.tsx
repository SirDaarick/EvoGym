import { useEffect, useState } from 'react';
import { getCurrentShift, getShiftSummary, ShiftApiError,
  type ApiRequest, type CashRegisterDTO, type ShiftDTO, type ShiftSummaryDTO } from '@/api/shiftsApi';
import { Badge, Button, PageHeader } from '@/shared/ui';
import { StatTile } from '@/shared/StatTile';
import { formatMoney } from '@/shared/formatters/money';

interface RegisterSummary { shift: ShiftDTO | null; summary: ShiftSummaryDTO | null; error?: string }

export function OwnerRegistersOverview({ registers, apiRequest, onSelect }: {
  registers: CashRegisterDTO[]; apiRequest: ApiRequest; onSelect: (id: string) => void;
}) {
  const [data, setData] = useState<Record<string, RegisterSummary>>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setData({});
    void Promise.all(registers.map(async register => {
      try {
        const shift = await getCurrentShift(apiRequest, register.id).catch(reason => {
          if (reason instanceof ShiftApiError && reason.status === 404) return null;
          throw reason;
        });
        if (!shift) return [register.id, { shift: null, summary: null }] as const;
        const summary = await getShiftSummary(apiRequest, shift.id);
        if (shift.cash_register_id !== register.id || summary.shift_id !== shift.id ||
            ![summary.confirmed_minor, summary.pending_transfer_minor, summary.expense_minor, summary.expected_cash_minor]
              .every(Number.isSafeInteger)) throw new Error('Invalid register summary.');
        return [register.id, { shift, summary }] as const;
      } catch {
        return [register.id, { shift: null, summary: null, error: 'No se pudo cargar el resumen de esta caja.' }] as const;
      }
    })).then(rows => { if (active) setData(Object.fromEntries(rows)); });
    return () => { active = false; };
  }, [apiRequest, registers, revision]);

  return <>
    <PageHeader eyebrow="PROPIETARIO · TURNOS" title="Resumen de cajas"
      description="Estado y movimientos del turno actual de cada caja autorizada. Selecciona una para consultar su detalle."
      action={<Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Actualizar resumen</Button>} />
    {Object.keys(data).length === 0 && <p role="status">Consultando turnos de las cajas…</p>}
    <section className="stat-grid" aria-label="Cajas autorizadas">
      {registers.map(register => {
        const row = data[register.id];
        const status = !row ? 'Consultando turno…' : row.error ? 'Sin información'
          : row.shift ? (row.shift.status === 'closing' ? 'Cierre en curso' : row.shift.status === 'closed' ? 'Turno cerrado' : 'Turno abierto')
            : 'Sin turno abierto';
        return <StatTile key={register.id} label={register.name} detail={register.code}
          value={<Badge tone={row?.shift ? 'success' : 'neutral'}>{status}</Badge>}>
          {row?.error && <p role="alert">{row.error}</p>}
          {row?.summary && <dl className="register-summary-amounts">
            <dt>Cobros confirmados</dt><dd>{formatMoney(row.summary.confirmed_minor)} MXN</dd>
            <dt>Transferencias pendientes</dt><dd>{formatMoney(row.summary.pending_transfer_minor)} MXN</dd>
            <dt>Gastos</dt><dd>{formatMoney(row.summary.expense_minor)} MXN</dd>
            <dt>Efectivo esperado</dt><dd>{formatMoney(row.summary.expected_cash_minor)} MXN</dd>
          </dl>}
          <Button variant="secondary" onClick={() => onSelect(register.id)}>Ver caja</Button>
        </StatTile>;
      })}
    </section>
  </>;
}
