// mockPrisma MUST be imported before the router (require.cache injection).
import { prismaMock, resetPrisma } from '../helpers/mockPrisma.js';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { JWT_SECRET, tokenFor, buildApp } from '../helpers/testApp.js';

let app;

function authAs(role, id = 'u1') {
  prismaMock.user = {
    findUnique: vi.fn().mockResolvedValue({ id, email: `${role}@stmc.co`, role, active: true }),
  };
  return tokenFor({ id, role });
}

const FAMILY = [
  { id: 's1', name: 'Ana Uno', document: '111', email: '', phone: '300', guardianName: 'Mamá', birthDate: null, enrollments: [] },
  { id: 's2', name: 'Beto Uno', document: '222', email: '', phone: '300', guardianName: 'Mamá', birthDate: null, enrollments: [] },
];

beforeAll(async () => {
  process.env.JWT_SECRET = JWT_SECRET;
  const router = (await import('../../src/routes/validation.js')).default;
  // Público: el router aplica authMiddleware inline solo en /status.
  app = await buildApp('/api/validation', router, { withAuth: false });
});

beforeEach(() => {
  resetPrisma();
  prismaMock.student = {
    findFirst: vi.fn().mockResolvedValue(FAMILY[0]),          // el estudiante del documento
    findMany: vi.fn().mockResolvedValue(FAMILY),               // él + hermanos
    update: vi.fn().mockImplementation(({ where }) => Promise.resolve({ id: where.id })),
  };
});

describe('validación pública cerrada', () => {
  it('POST /lookup → 410 sin devolver datos personales', async () => {
    const res = await request(app).post('/api/validation/lookup').send({ document: '123' });
    expect(res.status).toBe(410);
    expect(res.body.closed).toBe(true);
    expect(res.body.data).toBeUndefined();
    expect(prismaMock.student.findFirst).not.toHaveBeenCalled();
  });

  it('POST /submit → 410 y no modifica estudiantes', async () => {
    const res = await request(app).post('/api/validation/submit')
      .send({ document: '123', policiesAccepted: true, students: [{ id: 's1', email: 'x@y.com' }] });
    expect(res.status).toBe(410);
    expect(prismaMock.student.update).not.toHaveBeenCalled();
  });
});

describe('GET /api/validation/status', () => {
  it('TEACHER → 403', async () => {
    prismaMock.student.findMany.mockResolvedValue([]);
    const res = await request(app).get('/api/validation/status')
      .set('Authorization', `Bearer ${authAs('TEACHER')}`);
    expect(res.status).toBe(403);
  });

  it('RECEPTION → 200 con conteos', async () => {
    prismaMock.student.findMany.mockResolvedValue([
      { id: 's1', name: 'Ana', document: '111', validatedAt: new Date(), policiesAcceptedAt: new Date(), enrollments: [] },
      { id: 's2', name: 'Beto', document: '222', validatedAt: null, policiesAcceptedAt: null, enrollments: [] },
    ]);
    const res = await request(app).get('/api/validation/status')
      .set('Authorization', `Bearer ${authAs('RECEPTION')}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ total: 2, validated: 1, pending: 1 });
  });
});
