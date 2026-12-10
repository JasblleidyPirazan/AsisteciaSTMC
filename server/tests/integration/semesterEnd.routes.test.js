// mockPrisma MUST be imported before the router (require.cache injection).
import { prismaMock, resetPrisma } from '../helpers/mockPrisma.js';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { JWT_SECRET, tokenFor, buildApp } from '../helpers/testApp.js';

// Fin de semestre del estudiante (nota 73): GET/POST/DELETE /students/:id/semester-end
// y GET /students/semester-ends.
let app;

function authAs(role, id = 'u1') {
  prismaMock.user = {
    findUnique: vi.fn().mockResolvedValue({ id, email: `${role}@stmc.co`, role, active: true }),
  };
  return tokenFor({ id, role });
}
const call = (method, path, role, body) => {
  const r = request(app)[method](`/api/students${path}`).set('Authorization', `Bearer ${authAs(role)}`);
  return body ? r.send(body) : r;
};

const d = (s) => new Date(`${s}T00:00:00.000Z`);
const NO_DAYS = { lunes: false, martes: false, miercoles: false, jueves: false, viernes: false, sabado: false, domingo: false };
const G1 = {
  id: 'g1', code: 'G1', active: true, createdAt: d('2026-07-01'), ballLevel: 'Verde',
  professor: { name: 'Profe' }, ...NO_DAYS, lunes: true, miercoles: true,
};
const SEM = { id: 'sem1', name: '2026-2', startDate: d('2026-08-01'), endDate: d('2026-11-30'), active: true, exclusions: [] };
const ENR = { studentId: 'st1', groupId: 'g1', enrolledAt: d('2026-08-01'), weekdays: [], enrollmentType: 'PRIMARY', group: G1 };

// Paquete de 4: cuatro presentes (lun 3, mié 5, lun 10, mié 12 ago) → graduado el 12 ago
const CLASS_DATES = ['2026-08-03', '2026-08-05', '2026-08-10', '2026-08-12'];
const sess = (date) => ({
  id: `s${date}`, groupId: 'g1', date: d(date), kind: 'REGULAR', status: 'REALIZADA', effectiveUnits: 1,
  title: null, cancellationCategory: null, consolidationStatus: 'MATCHED',
});
const SESSIONS = CLASS_DATES.map(sess);
const RECORDS = SESSIONS.map((s) => ({ studentId: 'st1', status: 'PRESENTE', attendanceType: 'REGULAR', justification: null, session: s }));

let student;
let tx;

function setup({ acquired = 4, existing = null, reservations = [] } = {}) {
  student = {
    id: 'st1', name: 'Bea', document: '123', active: true, isTrial: false, birthDate: d('2012-05-01'),
    classesAcquired: acquired, previousClasses: 0, classesStartDate: d('2026-08-03'),
    suspendedFrom: null, suspendedUntil: null, parentUserId: null,
    enrollments: [ENR], semesterEnds: existing ? [existing] : [],
  };
  prismaMock.semester = {
    findFirst: vi.fn().mockResolvedValue(SEM),
    findMany: vi.fn().mockResolvedValue([{ id: 'sem1', startDate: SEM.startDate }]),
  };
  prismaMock.student = {
    findMany: vi.fn().mockImplementation(() => Promise.resolve([student])),
    findUnique: vi.fn().mockImplementation(() => Promise.resolve(student)),
  };
  prismaMock.attendanceRecord = {
    findMany: vi.fn().mockResolvedValue(RECORDS),
    findFirst: vi.fn().mockResolvedValue({ session: { date: d('2026-08-12') } }),
  };
  prismaMock.classSession = { findMany: vi.fn().mockResolvedValue(SESSIONS) };
  prismaMock.makeupParticipant = {
    findMany: vi.fn().mockImplementation(({ select }) => Promise.resolve(select?.bookedAt ? reservations : [])),
  };
  prismaMock.studentPayment = { groupBy: vi.fn().mockResolvedValue([]) };
  prismaMock.systemConfig = { findMany: vi.fn().mockResolvedValue([]) };
  prismaMock.studentSemesterEnd = {
    findUnique: vi.fn().mockResolvedValue(existing),
    findMany: vi.fn().mockResolvedValue(existing ? [{ ...existing, student: { id: 'st1', name: 'Bea', document: '123', active: true } }] : []),
  };
  prismaMock.group = { findMany: vi.fn().mockResolvedValue([{ id: 'g1' }]) };
  prismaMock.studentEnrollment = { findMany: vi.fn().mockResolvedValue([]) };
  tx = {
    studentSemesterEnd: {
      create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'end1', createdAt: new Date(), ...data })),
      delete: vi.fn().mockResolvedValue({}),
    },
    studentEnrollment: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }), create: vi.fn().mockResolvedValue({}) },
    studentGroupHistory: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    makeupParticipant: { delete: vi.fn().mockResolvedValue({}), count: vi.fn().mockResolvedValue(0) },
    classSession: { delete: vi.fn().mockResolvedValue({}) },
  };
  prismaMock.$transaction = vi.fn().mockImplementation((fn) => fn(tx));
}

