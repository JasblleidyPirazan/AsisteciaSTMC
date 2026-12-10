const express = require('express');
const XLSX = require('xlsx');
const prisma = require('../lib/prisma');
const { requireRole } = require('../middleware/auth');
const { bogotaToday } = require('../lib/dates');
const { notSuspended } = require('../lib/filters');
const { importFromBuffer } = require('../services/enrollmentImport');
const { attachStudentStatus, attachStudentStatusOne, stripTuition, TUITION_ROLES } = require('../services/studentStatus');
const { loadLedgers, ledgerBrief, enrollmentSnapshot } = require('../services/studentLedger');
const { validateSemesterEnd, suggestEndDate, summarySnapshot, assumedClassesFor } = require('../services/semesterEnd');
const { dbDateStr, bogotaDateStr } = require('../lib/dates');
const { consumedUnits, roundUnits } = require('../services/attendanceStats');
const { normalizeWeekdays } = require('../lib/weekdays');

const router = express.Router();

// Importar matrícula desde un Excel subido por el admin. El archivo llega en
// base64 (JSON) para reutilizar el parser de body existente. dryRun=true solo
// previsualiza. Solo ADMIN (procesa archivos de confianza, subidos por el admin).
router.post('/import', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const { fileBase64, dryRun } = req.body || {};
    if (!fileBase64 || typeof fileBase64 !== 'string') {
      return res.status(400).json({ success: false, error: 'Archivo requerido (fileBase64)' });
    }
    const buffer = Buffer.from(fileBase64, 'base64');
    if (buffer.length === 0) {
      return res.status(400).json({ success: false, error: 'El archivo está vacío o no es válido' });
    }
    const summary = await importFromBuffer(buffer, { dryRun: !!dryRun, user: req.user });
    res.json({ success: true, data: summary });
  } catch (err) {
    // Errores de formato del Excel se devuelven como 400 legible
    if (/hoja|encabezados|Consolidado/i.test(err.message)) {
      return res.status(400).json({ success: false, error: err.message });
    }
    next(err);
  }
});

