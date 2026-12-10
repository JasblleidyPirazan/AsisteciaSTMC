import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { buildProgressEmail, isRecipient, classRows } = require('../../src/services/progressEmail.js');

function ledger(over = {}) {
  return {
    status: 'MATRICULADO',
    classesStartDate: '2026-08-01',
    paquete: { total: 40 },
    consumidas: { total: 12 },
    pendientes: { total: 28 },
    proyeccion: { fin: '2026-12-12' },
    reposicion: {
      lluvia: 1, otras: 0, justificadas: 1, repuestas: 0, pendientes: 2, agendadas: 1, porAgendar: 1,
      items: [
        { type: 'RAIN', date: '2026-10-02', groupCode: 'LMV1' },
        { type: 'JUSTIFIED', date: '2026-10-09', groupCode: 'LMV1' },
      ],
    },
    calendario: { items: [{ date: '2026-10-13', groupCode: 'LMV1', reason: 'Día de la Raza' }] },
    ...over,
  };
}

const records = [
  { date: '2026-10-05', kind: 'REGULAR', attendanceType: 'REGULAR', status: 'PRESENTE', groupCode: 'LMV1', units: 1 },
  { date: '2026-10-07', kind: 'REGULAR', attendanceType: 'REGULAR', status: 'AUSENTE', groupCode: 'LMV1', units: 1 },
  { date: '2026-10-09', kind: 'REGULAR', attendanceType: 'REGULAR', status: 'JUSTIFICADA', groupCode: 'LMV1', units: 1 },
  { date: '2026-07-20', kind: 'REGULAR', attendanceType: 'REGULAR', status: 'AUSENTE', groupCode: 'LMV1', units: 1 },
  { date: '2026-10-16', kind: 'MAKEUP', attendanceType: 'REGULAR', status: 'PRESENTE', title: 'Reposición doble', units: 2 },
];

describe('isRecipient', () => {
  it('matriculados e inscritos, tengan o no reposiciones', () => {
    expect(isRecipient(ledger())).toBe(true);
    expect(isRecipient(ledger({ reposicion: { ...ledger().reposicion, pendientes: 0 } }))).toBe(true);
    expect(isRecipient(ledger({ status: 'INSCRITO' }))).toBe(true);
    expect(isRecipient(null)).toBe(false);
  });
  it('deja fuera preinscritos, inactivos, suspendidos, de prueba y graduados', () => {
    for (const status of ['PREINSCRITO', 'INACTIVO', 'SUSPENDIDO', 'PRUEBA', 'GRADUADO']) expect(isRecipient(ledger({ status }))).toBe(false);
  });
});

describe('classRows', () => {
  const rows = classRows({ ledger: ledger(), records });
  const at = (d) => rows.find((r) => r.date === d);
  it('explica qué significa cada registro', () => {
    expect(at('2026-10-05').effect).toBe('Clase vista');
    expect(at('2026-10-07').effect).toBe('Cuenta como clase recibida');
    expect(at('2026-10-09').effect).toBe('Da derecho a reposición');
    expect(at('2026-07-20').effect).toMatch(/antes del inicio/);
    expect(at('2026-10-16').effect).toBe('Repone 2 clases');
  });
  it('agrega la lluvia (sin registro) y el festivo, sin duplicar la justificada', () => {
    expect(at('2026-10-02').mark).toBe('Cancelada por lluvia');
    expect(at('2026-10-13').effect).toMatch(/reprograma/);
    expect(rows.filter((r) => r.date === '2026-10-09')).toHaveLength(1);
  });
  it('ordena de la más reciente a la más antigua', () => {
    expect(rows.map((r) => r.date)).toEqual([...rows.map((r) => r.date)].sort().reverse());
  });
});

describe('classRows — canceladas sin estudiantes (D2)', () => {
  it('aparecen en el detalle como clase recibida, así las cuentas cuadran', () => {
    const rows = classRows({ ledger: ledger({ consumidas: { total: 12, sinEstudiantesItems: [{ date: '2026-10-12', groupCode: 'LMV1' }] } }), records });
    const row = rows.find((r) => r.date === '2026-10-12');
    expect(row).toMatchObject({ label: 'LMV1', mark: 'Cancelada: no llegaron estudiantes', effect: 'Cuenta como clase recibida' });
  });
});

