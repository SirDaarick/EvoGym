import { useCallback, useEffect, useMemo, useState } from 'react';
import { barY, defineChart } from '@tanstack/charts';
import { Chart } from '@tanstack/charts/react';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { tooltip } from '@tanstack/charts/tooltip';
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Add01Icon,
  Alert01Icon,
  Cash01Icon,
  Coins01Icon,
  PencilEdit02Icon,
  Search01Icon,
} from '@hugeicons/core-free-icons';

import { useDemo } from '../../demo/DemoProvider';
import {
  createProduct,
  getInventoryAnalytics,
  toggleProductActive,
  updateProduct,
  type InventoryPeriod,
  type ProductAnalyticsRow,
  type TopSellerItem,
} from '../../demo/inventoryAnalyticsSelector';
import {
  createCatalogProduct,
  listBranches,
  listBranchInventory,
  listStockMovements,
  updateCatalogProduct,
  type AuthenticatedRequest,
  type BranchItem,
  type StockItem,
  type StockMovementItem,
} from '../../api/inventoryApi';
import { createEmptyDemoState } from '../../demo/adapter';
import type { DemoState } from '../../domain/models';
import { Badge, Button, EmptyState, Notice, PageHeader, Panel, SkeletonStatGrid, SkeletonTable, TableRegion } from '../../shared/ui';
import { GuantesModal } from '../reception/GuantesModal';
import { CasillerosModal } from '../reception/CasillerosModal';
import './InventoryAnalytics.css';

type FilterPillOption = 'all' | 'active' | 'lowStock' | 'zeroSales' | 'inactive';

const PERIOD_OPTIONS: { id: InventoryPeriod; label: string }[] = [
  { id: 'today', label: 'Hoy' },
  { id: 'week', label: 'Semana' },
  { id: 'month', label: 'Mes' },
  { id: 'all', label: 'Todo' },
];

function isFinancialMovement(movement: StockMovementItem) {
  // Discarded returns keep their canonical refund key even when the amount is unavailable.
  return movement.kind === 'sale' || movement.kind === 'return' || (movement.kind === 'waste'
    && (movement.amount_minor != null || /^return:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(movement.idempotency_key)));
}