// Exportar TODOS los estudiantes del sistema a Excel (para comparar contra la
// matrícula/importación y ubicar diferencias). Incluye activos e inactivos.
router.get('/export', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER', 'RECEPTION'), async (req, res, next) => {
  try {
    const students = await prisma.student.findMany({
      include: {
        enrollments: {
          include: { group: { select: { code: true, ballLevel: true, subLevel: true } } },
          orderBy: { enrollmentType: 'asc' },
        },
        payments: { select: { amount: true } },
      },
      orderBy: { name: 'asc' },
    });

    // El personal sin acceso económico (Coordinador) exporta sin columnas de dinero.
    const withMoney = ['ADMIN', 'SUPERADMIN', 'RECEPTION'].includes(req.user.role);
    const decorated = await attachStudentStatus(students);
    const rows = decorated.map((s) => {
      const primary = s.enrollments.find((e) => e.enrollmentType === 'PRIMARY') || s.enrollments[0];
      const others = s.enrollments.filter((e) => e !== primary).map((e) => e.group?.code).filter(Boolean);
      // Nivel y subnivel según los grupos en los que está hoy (principal primero, sin repetir)
      const ordered = primary ? [primary, ...s.enrollments.filter((e) => e !== primary)] : [];
      const uniq = (vals) => [...new Set(vals.filter(Boolean))].join(', ');
      const levels = uniq(ordered.map((e) => e.group?.ballLevel));
      const subLevels = uniq(ordered.map((e) => e.group?.subLevel));
      return {
        Nombre: s.name,
        Documento: s.document || '',
        Estado: STATUS_LABEL[s.studentStatus] || s.studentStatus,
        Activo: s.active ? 'Sí' : 'No',
        'Grupo principal': primary?.group?.code || '',
        'Otros grupos': others.join(', '),
        Nivel: levels,
        Subnivel: subLevels,
        // Fin de semestre confirmado (nota 73): ya no tiene grupos; se dejan los que tenía
        'Fin de semestre': s.semesterEnd?.fecha || '',
        'Grupos al cierre': s.semesterEnd ? s.semesterEnd.grupos.join(', ') : '',
        Email: s.email || '',
        WhatsApp: s.phone || '',
        Acudiente: s.guardianName || '',
        'Fecha nacimiento': s.birthDate
          ? new Date(s.birthDate).toISOString().slice(0, 10)
          : (s.missingBirthDate ? '⚠️ FALTA' : ''),
        Categoría: s.tuition.category === 'ADULTO' ? 'Adulto' : s.tuition.category === 'PEQUENO' ? 'Pequeño' : '⚠️ Sin categorizar',
        'Inicio de clases': s.classesStartDate ? new Date(s.classesStartDate).toISOString().slice(0, 10) : '',
        'Clase de prueba': s.isTrial ? 'Sí' : 'No',
        'Clases adquiridas': s.classesAcquired || 0,
        'Clases semestre anterior': s.previousClasses || 0,
        'Total clases': (s.classesAcquired || 0) + (s.previousClasses || 0),
        ...(withMoney ? {
          'Valor esperado': s.tuition.expectedTotal ?? '',
          'Pagos registrados': s.payments.length,
          'Total pagado': s.tuition.totalPaid,
          'Saldo pendiente': s.tuition.balance ?? '',
        } : {}),
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Nombre: 'Sin estudiantes' }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Estudiantes');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="estudiantes.xlsx"');
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

// El estado del estudiante se deriva en services/studentStatus.js a partir de
// pagos registrados + asistencia + tarifas de matrícula (ver attachStudentStatus).
// Etiquetas legibles para el export.
const STATUS_LABEL = {
  MATRICULADO: 'Matriculado',
  INSCRITO: 'Inscrito',
  PREINSCRITO: 'Preinscrito',
  GRADUADO: 'Graduado',
  PRUEBA: 'Prueba',
  SUSPENDIDO: 'Suspendido',
  INACTIVO: 'Inactivo',
};

router.get('/', async (req, res, next) => {
  try {
    const { active, groupId, excludeSuspended } = req.query;
    const where = {};
    if (active !== 'false') where.active = true;
    // Roster pickers (drop-ins, reposiciones, festivales) hide suspended
    // students; the admin list keeps showing them with their badge.
    if (excludeSuspended === 'true') Object.assign(where, notSuspended());

    // Parent can only see their own children
    if (req.user.role === 'PARENT') {
      where.parentUserId = req.user.id;
    }

    const include = {
      enrollments: {
        include: {
          // Con los días del grupo: el diálogo "Grupos" los necesita para las casillas por día
          group: { select: { id: true, code: true, name: true, ballLevel: true, subLevel: true, lunes: true, martes: true, miercoles: true, jueves: true, viernes: true, sabado: true, domingo: true, professor: { select: { name: true } } } },
        },
      },
    };

    let students;
    if (groupId) {
      const enrollments = await prisma.studentEnrollment.findMany({
        where: { groupId, student: where },
        include: { student: { include: include } },
        orderBy: { student: { name: 'asc' } },
      });
      students = enrollments.map((e) => e.student);
    } else {
      students = await prisma.student.findMany({
        where,
        include,
        orderBy: { name: 'asc' },
      });
    }

    // El estado viaja a todos los roles; los montos (tuition) solo a quienes
    // gestionan pagos. PARENT solo recibe a sus propios hijos (filtro arriba),
    // así que sí puede ver el saldo de su hijo.
    const decorated = await attachStudentStatus(students);
    res.json({ success: true, data: stripTuition(decorated, req.user.role, ['PARENT']) });
  } catch (err) {
    next(err);
  }
});

// Resumen de asistencia por estudiante para la lista. Sale del ledger (D6):
// rate = presentes / (presentes + faltas); las justificadas y N/A no penalizan, y
// las faltas anteriores a su inicio de clases (o durante una suspensión) no cuentan.
router.get('/attendance-summary', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER', 'RECEPTION'), async (req, res, next) => {
  try {
    const { ledgers } = await loadLedgers();
    const map = {};
    for (const l of ledgers) {
      const { presentes, faltas, tasa } = l.asistencia;
      if (presentes + faltas > 0) map[l.studentId] = { present: presentes, absent: faltas, rate: tasa };
    }
    res.json({ success: true, data: map });
  } catch (err) {
    next(err);
  }
});

// ─── Fin de semestre (nota 73) ────────────────────────────────────────────
// Registro histórico de los estudiantes que completaron su paquete y se retiraron.
// `?semesterId=` (por defecto el activo).
router.get('/semester-ends', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const semester = req.query.semesterId
      ? await prisma.semester.findUnique({ where: { id: String(req.query.semesterId) } })
      : await prisma.semester.findFirst({ where: { active: true } });
    if (!semester) return res.json({ success: true, data: { semester: null, rows: [] } });
    const ends = await prisma.studentSemesterEnd.findMany({
      where: { semesterId: semester.id },
      include: { student: { select: { id: true, name: true, document: true, active: true } } },
      orderBy: { endDate: 'desc' },
    });
    res.json({
      success: true,
      data: {
        semester: { id: semester.id, name: semester.name, startDate: semester.startDate, endDate: semester.endDate },
        rows: ends.map(formatSemesterEnd),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    if (req.user.role === 'PARENT') {
      const student = await prisma.student.findFirst({
        where: { id: req.params.id, parentUserId: req.user.id },
        include: { enrollments: { include: { group: true } } },
      });
      if (!student) return res.status(403).json({ success: false, error: 'Acceso no autorizado' });
      return res.json({ success: true, data: await attachStudentStatusOne(student) });
    }

    const student = await prisma.student.findUnique({
      where: { id: req.params.id },
      include: {
        enrollments: { include: { group: { include: { professor: true } } } },
        groupHistory: {
          include: {
            fromGroup: { select: { id: true, code: true } },
            toGroup: { select: { id: true, code: true } },
          },
          orderBy: { changedAt: 'desc' },
        },
      },
    });
    if (!student) return res.status(404).json({ success: false, error: 'Estudiante no encontrado' });
    const [decorated] = stripTuition([await attachStudentStatusOne(student)], req.user.role);
    res.json({ success: true, data: decorated });
  } catch (err) {
    next(err);
  }
});

// Clase de prueba: el PROFESOR (o coordinador/admin) crea un prospecto con
// solo el nombre desde el menú de reposición del flujo de asistencia, para
// poder marcarle asistencia. Queda marcado isTrial y sin grupos; luego el
// admin lo convierte en estudiante normal (editándolo) o lo elimina.
// Nombre normalizado para comparar: minúsculas, sin tildes, espacios colapsados.
function normName(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

router.post('/trial', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER', 'TEACHER'), async (req, res, next) => {
  try {
    const name = (req.body?.name || '').trim();
    if (!name) return res.status(400).json({ success: false, error: 'Nombre requerido' });
    if (name.length > 200) return res.status(400).json({ success: false, error: 'Nombre demasiado largo' });

    // Anti-duplicados: si ya existe un estudiante de prueba ACTIVO con el mismo
    // nombre (normalizado), se reutiliza en lugar de crear otro registro.
    // (Cada "🧪 Clase de prueba" del flujo creaba un Student nuevo aunque el
    // prospecto viniera por segunda vez.)
    const trials = await prisma.student.findMany({ where: { isTrial: true, active: true } });
    const existing = trials.find((t) => normName(t.name) === normName(name));
    if (existing) {
      const decorated = await attachStudentStatusOne(existing);
      return res.json({ success: true, data: { ...decorated, reusedExisting: true } });
    }

    const student = await prisma.student.create({
      data: { name, isTrial: true, classesStartDate: bogotaToday() },
    });
    res.status(201).json({ success: true, data: await attachStudentStatusOne(student) });
  } catch (err) {
    next(err);
  }
});

// Días que el estudiante toma en un grupo (StudentEnrollment.weekdays): se
// valida contra el horario del grupo. Sin días → null (todos los del grupo).
// Devuelve { value } o { error, status }; solo consulta el grupo si llegan días.
async function resolveWeekdays(groupId, input) {
  if (input === undefined || input === null) return { value: null };
  const group = await prisma.group.findUnique({ where: { id: groupId } });
  if (!group) return { error: 'Grupo no encontrado', status: 404 };
  const r = normalizeWeekdays(input, group);
  return r.error ? { error: r.error, status: 400 } : r;
}

router.post('/', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER', 'RECEPTION'), async (req, res, next) => {
  try {
    const { name, email, parentUserId, primaryGroupId, secondaryGroupId, classesAcquired,
      document, phone, guardianName, birthDate, classesStartDate,
      primaryWeekdays, secondaryWeekdays } = req.body;
    if (!name) return res.status(400).json({ success: false, error: 'Nombre requerido' });
    // La fecha de nacimiento determina la tarifa (adulto/pequeño); sin ella el
    // estado de pago no se puede derivar. Obligatoria en la creación normal
    // (las clases de prueba se crean por /trial y no la requieren).
    if (!birthDate) {
      return res.status(400).json({ success: false, error: 'Fecha de nacimiento requerida (define la tarifa adulto/pequeño)' });
    }

    // Días que toma en cada grupo (null = todos los días del grupo)
    const primaryDays = primaryGroupId ? await resolveWeekdays(primaryGroupId, primaryWeekdays) : { value: null };
    if (primaryDays.error) return res.status(primaryDays.status).json({ success: false, error: primaryDays.error });
    const secondaryDays = secondaryGroupId ? await resolveWeekdays(secondaryGroupId, secondaryWeekdays) : { value: null };
    if (secondaryDays.error) return res.status(secondaryDays.status).json({ success: false, error: secondaryDays.error });

    const student = await prisma.student.create({
      data: {
        name,
        email: email || null,
        document: document || null,
        phone: phone || null,
        guardianName: guardianName || null,
        birthDate: new Date(birthDate),
        // Fecha de inicio de clases: si no llega, el día del registro (Bogotá).
        classesStartDate: classesStartDate ? new Date(classesStartDate) : bogotaToday(),
        parentUserId: parentUserId || null,
        // Parsear primero: "" y valores no numéricos → 0 (antes daban NaN, que
        // Prisma rechazaba con un 500 genérico al dejar el campo en blanco).
        classesAcquired: (() => { const n = parseInt(classesAcquired, 10); return Number.isFinite(n) ? Math.max(0, n) : 0; })(),
        enrollments: {
          create: [
            ...(primaryGroupId ? [{ groupId: primaryGroupId, enrollmentType: 'PRIMARY', weekdays: primaryDays.value || [] }] : []),
            ...(secondaryGroupId ? [{ groupId: secondaryGroupId, enrollmentType: 'SECONDARY', weekdays: secondaryDays.value || [] }] : []),
          ],
        },
      },
      include: { enrollments: { include: { group: true } } },
    });

    // Record initial group assignment in history
    if (primaryGroupId) {
      await prisma.studentGroupHistory.create({
        data: {
          studentId: student.id,
          fromGroupId: null,
          toGroupId: primaryGroupId,
          actionType: 'ADD_GROUP',
          reason: 'Inscripción inicial',
          changedById: req.user.id,
        },
      });
    }

    res.status(201).json({ success: true, data: await attachStudentStatusOne(student) });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER', 'RECEPTION'), async (req, res, next) => {
  try {
    const { name, email, parentUserId, active, deactivationReason, classesAcquired,
      document, phone, guardianName, birthDate, classesStartDate, isTrial } = req.body;
    // Recepción solo crea/edita datos: nunca activa/desactiva.
    const canDeactivate = req.user.role !== 'RECEPTION';
    const data = {};
    if (name !== undefined) data.name = name;
    if (email !== undefined) data.email = email;
    if (document !== undefined) data.document = document || null;
    if (phone !== undefined) data.phone = phone || null;
    if (guardianName !== undefined) data.guardianName = guardianName || null;
    if (birthDate !== undefined) data.birthDate = birthDate ? new Date(birthDate) : null;
    if (classesStartDate !== undefined) data.classesStartDate = classesStartDate ? new Date(classesStartDate) : null;
    // Conversión de clase de prueba → estudiante regular (o viceversa).
    if (isTrial !== undefined) data.isTrial = !!isTrial;
    if (parentUserId !== undefined) data.parentUserId = parentUserId;
    if (classesAcquired !== undefined) data.classesAcquired = Math.max(0, parseInt(classesAcquired) || 0);
    if (active !== undefined && canDeactivate) {
      data.active = active;
      if (!active) {
        data.deactivatedAt = new Date();
        data.deactivationReason = deactivationReason || null;
      }
    }

    const student = await prisma.student.update({
      where: { id: req.params.id },
      data,
      include: { enrollments: { include: { group: true } } },
    });
    res.json({ success: true, data: await attachStudentStatusOne(student) });
  } catch (err) {
    next(err);
  }
});

// NOTA: el antiguo PATCH /:id/payment-status (checkbox manual Inscrito ↔
// Matriculado) fue eliminado — el estado ahora se DERIVA de los pagos
// registrados vs el valor de las clases adquiridas (services/studentStatus.js).

// ---------- Registro de pagos del estudiante ----------
// Historial de pagos, independiente del estado Inscrito/Matriculado (no lo
// toca). Visible y editable solo para Recepción, Admin y Superadmin.
const PAYMENT_METHODS = ['TRANSFERENCIA', 'EFECTIVO', 'WOMPI', 'BOLD'];

router.get('/:id/payments', requireRole('ADMIN', 'SUPERADMIN', 'RECEPTION'), async (req, res, next) => {
  try {
    const payments = await prisma.studentPayment.findMany({
      where: { studentId: req.params.id },
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
    });
    const total = payments.reduce((s, p) => s + parseFloat(p.amount), 0);
    res.json({ success: true, data: { payments, total, count: payments.length } });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/payments', requireRole('ADMIN', 'SUPERADMIN', 'RECEPTION'), async (req, res, next) => {
  try {
    const { paymentDate, method, amount, note } = req.body;
    if (!paymentDate) return res.status(400).json({ success: false, error: 'Fecha de pago requerida' });
    if (!PAYMENT_METHODS.includes(method)) {
      return res.status(400).json({ success: false, error: 'Medio de pago inválido' });
    }
    const value = parseFloat(amount);
    if (!Number.isFinite(value) || value <= 0) {
      return res.status(400).json({ success: false, error: 'Valor de pago inválido' });
    }
    const student = await prisma.student.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!student) return res.status(404).json({ success: false, error: 'Estudiante no encontrado' });

    // "Persona que recibió el pago" = usuario logueado que lo registra.
    const payment = await prisma.studentPayment.create({
      data: {
        studentId: req.params.id,
        paymentDate: new Date(paymentDate),
        method,
        amount: value,
        note: note?.trim() || null,
        receivedById: req.user.id,
        receivedByName: req.user.email,
      },
    });
    res.status(201).json({ success: true, data: payment });
  } catch (err) {
    next(err);
  }
});

// Eliminar un pago (corrección de errores). Solo Admin/Superadmin: es un
// registro económico, Recepción crea y consulta pero no borra.
router.delete('/:id/payments/:paymentId', requireRole('ADMIN', 'SUPERADMIN'), async (req, res, next) => {
  try {
    await prisma.studentPayment.deleteMany({
      where: { id: req.params.paymentId, studentId: req.params.id },
    });
    res.json({ success: true, data: null });
  } catch (err) {
    next(err);
  }
});

// Temporary suspension (>2 weeks, shorter than the semester). While active the
// student disappears from group rosters and attendance lists; when the range
// ends they reappear automatically (filtering is done per-query, no cron).
router.post('/:id/suspend', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const { from, until, reason } = req.body;
    if (!from || !until || !reason || !reason.trim()) {
      return res.status(400).json({ success: false, error: 'Fecha de inicio, fecha de fin y razón son obligatorias' });
    }
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    const untilDate = new Date(`${until}T00:00:00.000Z`);
    if (isNaN(fromDate) || isNaN(untilDate) || untilDate <= fromDate) {
      return res.status(400).json({ success: false, error: 'Rango de fechas inválido' });
    }
    const days = (untilDate - fromDate) / 86400000;
    if (days < 15) {
      return res.status(400).json({ success: false, error: 'La suspensión debe ser mayor a dos semanas (mínimo 15 días); para ausencias cortas usa justificaciones' });
    }
    const semester = await prisma.semester.findFirst({ where: { active: true } });
    if (semester && untilDate > new Date(semester.endDate)) {
      return res.status(400).json({ success: false, error: 'La suspensión no puede exceder el fin del semestre; para retiros definitivos desactiva al estudiante' });
    }

    const student = await prisma.student.update({
      where: { id: req.params.id },
      data: { suspendedFrom: fromDate, suspendedUntil: untilDate, suspensionReason: reason.trim().slice(0, 500) },
      include: { enrollments: { include: { group: { select: { id: true, code: true, name: true } } } } },
    });
    res.json({ success: true, data: await attachStudentStatusOne(student) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/unsuspend', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const student = await prisma.student.update({
      where: { id: req.params.id },
      data: { suspendedFrom: null, suspendedUntil: null, suspensionReason: null },
      include: { enrollments: { include: { group: { select: { id: true, code: true, name: true } } } } },
    });
    res.json({ success: true, data: await attachStudentStatusOne(student) });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const { reason } = req.body || {};
    if (!reason || !reason.trim()) {
      return res.status(400).json({ success: false, error: 'Se requiere un motivo para desactivar el estudiante' });
    }

    await prisma.student.update({
      where: { id: req.params.id },
      data: {
        active: false,
        deactivationReason: reason.trim(),
        deactivatedAt: new Date(),
      },
    });
    res.json({ success: true, data: { message: 'Estudiante desactivado' } });
  } catch (err) {
    next(err);
  }
});

// Borrado PERMANENTE (irreversible) — solo ADMIN/SUPERADMIN. Elimina el
// estudiante y todos sus registros dependientes. Para limpiar datos de prueba.
router.delete('/:id/permanent', requireRole('ADMIN', 'SUPERADMIN'), async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ success: false, error: 'Confirmación requerida para el borrado permanente' });
    }
    const id = req.params.id;
    const student = await prisma.student.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!student) return res.status(404).json({ success: false, error: 'Estudiante no encontrado' });

    // Hijos → estudiante, en una transacción (orden que respeta las FK).
    await prisma.$transaction([
      prisma.classReportAttendance.deleteMany({ where: { studentId: id } }),
      prisma.attendanceRecord.deleteMany({ where: { studentId: id } }),
      prisma.studentPayment.deleteMany({ where: { studentId: id } }),
      prisma.makeupParticipant.deleteMany({ where: { studentId: id } }),
      prisma.makeupEnrollment.deleteMany({ where: { studentId: id } }),
      prisma.studentGroupHistory.deleteMany({ where: { studentId: id } }),
      prisma.studentEnrollment.deleteMany({ where: { studentId: id } }),
      prisma.student.delete({ where: { id } }),
    ]);
    res.json({ success: true, data: { message: `Estudiante ${student.name} eliminado permanentemente` } });
  } catch (err) {
    next(err);
  }
});

