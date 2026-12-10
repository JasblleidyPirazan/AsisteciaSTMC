// Fin de semestre del estudiante (notas 73 y 76) — reglas puras, sin Prisma.
//
// El admin registra la FECHA DE FIN DE SEMESTRE de un estudiante que se retira.
// Con eso se le quitan las matrículas (sale de los grupos y de las listas de
// asistencia) y queda una fila `StudentSemesterEnd` como registro histórico,
// con la foto de sus grupos y de sus cifras al cierre.
//
//  · 🎓 GRADUADO (ya consumió su paquete): fin de semestre normal (nota 73).
//  · Le faltan clases: CIERRE ANTICIPADO (nota 76). Las clases que le faltaban
//    se dan por vistas (`assumedClasses`): sale del conteo de reposiciones y
//    reprogramación y queda como si hubiera completado el paquete. Exige una
//    observación con el motivo.
//
// Este módulo decide si se puede registrar, qué fecha sugerir y qué foto guardar.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTE = 500;

function isValidDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

const maxDate = (...ds) => ds.filter(Boolean).sort().pop() || null;

/** Clases que se darían por vistas al cerrar hoy (0 si ya completó el paquete). */
function assumedClassesFor(ledger) {
  return Math.max(0, Number(ledger?.pendientes?.total) || 0);
}

/**
 * Fecha que se propone. Graduado: la clase con la que completó su paquete
 * (`graduadoEl`) o, si siguió viniendo después, su última clase registrada.
 * Cierre anticipado: hoy (se retira ahora). Nunca después de hoy.
 */
function suggestEndDate({ ledger, lastClassDate = null, today }) {
  if (assumedClassesFor(ledger) > 0) return today;
  const d = maxDate(ledger?.graduadoEl || null, lastClassDate);
  if (!d) return today;
  return d > today ? today : d;
}

/**
 * ¿Se puede registrar el fin de semestre? Devuelve `null` si sí, o
 * `{ status, error }` (409 = el estudiante no está en condición; 400 = dato malo).
 *
 *   ledger         ledger del estudiante en el semestre activo (null = sin semestre)
 *   existing       fin de semestre ya registrado en ese semestre (o null)
 *   endDate        'YYYY-MM-DD' que eligió el admin
 *   lastClassDate  fecha de su última clase registrada en la ventana (o null)
 *   window         ventana del semestre { from, to } (D4)
 *   today          'YYYY-MM-DD' (Bogotá)
 *   note           observación (obligatoria en el cierre anticipado)
 *   requireNote    false en la vista previa (la nota aún no se ha escrito)
 */
function validateSemesterEnd({ ledger, existing = null, endDate, lastClassDate = null, window = null, today, note = null, requireNote = true }) {
  if (!ledger) return { status: 409, error: 'No hay un semestre activo: no hay paquete que cerrar.' };
  if (existing) {
    const when = existing.endDate instanceof Date ? existing.endDate.toISOString().slice(0, 10) : String(existing.endDate).slice(0, 10);
    return { status: 409, error: `Ya tiene registrado el fin de semestre (${when}).` };
  }
  if (ledger.status === 'INACTIVO') return { status: 409, error: 'No se puede cerrar el semestre: el estudiante está inactivo.' };
  if (ledger.status === 'PRUEBA') return { status: 409, error: 'No se puede cerrar el semestre: es de clase de prueba.' };
  if (!(ledger.paquete?.total > 0)) return { status: 409, error: 'No se puede cerrar el semestre: no tiene paquete de clases.' };
  const early = assumedClassesFor(ledger) > 0;
  if (early && requireNote && !(typeof note === 'string' && note.trim())) {
    const n = assumedClassesFor(ledger);
    return {
      status: 400,
      error: `Le faltan ${n} clase${n === 1 ? '' : 's'}: para cerrar el semestre y darlas por vistas escribe el motivo en la observación.`,
    };
  }
  if (!isValidDate(endDate)) return { status: 400, error: 'La fecha de fin de semestre no es válida (AAAA-MM-DD).' };
  if (endDate > today) return { status: 400, error: 'La fecha de fin de semestre no puede ser posterior a hoy.' };
  if (window?.from && endDate < window.from) {
    return { status: 400, error: `La fecha es anterior al inicio del semestre (${window.from}).` };
  }
  if (window?.to && endDate >= window.to) {
    return { status: 400, error: `La fecha ya es del semestre siguiente (empieza el ${window.to}).` };
  }
  if (ledger.graduadoEl && endDate < ledger.graduadoEl) {
    return {
      status: 400,
      error: `La fecha no puede ser anterior a la clase con la que completó su paquete (${ledger.graduadoEl}).`,
    };
  }
  if (lastClassDate && endDate < lastClassDate) {
    return { status: 400, error: `La fecha no puede ser anterior a su última clase registrada (${lastClassDate}).` };
  }
  if (note != null && (typeof note !== 'string' || note.length > MAX_NOTE)) {
    return { status: 400, error: `La observación admite máximo ${MAX_NOTE} caracteres.` };
  }
  return null;
}

/**
 * Foto de las cifras del paquete al cierre (se guarda en `summary`). El ledger
 * se sigue pudiendo recalcular, pero esta foto es lo que había el día en que el
 * admin confirmó: sirve de constancia si después cambian datos.
 */
function summarySnapshot(ledger, { semester = null } = {}) {
  return {
    semester: semester ? { id: semester.id, name: semester.name } : null,
    status: ledger.status,
    tuitionStatus: ledger.tuitionStatus,
    graduadoEl: ledger.graduadoEl,
    // Cierre anticipado: lo que le faltaba y se da por visto (nota 76)
    asumidas: assumedClassesFor(ledger),
    pendientes: { ...(ledger.pendientes || {}), fechasCalendario: undefined },
    paquete: { ...ledger.paquete },
    consumidas: { ...ledger.consumidas },
    noConsumen: { ...ledger.noConsumen },
    reposicion: {
      derecho: ledger.reposicion?.derecho ?? 0,
      repuestas: ledger.reposicion?.repuestas ?? 0,
      pendientes: ledger.reposicion?.pendientes ?? 0,
    },
    calendario: { festivos: ledger.calendario?.festivos ?? 0, recuperables: ledger.calendario?.recuperables ?? 0 },
    asistencia: { ...ledger.asistencia },
  };
}

module.exports = { validateSemesterEnd, suggestEndDate, summarySnapshot, assumedClassesFor, isValidDate, MAX_NOTE };