export function InventoryAnalytics({ apiRequest }: { apiRequest?: AuthenticatedRequest } = {}) {
  let demoContext: ReturnType<typeof useDemo> | null = null;
  try {
    demoContext = useDemo();
  } catch {
    demoContext = null;
  }

  if (!apiRequest && !demoContext) {
    throw new Error('useDemo requires DemoProvider');
  }

  const [period, setPeriod] = useState<InventoryPeriod>('month');
  const [chartMetric, setChartMetric] = useState<'units' | 'revenue'>('units');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<FilterPillOption>('all');
  const [sorting, setSorting] = useState<SortingState>([
    { id: 'currentStock', desc: false },
  ]);

  // Live API state
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [liveStock, setLiveStock] = useState<StockItem[]>([]);
  const [liveMovements, setLiveMovements] = useState<StockMovementItem[]>([]);
  const [loadError, setLoadError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Modals state
  const [isGuantesOpen, setIsGuantesOpen] = useState(false);
  const [isCasillerosOpen, setIsCasillerosOpen] = useState(false);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [newProductName, setNewProductName] = useState('');
  const [newProductCategory, setNewProductCategory] = useState('');
  const [newProductPrice, setNewProductPrice] = useState('');
  const [newProductCost, setNewProductCost] = useState('');
  const [newProductStock, setNewProductStock] = useState('0');
  const [newProductError, setNewProductError] = useState('');
  const [newUnit, setNewUnit] = useState<'piece' | 'scoop'>('piece');
  const [newServings, setNewServings] = useState('');
  const [newContainer, setNewContainer] = useState('');
  const [newContainerCost, setNewContainerCost] = useState('');

  const [editingProduct, setEditingProduct] = useState<ProductAnalyticsRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editCost, setEditCost] = useState('');
  const [editError, setEditError] = useState('');
  const [editUnit, setEditUnit] = useState<'piece' | 'scoop'>('piece');
  const [editServings, setEditServings] = useState('');
  const [editContainer, setEditContainer] = useState('');
  const [editContainerCost, setEditContainerCost] = useState('');

  const [confirmToggleProduct, setConfirmToggleProduct] = useState<ProductAnalyticsRow | null>(null);
  const [loading, setLoading] = useState(Boolean(apiRequest));

  const loadData = useCallback(async () => {
    if (!apiRequest) return;
    setLoading(true);
    try {
      let branchId = selectedBranchId;
      if (!branchId) {
        const branchList = await listBranches(apiRequest);
        setBranches(branchList);
        branchId = branchList[0]?.id ?? '';
        setSelectedBranchId(branchId);
      }
      if (branchId) {
        // The API pages at 100 rows; reports need every product and movement, so read until the reported total.
        const all = async <T,>(load: (offset: number) => Promise<{ items: T[]; total: number }>) => {
          const items: T[] = [];
          for (;;) {
            const page = await load(items.length);
            items.push(...page.items);
            if (!page.items.length || items.length >= page.total) return items;
          }
        };
        const [stock, movements] = await Promise.all([
          all(offset => listBranchInventory(apiRequest, branchId, offset)),
          all(offset => listStockMovements(apiRequest, branchId, offset)),
        ]);
        setLiveStock(stock);
        setLiveMovements(movements);
      }
      setLoadError('');
    } catch {
      setLoadError('No se pudo cargar el inventario.');
    }
    finally { setLoading(false); }
  }, [apiRequest, selectedBranchId]);

  useEffect(() => {
    if (apiRequest) {
      void loadData();
    }
  }, [apiRequest, loadData]);

  // Compute synthesized state for analytics
  const currentState = useMemo<DemoState>(() => {
    if (!apiRequest) {
      return demoContext!.state;
    }
    const salesMovements = liveMovements.filter(isFinancialMovement);
    return {
      ...createEmptyDemoState(),
      // The server already computed on-hand stock; carry it as the opening balance with no client-side movements.
      products: liveStock.map(item => ({
        id: item.product_id,
        name: item.name,
        category: item.category || 'General',
        priceMinor: item.price_minor,
        costMinor: item.cost_minor,
        openingQuantity: item.quantity ?? 0,
        active: item.is_active,
        illustrative: true,
      })),
      stockMovements: [],
      // A returned item may be discarded rather than restocked; only linked refunds count as a sale reversal.
      sales: salesMovements.map(m => {
        const sign = m.kind === 'sale' ? 1 : -1;
        const amount = m.amount_minor ?? 0;
        return {
          id: m.id, kind: 'product' as const, productId: m.product_id, description: '', quantity: sign * m.quantity,
          unitPriceMinor: m.quantity ? Math.round(amount / m.quantity) : 0, amountMinor: sign * amount, method: 'cash' as const,
          status: 'confirmed' as const, shiftId: '', recordedAt: m.recorded_at,
        };
      }),
      shifts: [],
      counts: [],
      members: [],
      cashiers: [],
      currentShiftId: '',
      demoClock: new Date().toISOString(),
    };
  }, [apiRequest, demoContext, liveStock, liveMovements]);
  const hasIncompleteHistory = Boolean(apiRequest) && liveMovements.some(m =>
    isFinancialMovement(m) && m.amount_minor == null);

  // Compute analytics via pure selector
  const analytics = useMemo(() => {
    return getInventoryAnalytics(currentState, period);
  }, [currentState, period]);

  // Filter items in the table
  const filteredProducts = useMemo(() => {
    return analytics.productRows.filter(p => {
      // Filter pill
      if (selectedFilter === 'active' && !p.active) return false;
      if (selectedFilter === 'inactive' && p.active) return false;
      if (selectedFilter === 'lowStock' && (!p.active || !p.isLowStock)) return false;
      if (selectedFilter === 'zeroSales' && (!p.active || !p.isZeroSales)) return false;

      // Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const matchesName = p.name.toLowerCase().includes(query);
        const matchesCat = p.category.toLowerCase().includes(query);
        return matchesName || matchesCat;
      }

      return true;
    });
  }, [analytics.productRows, selectedFilter, searchQuery]);

  // Pill counts
  const pillCounts = useMemo(() => {
    let all = 0;
    let active = 0;
    let lowStock = 0;
    let zeroSales = 0;
    let inactive = 0;

    for (const p of analytics.productRows) {
      all += 1;
      if (p.active) {
        active += 1;
        if (p.isLowStock) lowStock += 1;
        if (p.isZeroSales) zeroSales += 1;
      } else {
        inactive += 1;
      }
    }

    return { all, active, lowStock, zeroSales, inactive };
  }, [analytics.productRows]);

  // Top 5 data for chart
  const topSellersList = useMemo<TopSellerItem[]>(() => {
    return chartMetric === 'units'
      ? analytics.topSellersRankings.byUnits.slice(0, 5)
      : analytics.topSellersRankings.byRevenue.slice(0, 5);
  }, [analytics, chartMetric]);

  const chartData = useMemo(() => {
    return topSellersList.map(item => ({
      name: item.name.length > 14 ? item.name.slice(0, 12) + '…' : item.name,
      fullName: item.name,
      value: chartMetric === 'units' ? item.unitsSold : Math.round(item.revenueMinor / 100),
      unitsSold: item.unitsSold,
      revenueFormatted: item.revenueFormatted,
      percent: item.percent,
    }));
  }, [topSellersList, chartMetric]);

  // TanStack Chart definition
  const chartDefinition = useMemo(() => {
    if (!chartData.length) return null;
    return defineChart({
      marks: [
        barY(chartData, {
          x: 'name',
          y: 'value',
          fill: '#FC6C06',
          radius: 4,
        }),
      ],
      scales: {
        x: {
          scale: () => scaleBand().padding(0.28),
        },
        y: {
          scale: scaleLinear,
          nice: true,
          grid: true,
          axis: {
            label: chartMetric === 'units' ? 'Unidades vendidas' : 'Total MXN ($)',
            ticks: {
              format: (val: number) =>
                chartMetric === 'units' ? `${val} pzas` : `$${val.toLocaleString()}`,
            },
          },
        },
      },
      tooltip,
      keyboard: true,
    });
  }, [chartData, chartMetric]);

  // TanStack Table columns
  const columns = useMemo<ColumnDef<ProductAnalyticsRow>[]>(
    () => [
      {
        accessorKey: 'name',
        header: ({ column }) => (
          <button
            type="button"
            className="inventory-sort-header-btn"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Producto {column.getIsSorted() === 'asc' ? '▲' : column.getIsSorted() === 'desc' ? '▼' : '↕'}
          </button>
        ),
        cell: ({ row }) => (
          <div className="inventory-prod-cell">
            <span className="inventory-prod-name">{row.original.name}</span>
          </div>
        ),
      },
      {
        accessorKey: 'category',
        header: ({ column }) => (
          <button
            type="button"
            className="inventory-sort-header-btn"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Categoría {column.getIsSorted() === 'asc' ? '▲' : column.getIsSorted() === 'desc' ? '▼' : '↕'}
          </button>
        ),
        cell: ({ row }) => <Badge tone="neutral">{row.original.category}</Badge>,
      },
      {
        accessorKey: 'currentStock',
        header: ({ column }) => (
          <button
            type="button"
            className="inventory-sort-header-btn"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Stock actual {column.getIsSorted() === 'asc' ? '▲' : column.getIsSorted() === 'desc' ? '▼' : '↕'}
          </button>
        ),
        cell: ({ row }) => (
          <div className="inventory-stock-badge-wrap">
            {(() => { const item = liveStock.find(stock => stock.product_id === row.original.id); return item?.unit === 'scoop' && item.servings_per_container ? <span>~{item.quantity ?? 0} scoops aprox. · {item.servings_per_container} scoops/bote (equiv. ~{((item.quantity ?? 0) / item.servings_per_container).toFixed(1)} botes)</span> : <span>{row.original.currentStock}</span>; })()}
            {row.original.active && row.original.isLowStock && (
              <span className="inventory-stock-warning" title="Bajo stock (≤ 5 unidades)">
                Bajo stock
              </span>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'costMinor',
        header: ({ column }) => (
          <button
            type="button"
            className="inventory-sort-header-btn"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Costo unit. {column.getIsSorted() === 'asc' ? '▲' : column.getIsSorted() === 'desc' ? '▼' : '↕'}
          </button>
        ),
        cell: ({ row }) => <span>{row.original.costFormatted} MXN</span>,
      },
      {
        accessorKey: 'priceMinor',
        header: ({ column }) => (
          <button
            type="button"
            className="inventory-sort-header-btn"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Precio venta {column.getIsSorted() === 'asc' ? '▲' : column.getIsSorted() === 'desc' ? '▼' : '↕'}
          </button>
        ),
        cell: ({ row }) => (
          <div>
            <strong>{row.original.priceFormatted} MXN</strong>
          </div>
        ),
      },
      {
        accessorKey: 'unitsSold',
        header: ({ column }) => (
          <button
            type="button"
            className="inventory-sort-header-btn"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Ventas período {column.getIsSorted() === 'asc' ? '▲' : column.getIsSorted() === 'desc' ? '▼' : '↕'}
          </button>
        ),
        cell: ({ row }) => (
          <div>
            <span>{row.original.unitsSold} pzas</span>
            {row.original.unitsSold > 0 && (
              <span className="muted" style={{ display: 'block', fontSize: '12px' }}>
                {row.original.revenueFormatted}
              </span>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'active',
        header: 'Estado',
        cell: ({ row }) => (
          <Badge tone={row.original.active ? 'success' : 'neutral'}>
            {row.original.active ? 'Activo' : 'Inactivo'}
          </Badge>
        ),
      },
      {
        id: 'actions',
        header: 'Acciones',
        cell: ({ row }) => (
          <div className="inventory-table-actions">
            <Button
              variant="secondary"
              className="inventory-action-btn-sm"
              onClick={() => handleOpenEditModal(row.original)}
              aria-label={`Editar ${row.original.name}`}
            >
              <HugeiconsIcon icon={PencilEdit02Icon} size={14} aria-hidden="true" />
              <span>Editar</span>
            </Button>

            <Button
              variant="secondary"
              className="inventory-action-btn-sm"
              onClick={() => setConfirmToggleProduct(row.original)}
              aria-label={row.original.active ? `Desactivar ${row.original.name}` : `Activar ${row.original.name}`}
            >
              {row.original.active ? 'Desactivar' : 'Activar'}
            </Button>
          </div>
        ),
      },
    ],
    [liveStock]
  );

  const table = useReactTable({
    data: filteredProducts,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  // Modal Handlers
  function handleOpenNewModal() {
    setNewProductName('');
    setNewProductCategory('General');
    setNewProductPrice('');
    setNewProductCost('');
    setNewProductStock('0');
    setNewProductError('');
    setNewUnit('piece'); setNewServings(''); setNewContainer(''); setNewContainerCost('');
    setIsNewModalOpen(true);
  }

  async function handleSaveNewProduct(e: React.FormEvent) {
    e.preventDefault();
    setNewProductError('');

    if (!newProductName.trim()) {
      setNewProductError('El nombre del producto es obligatorio.');
      return;
    }

    const priceNum = parseFloat(newProductPrice);
    if (isNaN(priceNum) || priceNum < 0) {
      setNewProductError('El precio de venta debe ser un número positivo.');
      return;
    }

    const costNum = newProductCost.trim() ? parseFloat(newProductCost) : 0;
    if (isNaN(costNum) || costNum < 0) {
      setNewProductError('El costo debe ser un número mayor o igual a 0.');
      return;
    }

    const stockNum = parseInt(newProductStock, 10);
    if (isNaN(stockNum) || stockNum < 0) {
      setNewProductError('El stock inicial debe ser un entero positivo o 0.');
      return;
    }

    if (apiRequest) {
      setIsSubmitting(true);
      try {
        await createCatalogProduct(apiRequest, {
          name: newProductName.trim(),
          category: newProductCategory.trim() || 'General',
          price_minor: Math.round(priceNum * 100),
          cost_minor: Math.round(costNum * 100),
          initial_quantity: stockNum,
          initial_branch_id: selectedBranchId || branches[0]?.id,
          unit: newUnit,
          servings_per_container: newUnit === 'scoop' ? Number(newServings) : null,
          container_product_id: newUnit === 'scoop' ? newContainer || null : null,
        });
        setIsNewModalOpen(false);
        await loadData();
      } catch (err) {
        setNewProductError(err instanceof Error ? err.message : 'Error al guardar producto.');
      } finally {
        setIsSubmitting(false);
      }
    } else {
      const result = demoContext!.transact(state =>
        createProduct(state, {
          name: newProductName.trim(),
          category: newProductCategory.trim() || 'General',
          priceMinor: Math.round(priceNum * 100),
          costMinor: Math.round(costNum * 100),
          openingQuantity: stockNum,
        })
      );

      if (result.status === 'ok') {
        setIsNewModalOpen(false);
      } else {
        setNewProductError(result.message);
      }
    }
  }

  function handleOpenEditModal(prod: ProductAnalyticsRow) {
    setEditingProduct(prod);
    setEditName(prod.name);
    setEditCategory(prod.category);
    setEditPrice((prod.priceMinor / 100).toString());
    setEditCost((prod.costMinor / 100).toString());
    setEditError('');
    const stock = liveStock.find(item => item.product_id === prod.id);
    setEditUnit(stock?.unit === 'scoop' ? 'scoop' : 'piece');
    setEditServings(stock?.servings_per_container?.toString() ?? '');
    setEditContainer(stock?.container_product_id ?? '');
    setEditContainerCost('');
  }

  async function handleSaveEditProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProduct) return;
    setEditError('');

    if (!editName.trim()) {
      setEditError('El nombre del producto es obligatorio.');
      return;
    }

    const priceNum = parseFloat(editPrice);
    if (isNaN(priceNum) || priceNum < 0) {
      setEditError('El precio de venta debe ser un número positivo.');
      return;
    }

    const costNum = editCost.trim() ? parseFloat(editCost) : 0;
    if (isNaN(costNum) || costNum < 0) {
      setEditError('El costo debe ser un número mayor o igual a 0.');
      return;
    }

    if (apiRequest) {
      setIsSubmitting(true);
      try {
        await updateCatalogProduct(apiRequest, editingProduct.id, {
          name: editName.trim(),
          category: editCategory.trim() || 'General',
          price_minor: Math.round(priceNum * 100),
          cost_minor: Math.round(costNum * 100),
          unit: editUnit,
          servings_per_container: editUnit === 'scoop' ? Number(editServings) : null,
          container_product_id: editUnit === 'scoop' ? editContainer || null : null,
        });
        setEditingProduct(null);
        await loadData();
      } catch (err) {
        setEditError(err instanceof Error ? err.message : 'Error al actualizar producto.');
      } finally {
        setIsSubmitting(false);
      }
    } else {
      const result = demoContext!.transact(state =>
        updateProduct(state, editingProduct.id, {
          name: editName.trim(),
          category: editCategory.trim() || 'General',
          priceMinor: Math.round(priceNum * 100),
          costMinor: Math.round(costNum * 100),
        })
      );

      if (result.status === 'ok') {
        setEditingProduct(null);
      } else {
        setEditError(result.message);
      }
    }
  }

  async function handleConfirmToggle() {
    if (!confirmToggleProduct) return;

    if (apiRequest) {
      setIsSubmitting(true);
      try {
        await updateCatalogProduct(apiRequest, confirmToggleProduct.id, {
          is_active: !confirmToggleProduct.active,
        });
        setConfirmToggleProduct(null);
        await loadData();
      } catch (err) {
        // Toggle error handling
      } finally {
        setIsSubmitting(false);
      }
    } else {
      demoContext!.transact(state => toggleProductActive(state, confirmToggleProduct.id));
      setConfirmToggleProduct(null);
    }
  }

  // Close modals on Escape key
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (isNewModalOpen) setIsNewModalOpen(false);
        if (editingProduct) setEditingProduct(null);
        if (confirmToggleProduct) setConfirmToggleProduct(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isNewModalOpen, editingProduct, confirmToggleProduct]);

  return (
    <div className="inventory-analytics-root">
      {loadError && <div role="alert"><Notice tone="error">{loadError}</Notice></div>}
      {/* Page Header */}
      <PageHeader
        eyebrow="PROPIETARIO · INVENTARIO Y CATÁLOGO"
        title="Gestión y Análisis de Inventario"
        description="Control de catálogo de productos, existencias en tiempo real, rotación de inventario y análisis de ventas."
        action={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <Button
              variant="secondary"
              onClick={() => setIsGuantesOpen(true)}
              aria-label="Gestión de Guantes"
            >
              <span>Gestión de Guantes</span>
            </Button>
            <Button
              variant="secondary"
              onClick={() => setIsCasillerosOpen(true)}
              aria-label="Gestión de Casilleros"
            >
              <span>Gestión de Casilleros</span>
            </Button>
            <Button
              variant="primary"
              onClick={handleOpenNewModal}
              aria-label="Nuevo producto"
            >
              <HugeiconsIcon icon={Add01Icon} size={16} aria-hidden="true" />
              <span>Nuevo producto</span>
            </Button>
          </div>
        }
      />

      {/* Period Selection Controls */}
      <section className="inventory-analytics-controls" aria-label="Controles de período">
        <div className="inventory-period-group">
          <span className="inventory-period-label">Período de análisis:</span>
          {PERIOD_OPTIONS.map(opt => (
            <button
              key={opt.id}
              type="button"
              className={`inventory-period-btn ${period === opt.id ? 'active' : ''}`}
              onClick={() => setPeriod(opt.id)}
              aria-pressed={period === opt.id}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      {/* Bento Top Row (3 KPIs) */}
      {loading && liveStock.length === 0 ? (
        <div style={{ display: 'grid', gap: '20px' }}>
          <SkeletonStatGrid count={3} label="Cargando inventario…" />
          <SkeletonTable rows={6} columns={5} label="Cargando productos de inventario…" />
        </div>
      ) : (
      <>
      <section className="inventory-bento-kpi-grid" aria-label="Indicadores de inventario">
        {/* KPI 1: Productos activos y valor de catálogo */}
        <Panel className="inventory-kpi-card">
          <div className="inventory-kpi-header">
            <p className="inventory-kpi-title">Catálogo y valor en piso</p>
            <div className="inventory-kpi-icon-wrap" aria-hidden="true">
              <HugeiconsIcon icon={Coins01Icon} size={20} />
            </div>
          </div>
          <p className="inventory-kpi-value">{analytics.kpis.catalogValueFormatted} MXN</p>
          <div className="inventory-kpi-footer">
            <Badge tone="neutral">
              {analytics.kpis.activeProductsCount} activos de {analytics.kpis.totalProductsCount} en catálogo
            </Badge>
          </div>
        </Panel>

        {/* KPI 2: Unidades vendidas e ingresos */}
        <Panel className="inventory-kpi-card">
          <div className="inventory-kpi-header">
            <p className="inventory-kpi-title">Ventas de productos ({analytics.period === 'all' ? 'Histórico' : analytics.period})</p>
            <div className="inventory-kpi-icon-wrap" aria-hidden="true">
              <HugeiconsIcon icon={Cash01Icon} size={20} />
            </div>
          </div>
          <p className="inventory-kpi-value">{analytics.kpis.totalRevenueFormatted} MXN</p>
          {hasIncompleteHistory && <p className="muted">
            Importes históricos incompletos. Las cifras de ventas solo incluyen importes registrados.
          </p>}
          <div className="inventory-kpi-footer">
            <span>{analytics.kpis.totalUnitsSold} unidades vendidas</span>
            <span aria-hidden="true">·</span>
            <span>Margen: {analytics.kpis.totalProfitFormatted}</span>
          </div>
        </Panel>

        {/* KPI 3: Alertas de rotación */}
        <Panel className="inventory-kpi-card">
          <div className="inventory-kpi-header">
            <p className="inventory-kpi-title">Alertas de rotación</p>
            <div className="inventory-kpi-icon-wrap" aria-hidden="true">
              <HugeiconsIcon icon={Alert01Icon} size={20} />
            </div>
          </div>
          <p className="inventory-kpi-value">
            {analytics.kpis.lowStockCount} con bajo stock
          </p>
          <div className="inventory-kpi-footer">
            <Badge tone={analytics.kpis.zeroSalesCount > 0 ? 'warning' : 'neutral'}>
              {analytics.kpis.zeroSalesCount} productos sin ventas
            </Badge>
          </div>
        </Panel>
      </section>

      {/* Visual Organizer: TanStack Chart Top Sellers & Ranking Cards */}
      <section className="inventory-visual-bento" aria-label="Productos más vendidos">
        {/* Chart Panel */}
        <Panel className="inventory-chart-panel">
          <div className="inventory-panel-header">
            <div>
              <h2 className="inventory-panel-title">Productos más vendidos</h2>
              <p className="inventory-panel-desc">
                Top 5 productos con mayor rotación en el período seleccionado
              </p>
            </div>
            <div
              className="inventory-chart-controls"
              role="group"
              aria-label="Métrica de visualización"
            >
              <button
                type="button"
                className={`inventory-toggle-btn ${chartMetric === 'units' ? 'active' : ''}`}
                onClick={() => setChartMetric('units')}
                aria-pressed={chartMetric === 'units'}
              >
                Por unidades
              </button>
              <button
                type="button"
                className={`inventory-toggle-btn ${chartMetric === 'revenue' ? 'active' : ''}`}
                onClick={() => setChartMetric('revenue')}
                aria-pressed={chartMetric === 'revenue'}
              >
                Por ingresos
              </button>
            </div>
          </div>

          <div className="inventory-chart-wrapper">
            {chartDefinition ? (
              <Chart
                definition={chartDefinition}
                height={230}
                ariaLabel="Gráfico de barras de los productos más vendidos"
              />
            ) : (
              <EmptyState title="Sin ventas registradas">
                No se registraron ventas de productos en el período seleccionado.
              </EmptyState>
            )}
          </div>
        </Panel>

        {/* Top 5 Rankings Cards */}
        <Panel className="inventory-chart-panel">
          <div className="inventory-panel-header">
            <div>
              <h2 className="inventory-panel-title">Ranking de rotación</h2>
              <p className="inventory-panel-desc">
                Ordenado por {chartMetric === 'units' ? 'unidades desplazadas' : 'ingreso total'}
              </p>
            </div>
          </div>

          {topSellersList.length > 0 ? (
            <div className="inventory-rankings-list">
              {topSellersList.map((item, index) => (
                <div key={item.productId} className="inventory-rank-item">
                  <div className="inventory-rank-left">
                    <span className="inventory-rank-badge">#{index + 1}</span>
                    <div style={{ minWidth: 0 }}>
                      <p className="inventory-rank-name">{item.name}</p>
                      <p className="inventory-rank-meta">{item.category}</p>
                    </div>
                  </div>
                  <div className="inventory-rank-right">
                    <p className="inventory-rank-primary-val">
                      {chartMetric === 'units' ? `${item.unitsSold} pzas` : item.revenueFormatted}
                    </p>
                    <p className="inventory-rank-secondary-val">
                      {chartMetric === 'units' ? item.revenueFormatted : `${item.unitsSold} pzas`} ({item.percent}%)
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title="Sin datos">
              No hay productos con ventas en este período.
            </EmptyState>
          )}
        </Panel>
      </section>

      {/* Product Catalog Management: TanStack Table */}
      <Panel className="inventory-table-panel">
        <div className="inventory-panel-header">
          <div>
            <h2 className="inventory-panel-title">Catálogo de productos y existencias</h2>
            <p className="inventory-panel-desc">
              Administración de precios, costos, disponibilidad de inventario y estado en catálogo
            </p>
          </div>
        </div>

        {/* Toolbar: Search and Filter Pills */}
        <div className="inventory-table-toolbar">
          <div className="inventory-search-row">
            <div className="inventory-search-field">
              <span className="inventory-search-icon" aria-hidden="true">
                <HugeiconsIcon icon={Search01Icon} size={18} />
              </span>
              <input
                id="inventory-catalog-search"
                type="search"
                className="inventory-search-input"
                placeholder="Buscar por producto o categoría..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                aria-label="Buscar productos"
              />
            </div>
          </div>

          <div
            className="inventory-filter-pills"
            role="group"
            aria-label="Filtros rápidos de catálogo"
          >
            <button
              type="button"
              className={`inventory-pill-btn ${selectedFilter === 'all' ? 'active' : ''}`}
              onClick={() => setSelectedFilter('all')}
              aria-pressed={selectedFilter === 'all'}
            >
              <span>Todos</span>
              <span className="inventory-pill-count">({pillCounts.all})</span>
            </button>

            <button
              type="button"
              className={`inventory-pill-btn ${selectedFilter === 'active' ? 'active' : ''}`}
              onClick={() => setSelectedFilter('active')}
              aria-pressed={selectedFilter === 'active'}
            >
              <span>Activos</span>
              <span className="inventory-pill-count">({pillCounts.active})</span>
            </button>

            <button
              type="button"
              className={`inventory-pill-btn ${selectedFilter === 'lowStock' ? 'active' : ''}`}
              onClick={() => setSelectedFilter('lowStock')}
              aria-pressed={selectedFilter === 'lowStock'}
            >
              <span>Bajo stock</span>
              <span className="inventory-pill-count">({pillCounts.lowStock})</span>
            </button>

            <button
              type="button"
              className={`inventory-pill-btn ${selectedFilter === 'zeroSales' ? 'active' : ''}`}
              onClick={() => setSelectedFilter('zeroSales')}
              aria-pressed={selectedFilter === 'zeroSales'}
            >
              <span>Sin ventas</span>
              <span className="inventory-pill-count">({pillCounts.zeroSales})</span>
            </button>

            <button
              type="button"
              className={`inventory-pill-btn ${selectedFilter === 'inactive' ? 'active' : ''}`}
              onClick={() => setSelectedFilter('inactive')}
              aria-pressed={selectedFilter === 'inactive'}
            >
              <span>Inactivos</span>
              <span className="inventory-pill-count">({pillCounts.inactive})</span>
            </button>
          </div>
        </div>

        {/* Table Region */}
        <TableRegion label="Tabla de catálogo de productos e inventario">
          <div className="inventory-table-container">
            <table className="inventory-data-table">
              <thead>
                {table.getHeaderGroups().map(headerGroup => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map(header => (
                      <th key={header.id} scope="col">
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext()
                            )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.length > 0 ? (
                  table.getRowModel().rows.map(row => (
                    <tr key={row.id}>
                      {row.getVisibleCells().map(cell => (
                        <td key={cell.id}>
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext()
                          )}
                        </td>
                      ))}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={columns.length} style={{ textAlign: 'center', padding: '32px' }}>
                      <p className="muted" role="status">
                        No se encontraron productos con los criterios seleccionados.
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </TableRegion>
      </Panel>

      </>
      )}
      {/* MODAL 1: Nuevo Producto */}
      {isNewModalOpen && (
        <div
          className="inventory-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-new-title"
          onClick={e => {
            if (e.target === e.currentTarget) setIsNewModalOpen(false);
          }}
        >
          <div className="inventory-modal-dialog">
            <div className="inventory-modal-header">
              <div>
                <h2 id="modal-new-title" className="inventory-modal-title">
                  Nuevo producto
                </h2>
                <p className="inventory-modal-desc">
                  Registra un producto en el catálogo y asigna sus precios y existencias iniciales.
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveNewProduct} className="inventory-modal-form">
              {newProductError && (
                <p className="field-error" role="alert">
                  {newProductError}
                </p>
              )}
              {apiRequest && <>
                <div className="field"><label htmlFor="new-unit">Unidad</label><select id="new-unit" value={newUnit} onChange={e => setNewUnit(e.target.value as 'piece' | 'scoop')}><option value="piece">Pieza / bote</option><option value="scoop">Scoop</option></select></div>
                {newUnit === 'scoop' && <>
                  <div className="field"><label htmlFor="new-servings">Porciones por bote</label><input id="new-servings" type="number" min="1" step="1" required value={newServings} onChange={e => { setNewServings(e.target.value); if (Number(e.target.value) > 0 && newContainerCost !== '') setNewProductCost((Math.round(Number(newContainerCost) * 100 / Number(e.target.value)) / 100).toFixed(2)); }} /></div>
                  <div className="field"><label htmlFor="new-container">Bote vinculado</label><select id="new-container" required value={newContainer} onChange={e => setNewContainer(e.target.value)}><option value="">Selecciona un bote</option>{liveStock.filter(item => item.unit === 'piece' && item.is_active).map(item => <option key={item.product_id} value={item.product_id}>{item.name}</option>)}</select></div>
                  <div className="field"><label htmlFor="new-container-cost">Costo por bote</label><input id="new-container-cost" type="number" min="0" step="0.01" value={newContainerCost} onChange={e => { setNewContainerCost(e.target.value); if (Number(newServings) > 0 && e.target.value !== '') setNewProductCost((Math.round(Number(e.target.value) * 100 / Number(newServings)) / 100).toFixed(2)); }} /></div>
                </>}
              </>}

              <div className="field">
                <label htmlFor="new-product-name">Nombre del producto *</label>
                <input
                  id="new-product-name"
                  type="text"
                  required
                  placeholder="Ej. Bebida Isotónica 600ml"
                  value={newProductName}
                  onChange={e => setNewProductName(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="field">
                <label htmlFor="new-product-category">Categoría</label>
                <input
                  id="new-product-category"
                  type="text"
                  placeholder="Ej. Bebidas, Snacks, Suplementos, Accesorios"
                  value={newProductCategory}
                  onChange={e => setNewProductCategory(e.target.value)}
                />
              </div>

              <div className="inventory-form-grid-2">
                <div className="field">
                  <label htmlFor="new-product-price">{newUnit === 'scoop' ? 'Precio por scoop MXN ($) *' : 'Precio de venta MXN ($) *'}</label>
                  <input
                    id="new-product-price"
                    type="number"
                    step={newUnit === 'scoop' ? '0.01' : '0.5'}
                    min="0"
                    required
                    placeholder="0.00"
                    value={newProductPrice}
                    onChange={e => setNewProductPrice(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="new-product-cost">{newUnit === 'scoop' ? 'Costo por scoop MXN ($)' : 'Costo unitario MXN ($)'}</label>
                  <input
                    id="new-product-cost"
                    type="number"
                    step={newUnit === 'scoop' ? '0.01' : '0.5'}
                    min="0"
                    placeholder="0.00"
                    value={newProductCost}
                    onChange={e => setNewProductCost(e.target.value)}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="new-product-stock">Stock inicial (unidades)</label>
                <input
                  id="new-product-stock"
                  type="number"
                  step="1"
                  min="0"
                  placeholder="0"
                  value={newProductStock}
                  onChange={e => setNewProductStock(e.target.value)}
                />
                <span className="muted" style={{ fontSize: '12px', marginTop: '4px', display: 'block' }}>
                  Se registrará un movimiento de recepción inicial en el turno activo.
                </span>
              </div>

              <div className="inventory-modal-footer">
                <Button
                  variant="secondary"
                  onClick={() => setIsNewModalOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" variant="primary" disabled={isSubmitting}>
                  Guardar producto
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Editar Producto */}
      {editingProduct && (
        <div
          className="inventory-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-edit-title"
          onClick={e => {
            if (e.target === e.currentTarget) setEditingProduct(null);
          }}
        >
          <div className="inventory-modal-dialog">
            <div className="inventory-modal-header">
              <div>
                <h2 id="modal-edit-title" className="inventory-modal-title">
                  Editar producto
                </h2>
                <p className="inventory-modal-desc">
                  Actualiza precios, costos o datos de catálogo sin alterar registros de ventas previas.
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveEditProduct} className="inventory-modal-form">
              {editError && (
                <p className="field-error" role="alert">
                  {editError}
                </p>
              )}
              {apiRequest && <>
                <div className="field"><label htmlFor="edit-unit">Unidad</label><select id="edit-unit" value={editUnit} onChange={e => setEditUnit(e.target.value as 'piece' | 'scoop')}><option value="piece">Pieza / bote</option><option value="scoop">Scoop</option></select></div>
                {editUnit === 'scoop' && <>
                  <div className="field"><label htmlFor="edit-servings">Porciones por bote</label><input id="edit-servings" type="number" min="1" step="1" required value={editServings} onChange={e => { setEditServings(e.target.value); if (Number(e.target.value) > 0 && editContainerCost !== '') setEditCost((Math.round(Number(editContainerCost) * 100 / Number(e.target.value)) / 100).toFixed(2)); }} /></div>
                  <div className="field"><label htmlFor="edit-container">Bote vinculado</label><select id="edit-container" required value={editContainer} onChange={e => setEditContainer(e.target.value)}><option value="">Selecciona un bote</option>{liveStock.filter(item => item.unit === 'piece' && item.is_active && item.product_id !== editingProduct.id).map(item => <option key={item.product_id} value={item.product_id}>{item.name}</option>)}</select></div>
                  <div className="field"><label htmlFor="edit-container-cost">Costo por bote</label><input id="edit-container-cost" type="number" min="0" step="0.01" value={editContainerCost} onChange={e => { setEditContainerCost(e.target.value); if (Number(editServings) > 0 && e.target.value !== '') setEditCost((Math.round(Number(e.target.value) * 100 / Number(editServings)) / 100).toFixed(2)); }} /></div>
                </>}
              </>}

              <div className="field">
                <label htmlFor="edit-product-name">Nombre del producto *</label>
                <input
                  id="edit-product-name"
                  type="text"
                  required
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="field">
                <label htmlFor="edit-product-category">Categoría</label>
                <input
                  id="edit-product-category"
                  type="text"
                  value={editCategory}
                  onChange={e => setEditCategory(e.target.value)}
                />
              </div>

              <div className="inventory-form-grid-2">
                <div className="field">
                  <label htmlFor="edit-product-price">{editUnit === 'scoop' ? 'Precio por scoop MXN ($) *' : 'Precio de venta MXN ($) *'}</label>
                  <input
                    id="edit-product-price"
                    type="number"
                    step={editUnit === 'scoop' ? '0.01' : '0.5'}
                    min="0"
                    required
                    value={editPrice}
                    onChange={e => setEditPrice(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="edit-product-cost">{editUnit === 'scoop' ? 'Costo por scoop MXN ($)' : 'Costo unitario MXN ($)'}</label>
                  <input
                    id="edit-product-cost"
                    type="number"
                    step={editUnit === 'scoop' ? '0.01' : '0.5'}
                    min="0"
                    value={editCost}
                    onChange={e => setEditCost(e.target.value)}
                  />
                </div>
              </div>

              <div className="inventory-modal-footer">
                <Button
                  variant="secondary"
                  onClick={() => setEditingProduct(null)}
                >
                  Cancelar
                </Button>
                <Button type="submit" variant="primary" disabled={isSubmitting}>
                  Guardar cambios
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Confirmación Activar / Desactivar */}
      {confirmToggleProduct && (
        <div
          className="inventory-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-toggle-title"
          onClick={e => {
            if (e.target === e.currentTarget) setConfirmToggleProduct(null);
          }}
        >
          <div className="inventory-modal-dialog">
            <div className="inventory-modal-header">
              <div>
                <h2 id="modal-toggle-title" className="inventory-modal-title">
                  {confirmToggleProduct.active ? '¿Desactivar producto?' : '¿Activar producto?'}
                </h2>
                <p className="inventory-modal-desc">
                  {confirmToggleProduct.active
                    ? `El producto "${confirmToggleProduct.name}" ya no estará disponible para venta en recepción. Sus movimientos y ventas históricas se conservarán intactos.`
                    : `El producto "${confirmToggleProduct.name}" volverá a estar disponible para cobro y control de inventario en recepción.`}
                </p>
              </div>
            </div>

            <div className="inventory-modal-footer">
              <Button
                variant="secondary"
                onClick={() => setConfirmToggleProduct(null)}
              >
                Cancelar
              </Button>
              <Button
                variant="primary"
                disabled={isSubmitting}
                onClick={handleConfirmToggle}
              >
                {confirmToggleProduct.active ? 'Confirmar desactivación' : 'Confirmar activación'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {apiRequest && (selectedBranchId || branches[0]?.id) && (
        <>
          <GuantesModal
            isOpen={isGuantesOpen}
            onClose={() => setIsGuantesOpen(false)}
            apiRequest={apiRequest}
            branchId={selectedBranchId || branches[0]!.id}
            isAdmin={true}
          />
          <CasillerosModal
            isOpen={isCasillerosOpen}
            onClose={() => setIsCasillerosOpen(false)}
            apiRequest={apiRequest}
            branchId={selectedBranchId || branches[0]!.id}
            isAdmin={true}
          />
        </>
      )}
    </div>
  );
}
