import { splitStudents, XmlParseService } from './xml-parse.service';

describe('XmlParseService: courses shared between classes', () => {
  const service = new XmlParseService();
  const xmlFile = (content: string, name: string) => new File([content], name);

  const fet = `<fet>
    <Teachers_List><Teacher><Name>T1</Name></Teacher></Teachers_List>
    <Students_List>
      <Year><Name>3</Name>
        <Group><Name>A</Name><Subgroup><Name>A:G2</Name></Subgroup></Group>
        <Group><Name>B</Name><Subgroup><Name>B:G2</Name></Subgroup></Group>
      </Year>
    </Students_List>
    <Activities_List>
      <Activity><Teacher>T1</Teacher><Subject>S</Subject>
        <Students>A:G2</Students><Students>B:G2</Students>
        <Duration>2</Duration><Id>1</Id></Activity>
    </Activities_List>
    <Time_Constraints_List>
      <ConstraintActivityPreferredStartingTime>
        <Activity_Id>1</Activity_Id><Day>Jeudi_s</Day><Hour>H1</Hour><Active>true</Active>
      </ConstraintActivityPreferredStartingTime>
    </Time_Constraints_List>
  </fet>`;

  it('shows a shared course of a .fet file in every class timetable', async () => {
    const { subgroups, teachers } = await service.parseFiles([xmlFile(fet, 'a.fet')]);

    expect(subgroups.map(s => s.name)).toEqual(['A:G2', 'B:G2']);
    for (const subgroup of subgroups) {
      expect(subgroup.days[0].hours.map((h: any) => h.hour)).toEqual(['H1', 'H2']);
    }
    expect(splitStudents(teachers[0].days[0].hours[0].students)).toEqual(['A:G2', 'B:G2']);
  });

  it('gives whole-class and year courses to groups named without ":"', async () => {
    const file = `<fet>
      <Students_List><Year><Name>TC</Name>
        <Group><Name>TC1</Name><Subgroup><Name>TC1-G1</Name></Subgroup><Subgroup><Name>TC1-G2</Name></Subgroup></Group>
      </Year></Students_List>
      <Activities_List>
        <Activity><Subject>class</Subject><Students>TC1</Students><Id>1</Id></Activity>
        <Activity><Subject>group</Subject><Students>TC1-G1</Students><Id>2</Id></Activity>
        <Activity><Subject>year</Subject><Students>TC</Students><Id>3</Id></Activity>
      </Activities_List>
      <Time_Constraints_List>${[1, 2, 3].map(id => `<ConstraintActivityPreferredStartingTime>
        <Activity_Id>${id}</Activity_Id><Day>Jeudi_s</Day><Hour>H${id}</Hour><Active>true</Active>
      </ConstraintActivityPreferredStartingTime>`).join('')}</Time_Constraints_List>
    </fet>`;

    const { subgroups } = await service.parseFiles([xmlFile(file, 'a.fet')]);

    const subjects = subgroups.map(s => s.days[0].hours.map((h: any) => h.subject));
    expect(subjects).toEqual([['class', 'group', 'year'], ['class', 'year']]);
  });

  it('keeps every student set of a teachers XML file', async () => {
    const xml = `<Teachers_Timetable><Teacher name="T1"><Day name="Jeudi_s"><Hour name="H1">
      <Subject name="S"></Subject><Students name="A:G2"></Students><Students name="B:G2"></Students>
    </Hour></Day></Teacher></Teachers_Timetable>`;

    const { teachers } = await service.parseFiles([xmlFile(xml, 't.xml')]);

    expect(splitStudents(teachers[0].days[0].hours[0].students)).toEqual(['A:G2', 'B:G2']);
  });
});
