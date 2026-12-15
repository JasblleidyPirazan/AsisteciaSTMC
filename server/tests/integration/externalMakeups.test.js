// mockPrisma MUST be imported before the router (require.cache injection).
import { prismaMock, resetPrisma } from '../helpers/mockPrisma.js';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { JWT_SECRET, tokenFor, buildApp } from '../helpers/testApp.js';

// Reposiciones en otros programas del Club (nota 77): se registran ya realizadas,
// con todos los estudiantes PRESENTE, sin profesor y sin pago.
let app;
let validate;

function authAs(role, id = 'u1') {
  prismaMock.user = {
    findUnique: vi.fn().mockResolvedValue({ id, email: `${role}@stmc.co`, role, active: true }),
  };
  return tokenFor({ id, role });
}

const SAVED = {
  id: 's1', kind: 'MAKEUP', externalProgram: true, date: new Date('2026-12-10T00:00:00Z'),
  startTime: '16:00', effectiveUnits: 2, title: 'Reposición en otro programa: Tenis adultos',
  createdAt: new Date(), reportedBy: { id: 'u1', email: 'x' },
  attendanceRecords: [{ student: { id: 'st1', name: 'Ana' } }, { student: { id: 'st2', name: 'Beto' } }],
};

let tx;
beforeAll(async () => {
  process.env.JWT_SECRET = JWT_SECRET;
  const mod = (await import('../../src/routes/externalMakeups.js')).default;
  validate = mod.validateExternalMakeup;
  app = await buildApp('/api/external-makeups', mod);
});

beforeEach(() => {
  resetPrisma();
  tx = {
    classSession: { create: vi.fn().mockResolvedValue({ id: 's1' }), findUnique: vi.fn().mockResolvedValue(SAVED) },
    attendanceRecord: { createMany: vi.fn() },
  };
  prismaMock.$transaction = vi.fn((arg) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg)));
  prismaMock.student = {
    findMany: vi.fn().mockResolvedValue([{ id: 'st1', name: 'Ana', active: true }, { id: 'st2', name: 'Beto', active: true }]),
  };
  prismaMock.classSession = {
    findMany: vi.fn().mockResolvedValue([SAVED]),
    findUnique: vi.fn().mockResolvedValue(SAVED),
    delete: vi.fn().mockResolvedValue({}),
  };
  prismaMock.attendanceRecord = { deleteMany: vi.fn().mockResolvedValue({}) };
  prismaMock.sessionEditLog = { deleteMany: vi.fn().mockResolvedValue({}) };
  prismaMock.makeupParticipant = { deleteMany: vi.fn().mockResolvedValue({}) };
});

const BODY = { date: '2026-12-10', startTime: '16:00', credits: 2, studentIds: ['st1', 'st2', 'st1'], program: 'Tenis adultos' };

describe('validateExternalMakeup (pura)', () => {
  const today = '2026-12-15';
  it('acepta un registro válido y quita estudiantes repetidos', () => {
    const { value } = validate(BODY, today);
    expect(value).toEqual({ date: '2026-12-10', startTime: '16:00', units: 2, ids: ['st1', 'st2'], program: 'Tenis adultos' });
  });
  it('rechaza fecha futura, hora mal escrita, créditos inválidos y sin estudiantes', () => {
    expect(validate({ ...BODY, date: '2026-12-16' }, today).error).toMatch(/futura/);
    expect(validate({ ...BODY, startTime: '25:00' }, today).error).toMatch(/Hora/);
    expect(validate({ ...BODY, credits: 0 }, today).error).toMatch(/Créditos/);
    expect(validate({ ...BODY, credits: 1.3 }, today).error).toMatch(/Créditos/);
    expect(validate({ ...BODY, studentIds: [] }, today).error).toMatch(/estudiante/);
  });
  it('acepta medio crédito y hoy', () => {
    expect(validate({ ...BODY, date: today, credits: 0.5 }, today).value.units).toBe(0.5);
  });
});

