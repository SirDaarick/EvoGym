import { formatMoney } from '@/shared/formatters/money';
import { getFinanceComparison, getFinanceTimeBins, getPreviousComparableRange, type FinanceProjection, type FinanceDateRange } from '@/domain/finance';
import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Badge, Panel } from '../../../shared/ui';
import {
  FinanceFlowChart,
  FinancePeriodComparisonChart,
  FinanceReconciliationWaterfall,
} from './FinanceCharts';
import { SimpleFinanceTable } from './FinanceTable';
import type { FlowGranularity } from './types';

interface BalanceViewProps {
  projection: FinanceProjection;
  previous: FinanceProjection;
  range: FinanceDateRange;
  granularity: FlowGranularity;
  onGranularityChange: (value: FlowGranularity) => void;
}

const mxn = (minor: number) => `${formatMoney(minor)} MXN`;

export function BalanceView({ projection, previous, range, granularity, onGranularityChange }: BalanceViewProps) {
  const { totals } = projection;
  const previousRange = getPreviousComparableRange(range);
  const comparison = getFinanceComparison(totals.balanceMinor, previous.totals.balanceMinor);
  const currentDays = (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86400000 + 1;
  const previousDays = (Date.parse(`${previousRange.to}T00:00:00Z`) - Date.parse(`${previousRange.from}T00:00:00Z`)) / 86400000 + 1;
  const orphanCount = projection.rows.filter(row => row.orphan).length;
  const flowTotals = getFinanceTimeBins(projection.rows, range).reduce(
    (total, bin) => ({
      inflows: total.inflows + bin.inflowMinor,
      outflows: total.outflows + bin.outflowMinor,
    }),
    { inflows: 0, outflows: 0 },
  );
  const { inflows, outflows } = flowTotals;
  const previousFlowTotals = getFinanceTimeBins(previous.rows, previousRange).reduce(
    (total, bin) => ({
      inflows: total.inflows + bin.inflowMinor,
      outflows: total.outflows + bin.outflowMinor,
    }),
    { inflows: 0, outflows: 0 },
  );
  const { inflows: previousInflows, outflows: previousOutflows } = previousFlowTotals;

  const breakdownRows = useMemo(() => [
    { concept: 'Total cobrado', amount: mxn(totals.grossMinor) },
    { concept: 'Devoluciones', amount: `−${mxn(totals.refundsMinor)}` },
    { concept: 'Cobrado menos devoluciones', amount: mxn(totals.netMinor) },
    { concept: 'Otros ingresos', amount: mxn(totals.extrasMinor) },
    { concept: 'Gastos', amount: `−${mxn(totals.expensesMinor)}` },
    { concept: 'Transferencias por confirmar (no sumadas)', amount: mxn(totals.pendingMinor) },
  ], [totals.grossMinor, totals.refundsMinor, totals.netMinor, totals.extrasMinor, totals.expensesMinor, totals.pendingMinor]);

  const breakdownColumns = useMemo<ColumnDef<{ concept: string; amount: string }, unknown>[]>(() => [
    {
      accessorKey: 'concept',
      header: 'Concepto',
    },
    {
      accessorKey: 'amount',
      header: 'Cantidad',
      cell: info => <span className="numeric">{String(info.getValue())}</span>,
    },
  ], []);

  return <div className="finance-view finance-balance-view">
      <section className="finance-kpis" aria-label="Datos principales del dinero">
      <Panel className="finance-kpi finance-kpi-inflow">
        <span>Entradas</span>
        <strong>{mxn(inflows)}</strong>
        <small>Lo que se cobró y otros ingresos</small>
      </Panel>
      <Panel className="finance-kpi finance-kpi-outflow">
        <span>Salidas</span>
        <strong>{mxn(outflows)}</strong>
        <small>Gastos, devoluciones y otras salidas</small>
      </Panel>
      <Panel className="finance-kpi finance-kpi-balance">
        <span>Balance</span>
        <strong>{mxn(totals.balanceMinor)}</strong>
        <small>Entradas menos salidas del periodo</small>
      </Panel>
    </section>
    <Panel className="finance-flow-panel">
      <div className="finance-section-heading">
        <div>
          <p className="eyebrow">DÍA POR DÍA</p>
          <h2>Entradas y salidas</h2>
          <p className="muted">
            Lo que entró y lo que salió en cada fecha.
          </p>
        </div>
        <p className="finance-chart-total">Quedó <strong>{mxn(inflows - outflows)}</strong></p>
      </div>
    <FinanceFlowChart rows={projection.rows} range={range} granularity={granularity} onGranularityChange={onGranularityChange} />
    </Panel>
    <div className="finance-balance-details">
      <Panel>
        <h2>De dónde sale el resultado</h2>
        <FinanceReconciliationWaterfall totals={totals} />
        <div className="finance-constrained-table">
          <SimpleFinanceTable
            label="De dónde sale el resultado"
            rows={breakdownRows}
            columns={breakdownColumns}
          />
        </div>
        <p className="muted">Los pagos pendientes no se suman aquí.</p>
      </Panel>
      <Panel>
        <h2>Comparación de periodos</h2>
        <FinancePeriodComparisonChart
          current={{
            inflowsMinor: inflows,
            outflowsMinor: outflows,
            balanceMinor: totals.balanceMinor,
          }}
          previous={{
            inflowsMinor: previousInflows,
            outflowsMinor: previousOutflows,
            balanceMinor: previous.totals.balanceMinor,
          }}
        />
        <p>Periodo seleccionado: <strong>{range.from}–{range.to}</strong> ({currentDays} días).</p>
        <p>Comparado con los días anteriores: <strong>{previousRange.from}–{previousRange.to}</strong> ({previousDays} días).</p>
        <p>
          Cambio: <strong>{mxn(comparison.deltaMinor)}</strong>{' '}
          {comparison.deltaPercent === null
            ? <Badge>Sin datos anteriores para comparar</Badge>
            : <span>({comparison.deltaPercent.toFixed(1)}%)</span>}
        </p>
      </Panel>
    </div>
    {projection.issues.length > 0 && (
      <Panel className="finance-warning">
        <h2>Movimientos no incluidos</h2>
        <p>
          {projection.issues.length} movimientos tienen un monto o una fecha incorrectos y no se sumaron. Pide que los revisen.
        </p>
      </Panel>
    )}
    {orphanCount > 0 && (
      <Panel className="finance-warning">
        <h2>Movimientos sin detalle</h2>
        <p>
          {orphanCount} movimientos sí se sumaron, pero no se sabe de qué venta o pago vienen.
        </p>
      </Panel>
    )}
  </div>;
}