// Transfer student from one group to another (replaces primary enrollment, records history)
router.post('/:id/transfer', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const { fromGroupId, toGroupId, reason, weekdays } = req.body;
    if (!toGroupId) return res.status(400).json({ success: false, error: 'toGroupId requerido' });

    const studentId = req.params.id;
    // Valida los días contra el grupo destino ANTES de mover nada
    const days = await resolveWeekdays(toGroupId, weekdays);
    if (days.error) return res.status(days.status).json({ success: false, error: days.error });

    // If fromGroupId provided, remove that enrollment; otherwise find and remove primary
    if (fromGroupId) {
      await prisma.studentEnrollment.deleteMany({
        where: { studentId, groupId: fromGroupId },
      });
    } else {
      // Remove primary enrollment
      await prisma.studentEnrollment.deleteMany({
        where: { studentId, enrollmentType: 'PRIMARY' },
      });
    }

    // Create new primary enrollment
    await prisma.studentEnrollment.upsert({
      where: { studentId_groupId: { studentId, groupId: toGroupId } },
      update: { enrollmentType: 'PRIMARY', weekdays: days.value || [] },
      create: { studentId, groupId: toGroupId, enrollmentType: 'PRIMARY', weekdays: days.value || [] },
    });

    // Record history
    await prisma.studentGroupHistory.create({
      data: {
        studentId,
        fromGroupId: fromGroupId || null,
        toGroupId,
        actionType: 'TRANSFER',
        reason: reason || null,
        changedById: req.user.id,
      },
    });

    const student = await prisma.student.findUnique({
      where: { id: studentId },
      include: {
        // Con los días del grupo: el diálogo "Grupos" los necesita para las casillas
        enrollments: { include: { group: { select: { id: true, code: true, name: true, lunes: true, martes: true, miercoles: true, jueves: true, viernes: true, sabado: true, domingo: true } } } },
        groupHistory: {
          include: {
            fromGroup: { select: { id: true, code: true } },
            toGroup: { select: { id: true, code: true } },
          },
          orderBy: { changedAt: 'desc' },
          take: 10,
        },
      },
    });
    res.json({ success: true, data: student });
  } catch (err) {
    next(err);
  }
});

