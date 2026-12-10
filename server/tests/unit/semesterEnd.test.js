import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { buildLedger, enrollmentSnapshot, enrollmentsForLedger } = require('../../src/services/studentLedger');
const { validateSemesterEnd, suggestEndDate, summarySnapshot, assumedClassesFor, isValidDate } = require('../../src/services/semesterEnd');

// Fin de semestre del estudiante (nota 73).

const NO_DAYS = { lunes: false, martes: false, miercoles: false, jueves: false, viernes: false, sabado: false, domingo: false };
const G1 = { id: 'g1', code: 'G1', active: true, createdAt: '2026-07-01', ...NO_DAYS, lunes: true, miercoles: true };

// Lunes y miércoles entre dos fechas
function classDates(from, to) {
  const out = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    if ([1, 3].includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
const sess = (date, status = 'REALIZADA', category = null) => ({
  id: `s${date}`, groupId: 'g1', date, kind: 'REGULAR', status, cancellationCategory: category, consolidationStatus: null,
});
const rec = (status, s) => ({
  status, attendanceType: 'REGULAR',
  session: { id: s.id, date: s.date, kind: 'REGULAR', status: s.status, effectiveUnits: 1, groupId: 'g1' },
});

// Paquete de 6: 5 presentes + 1 SIN_ESTUDIANTES (D2, derivada de la matrícula).
// Completa el paquete el 2026-08-19; hoy 2026-09-15.
const dates = classDates('2026-08-03', '2026-09-14');
const held = dates.slice(0, 6).map((d, i) => (i === 2 ? sess(d, 'CANCELADA', 'SIN_ESTUDIANTES') : sess(d)));
// Después del paquete el grupo sigue: una lluvia (no le aplica si ya se retiró)
const later = [sess('2026-09-02', 'CANCELADA', 'LLUVIA')];
const base = (enrollments, over = {}) => ({
  student: {
    id: 'st1', name: 'Bea', isTrial: false, active: true, classesAcquired: 6, previousClasses: 0,
    classesStartDate: '2026-08-03', suspendedFrom: null, suspendedUntil: null,
  },
  enrollments,
  records: held.filter((s) => s.status === 'REALIZADA').map((s) => rec('PRESENTE', s)),
  sessions: [...held, ...later],
  scheduled: [],
  exclusions: [],
  window: { from: '2026-08-01', to: '2027-02-01' },
  semesterEnd: '2026-11-30',
  today: '2026-09-15',
  tuition: { totalPaid: 0, expectedTotal: null },
  ...over,
});
const enrollment = { groupId: 'g1', enrollmentType: 'PRIMARY', enrolledAt: '2026-08-01', weekdays: null, group: G1 };

describe('ledger con matrícula cerrada por fin de semestre', () => {
  const open = buildLedger(base([enrollment]));

  it('el estudiante de prueba está graduado (5 P + 1 SIN_ESTUDIANTES = 6)', () => {
    expect(open.status).toBe('GRADUADO');
    expect(open.graduadoEl).toBe(held[5].date);
    expect(open.consumidas.ausentes).toBe(1);
  });

  it('sin matrícula (borrada a secas) pierde la clase derivada y deja de estar graduado', () => {
    const none = buildLedger(base([]));
    expect(none.consumidas.total).toBe(5);
    expect(none.status).not.toBe('GRADUADO');
  });

  it('con la matrícula de la foto (endedAt) conserva el consumo y el estado', () => {
    const closed = buildLedger(base([{ ...enrollment, endedAt: '2026-08-19' }], {
      finSemestre: { endDate: '2026-08-19', groups: [{ code: 'G1' }], confirmedByName: 'admin@x' },
    }));
    expect(closed.consumidas.total).toBe(6);
    expect(closed.status).toBe('GRADUADO');
    expect(closed.graduadoEl).toBe(open.graduadoEl);
    expect(closed.finSemestre).toMatchObject({ fecha: '2026-08-19', grupos: ['G1'], confirmadoPor: 'admin@x' });
  });

  it('después de la fecha de fin no le tocan clases: ni lluvia, ni sin consolidar', () => {
    // Abierta: la lluvia del 2 sep le genera reposición
    expect(open.reposicion.lluvia).toBe(1);
    const closed = buildLedger(base([{ ...enrollment, endedAt: '2026-08-19' }]));
    expect(closed.reposicion.lluvia).toBe(0);
    expect(closed.sinConsolidar.clases).toBe(0);
    expect(closed.pendientes.restantesEnSemestre).toBe(0);
  });

  it('finSemestre es null si no se ha confirmado', () => {
    expect(open.finSemestre).toBeNull();
  });
});

describe('ledger con cierre anticipado (nota 76): las clases que faltaban se dan por vistas', () => {
  // Paquete de 10: lleva 6 (5 P + 1 SIN_ESTUDIANTES), una lluvia por reponer.
  // Se cierra el 2026-09-15 con las 4 que le faltaban.
  const over = { student: { ...base([]).student, classesAcquired: 10 } };
  const open = buildLedger(base([enrollment], over));
  const closedInput = (extra = {}) => base([{ ...enrollment, endedAt: '2026-09-15' }], {
    ...over,
    finSemestre: { endDate: '2026-09-15', groups: [{ code: 'G1' }], note: 'Se retira', assumedClasses: 4 },
    ...extra,
  });
  const closed = buildLedger(closedInput());

  it('antes del cierre le faltan 4 y tiene 1 por reponer', () => {
    expect(open.pendientes.total).toBe(4);
    expect(open.reposicion.pendientes).toBe(1);
    expect(open.status).not.toBe('GRADUADO');
  });

  it('con el cierre: consume el paquete completo, queda graduado en la fecha del cierre', () => {
    expect(closed.consumidas.cierre).toBe(4);
    expect(closed.consumidas.cierreItem).toEqual({ date: '2026-09-15', units: 4 });
    expect(closed.consumidas.total).toBe(10);
    expect(closed.pendientes.total).toBe(0);
    expect(closed.status).toBe('GRADUADO');
    expect(closed.graduadoEl).toBe('2026-09-15');
    expect(closed.semaforo).toBe('GRIS');
    expect(closed.finSemestre.asumidas).toBe(4);
  });

  it('sale del conteo de reposiciones y de reprogramación', () => {
    expect(closed.reposicion.derecho).toBe(1); // la lluvia sigue en el histórico
    expect(closed.reposicion.pendientes).toBe(0);
    expect(closed.reposicion.porAgendar).toBe(0);
    expect(closed.calendario.recuperables).toBe(0);
    expect(closed.pendientes.deficit).toBe(0);
  });

  it('un reporte tardío de una clase anterior no lo pasa del paquete', () => {
    const extra = sess('2026-09-14');
    const late = buildLedger(closedInput({
      records: [...base([]).records, rec('PRESENTE', extra)],
      sessions: [...held, ...later, extra],
    }));
    expect(late.consumidas.total).toBe(10);
    expect(late.consumidas.cierre).toBe(3);
    expect(late.consumidas.excedente).toBe(0);
  });

  it('si después le suben el paquete, el cierre no cubre las nuevas clases', () => {
    const bigger = buildLedger(closedInput({ student: { ...over.student, classesAcquired: 12 } }));
    expect(bigger.consumidas.cierre).toBe(4);
    expect(bigger.pendientes.total).toBe(2);
    expect(bigger.status).not.toBe('GRADUADO');
  });

  it('un fin de semestre normal (assumedClasses 0) no agrega nada', () => {
    expect(open.consumidas.cierre).toBe(0);
    expect(open.consumidas.cierreItem).toBeNull();
  });
});

describe('enrollmentSnapshot / enrollmentsForLedger', () => {
  const dbEnrollment = {
    studentId: 'st1', groupId: 'g1', enrollmentType: 'PRIMARY', enrolledAt: new Date('2026-08-01T00:00:00Z'), weekdays: [],
    group: { ...G1, ballLevel: 'Verde', professor: { name: 'Profe' } },
  };

  it('guarda horario, código y profesor del grupo; weekdays vacío = null', () => {
    const [snap] = enrollmentSnapshot([dbEnrollment]);
    expect(snap).toMatchObject({ groupId: 'g1', code: 'G1', enrollmentType: 'PRIMARY', weekdays: null });
    expect(snap.group).toMatchObject({ lunes: true, miercoles: true, martes: false, professor: 'Profe', ballLevel: 'Verde', active: true });
  });

  it('agrega las matrículas cerradas con endedAt; la actual manda si volvió al grupo', () => {
    const snapshot = enrollmentSnapshot([dbEnrollment, { ...dbEnrollment, groupId: 'g2', group: { ...G1, id: 'g2', code: 'G2' } }]);
    const end = { endDate: '2026-08-19', groups: snapshot };
    const list = enrollmentsForLedger({ enrollments: [{ ...dbEnrollment, groupId: 'g2' }], semesterEnds: [end] });
    expect(list).toHaveLength(2);
    const closed = list.find((e) => e.groupId === 'g1');
    expect(closed.endedAt).toBe('2026-08-19');
    expect(closed.group.professor).toEqual({ name: 'Profe' });
    expect(list.find((e) => e.groupId === 'g2').endedAt).toBeUndefined();
  });

  it('sin fin de semestre devuelve las matrículas actuales tal cual', () => {
    const current = [dbEnrollment];
    expect(enrollmentsForLedger({ enrollments: current })).toBe(current);
  });

  it('el ledger con la foto da lo mismo que con la matrícula viva hasta la fecha de fin', () => {
    const snapshotEnrollments = enrollmentsForLedger({
      enrollments: [],
      semesterEnds: [{ endDate: '2026-09-15', groups: enrollmentSnapshot([dbEnrollment]) }],
    });
    const fromSnapshot = buildLedger(base(snapshotEnrollments));
    const live = buildLedger(base([enrollment]));
    expect(fromSnapshot.consumidas).toEqual(live.consumidas);
    expect(fromSnapshot.reposicion.lluvia).toBe(live.reposicion.lluvia);
    expect(fromSnapshot.status).toBe(live.status);
  });
});

describe('validateSemesterEnd', () => {
  const graduated = { status: 'GRADUADO', graduadoEl: '2026-08-19', paquete: { total: 6 }, pendientes: { total: 0 } };
  const window = { from: '2026-08-01', to: '2027-02-01' };
  const ok = (over = {}) => validateSemesterEnd({ ledger: graduated, endDate: '2026-08-20', window, today: '2026-09-15', ...over });

  it('acepta una fecha válida entre el graduado y hoy', () => {
    expect(ok()).toBeNull();
    expect(ok({ endDate: '2026-08-19' })).toBeNull();
    expect(ok({ endDate: '2026-09-15' })).toBeNull();
  });

  it('sin semestre activo o ya registrado → 409', () => {
    expect(validateSemesterEnd({ ledger: null, endDate: '2026-08-20', today: '2026-09-15' }).status).toBe(409);
    const r = ok({ existing: { endDate: '2026-08-25' } });
    expect(r.status).toBe(409);
    expect(r.error).toContain('2026-08-25');
    expect(ok({ existing: { endDate: new Date('2026-08-25T00:00:00Z') } }).error).toContain('2026-08-25');
  });

  it('inactivo, de prueba o sin paquete → 409', () => {
    expect(ok({ ledger: { ...graduated, status: 'INACTIVO' } }).error).toContain('inactivo');
    expect(ok({ ledger: { ...graduated, status: 'PRUEBA' } }).error).toContain('prueba');
    expect(ok({ ledger: { ...graduated, status: 'PREINSCRITO', paquete: { total: 0 } } }).error).toContain('paquete');
  });

  it('cierre anticipado (nota 76): a quien le faltan clases se le permite con motivo obligatorio', () => {
    const early = { ...graduated, status: 'MATRICULADO', graduadoEl: null, pendientes: { total: 3 } };
    const sinNota = ok({ ledger: early });
    expect(sinNota.status).toBe(400);
    expect(sinNota.error).toContain('Le faltan 3 clases');
    expect(ok({ ledger: early, note: '   ' }).status).toBe(400);
    expect(ok({ ledger: early, note: 'Se retira por viaje' })).toBeNull();
    // La vista previa no exige la nota (aún no se ha escrito)
    expect(ok({ ledger: early, requireNote: false })).toBeNull();
    // Sin graduadoEl, la fecha solo se limita por la última clase y la ventana
    expect(ok({ ledger: early, note: 'x', endDate: '2026-08-02' })).toBeNull();
    expect(ok({ ledger: early, note: 'x', lastClassDate: '2026-09-01', endDate: '2026-08-30' }).status).toBe(400);
  });

  it('assumedClassesFor / suggestEndDate en el cierre anticipado', () => {
    const early = { status: 'INSCRITO', graduadoEl: null, pendientes: { total: 2.5 } };
    expect(assumedClassesFor(early)).toBe(2.5);
    expect(assumedClassesFor(graduated)).toBe(0);
    expect(suggestEndDate({ ledger: early, lastClassDate: '2026-09-01', today: '2026-09-15' })).toBe('2026-09-15');
  });

  it('fecha inválida, futura, fuera de la ventana o antes de completar → 400', () => {
    expect(ok({ endDate: '2026-02-30' }).status).toBe(400);
    expect(ok({ endDate: '' }).status).toBe(400);
    expect(ok({ endDate: '2026-09-16' }).error).toContain('posterior a hoy');
    expect(ok({ endDate: '2026-07-31' }).error).toContain('inicio del semestre');
    expect(ok({ endDate: '2026-08-18' }).error).toContain('completó su paquete');
    expect(ok({ today: '2027-03-01', endDate: '2027-02-01' }).error).toContain('semestre siguiente');
  });

  it('no antes de su última clase registrada', () => {
    expect(ok({ lastClassDate: '2026-08-26' }).error).toContain('2026-08-26');
    expect(ok({ lastClassDate: '2026-08-20' })).toBeNull();
  });

  it('observación de máximo 500 caracteres', () => {
    expect(ok({ note: 'x'.repeat(501) }).status).toBe(400);
    expect(ok({ note: 'Se muda de ciudad' })).toBeNull();
  });
});

describe('suggestEndDate / summarySnapshot / isValidDate', () => {
  it('propone la fecha de graduado o la última clase, nunca después de hoy', () => {
    expect(suggestEndDate({ ledger: { graduadoEl: '2026-08-19' }, today: '2026-09-15' })).toBe('2026-08-19');
    expect(suggestEndDate({ ledger: { graduadoEl: '2026-08-19' }, lastClassDate: '2026-08-26', today: '2026-09-15' })).toBe('2026-08-26');
    expect(suggestEndDate({ ledger: { graduadoEl: '2026-09-20' }, today: '2026-09-15' })).toBe('2026-09-15');
    expect(suggestEndDate({ ledger: {}, today: '2026-09-15' })).toBe('2026-09-15');
  });

  it('la foto guarda las cifras del paquete', () => {
    const l = buildLedger(base([enrollment]));
    const s = summarySnapshot(l, { semester: { id: 'sem1', name: '2026-2' } });
    expect(s).toMatchObject({ status: 'GRADUADO', graduadoEl: l.graduadoEl, semester: { id: 'sem1', name: '2026-2' } });
    expect(s.paquete.total).toBe(6);
    expect(s.consumidas.total).toBe(6);
  });

  it('isValidDate', () => {
    expect(isValidDate('2026-12-01')).toBe(true);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate(null)).toBe(false);
  });
});
