import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { buildFet, closedTimes, isSourceOf } from '../services/fet-export';
import * as edit from '../services/timetable-edit';
import { splitStudents } from '../services/xml-parse.service';

interface Cell {
  day: string;
  hour: string;
  state: 'mine' | 'closed' | 'free' | 'away' | 'busy' | 'empty';
  session?: edit.Session;
  title: string;
}

@Component({
  selector: 'app-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './editor.component.html',
  styleUrls: ['./editor.component.css']
})
export class EditorComponent implements OnChanges {
  @Input() parsed: any;
  @Output() changed = new EventEmitter<void>();

  readonly days = edit.DAYS;
  readonly hours = edit.HOURS;
  readonly dayNames = Object.entries(edit.DAY_NAMES).map(([key, label]) => ({ key, label }));
  readonly periods = ['m', 's'];
  readonly dayLabel = edit.dayLabel;
  readonly hourLabel = edit.hourLabel;
  readonly byIndex = (index: number) => index;

  teacher = '';
  newTeacher = '';
  target = '';
  selected = new Set<number>();
  errors: string[] = [];
  message = '';
  // One snapshot per applied change, for "undo"
  history: string[] = [];
  added = { subject: '', students: '', duration: 1, day: '', hour: '', room: '' };
  // Classes ticked for a support session or an activity: none, one or several
  classes = new Set<string>();
  // The session waiting for a click on its new time
  moving: number | null = null;

  // Times each teacher is not available, from the .fet file
  private unavailable = new Set<string>();

  // Reads the unavailabilities of the file, and its breaks when none have been set on screen
  private readClosedTimes() {
    const fromFile = Array.from(closedTimes(this.parsed?.fetSource));
    this.unavailable = new Set(fromFile.filter(key => !key.startsWith('*|')));
    // Without the file, "closed" stays unset so that saving cannot erase the file's breaks
    if (this.parsed?.fetSource && !this.parsed.closed) {
      this.parsed.closed = fromFile.filter(key => key.startsWith('*|')).map(key => key.slice(2));
    }
  }

  ngOnChanges() {
    this.readClosedTimes();
    // A new import: nothing from the previous file applies
    this.history = [];
    this.teacher = '';
    this.reset();
  }

  get editable(): boolean {
    return edit.isEditable(this.parsed);
  }

  get teachers(): string[] {
    return edit.teacherNames(this.parsed);
  }

  get rows(): edit.Session[] {
    return edit.sessions(this.parsed)
      .filter(s => s.teacher === this.teacher)
      .sort((a, b) => this.days.indexOf(a.day) - this.days.indexOf(b.day) || a.hour.localeCompare(b.hour));
  }

  get subjects(): string[] {
    const extra = [edit.SUPPORT, edit.ACTIVITY];
    return [...extra, ...this.unique(edit.sessions(this.parsed).map(s => s.subject)).filter(s => !extra.includes(s))];
  }

  hoursOf(teacher: string): number {
    return edit.weeklyHours(this.parsed, teacher);
  }

  ceilingOf(teacher: string): number {
    return edit.ceiling(this.parsed, teacher);
  }

  /** Teachers who still have hours to fill, the most first */
  get underCeiling() {
    return this.teachers
      .map(name => ({ name, hours: this.hoursOf(name), ceiling: this.ceilingOf(name) }))
      .filter(t => t.hours < t.ceiling)
      .sort((a, b) => (b.ceiling - b.hours) - (a.ceiling - a.hours));
  }

  changeCeiling(value: string) {
    this.apply(() => edit.setCeiling(this.parsed, this.teacher, Number(value)), 'تم تعديل الحصة الأسبوعية القانونية');
  }

  select(name: string) {
    this.teacher = name;
    this.reset();
  }

  get studentSets(): string[] {
    const names = (this.parsed?.subgroups || []).flatMap((s: any) => [s.name, s.name.split(':')[0]]);
    return this.unique([...names, ...edit.sessions(this.parsed).flatMap(s => splitStudents(s.students))]);
  }

