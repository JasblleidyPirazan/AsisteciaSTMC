const express = require('express');
const prisma = require('../lib/prisma');
const { canReport, professorIdOf } = require('../lib/permissions');
const { requireRole } = require('../middleware/auth');
const { calculateCosts } = require('../services/costEngine');
const { attachStudentStatus } = require('../services/studentStatus');
const { isSessionPeriodLocked } = require('../lib/payrollLock');

const router = express.Router();

const EXTERNAL_MSG = 'Es una reposición en otro programa: se gestiona en "Reposiciones en otros programas".';

const VALID_STATUSES = ['PRESENTE', 'AUSENTE', 'JUSTIFICADA', 'NO_APLICA'];
const LOCKED_MSG = 'La quincena de esta reposición está cerrada. Reábrela en Liquidación para poder editar.';

// Roles que declaran la información del coordinador: lo que ellos asignan o
// reportan ES el dato del coordinador para la triple coincidencia del asistente.
const COORDINATOR_ROLES = ['ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'];

// Campos del estudiante: los mínimos + los que necesita el estado derivado
// (ícono junto al nombre en la página de asistencia de la reposición).
const PARTICIPANT_STUDENT_SELECT = {
  id: true, name: true, active: true, isTrial: true, birthDate: true,
  classesAcquired: true, previousClasses: true, classesStartDate: true, suspendedFrom: true, suspendedUntil: true,
};

function makeupInclude() {
  return {
    makeupProfessor: { select: { id: true, name: true } },
    substituteProfessor: { select: { id: true, name: true } },
    assistant: { select: { id: true, name: true } },
    makeupParticipants: {
      include: { student: { select: PARTICIPANT_STUDENT_SELECT } },
      orderBy: { student: { name: 'asc' } },
    },
    attendanceRecords: {
      include: { student: { select: { id: true, name: true } } },
      orderBy: { student: { name: 'asc' } },
    },
  };
}

// Reemplaza cada participant.student por {id, name, studentStatus,
// missingBirthDate}: solo el estado, nunca montos (lo ven profesores).
async function decorateParticipants(session) {
  const students = (session.makeupParticipants || []).map((p) => p.student).filter(Boolean);
  if (!students.length) return session;
  const decorated = await attachStudentStatus(students);
  const byId = Object.fromEntries(decorated.map((s) => [s.id, s]));
  return {
    ...session,
    makeupParticipants: session.makeupParticipants.map((p) => ({
      ...p,
      student: p.student ? {
        id: p.student.id,
        name: p.student.name,
        isTrial: p.student.isTrial,
        studentStatus: byId[p.student.id]?.studentStatus || null,
        missingBirthDate: !!byId[p.student.id]?.missingBirthDate,
      } : p.student,
    })),
  };
}

// List makeup classes (optionally filter by date / status).
// El ASISTENTE también las lista: necesita verlas para marcar su acompañamiento,
// igual que ve todos los grupos del día (no se filtran por profesor).
router.get('/', requireRole('ADMIN', 'PHYSICAL_TRAINER', 'TEACHER', 'ASSISTANT'), async (req, res, next) => {
  try {
    const { date, status, from, to } = req.query;
    // Las reposiciones en otros programas (nota 77) no tienen profesor ni se
    // reportan: viven en /api/external-makeups y no salen en estos listados.
    const where = { kind: 'MAKEUP', externalProgram: false };
    if (date) where.date = new Date(date);
    if (status) where.status = status;
    if (from || to) {
      where.date = {};
      if (from) where.date.gte = new Date(from);
      if (to) where.date.lte = new Date(to);
    }

    // Teachers only see makeups assigned to them
    if (req.user.role === 'TEACHER') {
      const professor = await prisma.professor.findUnique({ where: { userId: req.user.id } });
      where.OR = [
        { makeupProfessorId: professor?.id || '__none__' },
        { substituteProfessorId: professor?.id || '__none__' },
      ];
    }

    const sessions = await prisma.classSession.findMany({
      where,
      include: makeupInclude(),
      orderBy: { date: 'desc' },
    });

    // El asistente solo necesita ubicar la reposición y cuántos estudiantes tiene:
    // no se le envía la ficha de cada estudiante.
    if (req.user.role === 'ASSISTANT') {
      return res.json({
        success: true,
        data: sessions.map((s) => ({
          ...s,
          makeupParticipants: (s.makeupParticipants || []).map((p) => ({ id: p.id, studentId: p.studentId })),
          attendanceRecords: undefined,
        })),
      });
    }

    res.json({ success: true, data: sessions });
  } catch (err) {
    next(err);
  }
});