// Add student to an additional group (multigrupo)
router.post('/:id/enrollments', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const { groupId, enrollmentType, weekdays } = req.body;
    const studentId = req.params.id;
    if (!groupId) return res.status(400).json({ success: false, error: 'groupId requerido' });
    const days = await resolveWeekdays(groupId, weekdays);
    if (days.error) return res.status(days.status).json({ success: false, error: days.error });

    const enrollment = await prisma.studentEnrollment.upsert({
      where: { studentId_groupId: { studentId, groupId } },
      // Al re-agregar sin días, vuelve a "todos los días del grupo"
      update: { enrollmentType: enrollmentType || 'SECONDARY', weekdays: days.value || [] },
      create: { studentId, groupId, enrollmentType: enrollmentType || 'SECONDARY', weekdays: days.value || [] },
    });

    // Record history
    await prisma.studentGroupHistory.create({
      data: {
        studentId,
        fromGroupId: null,
        toGroupId: groupId,
        actionType: 'ADD_GROUP',
        reason: null,
        changedById: req.user.id,
      },
    });

    res.json({ success: true, data: enrollment });
  } catch (err) {
    next(err);
  }
});

// Cambia SOLO los días que el estudiante toma en un grupo en el que ya está
// (diálogo "Grupos" de la ficha). `weekdays: null` = todos los días del grupo.
router.patch('/:id/enrollments/:groupId', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const { id: studentId, groupId } = req.params;
    if (!('weekdays' in (req.body || {}))) {
      return res.status(400).json({ success: false, error: 'weekdays requerido (null = todos los días del grupo)' });
    }
    const days = await resolveWeekdays(groupId, req.body.weekdays);
    if (days.error) return res.status(days.status).json({ success: false, error: days.error });

    const existing = await prisma.studentEnrollment.findUnique({
      where: { studentId_groupId: { studentId, groupId } },
    });
    if (!existing) return res.status(404).json({ success: false, error: 'El estudiante no está en ese grupo' });

    const enrollment = await prisma.studentEnrollment.update({
      where: { studentId_groupId: { studentId, groupId } },
      data: { weekdays: days.value || [] },
    });
    res.json({ success: true, data: enrollment });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/enrollments/:groupId', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const { studentId: sid, groupId } = { studentId: req.params.id, groupId: req.params.groupId };

    await prisma.studentEnrollment.delete({
      where: { studentId_groupId: { studentId: sid, groupId } },
    });

    // Record history
    await prisma.studentGroupHistory.create({
      data: {
        studentId: sid,
        fromGroupId: groupId,
        toGroupId: null,
        actionType: 'REMOVE_GROUP',
        reason: null,
        changedById: req.user.id,
      },
    });

    res.json({ success: true, data: { message: 'Matrícula eliminada' } });
  } catch (err) {
    next(err);
  }
});

