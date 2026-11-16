import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { DemoProvider } from '../../demo/DemoProvider';
import { GimiDashboard } from '../gimi/GimiDashboard';
import { AttendanceAnalytics } from './AttendanceAnalytics';
import { History } from './History';
import { PlanCatalog } from './PlanCatalog';

describe('shared owner stat tiles', () => {
  it.each([
    { page: 'attendance', view: <AttendanceAnalytics />, label: 'Total visitas' },
    { page: 'plans', view: <PlanCatalog />, label: 'Total planes' },
    { page: 'history', view: <History />, label: 'Movimientos del período' },
    { page: 'Gimi', view: <GimiDashboard />, label: 'Conversaciones Atendidas' },
  ])('presents $page indicators through the shared accessible tile', ({ view, label }) => {
    render(<MemoryRouter><DemoProvider>{view}</DemoProvider></MemoryRouter>);
    const tile = screen.getByRole('article', { name: label });
    expect(tile).toHaveClass('stat-tile');
    expect(within(tile).getByRole('heading', { name: label })).toBeVisible();
    expect(tile.querySelector('.stat-tile__value')).toHaveTextContent(/\d/);
  });
});