// El detalle (con la ficha de cada estudiante) es para quien reporta la clase;
// el asistente marca su acompañamiento desde el listado.
router.get('/:id', requireRole('ADMIN', 'PHYSICAL_TRAINER', 'TEACHER'), async (req, res, next) => {
  try {
    const session = await prisma.classSession.findUnique({
      where: { id: req.params.id },
      include: makeupInclude(),
    });
    if (!session || session.kind !== 'MAKEUP') {
      return res.status(404).json({ success: false, error: 'Reposición no encontrada' });
    }
    if (session.externalProgram) return res.status(409).json({ success: false, error: EXTERNAL_MSG });
    res.json({ success: true, data: await decorateParticipants(session) });
  } catch (err) {
    next(err);
  }
});

// Create a makeup class — ADMIN / PHYSICAL_TRAINER
router.post('/', requireRole('ADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const { date, title, professorId, assistantId, countsAsUnits, studentIds } = req.body;

    if (!date) return res.status(400).json({ success: false, error: 'Fecha requerida' });
    if (!professorId) return res.status(400).json({ success: false, error: 'Profesor requerido' });

    const units = parseFloat(countsAsUnits);
    if (!units || units <= 0 || units > 10) {
      return res.status(400).json({ success: false, error: 'Debe definir por cuántas asistencias cuenta la clase (mayor a 0)' });
    }
    if (!Array.isArray(studentIds) || studentIds.length === 0) {
      return res.status(400).json({ success: false, error: 'Debe asignar al menos un estudiante' });
    }

    const professor = await prisma.professor.findUnique({ where: { id: professorId } });
    if (!professor) return res.status(404).json({ success: false, error: 'Profesor no encontrado' });

    // Auto-validación: al asignar el asistente, el coordinador/admin YA declaró
    // su parte de la triple coincidencia. Se estampa desde la creación para que
    // el pago se habilite solo cuando el profesor reporte ese mismo asistente y
    // el asistente confirme (si el profesor lo cambia, el finalize la limpia).
    const coordinatorStamp = (assistantId && COORDINATOR_ROLES.includes(req.user.role))
      ? { coordinatorValidatedById: req.user.id, coordinatorValidatedAt: new Date() }
      : {};

    const session = await prisma.classSession.create({
      data: {
        kind: 'MAKEUP',
        groupId: null,
        title: title?.slice(0, 200) || 'Reposición grupal',
        date: new Date(date),
        status: 'PROGRAMADA',
        effectiveUnits: units,
        makeupProfessorId: professorId,
        assistantId: assistantId || null,
        ...coordinatorStamp,
        reportedById: req.user.id,
        makeupParticipants: {
          create: [...new Set(studentIds)].map((studentId) => ({ studentId })),
        },
      },
      include: makeupInclude(),
    });
    res.status(201).json({ success: true, data: session });
  } catch (err) {
    next(err);
  }
});

// Edit makeup meta (only while still scheduled) — ADMIN / PHYSICAL_TRAINER
router.put('/:id', requireRole('ADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const { date, title, professorId, assistantId, countsAsUnits, studentIds } = req.body;

    const existing = await prisma.classSession.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.kind !== 'MAKEUP') {
      return res.status(404).json({ success: false, error: 'Reposición no encontrada' });
    }
    if (existing.externalProgram) return res.status(409).json({ success: false, error: EXTERNAL_MSG });
    if (await isSessionPeriodLocked(existing.date)) {
      return res.status(409).json({ success: false, error: LOCKED_MSG });
    }

    const data = {};
    if (date !== undefined) data.date = new Date(date);
    if (title !== undefined) data.title = title?.slice(0, 200) || 'Reposición grupal';
    if (professorId !== undefined) data.makeupProfessorId = professorId;
    if (assistantId !== undefined) {
      data.assistantId = assistantId || null;
      // Cambiar el asistente es una nueva declaración del coordinador: se vuelve
      // a estampar su validación (o se limpia si lo dejó sin asistente).
      if ((assistantId || null) !== (existing.assistantId || null)) {
        data.coordinatorValidatedById = assistantId ? req.user.id : null;
        data.coordinatorValidatedAt = assistantId ? new Date() : null;
      }
    }
    if (countsAsUnits !== undefined) {
      const units = parseFloat(countsAsUnits);
      if (!units || units <= 0 || units > 10) {
        return res.status(400).json({ success: false, error: 'Valor de asistencias inválido' });
      }
      data.effectiveUnits = units;
    }

    if (Array.isArray(studentIds)) {
      if (studentIds.length === 0) {
        return res.status(400).json({ success: false, error: 'Debe asignar al menos un estudiante' });
      }
      // Solo se quitan/agregan los que cambian: los que siguen conservan su
      // marca bookedAt (reserva del acudiente desde el agendamiento público).
      const wanted = [...new Set(studentIds)];
      const current = await prisma.makeupParticipant.findMany({
        where: { sessionId: req.params.id }, select: { studentId: true },
      });
      const currentIds = new Set(current.map((p) => p.studentId));
      await prisma.makeupParticipant.deleteMany({
        where: { sessionId: req.params.id, studentId: { notIn: wanted } },
      });
      const toAdd = wanted.filter((studentId) => !currentIds.has(studentId));
      if (toAdd.length) {
        await prisma.makeupParticipant.createMany({
          data: toAdd.map((studentId) => ({ sessionId: req.params.id, studentId })),
        });
      }
    }

    const session = await prisma.classSession.update({
      where: { id: req.params.id },
      data,
      include: makeupInclude(),
    });

    // If it was already reported, recalculate costs (participants/units may have changed)
    if (['REALIZADA', 'CANCELADA_MITAD'].includes(session.status)) {
      await calculateCosts(req.params.id);
    }

    res.json({ success: true, data: session });
  } catch (err) {
    next(err);
  }
});

