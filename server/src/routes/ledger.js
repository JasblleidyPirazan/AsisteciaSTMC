// Ledger del paquete de cada estudiante (docs/brief-implementacion.md, §1.5).
//
//   GET /api/ledger              { semester, summary, ledgers }  — filtros groupId, semaforo, q
//   GET /api/ledger/makeups-progress  avance de las reposiciones (totales y por semana)
//   GET /api/ledger/groups       plan, dadas, festivos, lluvia, fin estimado y agregados por grupo
//   GET /api/ledger/:studentId   un ledger
//
// Las cifras salen de services/studentLedger.js (una sola definición); esta
// ruta solo autoriza, filtra y presenta.
const express = require('express');
const prisma = require('../lib/prisma');
const { requireRole } = require('../middleware/auth');
const { professorIdOf } = require('../lib/permissions');
const { compareCodes } = require('../lib/sort');
const { loadLedgers, summarizeLedgers } = require('../services/studentLedger');
const { holidayDeviationForGroup, loadGroupSessionCounts, getPlanClasses } = require('../services/semesterProgress');

const router = express.Router();

const SEMAFOROS = ['VERDE', 'AMBAR', 'ROJO', 'GRIS'];
// Roles que ven el monto de matrícula dentro del ledger: los mismos que ya lo ven
// en el resto del sistema (services/studentStatus.TUITION_ROLES: ADMIN, SUPERADMIN
// y Recepción, que registra los pagos). Coordinador y Profesor lo reciben sin él.
const { TUITION_ROLES } = require('../services/studentStatus');

// "María  Pérez" → "maria perez"
const norm = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function present(ledger, role, { ownChild = false } = {}) {
  if (TUITION_ROLES.includes(role) || ownChild) return ledger;
  const { tuition, ...rest } = ledger; // eslint-disable-line no-unused-vars
  return rest;
}

// Lo que más urge primero: déficit, luego por agendar, luego sin consolidar
const byUrgency = (a, b) =>
  b.pendientes.deficit - a.pendientes.deficit
  || b.reposicion.porAgendar - a.reposicion.porAgendar
  || b.sinConsolidar.clases - a.sinConsolidar.clases
  || a.name.localeCompare(b.name, 'es');

// ─── GET /api/ledger ──────────────────────────────────────────────────────

