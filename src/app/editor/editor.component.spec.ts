import { TestBed } from '@angular/core/testing';
import { XmlParseService } from '../services/xml-parse.service';
import { buildFet, closedTimes } from '../services/fet-export';
import * as edit from '../services/timetable-edit';
import { EditorComponent } from './editor.component';

const slot = (id: number, hour: string) =>
  `<ConstraintActivityPreferredStartingTime><Activity_Id>${id}</Activity_Id><Day>lundi_m</Day><Hour>${hour}</Hour><Active>true</Active></ConstraintActivityPreferredStartingTime>`;
const activity = (id: number, teacher: string, students: string) =>
  `<Activity><Teacher>${teacher}</Teacher><Subject>Math</Subject><Students>${students}</Students><Duration>1</Duration><Id>${id}</Id></Activity>`;
const group = (name: string) =>
  `<Group><Name>${name}</Name><Subgroup><Name>${name}:G1</Name></Subgroup><Subgroup><Name>${name}:G2</Name></Subgroup></Group>`;

const FET = `<fet>
  <Subjects_List><Subject><Name>Math</Name></Subject></Subjects_List>
  <Teachers_List><Teacher><Name>A</Name></Teacher><Teacher><Name>B</Name></Teacher></Teachers_List>
  <Students_List><Year><Name>Y</Name>${group('C1')}${group('C2')}</Year></Students_List>
  <Activities_List>${activity(1, 'A', 'C1')}${activity(2, 'A', 'C1')}${activity(3, 'B', 'C2')}</Activities_List>
  <Time_Constraints_List>${slot(1, 'H1')}${slot(2, 'H2')}${slot(3, 'H1')}</Time_Constraints_List>
  <Space_Constraints_List></Space_Constraints_List>
</fet>`;