// Delete a makeup — ADMIN / PHYSICAL_TRAINER
router.delete('/:id', requireRole('ADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const existing = await prisma.classSession.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.kind !== 'MAKEUP') {
      return res.status(404).json({ success: false, error: 'Reposición no encontrada' });
    }
    if (existing.externalProgram) return res.status(409).json({ success: false, error: EXTERNAL_MSG });
    if (await isSessionPeriodLocked(existing.date)) {
      return res.status(409).json({ success: false, error: LOCKED_MSG });
    }
    await prisma.costRecord.deleteMany({ where: { sessionId: req.params.id } });
    await prisma.attendanceRecord.deleteMany({ where: { sessionId: req.params.id } });
    await prisma.sessionEditLog.deleteMany({ where: { sessionId: req.params.id } });
    await prisma.makeupParticipant.deleteMany({ where: { sessionId: req.params.id } });
    await prisma.classSession.delete({ where: { id: req.params.id } });
    res.json({ success: true, data: { message: 'Reposición eliminada' } });
  } catch (err) {
    next(err);
  }
});

// Report attendance for a makeup class (normal flow for prof/PF/admin)
router.post('/:id/finalize', async (req, res, next) => {
  try {
    const { attendanceRecords, substituteProfessorId, assistantId } = req.body;

    if (attendanceRecords !== undefined && !Array.isArray(attendanceRecords)) {
      return res.status(400).json({ success: false, error: 'attendanceRecords debe ser una lista' });
    }
    for (const record of attendanceRecords || []) {
      if (!record.studentId || !VALID_STATUSES.includes(record.status)) {
        return res.status(400).json({ success: false, error: 'Registro de asistencia inválido' });
      }
    }

    const session = await prisma.classSession.findUnique({ where: { id: req.params.id } });
    if (!session || session.kind !== 'MAKEUP') {
      return res.status(404).json({ success: false, error: 'Reposición no encontrada' });
    }
    if (session.externalProgram) return res.status(409).json({ success: false, error: EXTERNAL_MSG });
    if (!canReport(req.user, session, await professorIdOf(req.user))) {
      return res.status(403).json({ success: false, error: 'No tienes permiso para reportar esta reposición' });
    }
    if (await isSessionPeriodLocked(session.date)) {
      return res.status(409).json({ success: false, error: LOCKED_MSG });
    }

    // Re-finalizing is an edit: snapshot the previous state into an edit log
    const isEdit = ['REALIZADA', 'CANCELADA_MITAD'].includes(session.status);
    let previousState = null;
    if (isEdit) {
      const prevRecords = await prisma.attendanceRecord.findMany({
        where: { sessionId: req.params.id },
        include: { student: { select: { name: true } } },
      });
      previousState = {
        status: session.status,
        effectiveUnits: parseFloat(session.effectiveUnits),
        records: prevRecords.map((r) => ({
          studentId: r.studentId,
          name: r.student?.name,
          status: r.status,
          attendanceType: r.attendanceType,
          justification: r.justification,
        })),
      };
    }

    // Makeup participants are all regular attendees of this class (no group bracket
    // exception). effectiveUnits is the "counts-as" value defined at creation.
    const newRecords = (attendanceRecords || []).map((record) => ({
      sessionId: req.params.id,
      studentId: record.studentId,
      status: record.status,
      attendanceType: 'REGULAR',
      justification: record.justification?.slice(0, 500) || null,
      reportedById: req.user.id,
    }));
    await prisma.attendanceRecord.deleteMany({ where: { sessionId: req.params.id } });
    if (newRecords.length > 0) {
      await prisma.attendanceRecord.createMany({ data: newRecords });
    }

    const sessionData = { status: 'REALIZADA', reportedById: req.user.id };
    if (substituteProfessorId !== undefined) sessionData.substituteProfessorId = substituteProfessorId || null;
    if (assistantId !== undefined) sessionData.assistantId = assistantId || null;
    // Only the first report stamps firstReportedAt (late-report pay suspension)
    if (!session.firstReportedAt) sessionData.firstReportedAt = new Date();
    // Auto-validación: si quien reporta la reposición es el coordinador/admin,
    // su reporte ES la información del coordinador sobre el asistente — lo que
    // coincide se valida solo, sin clic extra en la cola. Si reporta el
    // profesor y CAMBIA el asistente, la validación previa deja de aplicar.
    if (COORDINATOR_ROLES.includes(req.user.role)) {
      sessionData.coordinatorValidatedById = req.user.id;
      sessionData.coordinatorValidatedAt = new Date();
    } else if (assistantId !== undefined && (assistantId || null) !== (session.assistantId || null)) {
      sessionData.coordinatorValidatedById = null;
      sessionData.coordinatorValidatedAt = null;
    }

    await prisma.classSession.update({ where: { id: req.params.id }, data: sessionData });

    if (isEdit) {
      await prisma.sessionEditLog.create({
        data: {
          sessionId: req.params.id,
          editedById: req.user.id,
          previousState,
          newState: {
            status: 'REALIZADA',
            effectiveUnits: parseFloat(session.effectiveUnits),
            records: newRecords.map(({ studentId, status, justification }) => ({
              studentId, status, attendanceType: 'REGULAR', justification,
            })),
          },
        },
      });
    }

    const costs = await calculateCosts(req.params.id);
    const updated = await prisma.classSession.findUnique({
      where: { id: req.params.id },
      include: makeupInclude(),
    });
    res.json({ success: true, data: { session: updated, costs } });
  } catch (err) {
    next(err);
  }
});