describe('classRows — cierre anticipado del semestre (nota 76)', () => {
  it('muestra una fila con las clases dadas por vistas', () => {
    const rows = classRows({ ledger: ledger({ consumidas: { total: 40, cierreItem: { date: '2026-11-20', units: 6 } } }), records });
    expect(rows.find((r) => r.date === '2026-11-20')).toMatchObject({
      label: 'Cierre de semestre', mark: '6 clases dadas por vistas', effect: 'Completa el paquete',
    });
  });
});

describe('buildProgressEmail', () => {
  const base = {
    student: { name: 'Ana María Pérez', guardianName: 'Laura <Pérez>' },
    ledger: ledger(),
    records,
    reservations: [{ date: '2026-11-13', label: '5:15 p. m. – 6:00 p. m.' }],
    openSlots: [{ date: '2026-11-14', label: '1:30 p. m. – 2:15 p. m.', free: 3 }, { date: '2026-11-14', label: '2:15 p. m. – 3:00 p. m.', free: 0 }],
    bookingUrl: 'https://x.test/reponer/abc',
    semesterName: '2026-2',
    semesterEnd: '2026-12-12',
    today: '2026-11-08',
  };
  const mail = buildProgressEmail(base);

  it('asunto con el nombre y las clases por reponer', () => {
    expect(mail.subject).toBe('Avance de clases de Ana: 2 clases por reponer');
  });
  it('trae avance, reposiciones, enlace y turnos con cupo', () => {
    expect(mail.html).toContain('https://x.test/reponer/abc');
    expect(mail.html).toContain('Agendar mi reposición');
    expect(mail.html).toContain('1 cancelada por lluvia, 1 falta justificada');
    expect(mail.html).toContain('3 cupos');
    expect(mail.html).not.toContain('0 cupos'); // los turnos llenos no se ofrecen
    expect(mail.html).toContain('viernes 13 de nov');
    expect(mail.html).toContain('30 %');
    expect(mail.text).toContain('AVANCE: 12 de 40 clases (30 %)');
  });
  it('cierra pidiendo avisar inconsistencias (si no, la información se da por correcta)', () => {
    for (const out of [mail.html, mail.text]) {
      expect(out).toContain('responde este correo o comunícate con el Club');
      expect(out).toContain('se entiende que la información es correcta');
    }
  });
  it('no muestra la fecha estimada de fin y cierra con el fin del semestre', () => {
    for (const out of [mail.html, mail.text]) {
      expect(out).not.toMatch(/estimada/i);
      expect(out).toContain('El semestre finaliza el 12 de diciembre. Participa en las jornadas de reposiciones');
    }
    const end = mail.html.indexOf('El semestre finaliza');
    expect(end).toBeGreaterThan(mail.html.indexOf('se entiende que la información es correcta'));
  });
  it('escapa el HTML de los datos', () => {
    expect(mail.html).toContain('Laura &lt;Pérez&gt;');
    expect(mail.html).not.toContain('Laura <Pérez>');
  });
  it('sin nada por agendar no muestra el botón', () => {
    const m = buildProgressEmail({ ...base, ledger: ledger({ reposicion: { ...ledger().reposicion, porAgendar: 0 } }) });
    expect(m.html).not.toContain('Agendar mi');
    expect(m.html).toContain('ya están agendadas');
  });
  it('sin reposiciones: avance y detalle, sin enlace ni botón', () => {
    const none = { ...ledger().reposicion, lluvia: 0, justificadas: 0, pendientes: 0, agendadas: 0, porAgendar: 0, items: [] };
    const m = buildProgressEmail({ ...base, ledger: ledger({ reposicion: none }), reservations: [], bookingUrl: null });
    expect(m.subject).toBe('Avance de clases de Ana');
    expect(m.html).toContain('No tiene clases por reponer');
    expect(m.html).toContain('Detalle de clases');
    expect(m.html).not.toContain('reponer/');
    expect(m.html).not.toContain('Turnos con cupo');
    expect(m.text).not.toContain('null');
  });
});

