import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { buildLedger } = require('../../src/services/studentLedger');
const {
  buildDebtRows, summarize, toSheetData, toDetailData, toSummaryData, fmtDate,
} = require('../../src/services/debtReport');

// Semestre desde 2026-08-01, hoy 2026-10-15, corte 2026-11-30, festivo lunes 2026-10-12.
const NO_DAYS = { lunes: false, martes: false, miercoles: false, jueves: false, viernes: false, sabado: false, domingo: false };
const G1 = { id: 'g1', code: 'G1', active: true, createdAt: '2026-07-01', ...NO_DAYS, lunes: true, miercoles: true };

function classDates(from, to, weekdays = [1, 3], skip = ['2026-10-12']) {
  const out = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const s = d.toISOString().slice(0, 10);
    if (weekdays.includes(d.getUTCDay()) && !skip.includes(s)) out.push(s);
  }
  return out;
}

// Construye un ledger real: asiste a todo lo que le tocó, salvo `justified` fechas
function ledgerFor({ id = 'st1', name = 'Aria', acquired = 40, previous = 0, start = '2026-08-03',
  weekdays = null, justified = 0, status = 'REALIZADA', semesterEnd = '2026-11-30' } = {}) {
  const dates = classDates(start, '2026-10-14', weekdays || [1, 3]);
  const sessions = dates.map((date) => ({ id: `s${date}`, groupId: 'g1', date, kind: 'REGULAR', status, cancellationCategory: null }));
  const records = sessions.map((s, i) => ({
    status: i < justified ? 'JUSTIFICADA' : 'PRESENTE',
    attendanceType: 'REGULAR',
    session: { id: s.id, date: s.date, kind: 'REGULAR', status: 'REALIZADA', effectiveUnits: 1, groupId: 'g1' },
  }));
  const l = buildLedger({
    student: { id, name, isTrial: false, active: true, classesAcquired: acquired, previousClasses: previous,
      classesStartDate: start, suspendedFrom: null, suspendedUntil: null },
    enrollments: [{ groupId: 'g1', enrolledAt: start, weekdays, group: G1 }],
    records, sessions, scheduled: [],
    exclusions: [{ date: '2026-10-12', reason: 'Festivo' }],
    window: { from: '2026-08-01', to: '2027-02-01' },
    semesterEnd, today: '2026-10-15',
    tuition: { totalPaid: 1, expectedTotal: 1 },
  });
  return { ...l, document: `doc-${id}`, groups: [{ code: 'G1', professor: 'Ricardo' }] };
}

const OPTS = { semesterStart: '2026-08-01', until: '2026-11-30' };

describe('ledger.oferta', () => {
  it('cuenta las clases que le da su horario', () => {
    const l = ledgerFor();
    // 3 ago → 14 oct, lun y mié, sin el festivo del 12 oct
    expect(l.oferta.pasadas).toBe(classDates('2026-08-03', '2026-10-14').length);
    expect(l.oferta.restantes).toBe(classDates('2026-10-15', '2026-11-30').length);
    expect(l.oferta.diasPorSemana).toBe(2);
    expect(l.oferta.inicio).toBe('2026-08-03');
  });

  it('con días propios cuenta solo esos', () => {
    expect(ledgerFor({ weekdays: [1] }).oferta.diasPorSemana).toBe(1);
  });
});

describe('buildDebtRows', () => {
  it('le debemos = cubre la programación + convocar a reponer', () => {
    const rows = buildDebtRows([ledgerFor({ previous: 10 }), ledgerFor({ id: 'st2', name: 'Beto', justified: 3 })], OPTS);
    expect(rows.length).toBe(2);
    for (const r of rows) {
      expect(r.cubre + r.convocar).toBeCloseTo(r.total, 5);
      expect(r.cubre).toBeLessThanOrEqual(r.causes.horario);
    }
    // ordenado de mayor a menor deuda
    expect(rows[0].total).toBeGreaterThanOrEqual(rows[1].total);
  });

  it('explica las clases del semestre anterior que no caben en el horario', () => {
    const l = ledgerFor({ previous: 10 });
    const [r] = buildDebtRows([l], OPTS);
    // Su horario (pasadas + festivo + restantes) es menor que 50
    expect(r.causes.horario).toBe(l.oferta.pasadas + 1 + l.oferta.restantes);
    expect(r.causes.noCaben).toBe(50 - r.causes.horario);
    expect(r.explanation).toContain('(40 de este semestre + 10 del semestre anterior)');
    expect(r.explanation).toContain(`= le debemos ${r.total}`);
    expect(r.explanation).toContain(`${r.causes.noCaben} que no caben en su horario hasta el 30 nov`);
    expect(r.explanation).toContain('trae clases del semestre anterior');
    // Lo que no cabe hay que convocarlo
    expect(r.convocar).toBeGreaterThanOrEqual(r.causes.noCaben);
  });

  it('explica inicio tarde y 1 vez por semana', () => {
    const [r] = buildDebtRows([ledgerFor({ start: '2026-09-14', weekdays: [1] })], OPTS);
    expect(r.causes.lateStart).toBe(true);
    expect(r.explanation).toMatch(/^Inicio clases 14 sep\./);
    expect(r.explanation).toContain('empezó tarde');
    expect(r.explanation).toContain('viene solo 1 vez por semana');
  });

  it('explica las faltas justificadas y el festivo', () => {
    const [r] = buildDebtRows([ledgerFor({ acquired: 20, justified: 3 })], OPTS);
    expect(r.causes.noCaben).toBe(0);
    expect(r.explanation).toBe(
      `Inicio clases 3 ago. Tiene 20 clases − recibió ${20 - r.total} = le debemos ${r.total}. `
      + 'Motivos: 3 faltas justificadas y 1 que no vio por festivos y recesos.',
    );
  });

  it('deja fuera a quien no debe, a prueba e inactivos', () => {
    const done = ledgerFor({ acquired: 5 }); // ya vio todo
    const trial = { ...ledgerFor({ id: 'st3' }), status: 'PRUEBA' };
    const off = { ...ledgerFor({ id: 'st4' }), status: 'INACTIVO' };
    expect(buildDebtRows([done, trial, off], OPTS)).toEqual([]);
    const t = summarize([], [done, trial, off]);
    expect(t.inScope).toBe(1);
    expect(t.alDia).toBe(1);
  });
});

