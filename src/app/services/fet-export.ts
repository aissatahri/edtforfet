// Writes the edits back into the imported .fet file: everything that was not edited (subjects,
// students, rooms, constraints...) stays as it was in the original.
import { splitStudents } from './xml-parse.service';

const child = (el: Element, ...tags: string[]) =>
  Array.from(el.children).find(c => tags.includes(c.tagName)) || null;
const childText = (el: Element, ...tags: string[]) => child(el, ...tags)?.textContent?.trim() || '';

function setChild(el: Element, tag: string, value: string | number) {
  let target = child(el, tag);
  if (!target) target = el.appendChild(el.ownerDocument.createElement(tag));
  target.textContent = String(value);
}

function element(doc: Document, tag: string, fields: Record<string, string | number>): Element {
  const el = doc.createElement(tag);
  for (const [name, value] of Object.entries(fields)) setChild(el, name, value);
  return el;
}

/** Breaks and teacher unavailabilities of the imported file, as "teacher|day|hour" ("*" for breaks) */
export function closedTimes(fetSource: string | undefined): Set<string> {
  const closed = new Set<string>();
  if (!fetSource) return closed;
  const doc = new DOMParser().parseFromString(fetSource, 'application/xml');
  const read = (constraintTag: string, timeTag: string) => {
    for (const constraint of Array.from(doc.getElementsByTagName(constraintTag))) {
      const teacher = childText(constraint, 'Teacher') || '*';
      for (const time of Array.from(constraint.getElementsByTagName(timeTag))) {
        closed.add(`${teacher}|${childText(time, 'Day')}|${childText(time, 'Hour')}`);
      }
    }
  };
  read('ConstraintTeacherNotAvailableTimes', 'Not_Available_Time');
  read('ConstraintBreakTimes', 'Break_Time');
  return closed;
}

/** True when "source" is the .fet file the sessions come from (most of them are found in it) */
export function isSourceOf(source: string, parsed: any): boolean {
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  const found = new Set(Array.from(doc.getElementsByTagName('Activity'))
    .map(el => `${childText(el, 'Id')}|${childText(el, 'Subject')}`));
  const sessions = parsed.activities.filter((a: any) => a.id);
  return doc.documentElement.tagName === 'fet' &&
    sessions.filter((a: any) => found.has(`${a.id}|${a.subject}`)).length > sessions.length * 0.8;
}

