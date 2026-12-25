// Changes to an imported timetable (teachers, sessions, assignments). Every function either
// applies the whole change and returns [], or changes nothing and returns why it was refused.
// parsed.activities is the reference; the class and teacher grids are rebuilt from it afterwards.

export const DAY_NAMES: Record<string, string> = {
  lundi: 'الإثنين', Mardi: 'الثلاثاء', Mercredi: 'الأربعاء', Jeudi: 'الخميس', Vendredi: 'الجمعة', Samedi: 'السبت'
};
export const DAYS = Object.keys(DAY_NAMES).flatMap(day => [`${day}_m`, `${day}_s`]);
export const HOURS = ['H1', 'H2', 'H3', 'H4'];
const HOUR_LABELS: Record<string, string[]> = {
  m: ['08:30', '09:30', '10:30', '11:30'],
  s: ['14:30', '15:30', '16:30', '17:30']
};

// Added to fill a teacher's weekly hours; they may have no class, or pupils of several classes
export const SUPPORT = 'الدعم التربوي';
export const ACTIVITY = 'الأنشطة';
export const DEFAULT_CEILING = 21;

export const isExtra = (subject: string) => subject === SUPPORT || subject === ACTIVITY;

export interface Session {
  id: number;
  teacher: string;
  subject: string;
  students: string;
  duration: number;
  day: string;
  hour: string;
  room: string;
}

export function dayLabel(day: string): string {
  const [name, period] = day.split('_');
  return `${DAY_NAMES[name] || name} ${period === 's' ? 'مساء' : 'صباحا'}`;
}

export function hourLabel(day: string, hour: string): string {
  return HOUR_LABELS[day.split('_')[1]]?.[HOURS.indexOf(hour)] || hour;
}

/** Only an imported .fet file keeps the student sets that conflict checks need */
export function isEditable(parsed: any): boolean {
  return !!parsed?.subgroups?.some((s: any) => s.sets) && sessions(parsed).some(s => s.day);
}

export function sessions(parsed: any): Session[] {
  return (parsed?.activities || []).filter((a: any) => a.id && a.teacher);
}

export function teacherNames(parsed: any): string[] {
  return (parsed?.teachers || []).map((t: any) => t.name).sort((a: string, b: string) => a.localeCompare(b, 'ar'));
}

export function weeklyHours(parsed: any, teacher: string): number {
  return sessions(parsed).filter(s => s.teacher === teacher).reduce((sum, s) => sum + (s.duration || 1), 0);
}

export function ceiling(parsed: any, teacher: string): number {
  return parsed.teachers.find((t: any) => t.name === teacher)?.target || DEFAULT_CEILING;
}

export function setCeiling(parsed: any, teacher: string, hours: number): string[] {
  const found = parsed.teachers.find((t: any) => t.name === teacher);
  if (!found || !Number.isInteger(hours) || hours < 1 || hours > 40) return ['أدخل عددا بين 1 و 40'];
  found.target = hours;
  return [];
}

/**
 * Times where the session would clash with nothing. "closed" holds the breaks ("*|day|hour")
 * and teacher unavailabilities ("teacher|day|hour") that must not be proposed either.
 */
export function freeSlots(parsed: any, data: Omit<Session, 'id' | 'day' | 'hour'> & { id?: number }, closed: Set<string>) {
  return DAYS.flatMap(day => HOURS.map(hour => ({ day, hour }))).filter(({ day, hour }) => {
    const covered = HOURS.slice(HOURS.indexOf(hour), HOURS.indexOf(hour) + data.duration);
    return !covered.some(h => closed.has(`*|${day}|${h}`) || closed.has(`${data.teacher}|${day}|${h}`)) &&
      !conflicts(parsed, { ...data, id: data.id || 0, day, hour }).length;
  });
}

// Subgroups attending a set (a year, a class or a group)
function attendees(parsed: any, students: string): string[] {
  const sets = students.split(' + ');
  return (parsed.subgroups || [])
    .filter((s: any) => [...(s.sets || []), s.name.split(':')[0]].some(set => sets.includes(set)))
    .map((s: any) => s.name);
}

function overlaps(a: Session, b: Session): boolean {
  if (!a.day || a.day !== b.day) return false;
  const start = HOURS.indexOf(a.hour);
  const other = HOURS.indexOf(b.hour);
  return start < other + (b.duration || 1) && other < start + (a.duration || 1);
}

/** True when the whole school is stopped; parsed.closed lists these times as "day|hour" */
export function isClosed(parsed: any, day: string, hour: string): boolean {
  return !!parsed.closed?.includes(`${day}|${hour}`);
}