// ─── Fin de semestre del estudiante (nota 73) ─────────────────────────────
// El estudiante completó su paquete (🎓 GRADUADO) y el admin confirma que se
// retira: se pide la FECHA DE FIN DE SEMESTRE, se le quitan las matrículas (sale
// de los grupos y de las listas de asistencia) y queda `StudentSemesterEnd` como
// registro histórico. El ledger sigue contando lo que pasó hasta esa fecha con la
// foto de sus grupos (`enrollmentsForLedger`), así que sus cifras no cambian.

function formatSemesterEnd(e) {
  if (!e) return null;
  return {
    id: e.id,
    studentId: e.studentId,
    student: e.student || undefined,
    semesterId: e.semesterId,
    endDate: dbDateStr(e.endDate),
    groups: (Array.isArray(e.groups) ? e.groups : []).map((g) => ({
      id: g.groupId, code: g.code, enrollmentType: g.enrollmentType, weekdays: g.weekdays ?? null,
    })),
    summary: e.summary || null,
    note: e.note || null,
    assumedClasses: Number(e.assumedClasses) || 0,
    confirmedByName: e.confirmedByName || null,
    createdAt: e.createdAt,
  };
}

// Todo lo que necesitan la vista previa y la confirmación, en una pasada.
async function loadSemesterEndContext(studentId) {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { enrollments: { include: { group: { include: { professor: { select: { name: true } } } } } } },
  });
  if (!student) return { student: null };
  const loaded = await loadLedgers({ studentIds: [studentId] });
  const ledger = loaded.ledgers[0] || null;
  const today = loaded.today || bogotaDateStr();
  if (!loaded.semester) return { student, loaded, ledger: null, today };

  const dateFilter = { gte: new Date(`${loaded.window.from}T00:00:00.000Z`) };
  if (loaded.window.to) dateFilter.lt = new Date(`${loaded.window.to}T00:00:00.000Z`);
  const [existing, lastRecord, reservations] = await Promise.all([
    prisma.studentSemesterEnd.findUnique({
      where: { studentId_semesterId: { studentId, semesterId: loaded.semester.id } },
    }),
    prisma.attendanceRecord.findFirst({
      where: { studentId, session: { date: dateFilter } },
      orderBy: { session: { date: 'desc' } },
      select: { session: { select: { date: true } } },
    }),
    // Reposiciones / reprogramaciones aún no reportadas en las que está
    prisma.makeupParticipant.findMany({
      where: { studentId, session: { kind: 'MAKEUP', status: 'PROGRAMADA' } },
      select: {
        sessionId: true, bookedAt: true, reprogramming: true,
        session: { select: { id: true, date: true, title: true, bookingSlot: true } },
      },
    }),
  ]);
  return {
    student, loaded, ledger, today, existing,
    lastClassDate: lastRecord ? dbDateStr(lastRecord.session.date) : null,
    reservations: reservations.map((r) => ({
      sessionId: r.sessionId,
      date: dbDateStr(r.session.date),
      title: r.session.title || null,
      bookingSlot: r.session.bookingSlot || null,
      reprogramming: !!r.reprogramming,
      bookedByParent: !!r.bookedAt,
    })).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

const groupsOf = (student) => (student.enrollments || [])
  .map((e) => ({ id: e.groupId, code: e.group?.code || null, enrollmentType: e.enrollmentType }))
  .sort((a, b) => (a.enrollmentType === 'PRIMARY' ? -1 : 1) - (b.enrollmentType === 'PRIMARY' ? -1 : 1));

// Vista previa: ¿se puede?, fecha sugerida, grupos que se le quitan y reservas.
router.get('/:id/semester-end', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const ctx = await loadSemesterEndContext(req.params.id);
    if (!ctx.student) return res.status(404).json({ success: false, error: 'Estudiante no encontrado' });
    const { student, loaded, ledger, today, existing = null, lastClassDate = null, reservations = [] } = ctx;
    const suggestedDate = ledger ? suggestEndDate({ ledger, lastClassDate, today }) : null;
    const problem = validateSemesterEnd({
      ledger, existing, endDate: suggestedDate, lastClassDate, window: loaded?.window, today, requireNote: false,
    });
    res.json({
      success: true,
      data: {
        semester: loaded?.semester || null,
        today,
        eligible: !problem,
        reason: problem?.error || null,
        suggestedDate,
        minDate: [ledger?.graduadoEl, lastClassDate].filter(Boolean).sort().pop() || loaded?.window?.from || null,
        graduadoEl: ledger?.graduadoEl || null,
        // Cierre anticipado (nota 76): clases que se darían por vistas (0 = graduado)
        assumedClasses: assumedClassesFor(ledger),
        lastClassDate,
        groups: groupsOf(student),
        // Las que quedarían después de la fecha sugerida (se quitan al confirmar)
        reservations,
        existing: formatSemesterEnd(existing),
        ledger: ledgerBrief(ledger),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Confirmar: { endDate: 'YYYY-MM-DD', note? }
router.post('/:id/semester-end', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const ctx = await loadSemesterEndContext(req.params.id);
    if (!ctx.student) return res.status(404).json({ success: false, error: 'Estudiante no encontrado' });
    const { student, loaded, ledger, today, existing = null, lastClassDate = null, reservations = [] } = ctx;
    const endDate = typeof req.body?.endDate === 'string' ? req.body.endDate.trim() : '';
    const note = typeof req.body?.note === 'string' && req.body.note.trim() ? req.body.note.trim() : null;
    const problem = validateSemesterEnd({ ledger, existing, endDate, lastClassDate, window: loaded?.window, today, note });
    if (problem) return res.status(problem.status).json({ success: false, error: problem.error });

    // Las reservas posteriores a la fecha de fin ya no se van a ver: se liberan
    const dropped = reservations.filter((r) => r.date > endDate);
    const groups = groupsOf(student);
    const assumed = assumedClassesFor(ledger);
    const reason = `${assumed > 0 ? `Cierre de semestre anticipado: ${assumed} clase(s) dadas por vistas` : 'Fin de semestre'} (${endDate})${note ? ` · ${note}` : ''}`;

    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.studentSemesterEnd.create({
        data: {
          studentId: student.id,
          semesterId: loaded.semester.id,
          endDate: new Date(`${endDate}T00:00:00.000Z`),
          groups: enrollmentSnapshot(student.enrollments),
          summary: summarySnapshot(ledger, { semester: loaded.semester }),
          note,
          assumedClasses: assumedClassesFor(ledger),
          confirmedById: req.user.id,
          confirmedByName: req.user.name || req.user.email || null,
        },
      });
      await tx.studentEnrollment.deleteMany({ where: { studentId: student.id } });
      if (groups.length > 0) {
        await tx.studentGroupHistory.createMany({
          data: groups.map((g) => ({
            studentId: student.id, fromGroupId: g.id, toGroupId: null,
            actionType: 'REMOVE_GROUP', reason, changedById: req.user.id,
          })),
        });
      }
      for (const r of dropped) {
        await tx.makeupParticipant.delete({ where: { sessionId_studentId: { sessionId: r.sessionId, studentId: student.id } } });
        // Un turno de agendamiento que quedó vacío deja de existir (como al cancelar una reserva)
        const left = await tx.makeupParticipant.count({ where: { sessionId: r.sessionId } });
        if (left === 0 && r.bookingSlot) await tx.classSession.delete({ where: { id: r.sessionId } });
      }
      return row;
    });

    res.status(201).json({
      success: true,
      data: {
        semesterEnd: formatSemesterEnd(created),
        removedGroups: groups.map((g) => g.code).filter(Boolean),
        removedReservations: dropped.length,
        assumedClasses: assumed,
      },
    });
  } catch (err) {
    if (err?.code === 'P2002') {
      return res.status(409).json({ success: false, error: 'Ya tiene registrado el fin de semestre.' });
    }
    next(err);
  }
});

// Deshacer (error del admin): vuelve a matricularlo en los grupos de la foto que
// sigan activos y borra el registro. Las reservas liberadas no se recuperan.
router.delete('/:id/semester-end', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const semester = await prisma.semester.findFirst({ where: { active: true } });
    if (!semester) return res.status(409).json({ success: false, error: 'No hay un semestre activo.' });
    const existing = await prisma.studentSemesterEnd.findUnique({
      where: { studentId_semesterId: { studentId: req.params.id, semesterId: semester.id } },
    });
    if (!existing) return res.status(404).json({ success: false, error: 'El estudiante no tiene fin de semestre registrado.' });

    const snapshot = Array.isArray(existing.groups) ? existing.groups : [];
    const ids = snapshot.map((g) => g.groupId).filter(Boolean);
    const [activeGroups, current] = await Promise.all([
      ids.length ? prisma.group.findMany({ where: { id: { in: ids }, active: true }, select: { id: true } }) : [],
      prisma.studentEnrollment.findMany({ where: { studentId: req.params.id }, select: { groupId: true } }),
    ]);
    const activeIds = new Set(activeGroups.map((g) => g.id));
    const currentIds = new Set(current.map((e) => e.groupId));
    const restore = snapshot.filter((g) => activeIds.has(g.groupId) && !currentIds.has(g.groupId));
    const skipped = snapshot.filter((g) => !activeIds.has(g.groupId)).map((g) => g.code).filter(Boolean);

    await prisma.$transaction(async (tx) => {
      for (const g of restore) {
        await tx.studentEnrollment.create({
          data: {
            studentId: req.params.id,
            groupId: g.groupId,
            enrollmentType: g.enrollmentType || 'PRIMARY',
            enrolledAt: g.enrolledAt ? new Date(g.enrolledAt) : undefined,
            weekdays: Array.isArray(g.weekdays) ? g.weekdays : [],
          },
        });
      }
      if (restore.length > 0) {
        await tx.studentGroupHistory.createMany({
          data: restore.map((g) => ({
            studentId: req.params.id, fromGroupId: null, toGroupId: g.groupId,
            actionType: 'ADD_GROUP', reason: 'Se deshizo el fin de semestre', changedById: req.user.id,
          })),
        });
      }
      await tx.studentSemesterEnd.delete({ where: { id: existing.id } });
    });

    res.json({
      success: true,
      data: { restoredGroups: restore.map((g) => g.code).filter(Boolean), skippedGroups: skipped },
    });
  } catch (err) {
    next(err);
  }
});

