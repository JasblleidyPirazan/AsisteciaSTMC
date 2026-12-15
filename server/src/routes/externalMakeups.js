// Reposiciones en otros programas del Club (nota 77).
//
// Un estudiante que debe clases puede reponerlas en otra oferta del Club (otro
// programa, otro horario). La coordinación las registra aquí: fecha, hora,
// créditos (por cuántas clases cuenta) y los estudiantes. Se guardan como una
// reposición (ClassSession kind=MAKEUP, sin grupo) ya REALIZADA con todos sus
// estudiantes PRESENTE, así el ledger las cuenta como reposiciones vistas:
// consumen paquete y saldan primero la deuda de reposición, como cualquier otra.
// No tienen profesor ni asistente y NO generan pago (no pasan por costEngine).
const express = require('express');
const prisma = require('../lib/prisma');
const { requireRole } = require('../middleware/auth');
const { bogotaDateStr, dbDateStr } = require('../lib/dates');

const router = express.Router();
router.use(requireRole('ADMIN', 'PHYSICAL_TRAINER'));

const DEFAULT_TITLE = 'Reposición en otro programa';
const MAX_STUDENTS = 60;

function fail(res, status, error) {
  return res.status(status).json({ success: false, error });
}

// Lógica pura de validación (exportada para pruebas). Devuelve { error } o { value }.
function validateExternalMakeup(body, today) {
  const { date, startTime, credits, studentIds, program } = body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || Number.isNaN(new Date(`${date}T00:00:00Z`).getTime())) {
    return { error: 'Fecha requerida (AAAA-MM-DD)' };
  }
  if (date > today) return { error: 'La fecha no puede ser futura: registra la reposición el día que la tomó o después' };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime || '')) return { error: 'Hora requerida (HH:MM)' };
  const units = Number(credits);
  if (!Number.isFinite(units) || units <= 0 || units > 10 || Math.round(units * 2) !== units * 2) {
    return { error: 'Créditos inválidos: entre 0.5 y 10, de media en media' };
  }
  if (!Array.isArray(studentIds) || studentIds.length === 0) return { error: 'Selecciona al menos un estudiante' };
  const ids = [...new Set(studentIds.filter((id) => typeof id === 'string' && id))];
  if (ids.length === 0) return { error: 'Selecciona al menos un estudiante' };
  if (ids.length > MAX_STUDENTS) return { error: `Máximo ${MAX_STUDENTS} estudiantes por registro` };
  const name = typeof program === 'string' ? program.trim().slice(0, 150) : '';
  return { value: { date, startTime, units, ids, program: name } };
}

function serialize(s) {
  return {
    id: s.id,
    date: dbDateStr(s.date),
    startTime: s.startTime,
    credits: parseFloat(s.effectiveUnits),
    program: (s.title || '').startsWith(`${DEFAULT_TITLE}: `) ? s.title.slice(DEFAULT_TITLE.length + 2) : '',
    title: s.title,
    createdAt: s.createdAt,
    reportedBy: s.reportedBy ? { id: s.reportedBy.id, email: s.reportedBy.email } : null,
    students: (s.attendanceRecords || []).map((r) => ({ id: r.student.id, name: r.student.name })),
  };
}

const INCLUDE = {
  reportedBy: { select: { id: true, email: true } },
  attendanceRecords: {
    include: { student: { select: { id: true, name: true } } },
    orderBy: { student: { name: 'asc' } },
  },
};

// Lista (más recientes primero). Filtros opcionales from/to (YYYY-MM-DD).
router.get('/', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const where = { kind: 'MAKEUP', externalProgram: true };
    if (from || to) {
      where.date = {};
      if (/^\d{4}-\d{2}-\d{2}$/.test(from || '')) where.date.gte = new Date(from);
      if (/^\d{4}-\d{2}-\d{2}$/.test(to || '')) where.date.lte = new Date(to);
    }
    const sessions = await prisma.classSession.findMany({
      where,
      include: INCLUDE,
      orderBy: [{ date: 'desc' }, { startTime: 'desc' }],
      take: 500,
    });
    res.json({ success: true, data: sessions.map(serialize) });
  } catch (err) {
    next(err);
  }
});

// Registrar: { date, startTime, credits, studentIds[], program? }
router.post('/', async (req, res, next) => {
  try {
    const { error, value } = validateExternalMakeup(req.body, bogotaDateStr());
    if (error) return fail(res, 400, error);

    const students = await prisma.student.findMany({
      where: { id: { in: value.ids } },
      select: { id: true, name: true, active: true },
    });
    if (students.length !== value.ids.length) return fail(res, 404, 'Algún estudiante no existe');
    const inactive = students.filter((s) => !s.active);
    if (inactive.length) return fail(res, 400, `Estudiante inactivo: ${inactive.map((s) => s.name).join(', ')}`);

    const now = new Date();
    const created = await prisma.$transaction(async (tx) => {
      const session = await tx.classSession.create({
        data: {
          kind: 'MAKEUP',
          groupId: null,
          externalProgram: true,
          title: value.program ? `${DEFAULT_TITLE}: ${value.program}` : DEFAULT_TITLE,
          date: new Date(value.date),
          startTime: value.startTime,
          status: 'REALIZADA',
          effectiveUnits: value.units,
          reportedById: req.user.id,
          firstReportedAt: now,
          makeupParticipants: { create: value.ids.map((studentId) => ({ studentId })) },
        },
      });
      await tx.attendanceRecord.createMany({
        data: value.ids.map((studentId) => ({
          sessionId: session.id,
          studentId,
          status: 'PRESENTE',
          attendanceType: 'REGULAR',
          reportedById: req.user.id,
        })),
      });
      return tx.classSession.findUnique({ where: { id: session.id }, include: INCLUDE });
    });
    res.status(201).json({ success: true, data: serialize(created) });
  } catch (err) {
    next(err);
  }
});

// Eliminar un registro (error de la coordinación): borra la asistencia y los participantes.
router.delete('/:id', async (req, res, next) => {
  try {
    const existing = await prisma.classSession.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.kind !== 'MAKEUP' || !existing.externalProgram) {
      return fail(res, 404, 'Registro no encontrado');
    }
    await prisma.$transaction([
      prisma.attendanceRecord.deleteMany({ where: { sessionId: existing.id } }),
      prisma.sessionEditLog.deleteMany({ where: { sessionId: existing.id } }),
      prisma.makeupParticipant.deleteMany({ where: { sessionId: existing.id } }),
      prisma.classSession.delete({ where: { id: existing.id } }),
    ]);
    res.json({ success: true, data: { id: existing.id } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.validateExternalMakeup = validateExternalMakeup;
