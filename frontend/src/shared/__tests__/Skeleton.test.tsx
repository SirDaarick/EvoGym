import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  Button,
  SkeletonBentoOverview,
  SkeletonDetail,
  SkeletonProductGrid,
  SkeletonStatGrid,
  SkeletonTable,
} from '../ui';
import { ProductCatalogPanel } from '@/features/reception/home/ProductCatalogPanel';
import { CollectionsView } from '@/features/owner/finance/CollectionsView';
import { ExpensesView } from '@/features/owner/finance/ExpensesView';

describe('Skeleton primitives and Button loading state', () => {
  it('renders accessible status labels on all skeleton variants', () => {
    const { container } = render(
      <>
        <SkeletonProductGrid count={3} label="Cargando productos de prueba…" />
        <SkeletonTable rows={2} columns={3} label="Cargando tabla de prueba…" />
        <SkeletonStatGrid count={2} label="Cargando KPIs de prueba…" />
        <SkeletonBentoOverview label="Cargando resumen de prueba…" />
        <SkeletonDetail label="Cargando detalle de prueba…" />
      </>,
    );

    expect(screen.getByRole('status', { name: 'Cargando productos de prueba…' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Cargando tabla de prueba…' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Cargando KPIs de prueba…' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Cargando resumen de prueba…' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Cargando detalle de prueba…' })).toBeInTheDocument();
    expect(container.querySelectorAll('.skeleton-product-card')).toHaveLength(3);
  });

  it('disables Button and sets aria-busy when loading is true', () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Guardar
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Guardar' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button.querySelector('.ui-spinner')).not.toBeNull();
    button.click();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('shows SkeletonProductGrid instead of empty state while ProductCatalogPanel is loading', () => {
    render(
      <ProductCatalogPanel
        stock={[]}
        quantities={{}}
        locked={false}
        loading
        onQuantityChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('status', { name: 'Cargando productos de la caja…' })).toBeInTheDocument();
    expect(screen.queryByText('Sin productos')).not.toBeInTheDocument();
  });

  it('shows SkeletonTable instead of empty state while CollectionsView and ExpensesView are loading', () => {
    const emptyProjection = {
      from: '2026-11-01',
      to: '2026-11-18',
      confirmedIncomeMinor: 0,
      cashIncomeMinor: 0,
      cardIncomeMinor: 0,
      transferIncomeMinor: 0,
      pendingTransferMinor: 0,
      creditAppliedMinor: 0,
      expensesMinor: 0,
      payrollMinor: 0,
      netCashFlowMinor: 0,
      sourceTotals: [],
      rows: [],
    };
    const emptyTable = { sorting: [], pagination: { pageIndex: 0, pageSize: 10 } };

    render(
      <>
        <CollectionsView
          projection={emptyProjection as never}
          loading
          collectionFilters={{ search: '', source: 'all', method: 'all', status: 'all' }}
          setCollectionFilters={vi.fn()}
          collectionTable={emptyTable}
          setCollectionSorting={vi.fn()}
          setCollectionPagination={vi.fn()}
        />
        <ExpensesView
          items={[]}
          loading
          filters={{ search: '', category: 'all' }}
          onFiltersChange={vi.fn()}
          table={emptyTable}
          setSorting={vi.fn()}
          setPagination={vi.fn()}
        />
      </>,
    );

    expect(screen.getByRole('status', { name: 'Cargando cobros…' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Cargando gastos…' })).toBeInTheDocument();
    expect(screen.queryByText('Sin cobros confirmados')).not.toBeInTheDocument();
    expect(screen.queryByText('Sin gastos registrados')).not.toBeInTheDocument();
  });
});
