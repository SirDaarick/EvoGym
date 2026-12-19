import { type FinanceDateRange, type FinanceProjection, isValidFinanceRange } from '@/domain/finance';
import { validPeriod } from '@/domain/reporting';
import { Button, Notice, PageHeader } from '../../../shared/ui';
import { PeriodFields } from '../PeriodFields';
import type { FinanceTab } from './types';

const labels: Record<FinanceTab, string> = {
  balance: 'Balance',
  cobros: 'Cobros',
  gastos: 'Gastos',
  presupuesto: 'Presupuesto',
};

interface FinanceToolbarProps {
  range: FinanceDateRange;
  projection: FinanceProjection;
  onRangeChange: (range: FinanceDateRange) => void;
  active: FinanceTab;
  printDetail: string;
}

export function FinanceToolbar({ range, projection, onRangeChange, active, printDetail }: FinanceToolbarProps) {
  const rangeValid = isValidFinanceRange(range);
  const generatedAt = new Date().toLocaleString('es-MX', {
    timeZone: 'America/Mexico_City',
  });

  return <>
    <PageHeader
      eyebrow="FINANZAS"
      title="Dinero del negocio"
      description="Cuánto entra, cuánto sale y qué falta por cobrar."
      action={
        <Button variant="secondary" onClick={() => window.print()}>
          Imprimir o guardar PDF
        </Button>
      }
    />
    <PeriodFields period={range} onChange={onRangeChange}>
      {validPeriod(range) && !rangeValid && <div role="alert"><Notice tone="error">Elige como máximo un año.</Notice></div>}
    </PeriodFields>
    <div className="finance-print-meta" aria-hidden="true">
      <span>
        Vista impresa: {labels[active]} · {range.from} a {range.to} · MXN
      </span>
      <span>
        {printDetail} · {projection.rows.length} movimientos · {generatedAt}
      </span>
    </div>
  </>;
}
