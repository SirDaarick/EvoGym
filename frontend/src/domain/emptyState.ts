import type { DemoState } from './models';

/** An operational state with no records, used by live screens that feed API rows into shared selectors. */
export function createEmptyState(): DemoState {
  return {
    demoClock: new Date().toISOString(),
    attendancePolicy: { allowExpiryDay: true, allowRepeatVisits: true },
    attendance: [],
    members: [],
    revision: 0,
    currentShiftId: '',
    payments: [],
    memberNotes: [],
    ledger: [],
    shifts: [],
    products: [],
    stockMovements: [],
    counts: [],
    sales: [],
    gloves: [],
    gloveRentals: [],
    lockers: [],
    lockerRentals: [],
    supplements: [],
    supplementSales: [],
    expenses: [],
    extras: [],
    staffAttendance: [],
  };
}
