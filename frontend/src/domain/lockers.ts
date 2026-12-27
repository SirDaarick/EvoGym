/**
 * Adds 1 calendar month to a YYYY-MM-DD day, clamping to the last day of a shorter month.
 */
export function calculateNextMonthExpiry(isoDay: string): string {
  const [year, month, day] = isoDay.split('-').map(Number);
  // `month` is 1-based, so as a Date index it already points to the next month.
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10);
}
