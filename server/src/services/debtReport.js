// Reporte de clases que se deben (`/admin` → "⬇️ Clases que se deben"):
// una fila por estudiante al que la Escuela le debe clases, con una síntesis de
// por qué, cuántas cubre la programación regular hasta una fecha de corte y
// cuántas hay que convocar a reponer. Todo sale del ledger (nota 75):
//   Le debemos          = pendientes.total (pagadas − consumidas)
//   Cubre programación  = pendientes.cubreCalendario (clases de su horario desde hoy
//                         hasta el corte, si asiste a todas)
//   Convocar a reponer  = Le debemos − Cubre programación
//   Ya agendadas        = pendientes.agendadasAplicadas (de las que hay que convocar)
// Lógica pura (sin Prisma): unit-testeada en tests/unit/debtReport.test.js.

const { roundUnits: round1 } = require('./attendanceStats');

// Fuera del reporte: no tienen paquete que entregar (mismo alcance que summarizeLedgers, D10)
const OUT_OF_SCOPE = ['INACTIVO', 'PRUEBA'];
// Empezó "tarde" si su primera clase fue más de 14 días después del inicio del semestre
const LATE_START_DAYS = 14;

const STATUS_LABEL = {
  MATRICULADO: 'Matriculado', INSCRITO: 'Inscrito', PREINSCRITO: 'Preinscrito', GRADUADO: 'Graduado',
  PRUEBA: 'Prueba', SUSPENDIDO: 'Suspendido', INACTIVO: 'Inactivo',
};

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** 'YYYY-MM-DD' → '31 ago' */
function fmtDate(date) {
  if (!date) return '';
  const [, m, d] = String(date).slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

function daysBetween(a, b) {
  return Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Cifras de las causas de un estudiante (también van en la hoja "Detalle").
 * `horario` = clases que le da su horario en el semestre hasta el corte
 * (las que ya pasaron + los festivos que le tocaron + las que quedan).
 */
function causes(l, { semesterStart }) {
  const of = l.oferta || { pasadas: 0, restantes: 0, diasPorSemana: 0, inicio: null };
  const horario = of.pasadas + of.restantes + (l.calendario?.festivos || 0);
  const lateStart = !!(semesterStart && of.inicio && daysBetween(semesterStart, of.inicio) > LATE_START_DAYS);
  return {
    pagadas: l.paquete.total,
    previas: l.paquete.previas,
    inicio: of.inicio,
    lateStart,
    diasPorSemana: of.diasPorSemana,
    horario,
    noCaben: Math.max(0, round1(l.paquete.total - horario)),
    justificadas: l.reposicion.justificadas,
    lluvia: l.reposicion.lluvia,
    otras: l.reposicion.otras,
    festivos: l.calendario.festivos,
    sinRegistrar: l.sinConsolidar.clases,
    na: l.noConsumen.na,
    repuestas: l.reposicion.repuestas,
  };
}

/**
 * Síntesis de por qué se le deben clases. Pura. Formato (decisión del cliente):
 *   "Inicio clases 14 jul. Tiene 50 clases (40 de este semestre + 10 del semestre
 *    anterior) − recibió 33 = le debemos 17. Motivos: 2 faltas justificadas y 1 que
 *    no vio por festivos y recesos. Ya repuso 3."
 * La cuenta siempre cierra (pagadas − recibidas = le debemos); las causas van
 * aparte porque explican parte de la deuda pero no se restan.
 */
function explain(l, c, { until }) {
  const recibidas = l.consumidas.total;
  const total = l.pendientes.total;
  const head = [];
  if (c.inicio) head.push(`Inicio clases ${fmtDate(c.inicio)}`);
  const origen = c.previas > 0
    ? ` (${l.paquete.adquiridas} de este semestre + ${c.previas} del semestre anterior)`
    : '';
  head.push(`Tiene ${plural(c.pagadas, 'clase', 'clases')}${origen} − recibió ${recibidas} = le debemos ${total}`);

  const parts = [];
  if (c.justificadas > 0) parts.push(plural(c.justificadas, 'falta justificada', 'faltas justificadas'));
  if (c.festivos > 0) parts.push(`${c.festivos} que no vio por festivos y recesos`);
  if (c.lluvia > 0) parts.push(plural(c.lluvia, 'cancelada por lluvia', 'canceladas por lluvia'));
  if (c.otras > 0) parts.push(plural(c.otras, 'cancelada por la Escuela', 'canceladas por la Escuela'));
  if (c.sinRegistrar > 0) {
    parts.push(`${plural(c.sinRegistrar, 'clase sin reporte cerrado', 'clases sin reporte cerrado')} (ver hoja "Clases sin reporte")`);
  }
  if (c.noCaben > 0) {
    const why = [];
    if (c.previas > 0) why.push('trae clases del semestre anterior');
    if (c.lateStart) why.push('empezó tarde');
    if (c.diasPorSemana === 1) why.push('viene solo 1 vez por semana');
    if (why.length === 0) why.push('compró más clases de las que da su horario');
    parts.push(`${c.noCaben} que no ${c.noCaben === 1 ? 'cabe' : 'caben'} en su horario hasta el ${fmtDate(until)} `
      + `(da ${c.horario}; ${why.join(', ')})`);
  }
  if (c.na > 0) parts.push(plural(c.na, 'clase marcada N/A', 'clases marcadas N/A'));

  let text = head.join('. ');
  if (parts.length) {
    const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`;
    text += `. Motivos: ${list}`;
  }
  if (c.repuestas > 0) text += `. Ya repuso ${c.repuestas}`;
  if (l.status === 'SUSPENDIDO') text += '. Está suspendido';
  return `${text}.`;
}

/** Filas del reporte (solo quien tiene clases por ver), de mayor a menor deuda. Pura. */
function buildDebtRows(ledgers = [], { semesterStart = null, until = null } = {}) {
  return ledgers
    .filter((l) => l.paquete.total > 0 && !OUT_OF_SCOPE.includes(l.status) && l.pendientes.total > 0)
    .map((l) => {
      const c = causes(l, { semesterStart });
      const total = l.pendientes.total;
      const cubre = l.pendientes.cubreCalendario;
      return {
        document: l.document || '',
        name: l.name,
        status: STATUS_LABEL[l.status] || l.status,
        groups: (l.groups || []).map((g) => g.code).filter(Boolean).join(', '),
        professor: (l.groups || [])[0]?.professor || '',
        total,
        explanation: explain(l, c, { until }),
        cubre,
        convocar: round1(total - cubre),
        agendadas: l.pendientes.agendadasAplicadas,
        causes: c,
      };
    })
    .sort((a, b) => b.total - a.total || b.convocar - a.convocar || a.name.localeCompare(b.name, 'es'));
}

/** Totales del reporte y conteos para la hoja Resumen. Pura. */
function summarize(rows, ledgers = []) {
  const sum = (fn) => round1(rows.reduce((acc, r) => acc + (fn(r) || 0), 0));
  const inScope = ledgers.filter((l) => l.paquete.total > 0 && !OUT_OF_SCOPE.includes(l.status));
  const count = (fn) => rows.filter(fn).length;
  return {
    students: rows.length,
    total: sum((r) => r.total),
    cubre: sum((r) => r.cubre),
    convocar: sum((r) => r.convocar),
    agendadas: sum((r) => r.agendadas),
    inScope: inScope.length,
    alDia: inScope.length - rows.length,
    excedente: {
      students: inScope.filter((l) => l.consumidas.excedente > 0).length,
      clases: round1(inScope.reduce((acc, l) => acc + (l.consumidas.excedente || 0), 0)),
    },
    noCaben: { students: count((r) => r.causes.noCaben > 0), clases: sum((r) => r.causes.noCaben) },
    previas: count((r) => r.causes.previas > 0),
    lateStart: count((r) => r.causes.lateStart),
    unaVez: count((r) => r.causes.diasPorSemana === 1),
    justificadas: sum((r) => r.causes.justificadas),
    festivos: sum((r) => r.causes.festivos),
    lluvia: sum((r) => r.causes.lluvia),
    otras: sum((r) => r.causes.otras),
    sinRegistrar: sum((r) => r.causes.sinRegistrar),
  };
}

/** Hoja principal: { encabezado: valor } con fila TOTAL. `untilLabel` = '12 dic'. Pura. */
function toSheetData(rows, untilLabel) {
  const head = {
    cubre: `Las cubre la programación hasta el ${untilLabel}`,
    convocar: 'Deben convocarse a reponer',
  };
  const line = (r) => ({
    Documento: r.document ?? '',
    Estudiante: r.name ?? '',
    Estado: r.status ?? '',
    Grupo: r.groups ?? '',
    Profesor: r.professor ?? '',
    'Clases que le debemos': r.total ?? '',
    'Por qué': r.explanation ?? '',
    [head.cubre]: r.cubre ?? '',
    [head.convocar]: r.convocar ?? '',
    'De esas, ya agendadas': r.agendadas ?? '',
  });
  const t = summarize(rows);
  return [...rows.map(line), line({
    name: `TOTAL (${t.students} estudiantes)`, total: t.total, cubre: t.cubre, convocar: t.convocar, agendadas: t.agendadas,
  })];
}

/** Hoja "Detalle": las cifras con que se armó cada explicación. Pura. */
function toDetailData(rows, untilLabel) {
  return rows.map((r) => {
    const c = r.causes;
    return {
      Estudiante: r.name,
      'Clases pagadas': c.pagadas,
      'Del semestre anterior': c.previas,
      'Primera clase': c.inicio || '',
      'Clases por semana': c.diasPorSemana,
      [`Clases que da su horario hasta el ${untilLabel}`]: c.horario,
      'No caben en su horario': c.noCaben,
      'Faltas justificadas': c.justificadas,
      'Festivos y recesos': c.festivos,
      Lluvia: c.lluvia,
      'Canceladas por la Escuela': c.otras,
      'Sin reporte cerrado': c.sinRegistrar,
      'N/A': c.na,
      'Reposiciones ya vistas': c.repuestas,
      'Clases que le debemos': r.total,
    };
  });
}

/** Hoja "Resumen": filas [concepto, valor]. Pura. */
function toSummaryData(rows, ledgers, { semesterName, today, until }) {
  const t = summarize(rows, ledgers);
  const u = fmtDate(until);
  return [
    ['Reporte de clases que se deben', ''],
    ['Semestre', semesterName || ''],
    ['Fecha del reporte', today],
    ['Corte de la programación', until],
    ['', ''],
    ['Estudiantes a los que se les deben clases', t.students],
    ['Clases que les debemos en total', t.total],
    [`Las cubre la programación regular hasta el ${u} (si asisten a todas)`, t.cubre],
    ['Deben convocarse a reponer', t.convocar],
    ['   de esas, ya agendadas en turnos de reposición', t.agendadas],
    ['', ''],
    ['De dónde viene la deuda (estudiantes del reporte)', ''],
    [`Clases que no caben en el horario hasta el ${u}`, `${t.noCaben.clases} (${t.noCaben.students} estudiantes)`],
    ['   estudiantes con clases del semestre anterior', t.previas],
    ['   estudiantes que empezaron tarde', t.lateStart],
    ['   estudiantes que vienen 1 vez por semana', t.unaVez],
    ['Faltas justificadas', t.justificadas],
    ['Festivos y recesos', t.festivos],
    ['Canceladas por lluvia', t.lluvia],
    ['Canceladas por la Escuela', t.otras],
    ['Clases de su horario sin reporte cerrado (ver hoja "Clases sin reporte")', t.sinRegistrar],
    ['', ''],
    ['Estudiantes con paquete (sin prueba ni inactivos)', t.inScope],
    ['   al día (ya vieron todo lo que pagaron)', t.alDia],
    ['   vieron más clases de las que pagaron', `${t.excedente.students} (${t.excedente.clases} clases de más)`],
    ['', ''],
    ['Cómo se calcula', ''],
    ['Clases que le debemos', 'Clases pagadas (adquiridas + semestre anterior) − clases consumidas (asistencias + faltas sin justificar + reposiciones vistas).'],
    ['Las cubre la programación', `Clases de su horario regular desde hoy hasta el ${u}, sin festivos, hasta completar lo que le debemos. Supone que asiste a todas.`],
    ['Deben convocarse a reponer', 'Lo que la programación regular no alcanza a cubrir: hay que darlas en jornadas de reposición.'],
    ['Por qué', 'Causas de mayor a menor. Una falta sin justificar no aparece: consume la clase. Las causas no siempre suman la deuda: si su horario da más clases que su paquete, parte de lo perdido ya se compensó.'],
  ];
}

// ─── Clases sin reporte cerrado ───────────────────────────────────────────
// Fechas del horario de un grupo (ya pasadas) en las que no hay clase REALIZADA
// ni CANCELADA: nadie la reportó, falta uno de los dos reportes (doble reporte,
// nota 31) o los dos no coinciden. Mientras no se cierre, a los estudiantes no
// se les cuenta esa clase: si se dictó y se reporta, su deuda baja.

const UNCLOSED_REASON = {
  NONE: 'Nadie la ha reportado',
  NEEDS_COORDINATOR: 'Falta el reporte del coordinador',
  NEEDS_PROFESSOR: 'Falta el reporte del profesor',
  MISMATCH: 'Los dos reportes no coinciden (conflicto)',
  PROGRAMADA: 'Sin cerrar',
};

/** Motivo a partir de la sesión de ese grupo y fecha (o null si no existe). Pura. */
function unclosedReason(session) {
  if (!session) return UNCLOSED_REASON.NONE;
  if (session.consolidationStatus === 'MISMATCH') return UNCLOSED_REASON.MISMATCH;
  const types = new Set((session.reports || []).map((r) => r.reporterType));
  if (types.has('PROFESSOR') && !types.has('COORDINATOR')) return UNCLOSED_REASON.NEEDS_COORDINATOR;
  if (types.has('COORDINATOR') && !types.has('PROFESSOR')) return UNCLOSED_REASON.NEEDS_PROFESSOR;
  if (types.size === 0) return UNCLOSED_REASON.NONE;
  return UNCLOSED_REASON.PROGRAMADA;
}

/**
 * Una fila por grupo y fecha sin reporte cerrado, con los estudiantes a los que
 * les toca (con paquete, sin prueba ni inactivos). `sessions` = mapa
 * 'groupId|YYYY-MM-DD' → { consolidationStatus, reports: [{ reporterType }] };
 * `groups` = mapa groupId → { code, professor }. Ordenado por fecha y grupo. Pura.
 */
function buildUnclosedRows(ledgers = [], { sessions = {}, groups = {} } = {}) {
  const byKey = new Map();
  for (const l of ledgers) {
    if (!(l.paquete.total > 0) || OUT_OF_SCOPE.includes(l.status)) continue;
    for (const it of l.sinConsolidar?.items || []) {
      const key = `${it.groupId}|${it.date}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          date: it.date,
          groupId: it.groupId,
          groupCode: groups[it.groupId]?.code || it.groupCode || '',
          professor: groups[it.groupId]?.professor || '',
          reason: unclosedReason(sessions[key]),
          students: [],
        });
      }
      byKey.get(key).students.push(l.name);
    }
  }
  return [...byKey.values()]
    .map((r) => ({ ...r, students: r.students.sort((a, b) => a.localeCompare(b, 'es')) }))
    .sort((a, b) => a.date.localeCompare(b.date)
      || String(a.groupCode).localeCompare(String(b.groupCode), 'es', { numeric: true }));
}

const WEEKDAY_LABEL = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

/** Hoja "Clases sin reporte". Pura. */
function toUnclosedData(rows) {
  if (rows.length === 0) return [{ Fecha: 'No hay clases sin reporte cerrado' }];
  return rows.map((r) => ({
    Fecha: r.date,
    Día: WEEKDAY_LABEL[new Date(`${r.date}T00:00:00Z`).getUTCDay()],
    Grupo: r.groupCode,
    Profesor: r.professor,
    'Qué falta': r.reason,
    'Estudiantes afectados': r.students.length,
    Estudiantes: r.students.join(', '),
  }));
}

module.exports = {
  buildUnclosedRows, unclosedReason, toUnclosedData, UNCLOSED_REASON,
  buildDebtRows, explain, causes, summarize, toSheetData, toDetailData, toSummaryData, fmtDate, LATE_START_DAYS,
};
