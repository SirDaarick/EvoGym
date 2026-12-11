import { expect, it, vi } from 'vitest';
import { saveCatalogPlan, type CatalogPlan, type CatalogRequest } from './catalogApi';

it('preserves the original error when the version succeeds but renaming fails', async () => {
  const existing: CatalogPlan = {
    id: 'p1', code: 'basic', name: 'Basic', kind: 'membership', status: 'active',
    current_version: null, versions: [],
  };
  const failure = new Error('Connection lost');
  const request = vi.fn<CatalogRequest>()
    .mockResolvedValueOnce(Response.json(existing))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockRejectedValueOnce(failure);
  const save = saveCatalogPlan(request, {
    name: 'Plus', kind: 'membership', active: true, amountMinor: 10000, applicability: '',
    composition: {
      services: ['gym'], serviceStatus: 'confirmed',
      period: { value: 1, unit: 'month', expiryRule: 'calendar' },
      conditions: { eligibility: 'general', notes: '' },
    },
  }, [{ id: 's1', code: 'gym', name: 'Gym', status: 'active' }], existing);
  await expect(save).rejects.toMatchObject({
    message: expect.stringContaining('Los términos se publicaron'),
    cause: failure,
  });
  expect(request.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'POST', 'PATCH']);
});
