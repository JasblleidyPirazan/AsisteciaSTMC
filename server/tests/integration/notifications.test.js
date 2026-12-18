// mockPrisma MUST be imported before the router (require.cache injection).
import { prismaMock, resetPrisma } from '../helpers/mockPrisma.js';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { JWT_SECRET, tokenFor, buildApp } from '../helpers/testApp.js';

let app;
const KEY = 'k'.repeat(32);

function authAs(role) {
  prismaMock.user = {
    findUnique: vi.fn().mockResolvedValue({ id: 'u1', email: `${role}@stmc.co`, role, active: true }),
  };
  return `Bearer ${tokenFor({ id: 'u1', role })}`;
}

beforeAll(async () => {
  process.env.JWT_SECRET = JWT_SECRET;
  app = await buildApp('/api/notifications', (await import('../../src/routes/notifications.js')).default, { withAuth: false });
});

beforeEach(() => {
  resetPrisma();
  prismaMock.semester = { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) };
  prismaMock.systemConfig = {
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockImplementation(({ where }) => Promise.resolve(where.key === 'auto_emails_enabled' ? { value: 'true' } : null)),
  };
  process.env.NOTIFY_API_KEY = KEY;
});
afterEach(() => { delete process.env.NOTIFY_API_KEY; });

describe('vista previa', () => {
  it('exige login de ADMIN o Coordinador', async () => {
    expect((await request(app).get('/api/notifications/weekly-progress')).status).toBe(401);
    expect((await request(app).get('/api/notifications/weekly-progress').set('Authorization', authAs('TEACHER'))).status).toBe(403);
    expect((await request(app).get('/api/notifications/weekly-progress').set('Authorization', authAs('RECEPTION'))).status).toBe(403);
    const ok = await request(app).get('/api/notifications/weekly-progress').set('Authorization', authAs('PHYSICAL_TRAINER'));
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ recipients: [], skipped: [], feedEnabled: true });
  });
});

describe('feed para el script de envío', () => {
  it('sin NOTIFY_API_KEY configurada está apagado (503)', async () => {
    delete process.env.NOTIFY_API_KEY;
    expect((await request(app).get('/api/notifications/weekly-progress/feed').set('X-Api-Key', KEY)).status).toBe(503);
  });
  it('rechaza una clave ausente o equivocada', async () => {
    expect((await request(app).get('/api/notifications/weekly-progress/feed')).status).toBe(401);
    expect((await request(app).get('/api/notifications/weekly-progress/feed').set('X-Api-Key', 'otra')).status).toBe(401);
    expect(prismaMock.semester.findFirst).not.toHaveBeenCalled();
  });
  it('con la clave correcta devuelve los correos', async () => {
    const res = await request(app).get('/api/notifications/weekly-progress/feed').set('X-Api-Key', KEY);
    expect(res.status).toBe(200);
    expect(res.body.data.recipients).toEqual([]);
  });
});

describe('interruptor de correos automáticos', () => {
  const off = (value) => {
    prismaMock.systemConfig.findUnique = vi.fn().mockResolvedValue(value === undefined ? null : { value });
  };
  it('apagado (o sin configurar) los dos feeds entregan una lista vacía', async () => {
    for (const v of [undefined, 'false']) {
      off(v);
      for (const path of ['weekly-progress/feed', 'graduation/feed']) {
        const res = await request(app).get(`/api/notifications/${path}`).set('X-Api-Key', KEY);
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ recipients: [], skipped: [], paused: true });
      }
    }
    expect(prismaMock.semester.findFirst).not.toHaveBeenCalled();
  });
  it('apagado sigue exigiendo la clave', async () => {
    off('false');
    expect((await request(app).get('/api/notifications/weekly-progress/feed').set('X-Api-Key', 'otra')).status).toBe(401);
  });
  it('la vista previa sigue funcionando e informa el estado', async () => {
    off('false');
    const res = await request(app).get('/api/notifications/weekly-progress').set('Authorization', authAs('ADMIN'));
    expect(res.status).toBe(200);
    expect(res.body.data.autoEmailsEnabled).toBe(false);
  });
});

