import type { ReactNode } from 'react';
import './StatTile.css';

export function StatTile({ label, value, detail, children }: {
  label: string; value: ReactNode; detail?: ReactNode; children?: ReactNode;
}) {
  return <article className="stat-tile" aria-label={label}>
    <h2 className="stat-tile__label">{label}</h2>
    <div className="stat-tile__value">{value}</div>
    {detail != null && <div className="stat-tile__detail">{detail}</div>}
    {children}
  </article>;
}