beforeAll(async () => {
  process.env.JWT_SECRET = JWT_SECRET;
  app = await buildApp('/api/students', (await import('../../src/routes/students.js')).default);
});

beforeEach(() => {
  resetPrisma();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-15T15:00:00.000Z'));
  setup();
});
afterEach(() => vi.useRealTimers());

describe('GET /students/:id/semester-end — vista previa', () => {
  it('graduado: elegible, sugiere la fecha en que completó y lista sus grupos', async () => {
    const res = await call('get', '/st1/semester-end', 'ADMIN');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      eligible: true, suggestedDate: '2026-08-12', graduadoEl: '2026-08-12', lastClassDate: '2026-08-12',
      groups: [{ id: 'g1', code: 'G1', enrollmentType: 'PRIMARY' }],
    });
  });

  it('le faltan clases: elegible como cierre anticipado (nota 76), sugiere hoy y dice cuántas se dan por vistas', async () => {
    setup({ acquired: 10 });
    const res = await call('get', '/st1/semester-end', 'ADMIN');
    expect(res.body.data).toMatchObject({ eligible: true, assumedClasses: 6, suggestedDate: '2026-09-15', graduadoEl: null });
  });

  it('de prueba: no elegible, con el motivo', async () => {
    setup();
    student.isTrial = true;
    const res = await call('get', '/st1/semester-end', 'ADMIN');
    expect(res.body.data.eligible).toBe(false);
    expect(res.body.data.reason).toContain('prueba');
  });

  it('Coordinador, Recepción y Profesor no pueden (403)', async () => {
    for (const role of ['PHYSICAL_TRAINER', 'RECEPTION', 'TEACHER']) {
      expect((await call('get', '/st1/semester-end', role)).status).toBe(403);
    }
  });
});

