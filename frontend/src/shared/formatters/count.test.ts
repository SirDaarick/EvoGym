import { expect, it } from 'vitest';
import { planDuration } from './count';

it('names the duration of a plan with its own unit', () => {
  expect(planDuration(1, 'month')).toBe('1 mes');
  expect(planDuration(3, 'months')).toBe('3 meses');
  expect(planDuration(1, 'day')).toBe('1 día');
  expect(planDuration(15, 'day')).toBe('15 días');
  expect(planDuration(1, 'year')).toBe('1 año');
});