describe('buildStudentFicha — mismo contenido que el correo', () => {
  const { buildStudentFicha, buildFichasDocument } = require('../../src/services/progressEmail.js');
  const args = {
    student: { name: 'Ana María Pérez', document: '123', groups: ['LMV1'], professor: 'Juan', status: 'MATRICULADO' },
    ledger: ledger(), records,
    reservations: [{ date: '2026-11-13', label: '5:15 p. m. – 6:00 p. m.' }],
    semesterName: '2026-2', semesterEnd: '2026-12-12', today: '2026-11-08',
  };
  const ficha = buildStudentFicha(args);
  const mail = buildProgressEmail({ ...args, bookingUrl: 'https://x.test/reponer/abc', student: { name: 'Ana María Pérez' } });

  it('trae identificación, avance, reposiciones, detalle y cierre', () => {
    for (const t of ['Documento: 123', 'Grupo: LMV1', 'Profesor: Juan', '✅ Matriculado', 'Semestre 2026-2',
      '30 % del paquete', '2 clases por reponer', 'viernes 13 de nov', 'Qué significa',
      'Da derecho a reposición', 'El semestre finaliza el 12 de diciembre', 'se entiende que la información es correcta']) {
      expect(ficha).toContain(t);
    }
  });
  it('las secciones de avance y detalle son idénticas a las del correo', () => {
    const between = (html, a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
    expect(between(ficha, '📈 Avance', '% del paquete')).toBe(between(mail.html, '📈 Avance', '% del paquete'));
    expect(between(ficha, '📋 Detalle de clases', '</table>')).toBe(between(mail.html, '📋 Detalle de clases', '</table>'));
  });
  it('sin enlace de agendamiento, saludo ni "responde este correo"', () => {
    expect(ficha).not.toContain('reponer/');
    expect(ficha).not.toContain('Hola');
    expect(ficha).not.toContain('responde este correo');
    expect(ficha).toContain('Le falta <b>agendar 1 reposición</b>');
  });
  it('el documento pone una ficha por página', () => {
    const doc = buildFichasDocument([ficha, ficha]);
    expect(doc).toContain('@page');
    expect(doc.match(/page-break-after:always/g)).toHaveLength(2);
  });
});

describe('ficha PDF — apartado de clases pendientes', () => {
  const { pendingClassesHtml } = require('../../src/services/progressEmail.js');
  // Caso real que confundía: le faltan 5; 4 en su horario y 1 por agendar.
  // Por reponer 3 y por reprogramar 1 explican el origen, no se suman.
  const base = {
    pendientes: {
      total: 5, cubreCalendario: 4, agendadasAplicadas: 0, porAgendar: 1, deficit: 0,
      fechasCalendario: ['2026-11-19', '2026-11-26', '2026-12-03', '2026-12-10'].map((date) => ({ date, groupCode: 'MJ1' })),
    },
    reposicion: { pendientes: 3, agendadas: 0 },
    calendario: { recuperables: 1, agendadas: 0 },
  };

  it('las filas suman lo que le falta y el origen se aclara como incluido', () => {
    const html = pendingClassesHtml(base, '2026-12-12');
    for (const t of ['Le faltan <b>5 clases</b>', 'Así las verá', 'En su horario regular hasta el 12 de diciembre',
      'jue 19 nov', 'jue 10 dic', 'Por agendar en las jornadas de reposición', 'Total que le falta',
      '3 clases por reponer', '1 clase por reprogramar', 'Ya están incluidas en las 5 clases que le faltan: no se suman']) {
      expect(html).toContain(t);
    }
    // filas con cifra: 4 + 1 = 5 (sin filas en cero)
    expect(html).not.toContain('En reposiciones ya agendadas');
    expect(html).not.toContain('de reprogramar. Póngase');
  });

  it('muestra las reposiciones agendadas con su fecha y el déficit en rojo', () => {
    const html = pendingClassesHtml({
      ...base,
      pendientes: { ...base.pendientes, cubreCalendario: 2, agendadasAplicadas: 1, porAgendar: 0, deficit: 2,
        fechasCalendario: [{ date: '2026-11-16', groupCode: 'LM1' }, { date: '2026-11-17', groupCode: 'MJ2' }] },
    }, null, [{ date: '2026-11-20', label: '5:15 p. m.' }]);
    expect(html).toContain('En reposiciones ya agendadas');
    expect(html).toContain('vie 20 nov');
    expect(html).toContain('Clases pendientes de reprogramar'); // fila en rojo
    expect(html).toContain('Póngase en contacto con la Escuela para coordinar la reprogramación de estas clases.');
    expect(html).toContain('lun 16 nov · LM1');
  });

  it('sin pendientes lo dice', () => {
    expect(pendingClassesHtml({ pendientes: { total: 0 }, reposicion: {}, calendario: {} })).toContain('No tiene clases pendientes');
  });
});

describe('ficha PDF — desglose de las clases pendientes de reprogramar', () => {
  const { deficitBreakdown, pendingClassesHtml } = require('../../src/services/progressEmail.js');
  // Caso real: le faltan 16; 7 en su horario, 2 por agendar y 7 que no caben.
  const l = {
    pendientes: { total: 16, cubreCalendario: 7, agendadasAplicadas: 0, porAgendar: 2, deficit: 7, fechasCalendario: [] },
    reposicion: { pendientes: 2 }, calendario: { recuperables: 3, porAgendar: 3 }, sinConsolidar: { clases: 2 },
  };

  it('reparte el déficit en festivos, sin reportar y sin cupo, y las partes suman el total', () => {
    const parts = deficitBreakdown(l);
    expect(parts.map((p) => [p.key, p.n])).toEqual([['HOLIDAYS', 3], ['UNREPORTED', 2], ['NO_ROOM', 2]]);
    expect(parts.reduce((a, p) => a + p.n, 0)).toBe(7);
  });

  it('nunca se pasa del déficit', () => {
    const parts = deficitBreakdown({ ...l, pendientes: { ...l.pendientes, deficit: 4 }, sinConsolidar: { clases: 9 } });
    expect(parts.map((p) => [p.key, p.n])).toEqual([['HOLIDAYS', 3], ['UNREPORTED', 1]]);
  });

  it('la ficha usa el texto de la Escuela y muestra el detalle', () => {
    const html = pendingClassesHtml(l, '2026-12-12');
    for (const t of ['Clases pendientes de reprogramar. Póngase en contacto con la Escuela para coordinar la reprogramación de estas clases.',
      '3 clases por festivos o días de receso', '2 clases ya dictadas que aún no tienen la asistencia registrada',
      '2 clases que no caben en su horario regular antes del cierre']) {
      expect(html).toContain(t);
    }
  });

  it('en singular', () => {
    const html = pendingClassesHtml({ ...l, pendientes: { ...l.pendientes, total: 10, deficit: 1 }, calendario: { porAgendar: 1 }, sinConsolidar: { clases: 0 } });
    expect(html).toContain('Clase pendiente de reprogramar. Póngase en contacto con la Escuela para coordinar la reprogramación de esta clase.');
    expect(html).toContain('1 clase por festivos o días de receso');
  });
});

describe('correo = ficha (mismo reporte, colores Santa María)', () => {
  const { buildStudentFicha, buildProgressEmail: mailOf } = require('../../src/services/progressEmail.js');
  const base = ledger();
  const full = {
    ...base,
    document: '1035', groups: [{ code: 'LMV1', professor: 'Juan' }],
    pendientes: { total: 28, cubreCalendario: 20, agendadasAplicadas: 1, porAgendar: 1, deficit: 6, fechasCalendario: [] },
    calendario: { ...base.calendario, recuperables: 2, porAgendar: 2 },
    sinConsolidar: { clases: 1 },
  };
  const common = { ledger: full, records, reservations: [{ date: '2026-11-13', label: '5:15 p. m.' }], semesterName: '2026-2', semesterEnd: '2026-12-12', today: '2026-11-08' };
  const ficha = buildStudentFicha({ ...common, student: { name: 'Ana María Pérez', document: '1035', groups: ['LMV1'], professor: 'Juan', status: 'MATRICULADO' } });
  const mail = mailOf({ ...common, student: { name: 'Ana María Pérez', guardianName: 'Laura' }, bookingUrl: 'https://x.test/reponer/abc' });
  const block = (html, from, to) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));

  it('el correo trae la identificación y "Clases pendientes" como la ficha', () => {
    for (const t of ['Documento: 1035', 'Grupo: LMV1', 'Profesor: Juan', '✅ Matriculado', '⏳ Clases pendientes', 'Total que le falta']) {
      expect(mail.html).toContain(t);
    }
    expect(mail.text).toContain('CLASES PENDIENTES: le faltan 28 clases');
  });
  it('encabezado, clases pendientes y detalle son idénticos en los dos', () => {
    expect(block(mail.html, '⏳ Clases pendientes', '📋 Detalle')).toBe(block(ficha, '⏳ Clases pendientes', '📋 Detalle'));
    expect(block(mail.html, '📋 Detalle', '</table>')).toBe(block(ficha, '📋 Detalle', '</table>'));
    expect(block(mail.html, '🎾', '</h1>')).toBe(block(ficha, '🎾', '</h1>'));
  });
  it('usa la paleta Santa María (índigo de marca) y no los grises/verdes anteriores', () => {
    for (const html of [mail.html, ficha]) {
      expect(html).toContain('#3F52A8');
      expect(html).not.toMatch(/#15803d|#111827|#6b7280/i);
    }
  });
});
