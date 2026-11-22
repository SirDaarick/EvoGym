import type { FinanceDateRange, FinanceProjection, FinanceRow, FinanceSourceFamily } from '@/domain/finance';
import type { ExpenseCategoryKey, ExpenseCategoryLabel, ExpenseMethod } from '@/domain/expenses';
import type { Money } from '@/domain/models';
import type { PaginationState, SortingState, Updater } from '@tanstack/react-table';

export interface ExpenseReportItem {
  id: string;
  recordedAt: string;
  dateKey: string;
  formattedDate: string;
  formattedTime: string;
  shiftId: string;
  shiftWindow: string;
  concept: string;
  category: ExpenseCategoryLabel;
  categoryKey: ExpenseCategoryKey;
  payeeName: string;
  amountMinor: Money;
  amountFormatted: string;
  method?: ExpenseMethod;
  origin?: 'shift' | 'business';
  voucherReference?: string | null;
  evidenceUrl?: string | null;
  voided?: boolean;
}

export type FinanceTab = 'balance' | 'cobros' | 'gastos' | 'presupuesto';
export type FlowGranularity = 'day' | 'week';
export interface CollectionFilters { search: string; source: FinanceSourceFamily | 'all'; method: string; status: string }
export interface ExpenseFilters { search: string; category: string }
export interface TableState { sorting: SortingState; pagination: PaginationState }
export interface FinanceContextData {
  range: FinanceDateRange;
  projection: FinanceProjection;
  collectionFilters: CollectionFilters;
  setCollectionFilters: (update: Partial<CollectionFilters>) => void;
  collectionTable: TableState;
  setCollectionSorting: (updater: Updater<SortingState>) => void;
  setCollectionPagination: (updater: Updater<PaginationState>) => void;
  expenseFilters: ExpenseFilters;
  setExpenseFilters: (update: Partial<ExpenseFilters>) => void;
  expenseTable: TableState;
  setExpenseSorting: (updater: Updater<SortingState>) => void;
  setExpensePagination: (updater: Updater<PaginationState>) => void;
  granularity: FlowGranularity;
  setGranularity: (value: FlowGranularity) => void;
}
export function isCollectionRow(row: FinanceRow): boolean { return row.subtype === 'collection' || row.subtype === 'refund'; }