  /** Classes by level ("TCSF", "2SPF"...), each with its groups */
  get levels() {
    const classes = new Map<string, string[]>();
    for (const name of this.studentSets) {
      const base = name.replace(/[-_:]G\d+$/i, '');
      const groups = classes.get(base) || [];
      if (base !== name) groups.push(name);
      classes.set(base, groups);
    }
    const levels = new Map<string, { name: string; groups: { name: string; short: string }[] }[]>();
    for (const [name, groups] of classes) {
      const level = name.replace(/[-_]?\d+([-_].*)?$/, '') || name;
      levels.set(level, [...(levels.get(level) || []),
        { name, groups: groups.map(g => ({ name: g, short: g.slice(name.length + 1) })) }]);
    }
    return Array.from(levels, ([level, list]) => ({ level, list }));
  }

  get isExtra(): boolean {
    return edit.isExtra(this.added.subject);
  }

  get chosenClasses(): string {
    return Array.from(this.classes).sort().join(' + ');
  }

  toggleClass(name: string) {
    this.classes.has(name) ? this.classes.delete(name) : this.classes.add(name);
  }

  // The session being added, as it will be stored
  private get newSession() {
    const students = this.isExtra ? this.chosenClasses : this.added.students;
    return { ...this.added, students, duration: Number(this.added.duration), teacher: this.teacher };
  }

  get movingSession(): edit.Session | undefined {
    return this.rows.find(s => s.id === this.moving);
  }

  /** The session looking for a time: the one being moved, else the one being added once described */
  private get seeking() {
    if (this.movingSession) return this.movingSession;
    const data = this.newSession;
    return data.subject && (data.students || this.isExtra) ? data : null;
  }

  /** The teacher's week: one row per day, the four morning then the four afternoon hours */
  get week(): { label: string; cells: Cell[] }[] {
    const rows = this.rows;
    const seeking = this.seeking;
    const free = new Set(seeking
      ? edit.freeSlots(this.parsed, seeking, this.unavailable).map(s => `${s.day}|${s.hour}`)
      : []);
    return this.dayNames.map(({ key, label }) => ({
      label,
      cells: this.periods.flatMap(period => this.hours.map(hour =>
        this.cell(`${key}_${period}`, hour, rows, seeking, free)))
    }));
  }

  private cell(day: string, hour: string, rows: edit.Session[], seeking: any, free: Set<string>): Cell {
    const when = `${edit.dayLabel(day)} ${edit.hourLabel(day, hour)}`;
    const session = rows.find(s => s.day === day && edit.coveredHours(s.hour, s.duration).includes(hour));
    if (session) return { day, hour, session, state: 'mine', title: `${when} - اضغط لنقل الحصة` };
    if (edit.isClosed(this.parsed, day, hour)) return { day, hour, state: 'closed', title: 'المؤسسة متوقفة' };
    if (free.has(`${day}|${hour}`)) return { day, hour, state: 'free', title: when };
    if (this.unavailable.has(`${this.teacher}|${day}|${hour}`)) {
      return { day, hour, state: 'away', title: 'الأستاذ(ة) غير متاح(ة)' };
    }
    if (!seeking) return { day, hour, state: 'empty', title: when };
    const why = edit.conflicts(this.parsed, { ...seeking, id: seeking.id || 0, day, hour });
    return { day, hour, state: 'busy', title: why.join('\n') };
  }

  isChosen(cell: Cell): boolean {
    return this.moving === null && cell.day === this.added.day && cell.hour === this.added.hour;
  }

  click(cell: Cell) {
    if (cell.session) {
      this.startMove(cell.session);
      return;
    }
    if (cell.state !== 'free') {
      if (cell.title && cell.state !== 'empty') this.errors = cell.title.split('\n');
      return;
    }
    this.errors = [];
    const session = this.movingSession;
    if (session) {
      this.apply(() => edit.moveSession(this.parsed, session.id, cell.day, cell.hour, session.room), 'تم نقل الحصة');
    } else {
      this.added.day = cell.day;
      this.added.hour = cell.hour;
    }
  }

  startMove(session: edit.Session) {
    this.moving = this.moving === session.id ? null : session.id;
    this.errors = [];
    this.message = '';
  }

  changeRoom(session: edit.Session, room: string) {
    this.apply(() => edit.moveSession(this.parsed, session.id, session.day, session.hour, room), 'تم تغيير القاعة');
  }

  isClosed(day: string, period: string, hour: string): boolean {
    return edit.isClosed(this.parsed, `${day}_${period}`, hour);
  }