/** Closes all the listed times, or opens them again if they are all closed already */
export function toggleClosed(parsed: any, day: string, hours: string[]): string[] {
  const keys = hours.map(hour => `${day}|${hour}`);
  const others = (parsed.closed || []).filter((key: string) => !keys.includes(key));
  parsed.closed = hours.every(hour => isClosed(parsed, day, hour)) ? others : [...others, ...keys];
  return [];
}

export function coveredHours(hour: string, duration: number): string[] {
  const start = HOURS.indexOf(hour);
  return HOURS.slice(start, start + (duration || 1));
}

export function sessionsInClosedTimes(parsed: any): Session[] {
  return sessions(parsed).filter(s => coveredHours(s.hour, s.duration).some(h => isClosed(parsed, s.day, h)));
}

/** Why "session" cannot be where it is, given all the other sessions */
export function conflicts(parsed: any, session: Session): string[] {
  const start = HOURS.indexOf(session.hour);
  if (!DAYS.includes(session.day) || start < 0) return ['اختر اليوم والساعة'];
  if (start + session.duration > HOURS.length) return ['مدة الحصة تتجاوز نهاية الفترة'];

  const classes = attendees(parsed, session.students);
  const found: string[] = [];
  if (coveredHours(session.hour, session.duration).some(h => isClosed(parsed, session.day, h))) {
    found.push(`المؤسسة متوقفة يوم ${dayLabel(session.day)}`);
  }
  for (const other of sessions(parsed)) {
    if (other.id === session.id || !overlaps(session, other)) continue;
    const when = `${dayLabel(other.day)} ${hourLabel(other.day, other.hour)}`;
    if (other.teacher === session.teacher) {
      found.push(`${session.teacher} يدرس ${other.students} يوم ${when}`);
    }
    if (attendees(parsed, other.students).some(c => classes.includes(c))) {
      found.push(`${other.students} عنده ${other.subject} يوم ${when}`);
    }
    if (session.room && other.room === session.room) {
      found.push(`${session.room} مشغولة (${other.students}) يوم ${when}`);
    }
  }
  return found;
}

export function addTeacher(parsed: any, name: string): string[] {
  name = name.trim();
  if (!name) return ['اكتب اسم الأستاذ(ة)'];
  if (teacherNames(parsed).includes(name)) return ['هذا الاسم موجود من قبل'];
  parsed.teachers.push({ name, days: [] });
  return [];
}

/** Also deletes the teacher's remaining sessions: transfer them first to keep them */
export function removeTeacher(parsed: any, name: string): string[] {
  parsed.teachers = parsed.teachers.filter((t: any) => t.name !== name);
  parsed.activities = parsed.activities.filter((a: any) => a.teacher !== name);
  return [];
}

/** Gives the listed sessions to another teacher, at the same times */
export function transfer(parsed: any, ids: number[], to: string): string[] {
  if (!teacherNames(parsed).includes(to)) return ['اختر الأستاذ(ة) المستقبل'];
  const moved = sessions(parsed).filter(s => ids.includes(s.id));
  if (!moved.length) return ['لم تحدد أي حصة'];
  const busy = sessions(parsed).filter(s => s.teacher === to);
  const found: string[] = [];
  for (const session of moved) {
    for (const other of busy) {
      if (other.id !== session.id && overlaps(session, other)) {
        found.push(`${to} مشغول(ة) يوم ${dayLabel(session.day)} ${hourLabel(session.day, session.hour)} مع ${other.students}`);
      }
    }
  }
  if (!found.length) moved.forEach(s => (s.teacher = to));
  return found;
}

export function moveSession(parsed: any, id: number, day: string, hour: string, room: string): string[] {
  const session = sessions(parsed).find(s => s.id === id);
  if (!session) return ['الحصة غير موجودة'];
  const found = conflicts(parsed, { ...session, day, hour, room });
  if (!found.length) Object.assign(session, { day, hour, room });
  return found;
}

export function addSession(parsed: any, data: Omit<Session, 'id'>): string[] {
  if (!data.teacher || !data.subject) return ['اختر الأستاذ(ة) والمادة'];
  if (!data.students && !isExtra(data.subject)) return ['اختر القسم'];
  const id = Math.max(0, ...sessions(parsed).map(s => s.id)) + 1;
  const session: Session = { ...data, id };
  const found = conflicts(parsed, session);
  if (!found.length) parsed.activities.push(session);
  return found;
}

export function removeSession(parsed: any, id: number): string[] {
  parsed.activities = parsed.activities.filter((a: any) => a.id !== id);
  return [];
}
