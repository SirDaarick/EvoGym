import type { CSSProperties } from 'react';

export function Spinner({ size = 'md', className = '' }: { size?: 'sm' | 'md'; className?: string }) {
  return <span className={`ui-spinner ui-spinner-${size} ${className}`.trim()} aria-hidden="true" />;
}

export function SkeletonBlock({
  className = '',
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return <span className={`skeleton-block ${className}`.trim()} style={style} aria-hidden="true" />;
}

export function SkeletonProductGrid({
  count = 8,
  label = 'Cargando productos…',
  className = '',
}: {
  count?: number;
  label?: string;
  className?: string;
}) {
  return (
    <div className={`product-grid skeleton-region ${className}`.trim()} role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="skeleton-product-card" aria-hidden="true">
          <SkeletonBlock className="skeleton-line skeleton-line-md" />
          <SkeletonBlock className="skeleton-line skeleton-line-sm" />
          <div className="skeleton-product-card-footer">
            <SkeletonBlock className="skeleton-pill" />
          </div>
        </div>
      ))}
    </div>
  );
}

const DEFAULT_WIDTHS = ['82%', '68%', '54%', '74%'];

export function SkeletonTable({
  rows = 5,
  columns = 4,
  label = 'Cargando registros…',
  className = '',
}: {
  rows?: number;
  columns?: number;
  label?: string;
  className?: string;
}) {
  return (
    <div className={`skeleton-table ${className}`.trim()} role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, rowIndex) => (
        <div
          key={rowIndex}
          className="skeleton-table-row"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          aria-hidden="true"
        >
          {Array.from({ length: columns }, (_, colIndex) => (
            <SkeletonBlock
              key={colIndex}
              className="skeleton-line"
              style={{ width: DEFAULT_WIDTHS[(rowIndex + colIndex) % DEFAULT_WIDTHS.length] }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function StatGridTiles({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="skeleton-stat-tile" aria-hidden="true">
          <SkeletonBlock className="skeleton-line skeleton-line-sm" />
          <SkeletonBlock className="skeleton-line skeleton-line-kpi" />
          <SkeletonBlock className="skeleton-line skeleton-line-md" />
        </div>
      ))}
    </>
  );
}

export function SkeletonStatGrid({
  count = 4,
  label = 'Cargando indicadores…',
  className = '',
}: {
  count?: number;
  label?: string;
  className?: string;
}) {
  return (
    <div className={`skeleton-stat-grid ${className}`.trim()} role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      <StatGridTiles count={count} />
    </div>
  );
}

export function SkeletonBentoOverview({
  label = 'Cargando resumen…',
}: {
  label?: string;
}) {
  return (
    <div className="skeleton-bento-overview" role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      <div className="skeleton-stat-grid skeleton-bento-stats" aria-hidden="true">
        <StatGridTiles count={4} />
      </div>
      <div className="skeleton-bento-columns" aria-hidden="true">
        <div className="panel skeleton-bento-panel">
          <SkeletonBlock className="skeleton-line skeleton-line-md" />
          <SkeletonBlock className="skeleton-line skeleton-line-lg" />
          <SkeletonBlock className="skeleton-line skeleton-line-sm" />
          <SkeletonBlock className="skeleton-line skeleton-line-lg" />
        </div>
        <div className="panel skeleton-bento-panel">
          <SkeletonBlock className="skeleton-line skeleton-line-sm" />
          <SkeletonBlock className="skeleton-line skeleton-line-lg" />
          <SkeletonBlock className="skeleton-line skeleton-line-md" />
        </div>
      </div>
    </div>
  );
}

export function SkeletonDetail({
  label = 'Cargando detalle…',
}: {
  label?: string;
}) {
  return (
    <div className="skeleton-detail" role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      <div className="panel skeleton-detail-card" aria-hidden="true">
        <div className="skeleton-detail-header">
          <SkeletonBlock className="skeleton-avatar" />
          <div className="skeleton-detail-heading">
            <SkeletonBlock className="skeleton-line skeleton-line-lg" />
            <SkeletonBlock className="skeleton-line skeleton-line-sm" />
          </div>
        </div>
        <SkeletonBlock className="skeleton-line skeleton-line-md" />
        <SkeletonBlock className="skeleton-line skeleton-line-lg" />
        <SkeletonBlock className="skeleton-line skeleton-line-sm" />
      </div>
      <div className="panel skeleton-detail-card" aria-hidden="true">
        <SkeletonBlock className="skeleton-line skeleton-line-md" />
        <SkeletonBlock className="skeleton-line skeleton-line-lg" />
        <SkeletonBlock className="skeleton-line skeleton-line-lg" />
        <SkeletonBlock className="skeleton-line skeleton-line-sm" />
      </div>
    </div>
  );
}