// ─── Correo de fin de semestre a los graduados (nota 74) ───
describe('correo de graduados', () => {
  const d = (s) => new Date(`${s}T00:00:00.000Z`);
  const NO_DAYS = { lunes: false, martes: false, miercoles: false, jueves: false, viernes: false, sabado: false, domingo: false };
  const G1 = { id: 'g1', code: 'G1', active: true, createdAt: d('2026-07-01'), ...NO_DAYS, lunes: true, miercoles: true, professor: { name: 'Profe' } };
  const SEM = { id: 'sem1', name: '2026-2', startDate: d('2026-08-01'), endDate: d('2026-11-30'), active: true, exclusions: [] };
  const sess = (date) => ({ id: `s${date}`, groupId: 'g1', date: d(date), kind: 'REGULAR', status: 'REALIZADA', effectiveUnits: 1, title: null, cancellationCategory: null, consolidationStatus: 'MATCHED' });
  const S = ['2026-08-03', '2026-08-05'].map(sess);
  const mk = (id, name, over = {}) => ({
    id, name, document: id, active: true, isTrial: false, birthDate: d('2012-01-01'), classesAcquired: 2, previousClasses: 0,
    classesStartDate: d('2026-08-03'), suspendedFrom: null, suspendedUntil: null, parentUserId: null,
    email: `${id}@x.co`, guardianName: `Acudiente ${id}`, parentUser: null,
    enrollments: [{ groupId: 'g1', enrolledAt: d('2026-08-01'), weekdays: [], enrollmentType: 'PRIMARY', group: G1 }],
    semesterEnds: [], ...over,
  });
  // Bea y Caro graduadas (2/2); Caro ya tiene fecha de fin; Dani le faltan clases; Eva graduada sin correo
  const STUDENTS = [
    mk('bea', 'Bea'),
    mk('caro', 'Caro', { semesterEnds: [{ endDate: d('2026-08-06'), groups: [], confirmedByName: 'a' }] }),
    mk('dani', 'Dani', { classesAcquired: 10 }),
    mk('eva', 'Eva', { email: null }),
  ];

  function mockData(whatsapp = '3001234567') {
    prismaMock.semester = { findFirst: vi.fn().mockResolvedValue(SEM), findMany: vi.fn().mockResolvedValue([{ id: 'sem1', startDate: SEM.startDate }]) };
    prismaMock.student = {
      findMany: vi.fn().mockImplementation(({ where } = {}) => Promise.resolve(where?.id?.in ? STUDENTS.filter((s) => where.id.in.includes(s.id)) : STUDENTS)),
    };
    const recs = STUDENTS.flatMap((st) => S.map((s) => ({ studentId: st.id, status: 'PRESENTE', attendanceType: 'REGULAR', justification: null, session: { ...s, group: { code: 'G1' } } })));
    prismaMock.attendanceRecord = {
      findMany: vi.fn().mockImplementation(({ where }) => Promise.resolve(recs.filter((r) => where.studentId.in.includes(r.studentId)))),
    };
    prismaMock.classSession = { findMany: vi.fn().mockResolvedValue(S) };
    prismaMock.makeupParticipant = { findMany: vi.fn().mockResolvedValue([]) };
    prismaMock.studentPayment = { groupBy: vi.fn().mockResolvedValue([]) };
    prismaMock.systemConfig = {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockImplementation(({ where }) => Promise.resolve(
        where.key === 'school_whatsapp' ? { value: whatsapp } : where.key === 'auto_emails_enabled' ? { value: 'true' } : null)),
    };
  }

  it('la vista previa exige ADMIN o Coordinador', async () => {
    expect((await request(app).get('/api/notifications/graduation')).status).toBe(401);
    expect((await request(app).get('/api/notifications/graduation').set('Authorization', authAs('TEACHER'))).status).toBe(403);
  });

  it('solo los graduados sin fecha de fin y con correo; los sin correo van aparte', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-10T15:00:00.000Z'));
    mockData();
    const res = await request(app).get('/api/notifications/graduation').set('Authorization', authAs('ADMIN'));
    vi.useRealTimers();
    expect(res.status).toBe(200);
    const { recipients, skipped, whatsappConfigured, semester } = res.body.data;
    expect(semester).toEqual({ id: 'sem1', name: '2026-2' });
    expect(whatsappConfigured).toBe(true);
    expect(recipients.map((r) => r.name)).toEqual(['Bea']);
    expect(recipients[0]).toMatchObject({ studentId: 'bea', semesterId: 'sem1', to: 'bea@x.co', graduadoEl: '2026-08-05' });
    expect(recipients[0].html).toContain('wa.me/573001234567');
    expect(recipients[0].html).toContain('valor de 2026');
    expect(skipped).toEqual([{ studentId: 'eva', name: 'Eva', reason: 'Sin correo registrado' }]);
  });

  it('el feed exige la clave y avisa si falta el WhatsApp de la Escuela', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-10T15:00:00.000Z'));
    mockData('');
    expect((await request(app).get('/api/notifications/graduation/feed').set('X-Api-Key', 'otra')).status).toBe(401);
    const res = await request(app).get('/api/notifications/graduation/feed').set('X-Api-Key', KEY);
    vi.useRealTimers();
    expect(res.status).toBe(200);
    expect(res.body.data.whatsappConfigured).toBe(false);
    expect(res.body.data.recipients[0].html).not.toContain('wa.me');
  });
});
