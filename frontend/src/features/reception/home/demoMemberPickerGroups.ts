import type { Member } from '@/domain/models';

export function demoMemberPickerGroups(
  withAttendance: Member[],
  withoutAttendance: Member[],
  hasOpenAttendance: (id: string) => boolean,
  otherLabel: string,
) {
  const item = (member: Member, detail: string) => ({
    id: member.id, full_name: member.name, phone: member.phone ?? '', detail,
  });
  return [
    { label: 'Con asistencia', items: withAttendance.map(member => item(member,
      hasOpenAttendance(member.id) ? '🟢 En el gimnasio · Activo' : '⏱ Con asistencia · Activo')) },
    { label: otherLabel, items: withoutAttendance.map(member => item(member, 'Activo')) },
  ];
}