// Ledger completo del estudiante (clases pagadas, consumidas, por reponer, por
// recuperar por calendario, déficit, proyección…): lo que lee la ficha para armar
// su resumen de paquete. null si no hay semestre activo. Se agregan los nombres
// con que la ficha actual ya consume la respuesta (pending, calendar, remaining,
// items, progress…); salen del mismo ledger, no son otro cálculo.
function withFichaFields(l) {
  const calendarItems = l.calendario.items.map((i) => ({ type: 'HOLIDAY', date: i.date, groupCode: i.groupCode, reason: i.reason }));
  return {
    ...l,
    pending: l.reposicion.pendientes,
    calendar: l.calendario.recuperables,
    remaining: l.pendientes.total,
    madeUp: l.reposicion.repuestas,
    rain: l.reposicion.lluvia,
    justified: l.reposicion.justificadas,
    holidays: l.calendario.festivos,
    items: [...l.reposicion.items, ...calendarItems].sort((a, b) => a.date.localeCompare(b.date)),
    madeUpItems: l.reposicion.repuestasItems,
    progress: {
      total: l.paquete.total,
      seen: Math.round((l.consumidas.presentes + l.consumidas.reposicionesVistas) * 10) / 10,
      consumed: l.consumidas.total,
      remaining: l.pendientes.total,
      pct: l.paquete.total > 0 ? Math.min(100, Math.round((l.consumidas.total / l.paquete.total) * 100)) : null,
      completedOn: l.graduadoEl,
      projectedEnd: l.proyeccion.fin,
      endsBeyondSemester: l.proyeccion.excedeSemestre,
    },
  };
}