describe('Timetable editing', () => {
  const service = new XmlParseService();
  let parsed: any;
  const teacherOf = (id: number) => edit.sessions(parsed).find(s => s.id === id)!.teacher;

  beforeEach(async () => {
    parsed = await service.parseFiles([new File([FET], 'test.fet')]);
  });

  it('refuses a transfer to a busy teacher, and accepts it for free hours', () => {
    expect(edit.transfer(parsed, [1, 2], 'B').length).toBe(1);
    expect([teacherOf(1), teacherOf(2)]).toEqual(['A', 'A']);
    expect(edit.transfer(parsed, [2], 'B')).toEqual([]);
    service.rebuildTimetables(parsed);
    expect(parsed.teachers.find((t: any) => t.name === 'B').days[0].hours.length).toBe(2);
  });

  it('refuses a session where the class or one of its groups is already busy', () => {
    const data = { teacher: 'B', subject: 'Math', students: 'C1:G2', duration: 1, day: 'lundi_m', hour: 'H2', room: '' };
    expect(edit.addSession(parsed, data).length).toBe(1);
    expect(edit.addSession(parsed, { ...data, hour: 'H4', duration: 2 }).length).toBe(1);
    expect(edit.addSession(parsed, { ...data, hour: 'H3' })).toEqual([]);
    expect(edit.moveSession(parsed, 3, 'lundi_m', 'H3', '').length).toBe(1);
  });

  it('adds and removes a teacher', () => {
    expect(edit.addTeacher(parsed, ' C ')).toEqual([]);
    expect(edit.addTeacher(parsed, 'C').length).toBe(1);
    edit.removeTeacher(parsed, 'A');
    expect(edit.teacherNames(parsed)).toEqual(['B', 'C']);
    expect(edit.sessions(parsed).map(s => s.id)).toEqual([3]);
  });

  it('saves the changes in a .fet file that reads back the same', async () => {
    edit.addTeacher(parsed, 'C');
    edit.transfer(parsed, [2], 'C');
    edit.removeSession(parsed, 1);
    edit.moveSession(parsed, 3, 'lundi_m', 'H3', 'S1');
    edit.addSession(parsed, { teacher: 'B', subject: 'Math', students: 'C1', duration: 2, day: 'Mardi_s', hour: 'H1', room: '' });
    edit.removeTeacher(parsed, 'A');

    const saved = await service.parseFiles([new File([buildFet(parsed)], 'saved.fet')]);

    const view = (data: any) => edit.sessions(data).map(s =>
      [s.id, s.teacher, s.students, s.duration, s.day, s.hour, s.room].join('|')).sort();
    expect(view(saved)).toEqual(view(parsed));
    expect(edit.teacherNames(saved)).toEqual(['B', 'C']);
  });

  it('fills the weekly hours with support and activities on free times only', async () => {
    const data = { teacher: 'A', subject: edit.SUPPORT, students: 'C1', duration: 2, room: '' };
    const closed = closedTimes(`<fet><ConstraintBreakTimes><Break_Time><Day>lundi_m</Day><Hour>H4</Hour></Break_Time></ConstraintBreakTimes>
      <ConstraintTeacherNotAvailableTimes><Teacher>A</Teacher><Not_Available_Time><Day>lundi_s</Day><Hour>H1</Hour></Not_Available_Time></ConstraintTeacherNotAvailableTimes></fet>`);
    const free = edit.freeSlots(parsed, data, closed).map(s => `${s.day} ${s.hour}`);
    // H1 and H2 are taught, H4 is a break, and a two-hour session cannot start at H4
    expect(free.filter(s => s.startsWith('lundi'))).toEqual(['lundi_s H2', 'lundi_s H3']);

    expect(edit.addSession(parsed, { ...data, day: 'lundi_s', hour: 'H2' })).toEqual([]);
    expect(edit.addSession(parsed, { ...data, subject: edit.ACTIVITY, students: '', day: 'Mardi_m', hour: 'H1' })).toEqual([]);
    expect(edit.setCeiling(parsed, 'A', 18)).toEqual([]);
    expect(edit.weeklyHours(parsed, 'A')).toBe(6);

    const xml = buildFet(parsed);
    const saved = await service.parseFiles([new File([xml], 'saved.fet')]);
    expect(edit.weeklyHours(saved, 'A')).toBe(6);
    expect(edit.ceiling(saved, 'A')).toBe(18);
    expect(edit.ceiling(saved, 'B')).toBe(edit.DEFAULT_CEILING);
    expect(xml).toContain(`<Name>${edit.SUPPORT}</Name>`);
    expect(xml).toContain(`<Name>${edit.ACTIVITY}</Name>`);
  });

  it('accepts support for no class or for several classes, and saves it for FET', async () => {
    const base = { teacher: 'A', subject: edit.SUPPORT, duration: 1, room: '', day: 'Mardi_m' };
    expect(edit.addSession(parsed, { ...base, students: '', hour: 'H1' })).toEqual([]);
    expect(edit.addSession(parsed, { ...base, students: 'C1 + C2', hour: 'H2' })).toEqual([]);
    // each of the classes is then busy
    expect(edit.addSession(parsed, { ...base, teacher: 'B', students: 'C2:G1', hour: 'H2' }).length).toBe(1);

    const xml = buildFet(parsed);
    expect(xml).toContain('<Students>C1</Students><Students>C2</Students>');
    expect(xml).not.toContain('<Students></Students>');
    expect(xml).not.toContain('<Students/>');
    const saved = await service.parseFiles([new File([xml], 'saved.fet')]);
    expect(edit.sessions(saved).filter(s => s.subject === edit.SUPPORT).map(s => s.students).sort()).toEqual(['', 'C1 + C2']);
  });

  it('adds from the screen an activity for the ticked classes', () => {
    const fixture = TestBed.createComponent(EditorComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('parsed', parsed);
    fixture.detectChanges();
    component.teacher = 'A';
    component.added.subject = edit.ACTIVITY;
    component.toggleClass('C2');
    component.toggleClass('C1');
    component.added.day = 'Mardi_m';
    component.added.hour = 'H1';
    fixture.detectChanges();
    component.add();
    expect(edit.sessions(parsed).find(s => s.subject === edit.ACTIVITY)!.students).toBe('C1 + C2');
  });

  it('refuses the times when the school is stopped, and saves them for FET', async () => {
    const data = { teacher: 'A', subject: edit.SUPPORT, students: '', duration: 2, room: '' };
    edit.toggleClosed(parsed, 'Mercredi_s', ['H2']);
    expect(edit.addSession(parsed, { ...data, day: 'Mercredi_s', hour: 'H1' }).length).toBe(1);
    expect(edit.freeSlots(parsed, data, new Set()).some(s => s.day === 'Mercredi_s' && s.hour === 'H1')).toBeFalse();

    edit.toggleClosed(parsed, 'lundi_m', ['H1']);
    expect(edit.sessionsInClosedTimes(parsed).map(s => s.id)).toEqual([1, 3]);

    const closed = Array.from(closedTimes(buildFet(parsed))).sort();
    expect(closed).toEqual(['*|Mercredi_s|H2', '*|lundi_m|H1']);
    edit.toggleClosed(parsed, 'lundi_m', ['H1']);
    edit.toggleClosed(parsed, 'Mercredi_s', ['H2']);
    expect(closedTimes(buildFet(parsed)).size).toBe(0);
  });

  it('moves a session with a click in the week, on free times only', () => {
    const fixture = TestBed.createComponent(EditorComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('parsed', parsed);
    fixture.detectChanges();
    component.select('A');
    edit.toggleClosed(parsed, 'lundi_m', ['H3']);
    fixture.detectChanges();

    const cells = () => fixture.nativeElement.querySelectorAll('.week tbody tr:first-child td') as NodeListOf<HTMLElement>;
    cells()[0].click(); // the first session
    fixture.detectChanges();
    expect(cells()[2].className).toBe('closed');
    cells()[2].click();
    expect(edit.sessions(parsed)[0].hour).toBe('H1');
    cells()[3].click();
    expect(edit.sessions(parsed)[0].hour).toBe('H4');
  });

  it('takes the original file again when the saved data has none, keeping the changes', async () => {
    const source = parsed.fetSource;
    delete parsed.fetSource;
    const fixture = TestBed.createComponent(EditorComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('parsed', parsed);
    fixture.detectChanges();
    expect(parsed.closed).toBeUndefined();
    component.select('A');
    component.toggle(2);
    component.target = 'B';
    component.transfer();

    const pick = (content: string) => component.attachSource({ files: [new File([content], 'x.fet')], value: '' } as any);
    await pick('<fet></fet>');
    expect(parsed.fetSource).toBeUndefined();
    expect(component.errors.length).toBe(1);

    const download = spyOn(HTMLAnchorElement.prototype, 'click');
    await pick(source);
    expect(download).toHaveBeenCalled();
    expect(teacherOf(2)).toBe('B');
  });

  it('transfers from the screen, then undoes it', () => {
    const fixture = TestBed.createComponent(EditorComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('parsed', parsed);
    let saved = 0;
    component.changed.subscribe(() => saved++);
    fixture.detectChanges();

    component.teacher = 'A';
    component.toggle(2);
    component.target = 'B';
    component.transfer();
    fixture.detectChanges();
    expect(teacherOf(2)).toBe('B');
    expect(fixture.nativeElement.querySelectorAll('.sessions tbody tr').length).toBe(1);

    component.undo();
    expect(teacherOf(2)).toBe('A');
    expect(saved).toBe(2);
  });
});