// Cancel a makeup
const CANCEL_CATEGORIES = ['LLUVIA', 'SIN_ESTUDIANTES', 'OTRA'];
const CANCEL_AUTO_TEXT = {
  LLUVIA: 'Cancelada por lluvia',
  SIN_ESTUDIANTES: 'No llegaron estudiantes',
};

router.post('/:id/cancel', async (req, res, next) => {
  try {
    const { cancellationCategory, cancellationReason } = req.body;
    if (!CANCEL_CATEGORIES.includes(cancellationCategory)) {
      return res.status(400).json({ success: false, error: 'Categoría de cancelación requerida (LLUVIA, SIN_ESTUDIANTES u OTRA)' });
    }
    if (cancellationCategory === 'OTRA' && (!cancellationReason || !cancellationReason.trim())) {
      return res.status(400).json({ success: false, error: 'Describe el motivo de la cancelación' });
    }
    const session = await prisma.classSession.findUnique({ where: { id: req.params.id } });
    if (!session || session.kind !== 'MAKEUP') {
      return res.status(404).json({ success: false, error: 'Reposición no encontrada' });
    }
    if (session.externalProgram) return res.status(409).json({ success: false, error: EXTERNAL_MSG });
    if (!canReport(req.user, session, await professorIdOf(req.user))) {
      return res.status(403).json({ success: false, error: 'No tienes permiso para cancelar esta reposición' });
    }
    if (await isSessionPeriodLocked(session.date)) {
      return res.status(409).json({ success: false, error: LOCKED_MSG });
    }

    const reasonText = (cancellationReason && cancellationReason.trim())
      ? cancellationReason.trim().slice(0, 500)
      : CANCEL_AUTO_TEXT[cancellationCategory];
    const updated = await prisma.classSession.update({
      where: { id: req.params.id },
      data: {
        status: 'CANCELADA',
        cancellationCategory,
        cancellationReason: reasonText,
        reportedById: req.user.id,
      },
    });
    await prisma.costRecord.deleteMany({ where: { sessionId: req.params.id } });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