router.get('/:id/makeup-debt', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER', 'RECEPTION'), async (req, res, next) => {
  try {
    const { ledgers } = await loadLedgers({ studentIds: [req.params.id] });
    if (!ledgers[0]) return res.json({ success: true, data: null });
    const data = withFichaFields(ledgers[0]);
    // Coordinador: sin montos de matrícula
    res.json({ success: true, data: TUITION_ROLES.includes(req.user.role) ? data : (({ tuition, ...rest }) => rest)(data) });
  } catch (err) {
    next(err);
  }
});

// Ficha del estudiante: datos + historial de asistencia (combina sesiones del
// grupo —para incluir cancelaciones— con los registros del estudiante). Las cifras
// del resumen salen del ledger.
router.get('/:id/report', requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER', 'RECEPTION'), async (req, res, next) => {
  try {
    const student = await prisma.student.findUnique({
      where: { id: req.params.id },
      include: {
        enrollments: {
          include: { group: { select: { id: true, code: true, ballLevel: true, subLevel: true, professor: { select: { name: true } } } } },
        },
      },
    });
    if (!student) return res.status(404).json({ success: false, error: 'Estudiante no encontrado' });

    // Cifras y ventana del semestre (D4) del ledger: lo dictado después del cierre y
    // antes del siguiente semestre sigue apareciendo y descontando
    const loaded = await loadLedgers({ studentIds: [student.id] });
    const ledger = loaded.ledgers[0] || null;
    const dateRange = loaded.window
      ? { gte: new Date(`${loaded.window.from}T00:00:00.000Z`), ...(loaded.window.to ? { lt: new Date(`${loaded.window.to}T00:00:00.000Z`) } : {}) }
      : undefined;
    const groupIds = student.enrollments.map((e) => e.group.id);

    const groupSessions = groupIds.length ? await prisma.classSession.findMany({
      where: { groupId: { in: groupIds }, status: { not: 'PROGRAMADA' }, ...(dateRange ? { date: dateRange } : {}) },
      select: { id: true, date: true, status: true, cancellationCategory: true, kind: true, title: true, group: { select: { code: true, professor: { select: { name: true } } } } },
    }) : [];

    const records = await prisma.attendanceRecord.findMany({
      where: { studentId: student.id, ...(dateRange ? { session: { date: dateRange } } : {}) },
      include: { session: { select: { id: true, date: true, kind: true, effectiveUnits: true, status: true, cancellationCategory: true, title: true, group: { select: { code: true, professor: { select: { name: true } } } } } } },
    });
    const recBySession = Object.fromEntries(records.map((r) => [r.sessionId, r]));

    // Línea de tiempo con el EFECTO de cada clase en el balance (consume / da derecho
    // a reposición / se reprograma / no cuenta) y el acumulado de clases vistas.
    const day = (d) => new Date(d).toISOString().slice(0, 10);
    const suspendedOn = (d) => student.suspendedFrom && student.suspendedUntil
      && day(student.suspendedFrom) <= day(d) && day(d) <= day(student.suspendedUntil);
    const effectOf = (sess, rec) => {
      if (sess.status === 'CANCELADA') {
        if (suspendedOn(sess.date)) return { effect: 'NO_CUENTA', units: 0 };
        if (sess.cancellationCategory === 'SIN_ESTUDIANTES') return { effect: 'CONSUME', units: 1 };
        return { effect: 'DERECHO', units: 0 }; // lluvia u otra causa de la Escuela
      }
      if (!rec) return { effect: null, units: 0 };
      if (rec.status === 'JUSTIFICADA') {
        const gives = sess.kind === 'REGULAR' && rec.attendanceType === 'REGULAR' && !suspendedOn(sess.date);
        return { effect: gives ? 'DERECHO' : 'NO_CUENTA', units: 0 };
      }
      if (rec.status === 'NO_APLICA') return { effect: 'NO_CUENTA', units: 0 };
      const units = suspendedOn(sess.date) && rec.status === 'AUSENTE'
        ? 0 : consumedUnits(rec, sess, student.classesStartDate);
      return { effect: units > 0 ? 'CONSUME' : 'NO_CUENTA', units };
    };

    const seen = new Set();
    const timeline = [];
    const push = (sess, rec) => {
      if (!sess || seen.has(sess.id)) return;
      seen.add(sess.id);
      const cancelled = sess.status === 'CANCELADA';
      timeline.push({
        date: sess.date,
        groupCode: sess.group?.code || sess.title || '—',
        professor: sess.group?.professor?.name || '—',
        kind: sess.kind,
        cancellationCategory: cancelled ? sess.cancellationCategory : null,
        studentStatus: cancelled ? 'CANCELADA' : (rec?.status || null),
        attendanceType: rec?.attendanceType || null,
        ...effectOf(sess, rec),
      });
    };
    for (const s of groupSessions) push(s, recBySession[s.id]);
    for (const r of records) if (!seen.has(r.sessionId)) push(r.session, r);
    // Festivos y recesos: el calendario se corre, no se repone
    for (const it of (ledger?.calendario.items || [])) {
      timeline.push({
        date: new Date(`${it.date}T00:00:00.000Z`), groupCode: it.groupCode || '—', professor: '—',
        kind: 'REGULAR', cancellationCategory: null, studentStatus: 'REPROGRAMADA',
        attendanceType: null, effect: 'REPROGRAMADA', units: 0, reason: it.reason || null,
      });
    }
    // Cierre anticipado del semestre (nota 76): las clases que le faltaban se dan por vistas
    const cierre = ledger?.consumidas?.cierreItem;
    if (cierre) {
      timeline.push({
        date: new Date(`${cierre.date}T00:00:00.000Z`), groupCode: 'Cierre de semestre', professor: '—',
        kind: 'REGULAR', cancellationCategory: null, studentStatus: 'CIERRE',
        attendanceType: null, effect: 'CIERRE', units: cierre.units, reason: ledger.finSemestre?.nota || null,
      });
    }
    // Acumulado de clases vistas, de la más antigua a la más reciente
    let acc = 0;
    timeline.sort((a, b) => new Date(a.date) - new Date(b.date));
    for (const t of timeline) { acc = roundUnits(acc + t.units); t.acumulado = acc; }
    timeline.reverse();

    // Resumen: todo del ledger (sin semestre activo no hay paquete que calcular)
    const l = ledger;
    const summary = {
      present: l ? l.asistencia.presentes : 0,
      absent: l ? l.asistencia.faltas : 0,
      justified: l ? l.noConsumen.justificadas : 0,
      na: l ? l.noConsumen.na : 0,
      cancelledRain: l ? l.reposicion.lluvia : 0,
      classesSeen: l ? l.consumidas.total : 0,
      attendanceRate: l ? l.asistencia.tasa : null,
      classesAcquired: l ? l.paquete.total : (student.classesAcquired || 0) + (student.previousClasses || 0),
    };

    res.json({
      success: true,
      data: {
        // Coordinador ve la ficha pero sin montos de matrícula (sin dinero).
        student: stripTuition((await attachStudentStatus([student], { loaded })), req.user.role)[0],
        timeline,
        summary,
        ledger: ledgerBrief(ledger),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Sumar clases pendientes del semestre anterior — SOLO ADMIN/SUPERADMIN
// (el Coordinador no puede). Se acumulan aparte para no ser pisadas por la
// importación del semestre actual y suman al total de adquiridas.
router.post('/:id/previous-classes', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const amount = parseInt(req.body?.amount, 10);
    if (!Number.isFinite(amount) || amount === 0) {
      return res.status(400).json({ success: false, error: 'Cantidad inválida' });
    }
    const student = await prisma.student.update({
      where: { id: req.params.id },
      data: { previousClasses: { increment: amount } },
      include: { enrollments: { include: { group: true } } },
    });
    res.json({ success: true, data: await attachStudentStatusOne(student) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