router.get('/', requireRole('ADMIN', 'PHYSICAL_TRAINER', 'RECEPTION', 'TEACHER_L'), async (req, res, next) => {
  try {
    const { groupId, semaforo, q } = req.query;
    if (semaforo && !SEMAFOROS.includes(String(semaforo).toUpperCase())) {
      return res.status(400).json({ success: false, error: `semaforo debe ser uno de ${SEMAFOROS.join(', ')}` });
    }

    const loaded = await loadLedgers({ groupIds: groupId ? [String(groupId)] : null });

    // El resumen cubre el conjunto del grupo pedido (no el filtro de semáforo ni la
    // búsqueda): así los contadores por semáforo siguen sumando el total
    const summary = summarizeLedgers(loaded.ledgers);

    let ledgers = loaded.ledgers;
    if (semaforo) ledgers = ledgers.filter((l) => l.semaforo === String(semaforo).toUpperCase());
    if (q && String(q).trim()) {
      const needle = norm(q);
      ledgers = ledgers.filter((l) => norm(l.name).includes(needle) || norm(l.document).includes(needle));
    }
    ledgers = [...ledgers].sort(byUrgency).map((l) => present(l, req.user.role));

    res.json({
      success: true,
      data: { semester: loaded.semester, window: loaded.window, today: loaded.today, summary, ledgers },
    });
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/ledger/makeups-progress ─────────────────────────────────────
// Avance de las reposiciones: totales (causadas, dictadas, programadas, por
// agendar) y reporte por semana. Ver services/makeupProgress.js.

// ─── GET /api/ledger/pending-export ───────────────────────────────────────
// Excel de los estudiantes MATRICULADOS con sus clases por reposición, por
// reprogramación y el total (services/pendingExport.js). Va antes de /:studentId.
router.get('/pending-export', requireRole('ADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const XLSX = require('xlsx');
    const { buildPendingRows, toSheetData } = require('../services/pendingExport');
    const { semester, ledgers } = await loadLedgers();
    const rows = buildPendingRows(ledgers);
    const ws = XLSX.utils.json_to_sheet(toSheetData(rows));
    ws['!cols'] = [{ wch: 14 }, { wch: 34 }, { wch: 14 }, { wch: 24 }, { wch: 14 }, { wch: 22 }, { wch: 18 }, { wch: 26 }, { wch: 18 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Pendientes');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const tag = semester?.name ? `-${String(semester.name).replace(/[^\w-]+/g, '_')}` : '';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="clases-pendientes${tag}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/ledger/debt-export?until=YYYY-MM-DD ─────────────────────────
// Reporte de clases que se deben (nota 75): por estudiante, cuántas clases le
// debemos, por qué, cuántas cubre la programación regular hasta `until` (por
// defecto el fin del semestre) y cuántas hay que convocar a reponer.
router.get('/debt-export', requireRole('ADMIN', 'PHYSICAL_TRAINER'), async (req, res, next) => {
  try {
    const XLSX = require('xlsx');
    const {
      buildDebtRows, toSheetData, toDetailData, toSummaryData, fmtDate, buildUnclosedRows, toUnclosedData,
    } = require('../services/debtReport');
    const { dbDateStr } = require('../lib/dates');
    const { until: rawUntil } = req.query;
    if (rawUntil !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(rawUntil) || Number.isNaN(Date.parse(`${rawUntil}T00:00:00Z`)))) {
      return res.status(400).json({ success: false, error: 'Fecha de corte inválida (AAAA-MM-DD)' });
    }
    const active = await prisma.semester.findFirst({ where: { active: true }, include: { exclusions: true } });
    if (!active) return res.status(409).json({ success: false, error: 'No hay semestre activo' });
    const until = rawUntil || dbDateStr(active.endDate);
    // El corte reemplaza al fin del semestre solo para contar las clases que quedan
    const { semester, today, ledgers } = await loadLedgers({
      semester: { ...active, endDate: new Date(`${until}T00:00:00.000Z`) },
    });
    const rows = buildDebtRows(ledgers, { semesterStart: dbDateStr(active.startDate), until });
    const label = fmtDate(until);

    // Clases sin reporte cerrado: qué falta en cada una (sesión y sus reportes)
    const pending = ledgers.flatMap((l) => l.sinConsolidar?.items || []);
    const pendingGroupIds = [...new Set(pending.map((x) => x.groupId))];
    const pendingDates = [...new Set(pending.map((x) => x.date))];
    const [pendingSessions, pendingGroups] = pendingGroupIds.length === 0 ? [[], []] : await Promise.all([
      prisma.classSession.findMany({
        where: { kind: 'REGULAR', groupId: { in: pendingGroupIds }, date: { in: pendingDates.map((x) => new Date(`${x}T00:00:00.000Z`)) } },
        select: { groupId: true, date: true, consolidationStatus: true, reports: { select: { reporterType: true } } },
      }),
      prisma.group.findMany({
        where: { id: { in: pendingGroupIds } },
        select: { id: true, code: true, professor: { select: { name: true } } },
      }),
    ]);
    const unclosed = buildUnclosedRows(ledgers, {
      sessions: Object.fromEntries(pendingSessions.map((x) => [`${x.groupId}|${dbDateStr(x.date)}`, x])),
      groups: Object.fromEntries(pendingGroups.map((g) => [g.id, { code: g.code, professor: g.professor?.name || '' }])),
    });

    const main = XLSX.utils.json_to_sheet(toSheetData(rows, label));
    main['!cols'] = [{ wch: 13 }, { wch: 30 }, { wch: 12 }, { wch: 12 }, { wch: 22 }, { wch: 12 }, { wch: 80 }, { wch: 16 }, { wch: 14 }, { wch: 12 }];
    const detail = XLSX.utils.json_to_sheet(toDetailData(rows, label));
    const summary = XLSX.utils.aoa_to_sheet(toSummaryData(rows, ledgers, { semesterName: semester?.name, today, until }));
    summary['!cols'] = [{ wch: 62 }, { wch: 90 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, main, 'Clases que se deben');
    XLSX.utils.book_append_sheet(wb, summary, 'Resumen');
    XLSX.utils.book_append_sheet(wb, detail, 'Detalle');
    const unclosedSheet = XLSX.utils.json_to_sheet(toUnclosedData(unclosed));
    unclosedSheet['!cols'] = [{ wch: 11 }, { wch: 10 }, { wch: 10 }, { wch: 22 }, { wch: 38 }, { wch: 10 }, { wch: 90 }];
    XLSX.utils.book_append_sheet(wb, unclosedSheet, 'Clases sin reporte');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="clases-que-se-deben-corte-${until}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

router.get('/makeups-progress', requireRole('ADMIN', 'PHYSICAL_TRAINER', 'TEACHER_L'), async (req, res, next) => {
  try {
    const { buildMakeupProgress } = require('../services/makeupProgress');
    const { dbDateStr } = require('../lib/dates');
    const loaded = await loadLedgers();
    if (!loaded.semester) return res.json({ success: true, data: { semester: null, totals: null, weeks: [] } });
    const ids = loaded.ledgers.map((l) => l.studentId);
    const rows = ids.length === 0 ? [] : await prisma.makeupParticipant.findMany({
      where: { studentId: { in: ids }, reprogramming: false, session: { kind: 'MAKEUP', status: 'PROGRAMADA' } },
      select: { studentId: true, session: { select: { date: true, effectiveUnits: true } } },
    });
    const scheduled = rows.map((r) => ({
      studentId: r.studentId, date: dbDateStr(r.session.date), units: Number(r.session.effectiveUnits) || 1,
    }));
    const { totals, weeks } = buildMakeupProgress({ ledgers: loaded.ledgers, scheduled, today: loaded.today });
    res.json({ success: true, data: { semester: loaded.semester, today: loaded.today, totals, weeks } });
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/ledger/groups ───────────────────────────────────────────────
// (antes de /:studentId para que "groups" no se tome como un id)

router.get('/groups', requireRole('ADMIN', 'PHYSICAL_TRAINER', 'TEACHER_L'), async (req, res, next) => {
  try {
    const loaded = await loadLedgers();
    if (!loaded.semester) return res.json({ success: true, data: { semester: null, groups: [] } });

    const { semester, window, today, exclusions } = loaded;
    const groups = await prisma.group.findMany({
      where: { active: true },
      include: { professor: { select: { id: true, name: true } } },
    });
    const [plan, counts] = await Promise.all([
      getPlanClasses(),
      loadGroupSessionCounts(groups, semester, today, window),
    ]);

    const rows = groups.map((g) => {
      const cal = holidayDeviationForGroup(g, semester, exclusions, {
        plan, todayStr: today,
        given: counts.given[g.id] || 0, rain: counts.rain[g.id] || 0, givenToday: !!counts.givenToday[g.id],
      });
      // Estudiantes del grupo (un estudiante en dos grupos cuenta en ambos)
      const mine = loaded.ledgers.filter((l) => l.groups.some((x) => x.id === g.id));
      const inScope = mine.filter((l) => l.paquete.total > 0 && !['INACTIVO', 'PRUEBA'].includes(l.status));
      const sum = (fn) => Math.round(inScope.reduce((acc, l) => acc + fn(l), 0) * 10) / 10;
      return {
        groupId: g.id,
        code: g.code,
        ballLevel: g.ballLevel,
        subLevel: g.subLevel,
        days: cal.days,
        professor: g.professor,
        plan: cal.plan,
        dadas: cal.given,
        porDar: cal.remaining,
        festivos: cal.lost,
        festivosFechas: cal.lostDates,
        lluvia: cal.rain,
        inicioPlan: cal.plannedStart,
        finPlaneado: cal.plannedEnd,
        finEstimado: cal.estimatedEnd,
        retrasoDias: cal.delayDays,
        students: {
          total: mine.length,
          conPaquete: inScope.length,
          deficit: sum((l) => l.pendientes.deficit),
          conDeficit: inScope.filter((l) => l.pendientes.deficit > 0).length,
          porAgendar: sum((l) => l.reposicion.porAgendar),
          sinConsolidar: inScope.reduce((acc, l) => acc + l.sinConsolidar.clases, 0),
          semaforo: Object.fromEntries(SEMAFOROS.map((s) => [s, inScope.filter((l) => l.semaforo === s).length])),
        },
      };
    });
    rows.sort((a, b) => b.students.deficit - a.students.deficit
      || b.students.porAgendar - a.students.porAgendar
      || compareCodes(a.code, b.code));

    res.json({
      success: true,
      data: { semester: loaded.semester, window, today, plan, exclusions, groups: rows },
    });
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/ledger/:studentId ───────────────────────────────────────────

router.get('/:studentId', async (req, res, next) => {
  try {
    const { role, id: userId } = req.user;
    const { studentId } = req.params;
    const FULL = ['ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER', 'RECEPTION'];
    if (![...FULL, 'TEACHER', 'PARENT'].includes(role)) {
      return res.status(403).json({ success: false, error: 'Acceso no autorizado' });
    }

    const student = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true, parentUserId: true } });
    if (!student) return res.status(404).json({ success: false, error: 'Estudiante no encontrado' });

    let ownChild = false;
    if (role === 'PARENT') {
      // Solo su hijo
      if (student.parentUserId !== userId) return res.status(403).json({ success: false, error: 'Acceso no autorizado' });
      ownChild = true;
    } else if (role === 'TEACHER' && !req.user.leadTeacher) {
      // Solo estudiantes de grupos donde es el titular (el Profesor L ve a todos,
      // como en la lista de Reposiciones y reprogramación)
      const professorId = await professorIdOf(req.user);
      const mine = professorId && await prisma.studentEnrollment.findFirst({
        where: { studentId, group: { professorId } },
      });
      if (!mine) return res.status(403).json({ success: false, error: 'Acceso no autorizado' });
    }

    const { ledgers } = await loadLedgers({ studentIds: [studentId] });
    // Sin semestre activo no hay paquete que calcular
    res.json({ success: true, data: ledgers[0] ? present(ledgers[0], role, { ownChild }) : null });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