  toggleClosed(day: string, period: string, hours: string[] = this.hours) {
    this.apply(() => edit.toggleClosed(this.parsed, `${day}_${period}`, hours), 'تم تعديل أوقات التوقف');
  }

  get closedCount(): number {
    return this.parsed?.closed?.length || 0;
  }

  get inClosedTimes(): edit.Session[] {
    return edit.sessionsInClosedTimes(this.parsed);
  }

  get rooms(): string[] {
    return this.unique((this.parsed?.activities || []).map((a: any) => a.room));
  }

  private unique(values: string[]): string[] {
    return Array.from(new Set(values.filter(Boolean))).sort();
  }

  reset() {
    this.selected.clear();
    this.classes.clear();
    this.added.day = this.added.hour = '';
    this.moving = null;
    this.errors = [];
    this.message = '';
    this.target = '';
  }

  toggle(id: number) {
    this.selected.has(id) ? this.selected.delete(id) : this.selected.add(id);
  }

  selectClass(students: string) {
    this.rows.filter(s => s.students === students).forEach(s => this.selected.add(s.id));
  }

  /** Runs a change; keeps a snapshot and saves only if it was accepted */
  private apply(change: () => string[], done: string): boolean {
    const { activities, teachers, closed } = this.parsed;
    const before = JSON.stringify({ activities, teachers, closed });
    const errors = change();
    if (errors.length) {
      this.errors = errors;
      this.message = '';
      return false;
    }
    this.history.push(before);
    if (this.history.length > 30) this.history.shift();
    this.reset();
    this.message = done;
    this.changed.emit();
    return true;
  }

  undo() {
    const before = this.history.pop();
    if (!before) return;
    Object.assign(this.parsed, JSON.parse(before));
    if (!this.teachers.includes(this.teacher)) this.teacher = '';
    this.reset();
    this.message = 'تم التراجع';
    this.changed.emit();
  }

  /** Data saved by an older version has no source file: take it again, keeping the changes */
  async attachSource(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const source = await file.text();
    if (!isSourceOf(source, this.parsed)) {
      this.message = '';
      this.errors = [`${file.name} ليس الملف الذي استوردت منه هذا الجدول`];
      return;
    }
    this.parsed.fetSource = source;
    this.parsed.fetName = file.name;
    if (!this.parsed.closed?.length) delete this.parsed.closed;
    this.readClosedTimes();
    this.changed.emit();
    this.saveFet();
  }

  /** Downloads the imported .fet file with all the changes in it */
  saveFet(picker?: HTMLInputElement) {
    if (!this.parsed.fetSource) {
      this.errors = [];
      this.message = 'اختر ملف .fet الأصلي لإتمام الحفظ (تعديلاتك محفوظة)';
      picker?.click();
      return;
    }
    const url = URL.createObjectURL(new Blob([buildFet(this.parsed)], { type: 'application/xml' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.parsed.fetName.replace(/(_modifie)?\.fet$/i, '')}_modifie.fet`;
    link.click();
    URL.revokeObjectURL(url);
    this.errors = [];
    this.message = `تم حفظ الملف ${link.download}`;
  }

  addTeacher() {
    const name = this.newTeacher.trim();
    if (this.apply(() => edit.addTeacher(this.parsed, name), 'تمت إضافة الأستاذ(ة)')) {
      this.teacher = name;
      this.newTeacher = '';
    }
  }

  removeTeacher() {
    const count = this.rows.length;
    const warning = count ? `\nسيتم حذف حصصه (${count}). للاحتفاظ بها، حولها أولا إلى أستاذ آخر.` : '';
    if (!confirm(`حذف ${this.teacher}؟${warning}`)) return;
    if (this.apply(() => edit.removeTeacher(this.parsed, this.teacher), 'تم حذف الأستاذ(ة)')) this.teacher = '';
  }

  transfer() {
    const ids = Array.from(this.selected);
    const to = this.target;
    this.apply(() => edit.transfer(this.parsed, ids, to), `تم تحويل ${ids.length} حصة إلى ${to}`);
  }

  remove(session: edit.Session) {
    if (!confirm(`حذف حصة ${session.students} (${session.subject})؟`)) return;
    this.apply(() => edit.removeSession(this.parsed, session.id), 'تم حذف الحصة');
  }

  add() {
    const data = this.newSession;
    this.apply(() => edit.addSession(this.parsed, data), 'تمت إضافة الحصة');
  }
}
