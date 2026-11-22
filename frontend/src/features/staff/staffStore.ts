import { useEffect, useState } from 'react';
import { INITIAL_STAFF, type StaffProfile } from '../../domain/staff';
import { setDefaultStaffSource } from '../../demo/expenseReportSelector';

export { INITIAL_STAFF };
export type { StaffProfile };


let selectedStaff: Pick<StaffProfile, 'id' | 'name'> | null = null;
export function setSelectedStaff(profile: Pick<StaffProfile, 'id' | 'name'> | null) { selectedStaff = profile; }
export function getSelectedStaff() { return selectedStaff; }



// shortcut: the seed roster only exists as a unit-test fixture; live screens read staff from the API. Drop this store when no screen reads it.
const defaultStaffList = (): StaffProfile[] => (import.meta.env.MODE === 'test' ? INITIAL_STAFF : []);

let currentStaff: StaffProfile[] = [...defaultStaffList()];
const listeners = new Set<(staff: StaffProfile[]) => void>();

export function getStaffList(): StaffProfile[] {
  return currentStaff;
}

setDefaultStaffSource(getStaffList);

export function subscribeStaff(listener: (staff: StaffProfile[]) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify() {
  const snapshot = [...currentStaff];
  listeners.forEach((fn) => fn(snapshot));
}

export function saveStaffProfile(profile: Omit<StaffProfile, 'avatarInitials'>): StaffProfile {
  const initials =
    profile.name
      .split(' ')
      .map((n) => n[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'R';

  const fullProfile: StaffProfile = { ...profile, avatarInitials: initials };
  const index = currentStaff.findIndex((s) => s.id === profile.id);
  if (index >= 0) {
    currentStaff[index] = fullProfile;
  } else {
    currentStaff = [...currentStaff, fullProfile];
  }
  notify();
  return fullProfile;
}

export function toggleStaffActive(id: string): StaffProfile | undefined {
  const index = currentStaff.findIndex((s) => s.id === id);
  if (index >= 0) {
    const updated = { ...currentStaff[index], active: !currentStaff[index].active };
    currentStaff = [
      ...currentStaff.slice(0, index),
      updated,
      ...currentStaff.slice(index + 1),
    ];
    notify();
    return updated;
  }
  return undefined;
}

export function resetStaff() {
  currentStaff = defaultStaffList().map((s) => ({ ...s }));
  notify();
}

export function useStaff() {
  const [staff, setStaff] = useState(getStaffList);
  useEffect(() => {
    return subscribeStaff(setStaff);
  }, []);
  return staff;
}
