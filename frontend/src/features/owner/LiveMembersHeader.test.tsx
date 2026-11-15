import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { Members } from '../members/Members';
import { DemoProvider } from '../../demo/DemoProvider';

const liveData = { members: [], statuses: {}, loading: false, error: '', onRefresh: vi.fn(),
  serverDriven: true, total: 450 };

describe('live members header', () => {
  it('describes the owner directory without claiming unavailable retention analytics', () => {
    render(<MemoryRouter><Members role="OWNER" liveData={liveData} /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Directorio de socios' })).toBeVisible();
    expect(screen.getByText('Consulta socios, estado de membresía y fechas de vencimiento registrados en el sistema.')).toBeVisible();
    expect(screen.queryByText(/Métricas de retención/)).not.toBeInTheDocument();
    expect(screen.getByText('450 socios')).toBeVisible();
  });

  it('preserves the reception heading and actions', () => {
    render(<MemoryRouter><Members role="RECEPTION" liveData={liveData} /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Socios y membresías' })).toBeVisible();
    expect(screen.getByText('Encuentra a la persona antes de registrar una operación.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Nuevo socio' })).toHaveAttribute('href', '/reception/members/new');
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeEnabled();
  });

  it('preserves the demo owner analytics heading', () => {
    render(<MemoryRouter><DemoProvider><Members role="OWNER" /></DemoProvider></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Directorio y análisis de socios' })).toBeVisible();
    expect(screen.getByText('Métricas de retención, distribución de membresías y antigüedad de la base activa.')).toBeVisible();
  });
});