describe('POST /api/external-makeups', () => {
  it('Coordinador registra: reposición REALIZADA, sin profesor, todos PRESENTE, sin costos', async () => {
    const res = await request(app).post('/api/external-makeups')
      .set('Authorization', `Bearer ${authAs('PHYSICAL_TRAINER')}`)
      .send({ ...BODY, date: '2026-01-10' });
    expect(res.status).toBe(201);
    const data = tx.classSession.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      kind: 'MAKEUP', groupId: null, externalProgram: true, status: 'REALIZADA',
      effectiveUnits: 2, startTime: '16:00', title: 'Reposición en otro programa: Tenis adultos',
    });
    expect(data.makeupProfessorId).toBeUndefined();
    expect(data.makeupParticipants.create).toEqual([{ studentId: 'st1' }, { studentId: 'st2' }]);
    const recs = tx.attendanceRecord.createMany.mock.calls[0][0].data;
    expect(recs).toHaveLength(2);
    expect(recs.every((r) => r.status === 'PRESENTE' && r.attendanceType === 'REGULAR' && r.sessionId === 's1')).toBe(true);
    expect(res.body.data).toMatchObject({ credits: 2, program: 'Tenis adultos', startTime: '16:00' });
    expect(res.body.data.students.map((s) => s.name)).toEqual(['Ana', 'Beto']);
  });

  it('400 con datos inválidos (no guarda nada)', async () => {
    const res = await request(app).post('/api/external-makeups')
      .set('Authorization', `Bearer ${authAs('ADMIN')}`)
      .send({ ...BODY, startTime: '' });
    expect(res.status).toBe(400);
    expect(tx.classSession.create).not.toHaveBeenCalled();
  });

  it('400 si un estudiante está inactivo; 404 si no existe', async () => {
    prismaMock.student.findMany.mockResolvedValueOnce([{ id: 'st1', name: 'Ana', active: true }, { id: 'st2', name: 'Beto', active: false }]);
    let res = await request(app).post('/api/external-makeups')
      .set('Authorization', `Bearer ${authAs('ADMIN')}`).send({ ...BODY, date: '2026-01-10' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Beto/);
    prismaMock.student.findMany.mockResolvedValueOnce([{ id: 'st1', name: 'Ana', active: true }]);
    res = await request(app).post('/api/external-makeups')
      .set('Authorization', `Bearer ${authAs('ADMIN')}`).send({ ...BODY, date: '2026-01-10' });
    expect(res.status).toBe(404);
  });

  it.each(['TEACHER', 'ASSISTANT', 'RECEPTION', 'PARENT'])('%s → 403', async (role) => {
    const res = await request(app).post('/api/external-makeups')
      .set('Authorization', `Bearer ${authAs(role)}`).send(BODY);
    expect(res.status).toBe(403);
  });
});

describe('GET y DELETE /api/external-makeups', () => {
  it('lista solo las de otros programas', async () => {
    const res = await request(app).get('/api/external-makeups')
      .set('Authorization', `Bearer ${authAs('PHYSICAL_TRAINER')}`);
    expect(res.status).toBe(200);
    expect(prismaMock.classSession.findMany.mock.calls[0][0].where).toMatchObject({ kind: 'MAKEUP', externalProgram: true });
    expect(res.body.data[0]).toMatchObject({ id: 's1', date: '2026-12-10', credits: 2 });
  });

  it('elimina el registro con su asistencia', async () => {
    const res = await request(app).delete('/api/external-makeups/s1')
      .set('Authorization', `Bearer ${authAs('ADMIN')}`);
    expect(res.status).toBe(200);
    expect(prismaMock.attendanceRecord.deleteMany).toHaveBeenCalledWith({ where: { sessionId: 's1' } });
    expect(prismaMock.classSession.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
  });

  it('no borra una reposición normal (404)', async () => {
    prismaMock.classSession.findUnique.mockResolvedValueOnce({ id: 'm1', kind: 'MAKEUP', externalProgram: false });
    const res = await request(app).delete('/api/external-makeups/m1')
      .set('Authorization', `Bearer ${authAs('ADMIN')}`);
    expect(res.status).toBe(404);
    expect(prismaMock.classSession.delete).not.toHaveBeenCalled();
  });
});