describe('POST /students/:id/semester-end — confirmar', () => {
  it('registra la fecha, guarda la foto, quita las matrículas y deja historial', async () => {
    const res = await call('post', '/st1/semester-end', 'ADMIN', { endDate: '2026-08-14', note: 'Se retira' });
    expect(res.status).toBe(201);
    expect(res.body.data.removedGroups).toEqual(['G1']);
    const data = tx.studentSemesterEnd.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ studentId: 'st1', semesterId: 'sem1', note: 'Se retira', confirmedById: 'u1' });
    expect(data.endDate.toISOString().slice(0, 10)).toBe('2026-08-14');
    expect(data.groups[0]).toMatchObject({ groupId: 'g1', code: 'G1', group: { lunes: true, professor: 'Profe' } });
    expect(data.summary).toMatchObject({ status: 'GRADUADO', graduadoEl: '2026-08-12' });
    expect(tx.studentEnrollment.deleteMany).toHaveBeenCalledWith({ where: { studentId: 'st1' } });
    const hist = tx.studentGroupHistory.createMany.mock.calls[0][0].data[0];
    expect(hist).toMatchObject({ fromGroupId: 'g1', toGroupId: null, actionType: 'REMOVE_GROUP' });
    expect(hist.reason).toBe('Fin de semestre (2026-08-14) · Se retira');
  });

  it('libera las reservas posteriores a la fecha y borra el turno si queda vacío', async () => {
    setup({
      reservations: [
        { sessionId: 'm1', bookedAt: new Date(), reprogramming: false, session: { id: 'm1', date: d('2026-09-18'), title: null, bookingSlot: 'VIE-1715' } },
        { sessionId: 'm0', bookedAt: null, reprogramming: false, session: { id: 'm0', date: d('2026-08-13'), title: null, bookingSlot: null } },
      ],
    });
    const res = await call('post', '/st1/semester-end', 'ADMIN', { endDate: '2026-08-14' });
    expect(res.status).toBe(201);
    expect(res.body.data.removedReservations).toBe(1);
    expect(tx.makeupParticipant.delete).toHaveBeenCalledTimes(1);
    expect(tx.classSession.delete).toHaveBeenCalledWith({ where: { id: 'm1' } });
  });

  it('cierre anticipado sin motivo: 400 sin tocar nada', async () => {
    setup({ acquired: 10 });
    const res = await call('post', '/st1/semester-end', 'ADMIN', { endDate: '2026-09-15' });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('motivo');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('cierre anticipado con motivo: guarda las clases dadas por vistas y quita las matrículas', async () => {
    setup({ acquired: 10 });
    const res = await call('post', '/st1/semester-end', 'ADMIN', { endDate: '2026-09-15', note: 'Se retira por viaje' });
    expect(res.status).toBe(201);
    expect(res.body.data.assumedClasses).toBe(6);
    expect(res.body.data.semesterEnd.assumedClasses).toBe(6);
    const data = tx.studentSemesterEnd.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ assumedClasses: 6, note: 'Se retira por viaje' });
    expect(data.summary).toMatchObject({ asumidas: 6, pendientes: { total: 6 } });
    expect(tx.studentEnrollment.deleteMany).toHaveBeenCalled();
    expect(tx.studentGroupHistory.createMany.mock.calls[0][0].data[0].reason).toContain('6 clase(s) dadas por vistas');
  });

  it('después del cierre anticipado el ledger lo da por graduado y sin reposiciones', async () => {
    const existing = {
      id: 'end1', studentId: 'st1', semesterId: 'sem1', endDate: d('2026-09-15'), assumedClasses: 6, note: 'Se retira',
      groups: [{ groupId: 'g1', code: 'G1', enrollmentType: 'PRIMARY', enrolledAt: '2026-08-01', weekdays: null, group: { ...G1, createdAt: '2026-07-01', professor: 'Profe' } }],
    };
    setup({ acquired: 10, existing });
    student.enrollments = [];
    const res = await call('get', '/st1/makeup-debt', 'ADMIN');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'GRADUADO', consumidas: { total: 10, cierre: 6 }, pendientes: { total: 0 }, reposicion: { pendientes: 0 },
      finSemestre: { fecha: '2026-09-15', asumidas: 6 },
    });
  });

  it('rechaza fechas antes de completar o futuras (400)', async () => {
    expect((await call('post', '/st1/semester-end', 'ADMIN', { endDate: '2026-08-11' })).status).toBe(400);
    expect((await call('post', '/st1/semester-end', 'ADMIN', { endDate: '2026-09-16' })).status).toBe(400);
    expect((await call('post', '/st1/semester-end', 'ADMIN', {})).status).toBe(400);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('no se registra dos veces en el mismo semestre (409)', async () => {
    const existing = { id: 'end1', studentId: 'st1', semesterId: 'sem1', endDate: d('2026-08-14'), groups: [{ groupId: 'g1', code: 'G1' }] };
    setup({ existing });
    const res = await call('post', '/st1/semester-end', 'ADMIN', { endDate: '2026-08-14' });
    expect(res.status).toBe(409);
  });

  it('SUPERADMIN también puede; Coordinador no', async () => {
    expect((await call('post', '/st1/semester-end', 'SUPERADMIN', { endDate: '2026-08-14' })).status).toBe(201);
    expect((await call('post', '/st1/semester-end', 'PHYSICAL_TRAINER', { endDate: '2026-08-14' })).status).toBe(403);
  });
});