describe('hojas del Excel', () => {
  const ledgers = [ledgerFor({ previous: 10 }), ledgerFor({ id: 'st2', name: 'Beto', justified: 3 })];
  const rows = buildDebtRows(ledgers, OPTS);

  it('hoja principal con las columnas pedidas y fila TOTAL', () => {
    const data = toSheetData(rows, fmtDate('2026-12-12'));
    expect(Object.keys(data[0])).toEqual([
      'Documento', 'Estudiante', 'Estado', 'Grupo', 'Profesor', 'Clases que le debemos', 'Por qué',
      'Las cubre la programación hasta el 12 dic', 'Deben convocarse a reponer', 'De esas, ya agendadas',
    ]);
    const total = data[data.length - 1];
    expect(total.Estudiante).toBe('TOTAL (2 estudiantes)');
    expect(total['Clases que le debemos']).toBe(rows[0].total + rows[1].total);
    expect(total['Las cubre la programación hasta el 12 dic'] + total['Deben convocarse a reponer'])
      .toBe(total['Clases que le debemos']);
  });

  it('detalle y resumen', () => {
    expect(toDetailData(rows, '30 nov')[0]['No caben en su horario']).toBe(rows[0].causes.noCaben);
    const summary = toSummaryData(rows, ledgers, { semesterName: '2026-2', today: '2026-10-15', until: '2026-11-30' });
    const map = Object.fromEntries(summary);
    expect(map['Clases que les debemos en total']).toBe(rows[0].total + rows[1].total);
    expect(map['Estudiantes a los que se les deben clases']).toBe(2);
  });
});

describe('clases sin reporte cerrado', () => {
  const { buildUnclosedRows, unclosedReason, toUnclosedData, UNCLOSED_REASON } = require('../../src/services/debtReport');

  it('explica qué falta en cada clase', () => {
    expect(unclosedReason(null)).toBe(UNCLOSED_REASON.NONE);
    expect(unclosedReason({ reports: [] })).toBe(UNCLOSED_REASON.NONE);
    expect(unclosedReason({ reports: [{ reporterType: 'PROFESSOR' }] })).toBe(UNCLOSED_REASON.NEEDS_COORDINATOR);
    expect(unclosedReason({ reports: [{ reporterType: 'COORDINATOR' }] })).toBe(UNCLOSED_REASON.NEEDS_PROFESSOR);
    expect(unclosedReason({ consolidationStatus: 'MISMATCH', reports: [{ reporterType: 'PROFESSOR' }, { reporterType: 'COORDINATOR' }] }))
      .toBe(UNCLOSED_REASON.MISMATCH);
  });

  it('una fila por grupo y fecha con los estudiantes afectados', () => {
    // Nada reportado: todas sus clases pasadas quedan sin cerrar
    const a = ledgerFor({ status: 'PROGRAMADA' });
    const b = ledgerFor({ id: 'st2', name: 'Beto', status: 'PROGRAMADA' });
    expect(a.sinConsolidar.items.length).toBe(a.sinConsolidar.clases);
    const first = a.sinConsolidar.items[0];
    const rows = buildUnclosedRows([a, b], {
      sessions: { [`g1|${first.date}`]: { reports: [{ reporterType: 'PROFESSOR' }] } },
      groups: { g1: { code: 'G1', professor: 'Ricardo' } },
    });
    expect(rows.length).toBe(a.sinConsolidar.clases);
    expect(rows[0]).toMatchObject({ date: first.date, groupCode: 'G1', professor: 'Ricardo', students: ['Aria', 'Beto'] });
    expect(rows[0].reason).toBe(UNCLOSED_REASON.NEEDS_COORDINATOR);
    expect(rows[1].reason).toBe(UNCLOSED_REASON.NONE);
    const sheet = toUnclosedData(rows);
    expect(sheet[0]).toMatchObject({ Día: 'Lunes', 'Estudiantes afectados': 2, Estudiantes: 'Aria, Beto' });
  });

  it('sin clases pendientes deja un aviso', () => {
    expect(buildUnclosedRows([ledgerFor()])).toEqual([]);
    expect(toUnclosedData([])).toEqual([{ Fecha: 'No hay clases sin reporte cerrado' }]);
  });
});
