const UNITS: Record<string, [string, string]> = { day: ['día', 'días'], month: ['mes', 'meses'], year: ['año', 'años'] };

export const counted = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/** "1 mes", "15 días"… for the duration units of a plan. */
export function planDuration(value: unknown, unit: unknown): string {
  const [one, many] = UNITS[String(unit).replace(/s$/, '')] ?? UNITS.day;
  return counted(Number(value), one, many);
}