describe('DELETE /students/:id/semester-end — deshacer', () => {
  const snapshot = [
    { groupId: 'g1', code: 'G1', enrollmentType: 'PRIMARY', enrolledAt: '2026-08-01T00:00:00.000Z', weekdays: [1] },
    { groupId: 'g9', code: 'G9', enrollmentType: 'SECONDARY', enrolledAt: '2026-08-01T00:00:00.000Z', weekdays: null },
  ];
  const existing = { id: 'end1', studentId: 'st1', semesterId: 'sem1', endDate: d('2026-08-14'), groups: snapshot };

  it('vuelve a matricular en los grupos activos y borra el registro', async () => {
    setup({ existing });
    const res = await call('delete', '/st1/semester-end', 'ADMIN');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ restoredGroups: ['G1'], skippedGroups: ['G9'] });
    expect(tx.studentEnrollment.create).toHaveBeenCalledWith({
      data: { studentId: 'st1', groupId: 'g1', enrollmentType: 'PRIMARY', enrolledAt: new Date('2026-08-01T00:00:00.000Z'), weekdays: [1] },
    });
    expect(tx.studentGroupHistory.createMany.mock.calls[0][0].data[0]).toMatchObject({ toGroupId: 'g1', actionType: 'ADD_GROUP' });
    expect(tx.studentSemesterEnd.delete).toHaveBeenCalledWith({ where: { id: 'end1' } });
  });

  it('404 si no tiene fin de semestre', async () => {
    expect((await call('delete', '/st1/semester-end', 'ADMIN')).status).toBe(404);
  });
});

describe('ledger y listados con fin de semestre', () => {
  const existing = {
    id: 'end1', studentId: 'st1', semesterId: 'sem1', endDate: d('2026-08-14'), confirmedByName: 'ADMIN@stmc.co',
    createdAt: new Date('2026-09-01T00:00:00Z'), note: null, summary: { status: 'GRADUADO' },
    groups: [{
      groupId: 'g1', code: 'G1', enrollmentType: 'PRIMARY', enrolledAt: '2026-08-01T00:00:00.000Z', weekdays: null,
      group: { id: 'g1', code: 'G1', active: true, createdAt: '2026-07-01T00:00:00.000Z', professor: 'Profe', ...NO_DAYS, lunes: true, miercoles: true },
    }],
  };

  it('sin matrículas, el estudiante sigue graduado y su ficha trae la fecha de fin', async () => {
    setup({ existing });
    student.enrollments = [];
    const res = await call('get', '/st1', 'ADMIN');
    expect(res.status).toBe(200);
    expect(res.body.data.studentStatus).toBe('GRADUADO');
    expect(res.body.data.semesterEnd).toMatchObject({ fecha: '2026-08-14', grupos: ['G1'], confirmadoPor: 'ADMIN@stmc.co' });
  });

  it('GET /students/semester-ends lista el histórico del semestre activo', async () => {
    setup({ existing });
    const res = await call('get', '/semester-ends', 'PHYSICAL_TRAINER');
    expect(res.status).toBe(200);
    expect(res.body.data.semester.name).toBe('2026-2');
    expect(res.body.data.rows[0]).toMatchObject({ studentId: 'st1', endDate: '2026-08-14', groups: [{ id: 'g1', code: 'G1' }] });
    expect((await call('get', '/semester-ends', 'RECEPTION')).status).toBe(403);
  });
});
