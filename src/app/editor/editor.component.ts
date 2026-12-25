import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { buildFet, closedTimes } from '../services/fet-export';
import * as edit from '../services/timetable-edit';
import { splitStudents } from '../services/xml-parse.service';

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
  readonly dayLabel = edit.dayLabel;
  readonly hourLabel = edit.hourLabel;

  teacher = '';
  newTeacher = '';
  target = '';
  selected = new Set<number>();
  errors: string[] = [];
  message = '';
  // One snapshot per applied change, for "undo"
  history: string[] = [];
  // Unsaved day/hour/room choices, by session id
  drafts: Record<number, { day: string; hour: string; room: string }> = {};
  added = { subject: '', students: '', duration: 1, day: '', hour: '', room: '' };
  // Classes ticked for a support session or an activity: none, one or several
  classes = new Set<string>();

  private closed = new Set<string>();

  ngOnChanges() {
    this.closed = closedTimes(this.parsed?.fetSource);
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
      .sort((a, b) => a.students.localeCompare(b.students) ||
        this.days.indexOf(a.day) - this.days.indexOf(b.day) || a.hour.localeCompare(b.hour));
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

  /** Free times for the session being added; null until its subject (and class) are chosen */
  get suggestions(): { day: string; hour: string }[] | null {
    const data = this.newSession;
    if (!this.teacher || !data.subject || (!data.students && !this.isExtra)) return null;
    return edit.freeSlots(this.parsed, data, this.closed);
  }

  pick(slot: { day: string; hour: string }) {
    this.added.day = slot.day;
    this.added.hour = slot.hour;
  }

  get studentSets(): string[] {
    const names = (this.parsed?.subgroups || []).flatMap((s: any) => [s.name, s.name.split(':')[0]]);
    return this.unique([...names, ...edit.sessions(this.parsed).flatMap(s => splitStudents(s.students))]);
  }

  get isExtra(): boolean {
    return edit.isExtra(this.added.subject);
  }

  toggleClass(name: string) {
    this.classes.has(name) ? this.classes.delete(name) : this.classes.add(name);
  }

  // The session being added, as it will be stored
  private get newSession() {
    const students = this.isExtra ? Array.from(this.classes).sort().join(' + ') : this.added.students;
    return { ...this.added, students, duration: Number(this.added.duration), teacher: this.teacher };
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
    this.drafts = {};
    this.errors = [];
    this.message = '';
    this.target = '';
  }

  draft(session: edit.Session) {
    return this.drafts[session.id] ||= { day: session.day, hour: session.hour, room: session.room };
  }

  isModified(session: edit.Session): boolean {
    const d = this.drafts[session.id];
    return !!d && (d.day !== session.day || d.hour !== session.hour || d.room !== session.room);
  }

  toggle(id: number) {
    this.selected.has(id) ? this.selected.delete(id) : this.selected.add(id);
  }

  selectClass(students: string) {
    this.rows.filter(s => s.students === students).forEach(s => this.selected.add(s.id));
  }

  /** Runs a change; keeps a snapshot and saves only if it was accepted */
  private apply(change: () => string[], done: string): boolean {
    const before = JSON.stringify({ activities: this.parsed.activities, teachers: this.parsed.teachers });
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

  /** Downloads the imported .fet file with all the changes in it */
  saveFet() {
    if (!this.parsed.fetSource) {
      this.message = '';
      this.errors = ['أعد استيراد ملف .fet ثم قم بالتعديلات: البيانات المحفوظة قديمة'];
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

  save(session: edit.Session) {
    const d = this.draft(session);
    this.apply(() => edit.moveSession(this.parsed, session.id, d.day, d.hour, d.room), 'تم تعديل الحصة');
  }

  remove(session: edit.Session) {
    if (!confirm(`حذف حصة ${session.students} (${session.subject})؟`)) return;
    this.apply(() => edit.removeSession(this.parsed, session.id), 'تم حذف الحصة');
  }

  add() {
    const data = this.newSession;
    if (this.apply(() => edit.addSession(this.parsed, data), 'تمت إضافة الحصة')) {
      this.added.day = this.added.hour = this.added.room = '';
      this.classes.clear();
    }
  }
}