export function buildFet(parsed: any): string {
  const doc = new DOMParser().parseFromString(parsed.fetSource, 'application/xml');
  const list = (tag: string) => doc.getElementsByTagName(tag)[0];
  const sessions = new Map<number, any>(
    parsed.activities.filter((a: any) => a.id).map((a: any) => [a.id, a]));

  // Teachers
  const names = new Set<string>(parsed.teachers.map((t: any) => t.name));
  const removedTeachers = new Set<string>();
  const teacherList = list('Teachers_List');
  for (const el of Array.from(teacherList.children)) {
    const name = childText(el, 'Name');
    if (!names.delete(name)) {
      removedTeachers.add(name);
      el.remove();
    }
  }
  names.forEach(name => teacherList.appendChild(element(doc, 'Teacher', { Name: name, Comments: '' })));

  for (const el of Array.from(teacherList.children)) {
    const target = parsed.teachers.find((t: any) => t.name === childText(el, 'Name'))?.target;
    if (target) setChild(el, 'Target_Number_of_Hours', target);
  }

  // FET refuses a file whose activities use a subject that is not listed
  const subjectList = list('Subjects_List');
  const subjects = new Set(Array.from(subjectList.children).map(el => childText(el, 'Name')));
  for (const session of sessions.values()) {
    if (!session.subject || subjects.has(session.subject)) continue;
    subjects.add(session.subject);
    subjectList.appendChild(element(doc, 'Subject', { Name: session.subject, Comments: '' }));
  }

  // Activities
  const activityList = list('Activities_List');
  const removed = new Set<number>();
  const touchedGroups = new Set<number>();
  const existing = new Set<number>();
  for (const el of Array.from(activityList.children)) {
    const id = Number(childText(el, 'Id'));
    const group = Number(childText(el, 'Activity_Group_Id'));
    const session = sessions.get(id);
    if (!session) {
      removed.add(id);
      touchedGroups.add(group);
      el.remove();
      continue;
    }
    existing.add(id);
    if (childText(el, 'Teacher') !== session.teacher) {
      setChild(el, 'Teacher', session.teacher);
      touchedGroups.add(group);
    }
  }
  for (const session of sessions.values()) {
    if (existing.has(session.id)) continue;
    activityList.appendChild(element(doc, 'Activity', {
      Teacher: session.teacher, Subject: session.subject,
      Duration: session.duration, Total_Duration: session.duration, Id: session.id,
      Activity_Group_Id: 0, Active: 'true', Comments: ''
    }));
    // FET wants one element per class, and none at all when the session has no class
    const added = activityList.lastElementChild!;
    for (const name of splitStudents(session.students)) {
      const students = doc.createElement('Students');
      students.textContent = name;
      added.insertBefore(students, child(added, 'Duration'));
    }
  }

  // The parts of a split activity share their teacher and total: split the group again if needed
  touchedGroups.delete(0);
  for (const group of touchedGroups) {
    const parts = Array.from(activityList.children).filter(el => Number(childText(el, 'Activity_Group_Id')) === group);
    const byTeacher = new Map<string, Element[]>();
    for (const el of parts) {
      const teacher = childText(el, 'Teacher');
      byTeacher.set(teacher, [...(byTeacher.get(teacher) || []), el]);
    }
    for (const own of byTeacher.values()) {
      const total = own.reduce((sum, el) => sum + Number(childText(el, 'Duration')), 0);
      const id = own.length > 1 ? Math.min(...own.map(el => Number(childText(el, 'Id')))) : 0;
      own.forEach(el => {
        setChild(el, 'Total_Duration', total);
        setChild(el, 'Activity_Group_Id', id);
      });
    }
  }

  // Constraints about deleted teachers or activities would stop FET from opening the file
  for (const listTag of ['Time_Constraints_List', 'Space_Constraints_List']) {
    for (const constraint of Array.from(list(listTag).children)) {
      if (removedTeachers.has(childText(constraint, 'Teacher', 'Teacher_Name'))) {
        constraint.remove();
        continue;
      }
      const refs = Array.from(constraint.getElementsByTagName('*')).filter(e => /Activity_Id$/.test(e.tagName));
      const gone = refs.filter(e => removed.has(Number(e.textContent)));
      if (!gone.length) continue;
      const several = refs.every(e => e.tagName === 'Activity_Id') && refs.length - gone.length >= 2;
      if (several) {
        gone.forEach(e => e.remove());
        setChild(constraint, 'Number_of_Activities', refs.length - gone.length);
      } else {
        constraint.remove();
      }
    }
  }

  const timeList = list('Time_Constraints_List');

  // Times when the whole school is stopped, as set on screen
  if (parsed.closed) {
    Array.from(timeList.getElementsByTagName('ConstraintBreakTimes')).forEach(el => el.remove());
    if (parsed.closed.length) {
      const breaks = element(doc, 'ConstraintBreakTimes', {
        Weight_Percentage: 100, Number_of_Break_Times: parsed.closed.length
      });
      for (const key of parsed.closed) {
        const [day, hour] = key.split('|');
        breaks.appendChild(element(doc, 'Break_Time', { Day: day, Hour: hour }));
      }
      setChild(breaks, 'Active', 'true');
      setChild(breaks, 'Comments', '');
      timeList.appendChild(breaks);
    }
  }

  // Day and hour of each session
  const timed = new Set<number>();
  for (const el of Array.from(timeList.getElementsByTagName('ConstraintActivityPreferredStartingTime'))) {
    const session = sessions.get(Number(childText(el, 'Activity_Id')));
    if (!session?.day || childText(el, 'Active') !== 'true') continue;
    timed.add(session.id);
    setChild(el, child(el, 'Preferred_Day') ? 'Preferred_Day' : 'Day', session.day);
    setChild(el, child(el, 'Preferred_Hour') ? 'Preferred_Hour' : 'Hour', session.hour);
  }
  for (const session of sessions.values()) {
    if (!session.day || timed.has(session.id)) continue;
    timeList.appendChild(element(doc, 'ConstraintActivityPreferredStartingTime', {
      Weight_Percentage: 100, Activity_Id: session.id, Day: session.day, Hour: session.hour,
      Permanently_Locked: 'true', Active: 'true', Comments: ''
    }));
  }

  // Room of each session
  const spaceList = list('Space_Constraints_List');
  const roomed = new Set<number>();
  for (const el of Array.from(spaceList.getElementsByTagName('ConstraintActivityPreferredRoom'))) {
    const session = sessions.get(Number(childText(el, 'Activity_Id')));
    if (!session || childText(el, 'Active') !== 'true') continue;
    if (!session.room) {
      el.remove();
      continue;
    }
    roomed.add(session.id);
    if (childText(el, 'Room') === session.room) continue;
    setChild(el, 'Room', session.room);
    Array.from(el.children)
      .filter(c => ['Number_of_Real_Rooms', 'Real_Room'].includes(c.tagName))
      .forEach(c => c.remove());
  }
  for (const session of sessions.values()) {
    if (!session.room || roomed.has(session.id)) continue;
    spaceList.appendChild(element(doc, 'ConstraintActivityPreferredRoom', {
      Weight_Percentage: 100, Activity_Id: session.id, Room: session.room,
      Permanently_Locked: 'true', Active: 'true', Comments: ''
    }));
  }

  const xml = new XMLSerializer().serializeToString(doc);
  return xml.startsWith('<?xml') ? xml : `<?xml version="1.0" encoding="UTF-8"?>\n\n${xml}`;
}
