# AsisteciaSTMC — Sistema de Asistencia Academia de Tenis

## Contexto del Proyecto

Sistema completo de gestión de asistencia para una academia de tenis. Migración de Netlify + Google Sheets (lento, gratuito) a Railway + PostgreSQL (pagado, rápido). Versión 2 del sistema con motor de costos, liquidación quincenal y roles diferenciados.

**Email admin:** jasblleidy@gmail.com  
**Repositorio:** JasblleidyPirazan/AsisteciaSTMC  
**Branch de trabajo:** el que indique la sesión; el trabajo terminado se integra a `main`  
**Deploy:** Railway → `asisteciastmc-production.up.railway.app`  
**Documento de referencia:** `SistemaAsistenciaTenis_v2.docx` (en uploads)

---

## Stack Técnico

| Capa | Tecnología |
|---|---|
| Frontend | React 18 + Vite 5, CSS propio mobile-first (sin Tailwind) |
| Backend | Node.js + Express 4 |
| Base de datos | PostgreSQL + Prisma ORM v5 |
| Auth | JWT (jsonwebtoken) + bcryptjs |
| Seguridad | helmet, express-rate-limit |
| Deploy | Railway (un servicio Node.js + PostgreSQL addon) |
| Offline | localStorage cache + auto-sync al reconectar |

---

## Estructura del Proyecto

```
AsisteciaSTMC/
├── client/                        # React + Vite (frontend)
│   ├── src/
│   │   ├── api/client.js          # Fetch wrapper con JWT
│   │   ├── hooks/
│   │   │   ├── useAuth.jsx        # Context de autenticación
│   │   │   └── useOffline.jsx     # Detección offline + sync
│   │   ├── components/
│   │   │   ├── GroupCard.jsx
│   │   │   ├── CostSummary.jsx
│   │   │   └── OfflineBanner.jsx
│   │   ├── pages/
│   │   │   ├── LoginPage.jsx
│   │   │   ├── DashboardPage.jsx         # Grupos del día
│   │   │   ├── EnrollmentPage.jsx        # Formulario público
│   │   │   ├── AttendanceFlow/           # Flujo 5 pasos
│   │   │   │   ├── index.jsx             # Orquestador
│   │   │   │   ├── Step1ClassStatus.jsx  # ¿Se realizó?
│   │   │   │   ├── Step2Teacher.jsx      # ¿Quién dictó?
│   │   │   │   ├── Step3Students.jsx     # Marcar P/A/J
│   │   │   │   └── Step4Summary.jsx      # Resumen + costo
│   │   │   ├── admin/
│   │   │   │   ├── AdminDashboard.jsx
│   │   │   │   ├── StudentsPage.jsx
│   │   │   │   ├── PayrollPage.jsx
│   │   │   │   ├── ConfigPage.jsx        # Tarifas
│   │   │   │   └── EnrollmentRequestsPage.jsx
│   │   │   └── parent/
│   │   │       └── ParentPortalPage.jsx
│   │   ├── App.jsx                # Router principal
│   │   ├── main.jsx
│   │   └── index.css              # Estilos globales mobile-first
│   └── vite.config.js
├── server/                        # Node.js + Express (backend)
│   ├── src/
│   │   ├── index.js               # Entry point
│   │   ├── prisma/schema.prisma   # Schema PostgreSQL completo
│   │   ├── lib/prisma.js          # Prisma client singleton
│   │   ├── middleware/
│   │   │   ├── auth.js            # JWT verify + requireRole()
│   │   │   └── errorHandler.js    # Manejo centralizado de errores
│   │   ├── services/
│   │   │   └── costEngine.js      # Motor de cálculo de pagos
│   │   ├── routes/
│   │   │   ├── auth.js            # POST /login, GET /me, PUT /password
│   │   │   ├── groups.js
│   │   │   ├── students.js
│   │   │   ├── professors.js
│   │   │   ├── assistants.js
│   │   │   ├── sessions.js        # Sesiones de clase
│   │   │   ├── events.js
│   │   │   ├── payroll.js         # Liquidación quincenal
│   │   │   ├── reports.js         # Reportes + dashboard stats
│   │   │   ├── config.js          # Tarifas del sistema
│   │   │   ├── enrollment.js      # Inscripción pública
│   │   │   └── parent.js          # Portal padres
│   │   └── scripts/
│   │       └── seed.js            # Crea admin + config tarifas por defecto
│   ├── start.sh                   # Script Railway: migrate → seed → start
│   └── package.json
├── railway.toml                   # Configuración de deploy Railway
├── .env.example                   # Variables de entorno necesarias
└── package.json                   # Scripts raíz (build, start, db:*)
```

---

## Variables de Entorno Railway (ya configuradas)

```
DATABASE_URL       # Auto-provisto por Railway PostgreSQL
JWT_SECRET         # Secreto aleatorio 256 bits
NODE_ENV           # production
ADMIN_EMAIL        # jasblleidy@gmail.com
ADMIN_PASSWORD     # (contraseña del admin inicial)
```

Variable opcional:
```
CORS_ORIGIN        # URL del dominio en Railway (ej: https://asisteciastmc.up.railway.app)
NOTIFY_API_KEY     # clave del feed del correo semanal (nota 66); sin ella el feed responde 503 (además, el interruptor de /admin/config debe estar encendido: nota 79)
APP_URL            # dominio para los enlaces del correo semanal (por defecto, el host de la petición)
```

---

## Base de Datos — Modelos Principales (Prisma)

| Modelo | Descripción |
|---|---|
| `User` | Cuentas de acceso. Roles: **SUPERADMIN**, ADMIN, TEACHER, ASSISTANT, PARENT, PHYSICAL_TRAINER (mostrado como **"Coordinador"** en la UI), RECEPTION. `policiesAcceptedAt` = aceptación de políticas. `leadTeacher` = **"Profesor L"** (TEACHER con acceso a la agenda de reposiciones, nota 69) |
| `Professor` | Profesores (puede tener User vinculado) |
| `Assistant` | Asistentes (puede tener User vinculado) |
| `Student` | Estudiantes, vinculados a un padre (parentUserId). `classesAcquired` = clases compradas. Estado derivado `studentStatus` (ver notas 44 y 55): PRUEBA/PREINSCRITO/INSCRITO/MATRICULADO/**GRADUADO**/SUSPENDIDO/INACTIVO — se calcula de pagos+tarifas (la asistencia ya no cambia el estado: D7) y de si consumió su paquete (GRADUADO), NO del checkbox `paymentComplete` (columna legacy sin uso). Suspensión temporal con `suspendedFrom/Until/Reason` (excluido de rosters por query, sin cron) |
| `Group` | Grupos de clase: días, horario, cancha, nivel (Roja/Naranja/Verde/Amarilla/Intermedio/Avanzado) + `subLevel` A/B/C informativo (solo los 4 colores). `bookingToken` = enlace de reprogramación del grupo (nota 64) |
| `StudentEnrollment` | Relación estudiante↔grupo (PRIMARY o SECONDARY). `weekdays` (`Int[]`, 0 = domingo … 6 = sábado) = días que el estudiante toma en ese grupo; `null`/vacío = todos los días del grupo (D9, nota 56) |
| `ClassSession` | Sesión de clase: PROGRAMADA/REALIZADA/CANCELADA/CANCELADA_MITAD(legacy). `kind` REGULAR/MAKEUP/FESTIVAL. Cancelación estructurada (`cancellationCategory` LLUVIA/SIN_ESTUDIANTES/OTRA). "No dicté la clase yo": `dictatedByOwner` + `notDictatedNote` obligatoria. Pago suspendido: `firstReportedAt` (solo primer reporte) + `paymentUnlocked*`. Triple coincidencia: `assistantConfirmedId/At` + `coordinatorValidated*`. Festivales: `festivalRate`. `externalProgram` + `startTime` = reposición en otro programa del Club (nota 77) |
| `FestivalProfessor` | Profesores participantes de un festival (M2M sessionId+professorId); cada uno cobra `festivalRate` (pago igualitario) |
| `MakeupParticipant` | Estudiantes asignados a una reposición grupal (sessionId + studentId). `bookedAt` = lo reservó el acudiente desde su enlace (nota 53). `reprogramming` = la reserva recupera un festivo/receso (enlace de reprogramación, nota 63) en vez de ser reposición |
| `MakeupBookingSuggestion` | Horarios alternativos que sugiere el acudiente desde el enlace de agendamiento cuando ningún turno le sirve (`resolvedAt` = atendida) |
| `AttendanceRecord` | Asistencia por estudiante: PRESENTE/AUSENTE/JUSTIFICADA/NO_APLICA + tipo REGULAR/REPOSICION |
| `CostRecord` | Costos calculados por sesión (professorId XOR assistantId, payeeType). `payStatus`: PAYABLE / SUSPENDED_LATE (reporte tardío, desbloquea solo ADMIN) / PENDING_MATCH (asistente sin triple coincidencia). Liquidación y export separan habilitado vs retenido |
| `MakeupClass` | (Legacy, sin uso) — las reposiciones grupales ahora viven en `ClassSession` con `kind=MAKEUP` |
| `Event` | Torneos/clínicas con pago fijo |
| `EnrollmentRequest` | Solicitudes de inscripción (estado PENDING/APPROVED/REJECTED) |
| `OperatingExpense` | Gastos operativos de la academia que **no** salen de la liquidación de clases (arriendo, servicios, implementos, nómina administrativa). `kind` FIJO (monto **por quincena**, vigente entre `startDate` y `endDate`; sin fin = indefinido) / VARIABLE (una sola vez, cargado a `period`). `category` (9 valores), `provider`, `note`, `active` (archivar) |
| `OperatingExpensePayment` | Marca de pago de **una** quincena de un gasto operativo (`@@unique[expenseId, period]`): un gasto fijo se paga quincena por quincena |
| `SystemConfig` | Tarifas configurables: rate_2_students, rate_3_students, rate_4_students, rate_5plus_students, assistant_fixed_rate + matrícula: tuition_adult_total (2.789.000), tuition_child_total (2.425.000), tuition_plan_classes (40), tuition_adult_age (16) + `school_whatsapp` (WhatsApp de la Escuela, nota 74) |
| `StudentGroupHistory` | Historial de cambios de grupo: TRANSFER, ADD_GROUP, REMOVE_GROUP |
| `StudentSemesterEnd` | **Fecha de fin de semestre** de un estudiante que se retira (nota 73): `endDate`, foto de sus matrículas (`groups` Json) y de sus cifras (`summary` Json), `note`, quién confirmó. `assumedClasses` = clases dadas por vistas en un **cierre anticipado** (nota 76; 0 si ya era graduado). `@@unique[studentId, semesterId]`. Registro histórico: el estudiante ya no tiene matrículas |
| `Semester` | Semestres: nombre, fechas inicio/fin, activo (solo uno activo a la vez) |
| `SemesterExclusion` | Fechas excluidas de un semestre (festivos, vacaciones) |
| `SessionEditLog` | Log de ediciones de reportes de asistencia (previousState/newState en Json) |

---

## Motor de Costos

Archivo: `server/src/services/costEngine.js`

- Se ejecuta al hacer `POST /api/sessions/:id/finalize`
- Todas las clases regulares valen `effectiveUnits = 1.0` (los grupos dobles fueron eliminados del sistema). Las reposiciones grupales sí pueden definir `effectiveUnits` = "por cuántas asistencias cuenta" (sencilla = 1, doble = 2; ver nota 49)
- **Profesor (tarifa por tramo)**: `tramo(presentes_totales) × units`
  - `presentes_totales` = todos los estudiantes presentes (regulares + reposición). La reposición **ya no tiene tarifa aparte**: cada estudiante en reposición cuenta como un presente más para el tramo
  - Tramos: 1-2 → `rate_2_students`, 3 → `rate_3_students`, 4 → `rate_4_students`, 5+ → `rate_5plus_students`
  - La tarifa de tramo es un monto fijo por sesión (no por estudiante), multiplicado por effectiveUnits
- **Asistente**: `tarifa_fija × units`
- Solo sesiones REALIZADA o CANCELADA_MITAD generan costo
- Función `getBracketRate(presentCount, cfg)` en costEngine.js implementa la lógica de tramos

---

## Flujo de Asistencia (5 pasos, mobile-first)

1. Dashboard → seleccionar grupo del día
2. Step1: ¿La clase se realizó? SI → sigue / NO → motivo → guarda CANCELADA → fin
3. Step2: ¿Quién dictó? (titular por defecto, selector de sustituto, selector de asistente)
4. Step3: Lista de estudiantes con botones P/A/J/N-A (44×44px); al lado de cada estudiante se muestran las **clases vistas / adquiridas** del semestre activo; agregar reposición
5. Step4: Resumen con cálculo de pago (solo visible para ADMIN y TEACHER)

---

## Roles y Accesos

| Acción | ADMIN | TEACHER | PHYSICAL_TRAINER | ASSISTANT | PARENT |
|---|---|---|---|---|---|
| CRUD estudiantes | ✅ | ❌ | ✅ | ❌ | ❌ |
| CRUD grupos | ✅ | ❌ | ✅ | ❌ | ❌ |
| CRUD eventos | ✅ | ❌ | ✅ | ❌ | ❌ |
| Ver grupos del día | ✅ | Solo los propios | Todos | Todos | Los del hijo |
| Tomar asistencia | ✅ | Solo sus grupos | Todos los grupos | ❌ | Solo su hijo |
| Marcar clases acompañadas | ✅ | ❌ | ❌ | ✅ | ❌ |
| Ver cálculo de costos | ✅ | Solo el propio | ❌ | Solo el propio | ❌ |
| Liquidación quincenal | ✅ | ❌ | ❌ | ❌ | ❌ |
| Configurar tarifas | ✅ | ❌ | ❌ | ❌ | ❌ |
| Gestionar profesores/asistentes | ✅ | ❌ | ❌ | ❌ | ❌ |
| Aprobar inscripciones | ✅ | ❌ | ❌ | ❌ | ❌ |
| Portal hijo/a | ✅ | ❌ | ❌ | ❌ | ✅ |

### Rol PHYSICAL_TRAINER — Preparador Físico

Creado para el preparador físico de la academia. Tiene acceso operativo y de gestión, pero **no ve información económica**.

**Puede:**
- Ver todos los grupos del día (sin filtro por profesor)
- Reportar asistencia de todos los grupos
- CRUD de estudiantes y grupos
- Programar eventos (torneos/clínicas)
- Ver reportes de asistencia
- Agregar reposiciones en el flujo de asistencia

**No puede:**
- Ver liquidación de pagos (`/admin/payroll`)
- Ver configuración de tarifas (`/admin/config`)
- Gestionar cuentas de profesores o asistentes
- Aprobar inscripciones

**En el frontend:**
- Dashboard muestra botón "Gestión" en lugar de "Admin"
- Panel de gestión muestra: Estudiantes, Grupos, Eventos, Reportes
- No ve: Liquidación, Configuración, Inscripciones, Profesores, Asistentes

**Cómo crear una cuenta PHYSICAL_TRAINER:**
Desde la base de datos o el seed, crear un `User` con `role: 'PHYSICAL_TRAINER'`. No existe aún formulario en la UI para ello — hacerlo vía SQL o añadir una opción en la página de configuración admin.

---

## API Endpoints

### Públicos (sin auth)
- `GET /api/health`
- `POST /api/enrollment` — formulario de inscripción (rate limit: 5/hora)

### Auth (rate limit: 20/15min)
- `POST /api/auth/login` → `{ token, user: { id, email, role } }`
- `GET /api/auth/me`
- `PUT /api/auth/password`

### Grupos
- `GET /api/groups?today=true` — grupos del día según rol del usuario
- `GET /api/groups/:id/students`
- `POST /api/groups` (ADMIN)
- `PUT /api/groups/:id` (ADMIN)

### Sesiones
- `GET /api/sessions/check?groupId=X&date=Y` — ¿ya existe sesión?
- `POST /api/sessions` — crear sesión
- `POST /api/sessions/:id/finalize` — **doble reporte (Fase 2):** guarda el reporte del rol que llama (`reporterType` PROFESSOR/COORDINATOR) en staging y corre la consolidación. Solo cuando profesor y coordinador coinciden se escribe el `AttendanceRecord` final y se calculan costos. Re-enviar el propio reporte es una edición (guarda `SessionEditLog`). Ver nota técnica 31
- `POST /api/sessions/:id/cancel` — cancelar con motivo (elimina cost records si existían)
- `POST /api/sessions/:id/assist` — asistente marca que acompañó
- `GET /api/sessions` excluye reposiciones por defecto (`kind=REGULAR`); pasar `?kind=MAKEUP` para incluirlas

### Reposiciones grupales
- `GET /api/makeups` — lista reposiciones (TEACHER solo las propias; **ASSISTANT todas**, para marcar acompañamiento — sin la ficha de los estudiantes). Filtros: `status`, `date`, `from`, `to`
- `GET /api/makeups/:id` — detalle con participantes y asistencia
- `POST /api/makeups` (ADMIN, PHYSICAL_TRAINER) — crear: `{ date, title?, professorId, assistantId?, countsAsUnits, studentIds[] }`. Crea un `ClassSession` `kind=MAKEUP` con `effectiveUnits=countsAsUnits`
- `PUT /api/makeups/:id` (ADMIN, PF) — editar meta/participantes (recalcula costos si ya estaba reportada)
- `DELETE /api/makeups/:id` (ADMIN, PF) — eliminar (borra asistencia, costos, participantes)
- `POST /api/makeups/:id/finalize` — reportar asistencia (ADMIN/PF cualquiera, TEACHER solo si es el profesor asignado/sustituto). Reemplaza registros, recalcula costos, guarda `SessionEditLog` en ediciones
- `POST /api/makeups/:id/cancel` — cancelar con motivo
- `PUT /api/makeups/:id` con `studentIds` solo quita/agrega los que cambian (conserva el `bookedAt` de los que siguen)
- Los asistentes acompañan reposiciones vía el mismo `POST /api/sessions/:id/assist` (que ahora rechaza pisar la confirmación de otro asistente, 409, igual que la variante por grupo+fecha)
- `finalize`/`cancel`/`PUT`/`DELETE` respetan el cierre de quincena (`isSessionPeriodLocked` → 409), igual que las clases regulares

### Reposiciones en otros programas (nota 77, ADMIN/SUPERADMIN/Coordinador)
- `GET /api/external-makeups?from&to` — lista (más recientes primero)
- `POST /api/external-makeups` — `{ date, startTime 'HH:MM', credits, studentIds[], program? }` → reposición REALIZADA, todos PRESENTE, sin profesor ni pago. Fecha no futura; créditos 0.5–10 de media en media
- `DELETE /api/external-makeups/:id` — borra el registro y su asistencia

### Agendamiento público de reposiciones (nota 53)
- `GET /api/makeup-booking/:token[?purpose=REPROGRAMACION]` — **público**, sin login: estudiante, deuda (de reposiciones, o de reprogramación con `purpose`), turnos y sus reservas
- `POST /api/makeup-booking/:token/book` — reservar `{ date, slotKey, purpose? }` (`REPOSICION` por defecto | `REPROGRAMACION`)
- `DELETE /api/makeup-booking/:token/book/:sessionId` — cancelar una reserva propia (hasta 24 h antes)
- `POST /api/makeup-booking/:token/suggestions` — sugerir otro horario `{ text }`
- `GET /api/makeup-booking/admin/overview` (ADMIN/Coordinador) — agenda, estudiantes por reponer con su enlace, sugerencias
- `POST /api/makeup-booking/admin/students/:id/link` (ADMIN/Coordinador) — crea el enlace (o lo rota con `{ regenerate: true }`)
- `PATCH /api/makeup-booking/admin/suggestions/:id` (ADMIN/Coordinador) — `{ resolved }`
- `POST /api/makeup-booking/admin/agenda/participants` (ADMIN/Coordinador) — agregar un estudiante a un turno `{ date, slotKey, studentId, purpose? }` (nota 65)
- `DELETE /api/makeup-booking/admin/agenda/:sessionId/participants/:studentId` (ADMIN/Coordinador) — quitarlo del turno
- `POST /api/makeup-booking/admin/agenda/:sessionId/participants/:studentId/move` (ADMIN/Coordinador) — moverlo a otro turno `{ date, slotKey }`
- `POST /api/makeup-booking/admin/groups/:id/link` (ADMIN/Coordinador) — crea (o rota con `{ regenerate: true }`) el enlace de reprogramación del grupo
- `GET /api/makeup-booking/group/:groupToken` — **público**: grupo y sus estudiantes con clases por reprogramar (nota 64)
- `GET|POST|DELETE /api/makeup-booking/group/:groupToken/students/:studentId[/book[/:sessionId]|/suggestions]` — lo mismo que el enlace personal, para un estudiante del grupo, siempre como reprogramación

### Correo semanal de avance (nota 66)
- `GET /api/notifications/weekly-progress` (ADMIN/Coordinador) — vista previa: `{ today, semester, recipients: [{ studentId, name, to, subject, html, text, pendientes, porAgendar }], skipped, feedEnabled }`
- `GET /api/notifications/weekly-progress/feed` — lo mismo para el script de envío; header `X-Api-Key` = `NOTIFY_API_KEY` (401 si no coincide, 503 si no está configurada)
- `GET /api/notifications/graduation` (ADMIN/Coordinador) y `/graduation/feed` (`X-Api-Key`) — correo de fin de semestre a los graduados sin fecha de fin (nota 74): `{ today, semester, whatsappConfigured, recipients: [{ studentId, semesterId, name, to, graduadoEl, subject, html, text }], skipped }`

### Estudiantes — gestión de grupos
- `POST /api/students/:id/transfer` — cambiar grupo (registra historial). Body: `{ fromGroupId?, toGroupId, reason?, weekdays? }`
- `POST /api/students/:id/enrollments` — agregar a grupo adicional. Body: `{ groupId, enrollmentType?, weekdays? }`
- `PATCH /api/students/:id/enrollments/:groupId` — cambia solo los días que toma en ese grupo: `{ weekdays }` (`null` = todos) (ADMIN/SUPERADMIN/Coordinador)
- `DELETE /api/students/:id/enrollments/:groupId` — quitar de un grupo
- `DELETE /api/students/:id` — desactivar; **requiere `reason` en el body**

### Estudiantes — fecha de fin de semestre (nota 73, ADMIN/SUPERADMIN)
- `GET /api/students/:id/semester-end` — vista previa: `{ eligible, reason, suggestedDate, minDate, graduadoEl, lastClassDate, groups, reservations, existing, ledger }`
- `POST /api/students/:id/semester-end` — confirmar `{ endDate, note? }` → quita matrículas (historial `REMOVE_GROUP`), libera reservas posteriores a la fecha y crea `StudentSemesterEnd`. Si no es GRADUADO es un **cierre anticipado** (nota 76): guarda `assumedClasses` = lo que le faltaba y exige `note` (400 sin ella). 409 si es inactivo, de prueba, sin paquete o ya lo tiene; 400 si la fecha no es válida. La vista previa trae `assumedClasses`
- `DELETE /api/students/:id/semester-end` — deshacer: vuelve a matricular en los grupos de la foto que sigan activos (historial `ADD_GROUP`) y borra el registro
- `GET /api/students/semester-ends?semesterId=` (+ Coordinador) — histórico del semestre (por defecto el activo)

### Grupos
- `DELETE /api/groups/:id` — desactivar; **requiere `reason` en el body**

### Admin
- CRUD: `/api/students`, `/api/groups`, `/api/professors`, `/api/assistants`, `/api/events`
- `GET /api/enrollment/requests?status=PENDING`
- `POST /api/enrollment/requests/:id/approve`
- `GET /api/payroll?period=2025-06-1`
- `GET /api/payroll/summary?period=2025-06-1`
- `GET /api/search?q=` — buscador global ⌘K (ADMIN/SUPERADMIN/Coordinador/Recepción): estudiantes + grupos activos que coinciden
- `GET /api/reports/dashboard`
- `GET /api/reports/strategy` — Visión Estratégica (solo ADMIN/SUPERADMIN): KPIs del semestre + contadores por grupo
- `GET /api/reports/group/:id`
- `GET /api/reports/student/:id`
- `GET /api/reports/students-tracking` — Seguimiento de Estudiantes (ADMIN/SUPERADMIN/Coordinador): una fila por estudiante activo con el consumo de su paquete en el semestre
- `GET /api/reports/students-tracking/export?countAbsences=` — Excel de la misma tabla
- `POST /api/reports/students/fichas` (ADMIN/SUPERADMIN/Coordinador) — `{ studentIds }` (máx. 500) → `{ count, html }`: fichas PDF con el mismo contenido del correo semanal (nota 66)
- `GET /api/reports/second-groups?from&to` — Otros grupos (ADMIN/SUPERADMIN/Coordinador): estudiantes que asisten a un grupo distinto del principal, con veces, semanas, días y primera fecha. Ver nota 52
- `GET /api/reports/second-groups/export?minVisits&minWeeks` — Excel de la misma tabla
- `GET /api/reports/class-log?from&to&level&groupId&studentId` — "Clases dadas" (`/reporte`, ADMIN/SUPERADMIN/Coordinador/Profesor): una fila por clase REALIZADA con P/A/J y acumulado, **más las CANCELADAS** (`cancelled`, `cancellationCategory`, `cancellationReason`; columna "Cancelada" en gris, no suman al acumulado ni a `totals.classes`; `totals.cancelled` y `totals.cancelledBy {LLUVIA, OTRA, SIN_ESTUDIANTES}`). Con filtro de estudiante: sus clases y las canceladas de los grupos donde tiene registros. Tests: `tests/integration/classLog.test.js`
- `GET /api/reports/assistant/:id`
- `GET /api/reports/professor/:id`
- `GET /api/reports/class/:sessionId`
- `GET/PUT /api/config`
- `GET /api/payroll/export?period=X` — descarga Excel. ADMIN: 3 hojas (Profesores, Asistentes, Resumen). TEACHER/ASSISTANT: una sola hoja "Mi liquidación" con solo sus registros
- `GET /api/accounting/summary?from=Y-M-D&to=Y-M-D` — módulo Contabilidad (solo ADMIN/SUPERADMIN): ingresos + gastos por quincena + balance mensual + `studentsTuition` (ingresos y deudas por estudiante)
- `PATCH /api/accounting/payments/:id/verified` — marcar/desmarcar pago de estudiante como verificado (conciliado)
- `GET /api/accounting/export?from&to` — Excel de 5 hojas (Ingresos, Gastos, Gastos Operativos, Balance, Pagos Estudiantes)
- `GET /api/accounting/expenses?includeInactive=` — gastos fijos y variables registrados (con sus quincenas pagadas)
- `POST /api/accounting/expenses` — crear: `{ kind: FIJO|VARIABLE, category, concept, amount, provider?, note?, startDate+endDate? (FIJO), expenseDate (VARIABLE) }`
- `PUT /api/accounting/expenses/:id` — editar
- `DELETE /api/accounting/expenses/:id[?permanent=true]` — archivar (`active=false`) o borrar de verdad
- `PATCH /api/accounting/expenses/:id/paid` — marcar/desmarcar pagada **una** quincena: `{ period, paid }`
- `POST /api/system/import-attendance` — importar asistencia desde Excel (solo SUPERADMIN), `{ fileBase64, dryRun }` (dryRun por defecto). Ver nota 51
- `GET /api/system/export/database?format=xlsx|json` — export completo de la base de datos (ADMIN/SUPERADMIN): una hoja por tabla + diccionario de datos; contraseñas redactadas
- `GET /api/semesters` — lista semestres
- `GET /api/semesters/active` — semestre activo
- `POST /api/semesters` — crear semestre (ADMIN)
- `PUT /api/semesters/:id` — editar / activar semestre (ADMIN); valida fin ≥ inicio y fin < inicio del semestre siguiente
- `POST /api/semesters/:id/extend` — ampliar el semestre `{ endDate, dryRun }` (ADMIN; `dryRun` por defecto = vista previa con impacto en el déficit). Ver nota 67
- `DELETE /api/semesters/:id` — eliminar semestre (ADMIN)
- `POST /api/semesters/:id/exclusions` — agregar fecha excluida (ADMIN)
- `DELETE /api/semesters/:id/exclusions/:exclId` — eliminar fecha excluida (ADMIN)

### Ledger del paquete (nota 59)
- `GET /api/ledger` (ADMIN/SUPERADMIN/Coordinador/Recepción) — `{ semester, window, today, summary, ledgers }`; filtros `groupId`, `semaforo` (VERDE/AMBAR/ROJO/GRIS), `q` (nombre o documento, sin tildes). Ordenado por urgencia (déficit → por agendar → sin consolidar)
- `GET /api/ledger/makeups-progress` (ADMIN/SUPERADMIN/Coordinador) — avance de las reposiciones: `{ totals, weeks }` (nota 68)
- `GET /api/ledger/pending-export` (ADMIN/SUPERADMIN/Coordinador) — Excel de los MATRICULADOS con clases por reposición, por reprogramación y total (nota 72)
- `GET /api/ledger/debt-export?until=YYYY-MM-DD` (ADMIN/SUPERADMIN/Coordinador) — Excel "Clases que se deben" de todos los estudiantes con deuda: cuántas, por qué, cuántas cubre la programación hasta el corte y cuántas hay que convocar a reponer (nota 75)
- `GET /api/ledger/groups` (ADMIN/SUPERADMIN/Coordinador) — por grupo: plan, dadas, festivos (con fecha y motivo), lluvia, fin planeado/estimado y agregados de sus estudiantes
- `GET /api/ledger/:studentId` — un ledger (+ Profesor solo de sus grupos, Padre solo su hijo)

### Portal padres
- `GET /api/parent/children`
- `GET /api/parent/attendance/:studentId`

---

## Deploy en Railway — Pasos Completados

1. ✅ Variables de entorno configuradas en Railway
2. **Deploy automático al hacer push.** Railway reconstruye sola cuando llega un
   push a la rama que tiene configurada en Settings → Source → Branch.
   ⚠️ La instrucción anterior de apuntar Railway a `claude/ecstatic-goldberg-UpKEn`
   quedó **obsoleta**: esa rama se quedó en 2026-07-12, casi 100 commits atrás,
   mientras producción corre funcionalidad muy posterior. **No apuntar Railway a
   ella** — sería devolver el sistema meses atrás. El trabajo terminado va a `main`,
   que es lo que se despliega; si la rama configurada en Railway fuera otra,
   confirmarlo en el panel antes de asumir que un push llegó a producción.
3. El `start.sh` ejecuta automáticamente al iniciar:
   - `prisma migrate deploy` (aplica las migraciones versionadas pendientes — ver **Flujo de migraciones**)
   - `node src/scripts/seed.js` (crea admin + tarifas por defecto)
   - `node src/index.js` (inicia el servidor)

---

## Flujo de Migraciones (Prisma Migrate)

El sistema usa **migraciones versionadas** (`prisma migrate`), no `prisma db push`.
`db push` con `--accept-data-loss` podía **borrar columnas/tablas en producción
sin aviso** ante un cambio incompatible de schema — inaceptable con datos reales
de pagos. `migrate deploy` solo aplica los archivos SQL revisados que estén en
`server/src/prisma/migrations/`, en orden, y nunca borra nada por su cuenta.

- Las migraciones viven en `server/src/prisma/migrations/<nombre>/migration.sql`.
- La baseline inicial es `0_init/` (generada del schema completo con
  `prisma migrate diff --from-empty --to-schema-datamodel`).
- `migration_lock.toml` fija el provider (`postgresql`).
- `start.sh` corre `node src/scripts/ensure-baseline.js` y luego `prisma migrate deploy` en cada deploy.

### Baselining de producción — AUTOMÁTICO

La BD de producción se creó originalmente con `db push`, así que ya tiene todas
las tablas pero **no** la tabla de control `_prisma_migrations`. Si se corriera
`migrate deploy` tal cual, intentaría aplicar `0_init` (que hace `CREATE TABLE …`)
y fallaría porque las tablas ya existen.

`start.sh` resuelve esto solo con `src/scripts/ensure-baseline.js`: si detecta que
el esquema ya existe (tabla `users`) pero **no** hay historial (`_prisma_migrations`),
marca `0_init` como aplicada (`migrate resolve --applied 0_init`) y luego
`migrate deploy` aplica solo las migraciones **nuevas**. Es idempotente:

- **BD de prod existente** (esquema sin historial) → baseline `0_init`, luego aplica las nuevas.
- **BD nueva/vacía** → no baselinea; `migrate deploy` crea todo desde `0_init`.
- **BD ya baselineada** → no hace nada; aplica solo lo pendiente.

No hay que correr nada a mano (útil cuando la BD de Railway es solo red interna
y no se puede conectar desde fuera).

### Cambios de schema a futuro

1. Editar `src/prisma/schema.prisma`.
2. Generar la migración (en dev, contra una BD de desarrollo):
   `npx prisma migrate dev --name <descripcion_corta>`
   — crea el `.sql`, lo aplica en dev y regenera el client.
3. Revisar el SQL generado (¿hay `DROP`? ¿pérdida de datos? → ajustar a mano).
4. Commit del nuevo folder de migración.
5. Deploy: `start.sh` corre `migrate deploy` y aplica la nueva migración en prod.

**Nunca** volver a `db push` en producción. `db push` queda solo para prototipado
local rápido sobre una BD desechable.

---

## Pruebas Automatizadas (vitest)

Backend probado con **vitest** (`server/`). `npm test` corre todo una vez;
`npm run test:watch` en modo watch. **No requieren base de datos** — la lógica
pura se prueba directo y las rutas usan un Prisma mockeado.

- `tests/unit/` — lógica pura, sin I/O:
  - `costEngine` → tramos de `getBracketRate`, quincenas de `getPeriodForDate`/`getCurrentPeriod`
  - `dates` → conversión a America/Bogota (`bogotaDateStr`, `dbDateStr`, `bogotaToday`)
  - `schedule` → `expectedDatesForGroup` (días de la semana, exclusiones, floor/until)
  - `attendanceStats` → `absenceCounts`, `attendanceUnits`, `consumedUnits`, `roundUnits`
- `tests/integration/` — rutas con **supertest**:
  - `auth.middleware` → `authMiddleware` (401 sin/mal token, usuario inactivo) + `requireRole` (403)
  - `sessions.guards` → permisos de `POST /sessions` por cada rol (`lib/permissions.js`); `permissions`/`semesterWindow` (unit) y `makeups.flow` cubren el resto
- `tests/helpers/mockPrisma.js` — el server es CommonJS, así que los `require('../lib/prisma')`
  anidados van por el `require.cache` de Node, que **vitest no intercepta** con `vi.mock`. El
  helper inyecta un mock de Prisma en `require.cache` **antes** de importar cualquier router
  (por eso debe importarse primero en el archivo de test). Los tests configuran
  `prismaMock.<modelo>.<método>` por caso.

Si un test revela un bug real de la lógica de negocio, reportarlo antes de corregirlo.

---

## Rutas del Frontend (React Router)

| Ruta | Componente | Roles |
|---|---|---|
| `/login` | LoginPage | Público |
| `/enrollment` | EnrollmentPage | Público |
| `/` | DashboardPage | ADMIN, TEACHER, ASSISTANT |
| `/attendance/:groupId` | AttendanceFlow | ADMIN, TEACHER, PARENT |
| `/makeups/:id/attendance` | MakeupAttendancePage | ADMIN, TEACHER, PHYSICAL_TRAINER |
| `/admin/makeups` | MakeupsPage | ADMIN, PHYSICAL_TRAINER |
| `/admin/external-makeups` | ExternalMakeupsPage — Reposiciones en otros programas | ADMIN, PHYSICAL_TRAINER |
| `/admin/makeup-booking` | MakeupBookingAdminPage — Agendar reposiciones | ADMIN, PHYSICAL_TRAINER, Profesor L (solo Agenda: agregar y mover) |
| `/reponer/:token` | MakeupBookingPage — agendamiento del acudiente | Público (enlace personal) |
| `/reprogramar/:token` | MakeupBookingPage `purpose="REPROGRAMACION"` — clases no vistas por festivos/recesos | Público (mismo código personal) |
| `/reprogramar/g/:groupToken` | GroupReprogramPage — enlace de reprogramación del grupo: elegir estudiante y agendar | Público (enlace del grupo) |
| `/parent` | ParentPortalPage | PARENT, ADMIN |
| `/admin` | LedgerPage — Reposiciones y reprogramación (inicio de la gestión) | ADMIN, PHYSICAL_TRAINER, Profesor L |
| `/admin/students` | StudentsPage | ADMIN |
| `/admin/payroll` | PayrollPage | ADMIN |
| `/admin/accounting` | AccountingPage | ADMIN (SUPERADMIN por superset) |
| `/admin/strategy` | StrategyPage — Visión Estratégica | ADMIN (SUPERADMIN por superset) |
| `/admin/config` | ConfigPage | ADMIN |
| `/admin/enrollment` | EnrollmentRequestsPage | ADMIN |
| `/my-payroll` | MyPayrollPage | TEACHER, ASSISTANT — quincena propia + descarga Excel |

---

## Seguridad Implementada

- `helmet` — headers HTTP de seguridad (X-Frame-Options, HSTS, etc.)
- Rate limiting en auth (20 req/15min) y enrollment (5 req/hora)
- CORS restringido en producción
- JWT tokens de 7 días; **el middleware revalida `user.active` en BD en cada request**, así un usuario desactivado pierde acceso de inmediato (no espera a que expire el token)
- Passwords con bcrypt (12 rounds en cambio de contraseña, 10 en creación); mínimo 8 caracteres también al crear cuenta de padre en aprobación de inscripción
- Protección contra timing attacks en login
- Validación de inputs con longitudes máximas; estados de asistencia validados contra whitelist en `/sessions/:id/finalize`
- Error handler no expone detalles internos en producción
- Soft delete (campo `active`) en lugar de borrado permanente
- `UNIQUE([groupId, date])` en ClassSession previene duplicados a nivel BD

### Autorización por recurso (server-side)

- **Reportar / cancelar (clases regulares, reposiciones y festivales):** una sola función, `canReport(user, session, professorId)` en `server/src/lib/permissions.js` (reemplaza a los antiguos `canReportGroup`, `canReportMakeup` y `canReportFestival`, que no coincidían entre sí) — SUPERADMIN y Coordinador siempre; ADMIN solo MAKEUP y FESTIVAL (en clases regulares es solo-lectura); TEACHER en REGULAR si es el titular del grupo, en MAKEUP si es el profesor asignado o el sustituto, en FESTIVAL nunca; PARENT, ASSISTANT y Recepción nunca (el asistente acompaña por `/assist`). `professorIdOf(user)` resuelve el `Professor` vinculado al usuario
- **Reportes:** grupo/clase → ADMIN, PF, TEACHER; estudiante → + PARENT (solo su hijo); asistente → ASSISTANT solo el propio; profesor → TEACHER solo el propio, PF lo ve **sin montos de pago**
- **Reporte de clase:** `totalCost` solo para ADMIN o el profesor que dictó (titular o sustituto); para el resto va `null`
- **Dashboard:** `totalPayableThisPeriod` (pago de la quincena actual, agregado por `period`) solo se envía a ADMIN (`null` para los demás — no solo oculto en UI). Reemplazó al total mensual
- **`GET /config/rates`:** tarifas legibles por ADMIN y TEACHER (para el preview de pago en el flujo de asistencia); `GET/PUT /config` completo sigue siendo solo ADMIN
- **`GET /groups/:id/students`:** PARENT solo si tiene un hijo inscrito en ese grupo

### Nota sobre `npm audit` (xlsx)

`xlsx` reporta 2 advisories (prototype pollution y ReDoS) que aplican **solo al parsear** archivos xlsx no confiables (`XLSX.read`). Este sistema solo **genera** archivos Excel desde datos de la BD (`XLSX.write`) y nunca parsea archivos subidos, por lo que las rutas vulnerables no son alcanzables. No hay fix disponible upstream.

---

## Páginas Admin Pendientes de Construir

Las siguientes páginas admin están en el menú pero aún no tienen implementación completa:

- `GroupsPage.jsx` — CRUD de grupos (crear con horario, días, cancha, nivel)
- `ProfessorsPage.jsx` — CRUD profesores con creación de usuario
- `AssistantsPage.jsx` — CRUD asistentes con creación de usuario
- `EventsPage.jsx` — Torneos/clínicas
- `ReportsPage.jsx` — Reportes exportables PDF/Excel

---

## Reglas de negocio del paquete

> **Fuente de verdad.** Estas reglas son decisiones cerradas del cliente y **prevalecen** sobre cualquier nota técnica de abajo que las contradiga. El detalle completo, los casos de prueba y el plan de implementación (tareas T1–T10) están en `docs/brief-implementacion.md`. `buildLedger` (T4, nota 58), su cargador `loadLedgers` y los endpoints `/api/ledger` (T5, nota 59) son **la única definición** de estado, consumo, reposición, calendario y déficit: desde T6 (nota 60) todas las pantallas y rutas leen de ahí y los motores anteriores se borraron.

### 0. Decisiones de negocio (cerradas)

| # | Tema | Regla |
|---|---|---|
| D1 | Cancelación OTRA | Causa de la Escuela. Cada estudiante del grupo al que le tocaba ese día gana una reposición (cuenta en `reposicion.otras`). No consume paquete. |
| D2 | Cancelación SIN_ESTUDIANTES | Causa del alumno. Consume una clase a cada estudiante del grupo al que le tocaba ese día (cuenta en `consumidas.ausentes`), sin crear registros: es derivado. No genera reposición. |
| D3 | JUSTIFICADA en FESTIVAL | No consume y no genera reposición. |
| D4 | Ventana del semestre | Una clase o reposición cuenta para el semestre si su fecha está en `[semester.startDate, siguienteSemestre.startDate)`. Si no hay semestre posterior, no hay límite superior. `Semester.endDate` se usa solo para proyecciones ("alcanza antes del cierre"). |
| D5 | Suspensión | Congela el paquete. Entre `suspendedFrom` y `suspendedUntil` (inclusive): una AUSENTE no consume, no se le esperan clases, y lluvia, OTRA, SIN_ESTUDIANTES y festivos de ese período no le aplican. Un PRESENTE sí consume siempre (asistió de verdad). |
| D6 | % de asistencia | `presentes / (presentes + ausentes)`. JUSTIFICADA y N/A fuera del denominador. Es un indicador de comportamiento, no del paquete. |
| D7 | Estado por pago | PREINSCRITO = sin pagos. INSCRITO = pago parcial (0 < pagado < valor del plan). MATRICULADO = pagado ≥ valor del plan. La asistencia no cambia el estado. GRADUADO, SUSPENDIDO, PRUEBA e INACTIVO se mantienen con su prioridad actual. |
| D8 | Alertas individuales | Eliminadas en T6 (`/alerts/attendance`, `services/attendanceAlerts.js`, pestaña "Individuales"). Las reemplaza la pantalla del ledger. |
| D9 | Días que toma el estudiante | Se registran en la matrícula: `StudentEnrollment.weekdays`. N/A deja de ser la fuente; queda como excepción puntual. |
| D10 | Quién entra al Cumplimiento | Todo estudiante activo, no de prueba, con paquete > 0, sin importar su estado de pago. |
| D11 | Fecha de fin de semestre | El admin confirma que un estudiante se retira y registra la fecha (entre la clase con que completó el paquete —o su última clase registrada— y hoy). Sale de todos sus grupos y de las listas de asistencia; queda como registro histórico. El ledger sigue contando sus clases hasta esa fecha con la foto de sus matrículas, así que sus cifras no cambian. Nota 73. **Cierre anticipado** (nota 76): si aún le faltan clases (no es 🎓 GRADUADO), las que le faltan se **dan por vistas** en la fecha del cierre (`assumedClasses`, motivo obligatorio): queda GRADUADO y sale del conteo de reposiciones y reprogramación. No aplica a inactivos, de prueba ni sin paquete. |

**Reglas que no cambian y se mantienen tal como están:** la falta sin justificar consume la clase; N/A no cuenta para nada; festivos y recesos no se reponen (se reprograma el calendario); una reposición doble vale 2; las faltas solo cuentan desde `classesStartDate`.

### 1. Especificación del ledger (`server/src/services/studentLedger.js`)

#### 1.1 Entradas de la función pura `buildLedger(input)`

```js
{
  student:     { id, name, isTrial, active, classesAcquired, previousClasses,
                 classesStartDate, suspendedFrom, suspendedUntil },
  enrollments: [{ groupId, enrolledAt, weekdays /* [0..6] | null */,
                  group: { id, code, active, createdAt,
                           lunes, martes, miercoles, jueves, viernes, sabado, domingo } }],
  records:     [{ status, attendanceType, justification,
                  session: { id, date, kind, status, effectiveUnits, groupId } }],
  sessions:    [{ id, groupId, date, kind, status, cancellationCategory, consolidationStatus }],
               // sesiones REGULAR de SUS grupos dentro de la ventana
  scheduled:   [{ sessionId, date, effectiveUnits }],
               // MakeupParticipant en sesiones kind=MAKEUP status=PROGRAMADA
  exclusions:  ['YYYY-MM-DD', ...],
  window:      { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' | null },   // D4
  semesterEnd: 'YYYY-MM-DD',
  today:       'YYYY-MM-DD',
  tuition:     { totalPaid, expectedTotal }                        // para D7
}
```

Todas las fechas se comparan como cadenas `YYYY-MM-DD` (hora de Bogotá, helpers de `lib/dates.js`).

#### 1.2 Predicados internos (una sola definición cada uno)

| Nombre | Definición |
|---|---|
| `inWindow(date)` | `window.from ≤ date` y (`window.to` nulo o `date < window.to`) |
| `suspended(date)` | `suspendedFrom` y `suspendedUntil` existen y `suspendedFrom ≤ date ≤ suspendedUntil` |
| `absenceCounts(date)` | (`classesStartDate` nulo o `date ≥ classesStartDate`) y `!suspended(date)` |
| `floor(enrollment)` | máximo de `enrolledAt`, `group.createdAt`, `classesStartDate` (como fecha) |
| `takesDay(enrollment, date)` | `enrollment.weekdays` nulo → el grupo tiene ese día; si no → `weekday(date) ∈ weekdays` |
| `isMine(enrollment, date)` | `group.active` y `takesDay` y `date ≥ floor(enrollment)` y (sin `endedAt` o `date ≤ endedAt`: matrícula cerrada por fin de semestre, D11) y `!suspended(date)` y `date ∉ exclusions` |
| `units(session)` | `effectiveUnits > 0 ? effectiveUnits : 1` |
| `isMakeup(record)` | `attendanceType === 'REPOSICION'` o `session.kind === 'MAKEUP'` |
| `heldOn(groupId, date)` | existe sesión de ese grupo y fecha con `status` REALIZADA o CANCELADA (cualquier categoría) |
| `round1(n)` | redondeo a un decimal (`roundUnits` actual) |

Solo se consideran `records` y `sessions` con `inWindow(date)`.

#### 1.3 Campos de salida y fórmula de cada uno

**paquete**
- `adquiridas = classesAcquired`
- `previas = previousClasses`
- `total = adquiridas + previas`

**consumidas**
- `presentes` = Σ `units(session)` de registros PRESENTE con `!isMakeup` (kind REGULAR o FESTIVAL)
- `ausentes` = Σ `units(session)` de registros AUSENTE con `!isMakeup` y `absenceCounts(date)` **+ 1 por cada sesión CANCELADA · SIN_ESTUDIANTES** de sus grupos con `isMine(enrollment, date)` y sin registro del estudiante en esa sesión (D2)
- `reposicionesVistas` = Σ `units(session)` de registros con `isMakeup` y (PRESENTE, o AUSENTE con `absenceCounts`)
- `total = round1(presentes + ausentes + reposicionesVistas)`
- `excedente = max(0, total − paquete.total)`

**noConsumen**
- `justificadas` = número de registros JUSTIFICADA (cualquier sesión)
- `na` = número de registros NO_APLICA

**reposicion** (derecho que la Escuela debe ofrecer)
- `lluvia` = número de sesiones CANCELADA · LLUVIA, kind REGULAR, de sus grupos, `date ≤ today`, `isMine`
- `otras` = igual con categoría OTRA (D1)
- `justificadas` = número de registros JUSTIFICADA con `session.kind === 'REGULAR'`, `attendanceType === 'REGULAR'` y `absenceCounts(date)` (una J en festival o en reposición no suma: D3 y C2)
- `derecho = lluvia + otras + justificadas`
- `repuestas = consumidas.reposicionesVistas` (una falta a la reposición la pierde y salda la deuda)
- `pendientes = round1(min(max(0, derecho − repuestas), pendientes.total))`
- `agendadas` = Σ `effectiveUnits` de `scheduled`
- `porAgendar = max(0, pendientes − agendadas)`
- `items` = lista de origen `{ type: 'RAIN'|'OTHER'|'JUSTIFIED', date, groupCode }` y `repuestasItems` = `{ date, label, units, absent }` (mismo formato que usaba el antiguo `computeMakeupDebt`, ya eliminado)

**calendario** (reprogramación)
- `festivos` = número de fechas en `exclusions` con `date ≤ today`, `isMine` ignorando la condición `date ∉ exclusions`, y `!heldOn(groupId, date)`. Un estudiante en dos grupos el mismo día suma por cada grupo.
- `sobranteReposicion = max(0, repuestas − derecho)`
- `recuperables = round1(min(max(0, festivos − sobranteReposicion), max(0, pendientes.total − reposicion.pendientes)))`
- `items` = `{ date, groupCode, reason }`

**pendientes** (necesidad: lo que hace falta para llegar a pagadas = vistas; siempre suma)
- `total = max(0, round1(paquete.total − consumidas.total))`
- `from` = `today` si no tiene registro con fecha `today`; si lo tiene, el día siguiente
- `restantesEnSemestre` = número de fechas `d` con `from ≤ d ≤ semesterEnd`, para algún enrollment `isMine(enrollment, d)`, sin repetir fecha por grupo
- `cubreCalendario = min(total, restantesEnSemestre)`
- `resto1 = total − cubreCalendario`
- `agendadasAplicadas = min(resto1, reposicion.agendadas)`
- `resto2 = resto1 − agendadasAplicadas`
- `porAgendar = min(resto2, max(0, reposicion.pendientes − agendadasAplicadas))`
- `deficit = resto2 − porAgendar`
- **Invariante:** `total === cubreCalendario + agendadasAplicadas + porAgendar + deficit`

**sinConsolidar**
- `clases` = número de fechas esperadas (`isMine`, `date ≤ today`) para las que no existe sesión de ese grupo con `status === 'REALIZADA'` ni `status === 'CANCELADA'`
- `conflictos` = número de sesiones de sus grupos con `consolidationStatus === 'MISMATCH'` y `isMine`

**proyeccion**
- `n = ceil(max(0, pendientes.total − reposicion.agendadas))`
- `fin` = la n-ésima fecha `isMine` a partir de `from`, buscando hasta 400 días; `null` si `n = 0` o no alcanza
- `excedeSemestre = fin > semesterEnd`

**asistencia** (comportamiento, D6)
- `presentes` = número de registros PRESENTE (todas las sesiones)
- `faltas` = número de registros AUSENTE con `absenceCounts(date)`
- `justificadas = noConsumen.justificadas`
- `tasa = presentes + faltas > 0 ? round((presentes / (presentes + faltas)) × 100) : null`

**status** (prioridad de arriba hacia abajo)
1. INACTIVO si `!active`
2. SUSPENDIDO si `suspended(today)`
3. PRUEBA si `isTrial`
4. GRADUADO si `paquete.total > 0` y `pendientes.total === 0`; `graduadoEl` = fecha del registro con el que `consumidas.total` alcanzó `paquete.total` (recorrido cronológico)
5. MATRICULADO si `tuition.expectedTotal` no es nulo y `totalPaid ≥ expectedTotal`
6. INSCRITO si `totalPaid > 0`
7. PREINSCRITO

`tuitionStatus` = el mismo cálculo sin el paso 4 (para Contabilidad y Visión Estratégica, como hoy).

**semaforo** (para la UI; se calcula en el servidor para que haya uno solo)
- GRIS si `status ∈ {GRADUADO, PRUEBA, SUSPENDIDO, INACTIVO}`
- ROJO si `paquete.total === 0`, o `pendientes.deficit > 0`, o `sinConsolidar.clases ≥ 3`
- AMBAR si `reposicion.porAgendar > 0` o `sinConsolidar.clases > 0`
- VERDE en otro caso

#### 1.4 Cargador `loadLedgers({ studentIds?, groupIds?, semester })`

Una sola pasada: estudiantes activos con `enrollments.group`, registros con sesión dentro de la ventana, sesiones REGULAR de sus grupos en la ventana, participaciones PROGRAMADA, exclusiones, semestres (para calcular `window.to`), sumas de pago y tarifas (`getTuitionConfig`). Devuelve `{ semester, window, ledgers: [...] }`. Sin semestre activo devuelve `ledgers: []`.

#### 1.5 Endpoints nuevos

| Método y ruta | Roles | Devuelve |
|---|---|---|
| `GET /api/ledger` | ADMIN, SUPERADMIN, PHYSICAL_TRAINER, RECEPTION | `{ semester, summary, ledgers }` con filtros `groupId`, `semaforo`, `q` |
| `GET /api/ledger/:studentId` | los anteriores + TEACHER (solo sus grupos) + PARENT (solo su hijo) | un ledger |
| `GET /api/ledger/groups` | ADMIN, SUPERADMIN, PHYSICAL_TRAINER | por grupo: plan, dadas, festivos, lluvia, fin estimado, y agregados de sus estudiantes (`deficit`, `porAgendar`, `sinConsolidar`) |

`summary` = sumas de `paquete.total`, `consumidas.total` (topadas en el paquete), `pendientes.*` y conteo por semáforo, sobre estudiantes con `paquete.total > 0` (D10). RECEPTION y TEACHER reciben el ledger sin `tuition`.

---

## Comandos Útiles

```bash
# Desarrollo local
cd server && npm run dev       # Backend en :3000
cd client && npm run dev       # Frontend en :5173 (con proxy a :3000)

# Base de datos (dev)
cd server && npm run db:migrate      # aplica migraciones (prisma migrate deploy)
cd server && node src/scripts/seed.js

# Tests backend (vitest — no requieren BD, usan mocks)
cd server && npm test                # corre todo una vez
cd server && npm run test:watch      # modo watch

# Build producción
cd client && npm run build
```

> La ruta del schema (`src/prisma/schema.prisma`) está declarada en
> `server/package.json` (`prisma.schema`), así que **ningún** comando de Prisma
> necesita `--schema`.

---

## Notas Técnicas Importantes

1. **CostRecord FK:** `professorId` y `assistantId` son ambos nullable. Solo uno tiene valor según `payeeType`. No usar `payeeId` genérico (causaba error en PostgreSQL).

2. **classUnits:** Los grupos dobles fueron eliminados. Todo grupo se crea con `classUnits = 1.0` y toda sesión regular finaliza con `effectiveUnits = 1.0`. La columna `classUnits`/`effectiveUnits` y el estado `CANCELADA_MITAD` se conservan en el schema solo por compatibilidad con datos históricos; ya no se generan. Las reposiciones grupales siguen usando `effectiveUnits` como "por cuántas asistencias cuenta".

3. **Quincenas:** `period` se almacena como `"2025-06-1"` (primera) o `"2025-06-2"` (segunda). Función `getPeriodForDate()` en costEngine.js.

4. **Offline:** localStorage key `stmc_pending_sessions`. Auto-sync cuando `navigator.onLine` vuelve a true.

5. **useAuth.jsx** tiene JSX (usa `<AuthContext.Provider>`), debe tener extensión `.jsx` no `.js`.

6. **Token JWT:** almacenado en `localStorage` con key `stmc_token`. El cliente (`api/client.js`) lo agrega automáticamente en cada request como `Authorization: Bearer ...`.

7. **Motor de costos — tarifa por tramo:** El pago al profesor ya no es por estudiante individual sino por tramo (2, 3, 4, 5+). La función `getBracketRate(count, cfg)` en costEngine.js retorna la tarifa plana para ese tramo. El campo `CostRecord.rate` almacena esta tarifa de tramo (no es por estudiante).

8. **Desactivación con motivo:** `DELETE /api/students/:id` y `DELETE /api/groups/:id` ahora **requieren** `{ reason: "..." }` en el body. La UI muestra un modal. Los modelos tienen `deactivationReason` y `deactivatedAt`.

9. **Modal CSS:** Las clases `.modal-overlay` y `.modal-content` están en `index.css`. El modal se cierra al hacer clic fuera del contenido (stopPropagation en el contenido).

10. **Export Excel:** `GET /api/payroll/export?period=X` retorna un `.xlsx` binario. El frontend usa `fetch` raw (no `api.get`) para obtener el blob y disparar la descarga con `URL.createObjectURL`.

11. **Semestres:** Solo puede haber un semestre activo a la vez. Al activar uno, los demás se desactivan automáticamente. Los reportes no filtran aún por semestre automáticamente — se puede pasar `from`/`to` manualmente.

12. **StudentGroupHistory:** Se registra automáticamente en los endpoints de `/transfer`, `/enrollments` (POST y DELETE). actionType: `TRANSFER` | `ADD_GROUP` | `REMOVE_GROUP`.

13. **Edición de reportes de asistencia:** Re-finalizar una sesión REALIZADA/CANCELADA_MITAD es una edición. El flujo de asistencia detecta la sesión existente (vía `/sessions/check`), precarga el reporte propio **completo** — asistencia, y también **asistente y quién dictó** desde el `ClassReport` del rol (no de la sesión: `ClassSession.assistantId` solo se llena al consolidar MATCHED; `/check` resuelve los nombres de esos ids sueltos) — y salta al paso 3 con banner "Editando reporte" + tarjeta "🤝 Asistente: X · ✏️ Editar" que regresa al paso 2. El backend reemplaza **todos** los AttendanceRecord (deleteMany + createMany) para que el último reporte sea la única fuente de verdad, guarda `SessionEditLog` y recalcula costos. El historial de ediciones se ve en Reportes → Clase.

14. **Botones P/A/J:** las clases CSS de estado son en inglés (`.present/.absent/.justified`) — el mapeo está en `STATUS_CLASS` de Step3Students.jsx. La opción seleccionada lleva además `.selected` (escala + sombra) y las no seleccionadas `.dim`.

15. **Reposiciones grupales (módulo):** Una reposición es un `ClassSession` con `kind=MAKEUP` y `groupId=null`. El admin o PF la crea en `/admin/makeups` asignando fecha, profesor, asistente (opcional), estudiantes (`MakeupParticipant`) y **"por cuántas asistencias cuenta"** (`effectiveUnits`). Luego se reporta su asistencia con el mismo motor de costos (`MakeupAttendancePage` → `POST /makeups/:id/finalize`). El pago al profesor = `getBracketRate(presentes) × effectiveUnits` (todos los participantes cuentan como REGULAR, no reposición). Como genera `CostRecord`, aparece automáticamente en liquidación quincenal y en el reporte de profesor (que ahora incluye sesiones con `makeupProfessorId`/`substituteProfessorId`). El `GET /sessions` normal las **excluye** (filtra `kind=REGULAR`). **Flujo completo (como una clase normal):** el **coordinador** la crea → le aparece al **profesor titular** en su Dashboard, separada en "Reposiciones por reportar" (fecha ≤ hoy, con aviso de pago suspendido por reporte tardío) y "Próximas reposiciones" (informativas) → le aparece al **asistente** en su vista del día, en la sección "🔁 Reposiciones del día" con el mismo toggle de acompañamiento (badge "Asignada a ti" si el coordinador lo asignó; visible también en días excluidos del semestre, donde no hay clases regulares) → el profesor la reporta y corre el motor de costos. **Auto-validación del asistente:** al asignarlo en la creación/edición, el coordinador ya declaró su parte de la triple coincidencia, así que se estampa `coordinatorValidated*` desde ahí; si el profesor reporta ese mismo asistente el pago queda PAYABLE en cuanto el asistente confirme, y si lo cambia la validación se limpia y vuelve a la cola de Validación.

16. **Pago en Dashboard admin:** muestra el **pago de la quincena actual** (`totalPayableThisPeriod`, agregado por `period` = `getCurrentPeriod()`), no el total mensual. La liquidación es quincenal en todo el sistema.

17. **Gestión de profesores (`ProfessorsPage`):** además de crear/desactivar, el admin puede **editar** el nombre y **gestionar la cuenta de acceso** de un profesor existente. `PUT /api/professors/:id` acepta `{ name?, active?, email?, password? }`: si el profesor no tiene `User`, crea uno (`role: TEACHER`); si ya lo tiene, actualiza email y/o contraseña (bcrypt 10 rounds, mín. 8 caracteres, valida email único). `GET /api/professors` incluye `user.email` para mostrar el estado de la cuenta.

18. **Clases vistas / adquiridas:** `Student.classesAcquired` (Int, lo fija el admin en `StudentsPage`) = clases compradas. En el flujo de asistencia (Step3), `GET /groups/:id/students` devuelve además `classesSeen` (asistencias `PRESENTE` del estudiante dentro del **semestre activo**, o histórico total si no hay semestre activo) y `classesAcquired`, y se muestran como `vistas/adquiridas` al lado de cada estudiante. El estado `NO_APLICA` no cuenta como clase vista (ver nota 45).

19. **Sin grupos dobles:** El sistema ya no maneja clases dobles. Grupos se crean con `classUnits = 1.0`, las sesiones regulares finalizan con `effectiveUnits = 1.0` y ya no se genera el estado `CANCELADA_MITAD` ni el toggle "¿se canceló a la mitad?". Las columnas/enum se conservan solo para datos históricos.

20. **Responsive:** El layout es mobile-first pero la columna de contenido (`--page-max` en `index.css`) se ensancha por breakpoints: 480px (móvil) → 680px (≥768px) → 820px (≥1024px). `.action-bar` y `.modal-content` usan la misma variable. `.module-grid` (dashboard admin) y `.card-grid` (grupos del día) aumentan columnas en pantallas anchas.

21. **Roles Coordinador y Recepción:** El rol `PHYSICAL_TRAINER` se muestra como **"Coordinador"** en la UI (`ROLE_LABELS` en `client/src/utils/roles.js`); el valor del enum no cambió. Rol nuevo `RECEPTION`: entra directo a `/admin/students`, crea/edita estudiantes y gestiona el registro de pagos (el antiguo `PATCH /students/:id/payment-status` fue **eliminado**: el estado de pago ahora se deriva de los pagos, ver nota 44). Cuentas de ambos se crean en `/admin/users` (`/api/users`, solo ADMIN).

22. **Estados de estudiante:** `studentStatus` derivado server-side (`services/studentStatus.js`, ver nota 44): INACTIVO / SUSPENDIDO / PRUEBA / MATRICULADO / INSCRITO / PREINSCRITO. Suspensión (`POST /students/:id/suspend`, ADMIN/Coordinador): fechas+razón obligatorias, mín. 15 días, no excede el semestre; el suspendido desaparece de rosters vía `notSuspended()` (`lib/filters.js`) y reaparece al vencer. `POST /:id/unsuspend` levanta antes.

23. **Pago suspendido por reporte tardío:** una clase no reportada el mismo día (America/Bogota, `lib/dates.js`) genera CostRecord `SUSPENDED_LATE`. `firstReportedAt` se estampa SOLO en el primer finalize (editar no re-suspende). Desbloqueo: `POST /sessions/:id/unlock-payment` (solo ADMIN, botón en PayrollPage). Alerta in-app: `GET /alerts/pending-reports` + banner rojo en Dashboard. Histórico protegido (`firstReportedAt` null → nunca tardía).

24. **Triple coincidencia asistentes (con auto-validación):** el pago del asistente queda PAYABLE solo cuando coincide la información del asistente, el profesor y el coordinador. **Todo lo que coincide se valida automáticamente**: en clase REGULAR consolidada (`consolidationStatus=MATCHED`, doble reporte) profesor y coordinador ya coincidieron en el asistente, así que basta `assistantConfirmedId == assistantId` (regla en costEngine, unit-testeada). En reposiciones, si quien reporta es ADMIN/PF/SUPERADMIN se estampa `coordinatorValidated*` automáticamente (su reporte ES la info del coordinador); si reporta el TEACHER y cambia el asistente, la validación previa se limpia. `POST /sessions/:id/validate-assistant` queda como vía manual (reposiciones reportadas por profesor, sesiones legadas, override); la cola `/admin/validation` ("Validación Asistentes") marca "Validada automáticamente" (`autoValidated` en `/sessions/validation-queue`). Corte `assistant_match_start_date` (SystemConfig, seed): sesiones anteriores siguen PAYABLE.

25. **Festivales:** `ClassSession kind=FESTIVAL` (`/api/festivals`, UI `/admin/festivals` + `/festivals/:id/attendance`). Multi-profesor vía `FestivalProfessor`; pago igualitario = `festivalRate` para cada participante (costEngine branch, siempre PAYABLE). Participantes en `MakeupParticipant`. **P y A cuentan como clase vista; J no** — regla centralizada en `services/attendanceStats.js` y aplicada en groups/reports/parent. TEACHER solo reporta festivales donde participa.

26. **Alertas de lluvia y preinscritos:** `GET /alerts/rain`: grupos con ≥`rain_alert_threshold` (SystemConfig, default 3) canceladas por LLUVIA. `GET /alerts/preinscritos`: grupos con estudiantes 📝 PREINSCRITOS (estado derivado); alerta con 2 o más en el grupo (pestaña "Preinscritos" en `/admin/alerts`). Las alertas individuales de asistencia (`/alerts/attendance`, `services/attendanceAlerts.js`, pestaña "Individuales") **se eliminaron (D8, T6)**: las reemplazan el ledger y el semáforo (`/parent/children` ahora trae `semaforo` y `ledger`).

27. **Políticas:** texto único en `client/src/utils/policies.js`. Primer ingreso del PARENT al portal → `PoliciesModal` bloqueante (checkbox + aceptar) → `POST /auth/accept-policies` fija `User.policiesAcceptedAt`. `/auth/login` y `/me` exponen el campo.

28. **Cancelación estructurada:** `/cancel` de sesiones/reposiciones/festivales exige `cancellationCategory` (LLUVIA/SIN_ESTUDIANTES/OTRA; texto libre solo OTRA). "No dicté la clase yo" (toggle en Step2): exige quién dictó + observación obligatoria (`dictatedByOwner/notDictatedNote`), visible en Reportes → Clase y en la cola de validación.

29. **Rol SUPERADMIN (Liquidación v2, Fase 1):** rol nuevo, **superset de ADMIN**. En el backend, `requireRole()` (`middleware/auth.js`) lo deja pasar por cualquier gate automáticamente; en el frontend, `RequireAuth` (App.jsx) y la nav de `AppShell` lo tratan igual. Solo un SUPERADMIN puede crear/gestionar cuentas ADMIN/SUPERADMIN en `/admin/users` (`manageableRoles()` en `routes/users.js` — un ADMIN no puede escalar). El **seed** asegura que exista: crea la cuenta raíz (`ADMIN_EMAIL`) como SUPERADMIN, y si ya existía como ADMIN la asciende. La separación "ADMIN solo-lectura de reportes / SUPERADMIN edita" se completa en la Fase 2 (junto con las vistas de solo-lectura); en la Fase 1 SUPERADMIN ya puede editar todo lo que editaba ADMIN.

30. **Profesor sin festivales (Liquidación v2, Fase 1):** el profesor **no reporta festivales** (ni ve la tarjeta "Festivales pendientes" ni la ruta `/festivals/:id/attendance` ni `GET /festivals`). El coordinador/admin los reporta. El profesor que **participa** en un festival igual cobra: su `CostRecord` sale en la quincena, independiente de quién reportó. El profesor **conserva** el reporte de **reposiciones asignadas** a él.

31. **Doble reporte + consolidación (Liquidación v2, Fase 2):** cada clase regular tiene **dos reportes independientes en staging** — `ClassReport` (`reporterType` PROFESSOR|COORDINATOR, `@@unique[sessionId, reporterType]`) + `ClassReportAttendance` (P/A/J por estudiante). `POST /sessions/:id/finalize` ya **no** escribe directo al `AttendanceRecord`: escribe el reporte del rol que llama (TEACHER→PROFESSOR, PHYSICAL_TRAINER→COORDINATOR, SUPERADMIN debe mandar `reporterType`) y luego corre `services/consolidation.js` → `consolidateSession()`:
    - **PENDING** (falta uno): sin `AttendanceRecord` ni costo; `ClassSession.status` queda PROGRAMADA.
    - **MATCHED** (coinciden P/A/J por estudiante + quién-dictó + asistente; la **justificación no se compara**): escribe el `AttendanceRecord` consolidado (fuente de verdad), pone `status=REALIZADA`, corre `costEngine` → **pago habilitado**.
    - **MISMATCH**: guarda `ClassSession.consolidationDiff` (Json con el detalle por estudiante), borra `AttendanceRecord`/`CostRecord`, y genera **alerta de conflicto** (`GET /alerts/report-conflicts`, banner en Dashboard + página `/admin/conflicts`). Ambos ajustan su reporte hasta coincidir. **Caso de tiempos** (traslado entre los dos reportes): si un estudiante divergente ya no está inscrito en el grupo, `/report-conflicts` anota `leftGroup {actionType, changedAt}` (leído de `StudentGroupHistory`, respuesta no persistida) y la página de Conflictos muestra "📤 ya no en el grupo (fecha)" + sugerencia; en el flujo de asistencia (Step3) esa fila sale con badge y botón **✕ quitar** (antes exclusivo de reposiciones) para que quien la tenga en su reporte pueda converger. No cambia ninguna regla: la comparación y el roster-presente siguen igual.
    `ClassSession.consolidationStatus` (PENDING/MATCHED/MISMATCH) + `consolidatedAt`. `firstReportedAt` se estampa en el **primer** reporte (cualquier rol) para la regla de pago tardío. La función pura `diffReports()` está unit-testeada; el flujo se validó contra Postgres real.

32. **ADMIN solo-lectura de reportes (Fase 2):** `canReportGroup()` ya **no** admite ADMIN ni PARENT — solo TEACHER (su grupo, reporte PROFESSOR), PHYSICAL_TRAINER (reporte COORDINATOR) y SUPERADMIN. ADMIN ve los reportes en Reportes → Clase (que ahora incluye ambos `reports` + `consolidationStatus`/`diff`) pero no edita; el home de ADMIN redirige a `/admin` (no al dashboard de asistencia). La ruta `/attendance/:groupId` ahora es `['TEACHER','PHYSICAL_TRAINER']` (SUPERADMIN por superset).

39. **Borrado permanente + wipe de clases (limpieza para datos reales):** `DELETE /students/:id/permanent` y `DELETE /groups/:id/permanent` (solo ADMIN/SUPERADMIN, body `{confirm:true}`) borran de verdad al estudiante/grupo con **todos** sus registros dependientes en una transacción (el grupo también borra sus sesiones y la actividad asociada; el historial de grupo se desvincula, no se borra). En la UI son botones rojos "Eliminar definitivamente" que exigen escribir el nombre/código. La lógica del wipe de clases se extrajo a `services/wipeClassData.js` (compartida por el script y el endpoint `POST /system/wipe-classes`, **solo SUPERADMIN**, body `{confirm:"BORRAR CLASES"}`); UI: "Zona de peligro" en `/admin/config` (solo Superadmin). Todo verificado contra Postgres real (sin huérfanos; catálogo intacto).

33. **Script de limpieza de clases (Fase 2):** `node src/scripts/wipe-class-data.js` (requiere `CONFIRM_WIPE=YES` o `--yes`) vacía `ClassSession`, `ClassReport(+Attendance)`, `AttendanceRecord`, `CostRecord`, `SessionEditLog`, `FestivalProfessor`, `MakeupParticipant`, `PayrollApproval`, **conservando** usuarios, estudiantes, grupos, profesores, asistentes, semestres y config. Para el arranque limpio de semestre. **Hacer backup antes** (ver Backups de BD).

34. **Ciclo de pago y cierre de quincena (Liquidación v2, Fase 3):**
    - **"Pago realizado"**: `CostRecord.paidAt/paidById`. `PATCH /payroll/records/:id/paid` (ADMIN) marca/desmarca un costo pagado (bloqueado si la quincena está cerrada). "pago realizado" = `paidAt` fijado.
    - **Coherencia Liquidación ↔ Validación:** `GET /payroll` y `/payroll/summary` corren `refreshAssistantPayStatus(period)` (ADMIN), que re-sincroniza el `payStatus` de los pagos de asistente con la regla vigente de triple coincidencia (misma que la cola de Validación, `assistantMissing`), corrigiendo `CostRecord` que quedaron `PENDING_MATCH` de antes de la auto-validación **sin borrarlos** (conserva approvedAt/paidAt; si vuelve a PENDING limpia la aprobación). No toca SUSPENDED_LATE ni quincenas cerradas. Así ambas vistas cuentan lo mismo. La página `/admin/validation` se titula "Validación Asistentes".
    - **Vista de calendario (Liquidación):** toggle Lista/Calendario en `/admin/payroll`. `GET /payroll/calendar?from&to` (ADMIN) devuelve las clases del rango con código, profesor, presentes, costo del profesor, estado, cancelación, `dictatedByOwner` y reposiciones. `PayrollCalendar.jsx` las agrupa en malla **semana × horario × día** con tarjetas de color (verde realizada, rojo lluvia, gris otra cancelación) y filtros client-side por profesor/nivel/grupo; al tocar una abre el detalle de la clase (`GET /reports/class/:sessionId`, `ClassDetailModal` exportado — la vista Lista también lo abre al tocar una clase del detalle). Los selectores de quincena muestran las fechas de inicio y fin (`periodLabel` en `utils/periods.js`) y preseleccionan la quincena en curso. El enum `PayrollLogAction` incluye APPROVE/UNAPPROVE/HOLD/UNHOLD/BULK_* (migración `20260717010000` defensiva) — antes el log fallaba tras aprobar con un falso "Datos inválidos".
    - **Aprobación por clase (Liquidación v3):** flujo secuencial **Pendiente → Aprobado → Pagado** para profesores Y asistentes. `CostRecord.approvedAt/approvedById` (Validar) y `heldAt/heldById` (Retener, excluye el pago). Solo se aprueba un PAYABLE (verde = coincidencia total; rojo = conflicto PENDING_MATCH/SUSPENDED_LATE, no aprobable). No se puede pagar sin aprobar. Endpoints: `PATCH /payroll/records/:id/approved`, `.../held`, `POST /payroll/records/bulk {ids, action: approve|unapprove|hold}` (para "Validar todo" por beneficiario y selección masiva). `/summary` devuelve `progress {total, validated, approved, paid, held, conflict, pending}` (barra) y `pendingApprovalCount` por beneficiario. `POST /payroll/close` exige que no queden PAYABLE sin decidir (aprobar/retener). Migración `20260716010000_cost_record_approval` (defensiva).
    - **Arrastre de suspendidos**: al **cerrar**, los `CostRecord` `SUSPENDED_LATE` mueven su `period` a la siguiente quincena (`getNextPeriod()` en costEngine) con `carriedFromPeriod` para trazabilidad → reaparecen en la nómina siguiente.
    - **Cierre de quincena**: `POST /payroll/close` (ADMIN). Exige que no queden pagos `PENDING_MATCH`. **El cierre es el último paso del ciclo y certifica el desembolso** (decisión del cliente: primero se paga, después se cierra), así que estampa `paidAt/paidById` en todo lo `PAYABLE` aprobado que aún no lo tenga (log `BULK_PAY` con `reason: 'cierre de quincena'`); los **retenidos** (`heldAt`) quedan fuera a propósito y ya no se cuentan como pagados en la foto (`totalHeld` en el Json `snapshot`). Sin esto los registros quedaban aprobados-pero-no-pagados **para siempre** —la quincena cerrada ya no admite marcarlos (`loadEditableRecord` → 409)— y `GET /payroll/my-semester` los seguía mostrando al profesor/asistente como "Pendiente (semestre) · habilitado, sin pagar" mientras el admin los daba por listos. Congela una foto por profe/asistente en `PayrollClosureLine` (clases, pagado, arrastrado), arrastra los suspendidos, y crea `PayrollClosure(locked=true)` + `PayrollLog(CLOSE/CARRY_OVER)`. Mientras `locked`, **no se puede editar** reportes/costos de ese período (guard `isSessionPeriodLocked` en `lib/payrollLock.js`, aplicado en `/sessions/:id/finalize|cancel|unlock-payment` → 409). `POST /payroll/reopen` (ADMIN) desbloquea (log `REOPEN`; no revierte arrastres). `GET /payroll/closure?period=` da el estado. Todo en `PayrollPage` (botón por clase "Marcar pago realizado", "Cerrar/Reabrir quincena", badges de pagado/arrastrada). La vieja "Aprobar liquidación" (`PayrollApproval`) quedó reemplazada por el cierre en la UI.
    - **Migraciones defensivas**: por el `db push` heredado en prod, las migraciones usan `ADD COLUMN/CREATE ... IF NOT EXISTS` y `ensure-baseline.js` auto-revierte migraciones fallidas para que `migrate deploy` las reintente. Escribir migraciones futuras igual de defensivas.

35. **Autoservicio profesor/asistente:** en **Reporte** (`/reporte`, `ReportePage`) al tocar una clase se abre un modal con el detalle P/A/J por estudiante de esa sesión (`GET /reports/class/:sessionId`); el listado ya venía filtrado a los grupos del profesor. **Mi Quincena** (`MyPayrollPage`, TEACHER/ASSISTANT) muestra las clases separadas en pendientes por pago / ya pagadas / retenidas, navega quincenas y añade una fila de KPIs del **acumulado del semestre** (`GET /payroll/my-semester`: suma los `CostRecord` propios cuya sesión cae dentro del semestre activo, separando pagado/pendiente/retenido).

36. **Registro de pagos del estudiante:** modelo `StudentPayment` (`studentId`, `paymentDate`, `method` enum `PaymentMethod` TRANSFERENCIA/EFECTIVO/WOMPI/BOLD, `amount`, `receivedById/receivedByName` = usuario logueado que registra, `note?`). Un estudiante tiene 0..N pagos. **Historial independiente** del estado Inscrito/Matriculado (no lo modifica). Endpoints en `students.js`: `GET/POST /students/:id/payments` (ADMIN/SUPERADMIN/RECEPTION), `DELETE /students/:id/payments/:paymentId` (solo ADMIN/SUPERADMIN). UI: sección "Registro de pagos" en la ficha del estudiante (`StudentsPage`), visible solo a Recepción/Admin/Superadmin. Migración `20260712050000_student_payments` (defensiva).

43. **Visión Estratégica (`/admin/strategy`, solo ADMIN/SUPERADMIN):** tablero gerencial de una pantalla sobre `GET /reports/strategy`, agregado server-side para el **semestre activo** (o últimos 90 días sin semestre). KPIs: estudiantes activos/nuevos, **ocupación global y por grupo** (base: ✅ matriculados + 🔵 inscritos frente al cupo; los 📝 preinscritos se reportan aparte y NO ocupan cupo — mismo criterio de "activos" que Grupos/Horarios: los conteos `_count.enrollments` de `/groups` y `/groups/export` filtran `student.active`), asistencia promedio (P vs A, J no penaliza), conversión de matrícula (matriculados vs inscritos; excluye `isTrial`), cumplimiento de clases (realizadas vs canceladas, lluvia aparte), riesgo de deserción (alertas roja/amarilla de `attendanceAlerts`), clases de prueba pendientes, y finanzas (ingresos = **todos** los `StudentPayment` del sistema sin filtro de fecha — decisión del cliente: los pagos pertenecen al semestre en curso aunque se reciban antes de su inicio — menos gasto causado = `CostRecord` PAYABLE por fecha de clase del período **+ gastos operativos** de las quincenas del período (`payrollAccrued`/`operatingAccrued` en la respuesta, para que la cifra no contradiga a Contabilidad); retenidos aparte — criterio de causación de Contabilidad). Tabla **"Contadores por grupo"**: código+nivel, profesor, inscritos/cupo, barras de ocupación y asistencia, realizadas y canceladas; orden alfanumérico.

42. **Clase de prueba:** `Student.isTrial` (migración `20260715010000` defensiva). En el paso 3 del flujo de asistencia, el menú "Agregar estudiante de reposición" ofrece **"🧪 Clase de prueba (estudiante nuevo)"** → campo de texto con el nombre → `POST /students/trial` (TEACHER/PF/ADMIN/SUPERADMIN; crea `{name, isTrial:true, classesStartDate:hoy}`, sin grupos) y se agrega a la lista como REPOSICION con badge "🧪 prueba". **Anti-duplicados**: si ya existe una prueba ACTIVA con el mismo nombre normalizado (minúsculas/sin tildes/espacios colapsados) el endpoint la **reutiliza** (`reusedExisting: true`, 200) en vez de crear otra; además, mientras se escribe el nombre (≥3 letras) el formulario sugiere estudiantes existentes (de prueba o regulares) para tocarlos y usarlos en lugar de duplicar. Duplicados históricos se depuran a mano ("Eliminar definitivamente" en la ficha). Al ser un Student real, la doble consolidación y el motor de costos lo tratan como un presente más. En `StudentsPage` se ve con badge "🧪 Prueba" (lista y ficha) y el modal de edición permite desmarcar `isTrial` para convertirlo en estudiante regular. Export incluye columna "Clase de prueba".

41. **Fecha de inicio de clases + orden alfanumérico de grupos:** `Student.classesStartDate` (@db.Date, migración `20260714020000` defensiva) se pregunta en el formulario de creación (default: hoy en Bogotá; también editable) y actúa como **piso adicional** de las clases esperadas en las alertas de asistencia (`attendanceAlerts.js`: max(enrolledAt, group.createdAt, classesStartDate)). Los listados de grupos que alimentan desplegables se ordenan **alfanuméricamente por código** ("G2" < "G10") con `lib/sort.js` (`compareCodes`, locale es + numeric): `GET /groups`, `/groups/export`, `/groups/schedule`, `/enrollment/groups` y las opciones de ReportePage. El Dashboard reagrupa por horario en el cliente, así que no le afecta.

40. **Módulo de Contabilidad (`/admin/accounting`, solo ADMIN/SUPERADMIN):** cinco pestañas (la de **Pagos Estudiantes** en la nota 44; la de **Fijos y variables** en la nota 50). **Ingresos** = `StudentPayment` del rango, con KPI de total/verificado/sin verificar, desglose por medio de pago (conciliación bancaria y arqueo de efectivo) y checkbox **"Verificado"** por pago (`StudentPayment.verifiedAt/verifiedById/verifiedByName`, `PATCH /accounting/payments/:id/verified`, con auditoría de quién/cuándo). **Gastos** = `CostRecord` agrupado por quincena: causado (PAYABLE), pagado (`paidAt`), pendiente de pago, retenido (SUSPENDED_LATE/PENDING_MATCH) y estado del cierre. **Balance** = ingresos vs gastos por mes calendario con resultado neto acumulado y margen, con el gasto desglosado en **nómina de clases + gastos operativos** (`payrollAccrued`/`operatingAccrued`; `expensesAccrued` sigue siendo la suma). **Criterio contable:** gastos por *causación* (todo PAYABLE es compromiso, pagado o no); los retenidos NO entran al balance; el flujo de caja (pagado) se muestra aparte. Lógica pura en `services/accounting.js` (unit-testeada); ruta `routes/accounting.js` con `requireRole('ADMIN')` a nivel de router. Export Excel de 5 hojas (`GET /accounting/export`). Rango por defecto: el semestre activo (presets Este mes / Mes anterior / Semestre + fechas libres). Migración `20260714010000_payment_verification` (defensiva).

38. **Validación de datos + aceptación de políticas (flujo público):** reemplaza el módulo "Inscripciones". Página pública `/validar` (`ValidationPage`, sin shell): el acudiente entra con el **documento del estudiante** (`POST /validation/lookup`, sin auth, rate-limit), ve al estudiante **y sus hermanos** (mismo acudiente o teléfono), corrige **solo contacto** (email/WhatsApp/acudiente/fecha nac.; nombre y documento bloqueados) y acepta las políticas (`POST /validation/submit`). El submit re-deriva la familia en el servidor y solo actualiza esos ids; estampa `Student.validatedAt` + `policiesAcceptedAt`. Control para la Escuela: `/admin/enrollment` ahora es `ValidationAdminPage` (ADMIN/Coordinador/Recepción) con el enlace para compartir, KPIs y lista validados/pendientes (`GET /validation/status`). Migración `20260712060000_student_validation` (defensiva). Nota: sin segundo factor (solo el documento) por decisión del usuario. `routes/validation.js` va montado **sin** `authMiddleware` global (público); `/status` aplica auth inline.

37. **Rol Recepción (ampliado):** Recepción **crea y edita** estudiantes (`POST /students`, `PUT /students/:id` — pero **nunca** activa/desactiva: el PUT ignora `active` para RECEPTION; suspender/desactivar/cambiar grupo siguen siendo ADMIN/Coordinador) y gestiona el **registro de pagos**. Además **ve** Horarios y Grupos (`/admin/groups` en modo lectura: `canEdit` la excluye, así que no ve botones de mutación). No accede a nada más. En `StudentsPage`: `canManage` (ADMIN/SUPERADMIN/Coordinador) para acciones avanzadas vs `canEdit` (= `canManage` + Recepción) para crear/editar.

44. **Estados de estudiante v2 + Pagos Estudiantes (rediseño):** el estado ya **no** sale del checkbox manual `paymentComplete` (columna legacy, sin uso) sino que se **deriva** en `services/studentStatus.js` de los datos reales: **PRUEBA** (isTrial), **PREINSCRITO** (registrado, sin pagos), **INSCRITO** (pago parcial: 0 < pagado < valor del plan — regla D7 de "Reglas de negocio del paquete"; la asistencia ya no cambia el estado), **MATRICULADO** (pago completo: `StudentPayment` acumulado ≥ valor esperado), más SUSPENDIDO/INACTIVO que ganan prioridad. **Valor esperado** = `classesAcquired × (tarifa_plan / tuition_plan_classes)` según categoría por edad: **ADULTO** (≥ `tuition_adult_age`, **16** — decisión del cliente; migración `20260716020000` corrige el 18 sembrado antes) → `tuition_adult_total` (2.789.000 por 40 clases); **PEQUEÑO** → `tuition_child_total` (2.425.000 por 40 clases). Tarifas en SystemConfig (seed + `/admin/config`, sección "Matrícula de estudiantes"). `attachStudentStatus(students)` decora listas con `studentStatus`, `missingBirthDate` y `tuition {category, expectedTotal, totalPaid, balance}` en 2 queries agregadas; `stripTuition(list, role)` quita los montos para roles sin acceso económico (solo ADMIN/SUPERADMIN/RECEPTION los ven; PARENT solo los de su hijo). Aplica en `/students`, `/groups/:id/students`, `/groups/schedule`, `/search`, `/parent/children`, `/makeups/:id`, `/festivals/:id` y la Visión Estratégica. **Íconos únicos en todo el sistema** (`client/src/utils/studentStatus.jsx`): ✅ Matriculado · 🔵 Inscrito · 📝 Preinscrito · 🧪 Prueba · ⏸️ Suspendido · ⛔ Inactivo — siempre junto al nombre (lista/ficha de estudiantes, roster de asistencia, reposiciones, festivales, malla de horarios, buscador ⌘K, portal padres). **Error de fecha de nacimiento**: un estudiante regular activo sin `birthDate` no tiene tarifa → `missingBirthDate` con ⚠️ en todas las vistas, contador+filtro "Sin fecha de nacimiento" en StudentsPage, y `POST /students` la exige (400); `/students/trial` no. **Pagos Estudiantes**: 4.ª pestaña de `/admin/accounting` y 4.ª hoja del export — por estudiante activo: estado, categoría, clases adquiridas, valor esperado, pagado y **saldo pendiente** (deuda contra el plan completo, no depende del rango). El export de estudiantes incluye las mismas columnas solo para roles con dinero (Coordinador exporta sin montos). Sin migración de schema (todo derivado). Unit tests en `tests/unit/studentStatus.test.js`. **Backfill de fechas de nacimiento**: si el Excel subido a Importar **no** trae la hoja "Consolidado Matrícula" pero alguna hoja tiene columnas NOMBRE COMPLETO + FECHA DE NACIMIENTO (p. ej. la hoja PRE-INSCRITOS del archivo de inscripciones), `importFromBuffer` entra en modo `birthdates` (`parseBirthDates`/`importBirthDates` en `enrollmentImport.js`): empareja por documento (o nombre normalizado) y rellena **solo** las fechas faltantes, nunca pisa una existente; dryRun previsualiza y lista los no encontrados (unit tests en `tests/unit/birthdateImport.test.js`).

46. **Clases del semestre anterior + faltas desde el inicio de clases:**
    - **`Student.previousClasses`** ("clases pendientes del semestre pasado", columna `previous_classes`, migración `20260712025850`): las fija **solo ADMIN/SUPERADMIN** vía `POST /students/:id/previous-classes` (`{amount}` incrementa; acepta negativos para corregir) — el Coordinador ya no puede. **Suman al total de adquiridas** en: la ficha (`/students/:id/report` → `summary.classesAcquired`), el roster del flujo de asistencia (`GET /groups/:id/students` devuelve `classesAcquired` ya sumado, así Step3 muestra `vistas/(actuales+previas)`), el KPI "Asistencias adquiridas" del panel de gestión (`/reports/home`) y el export de estudiantes (columnas "Clases semestre anterior" y "Total clases"). NO entran al valor de matrícula (`tuition.expectedTotal` sigue usando solo `classesAcquired`: las previas ya se pagaron el semestre pasado).
    - **Las inasistencias solo cuentan desde `classesStartDate`**: regla central `absenceCounts(sessionDate, classesStartDate)` en `services/attendanceStats.js` — una AUSENTE anterior a la fecha de inicio de clases del estudiante no es falta real: no suma faltas, sale del denominador del % de asistencia y **no consume paquete** (la AUSENTE de festival solo cuenta como "clase vista" desde el inicio; `isSeenRecord` acepta ahora `sessionDate/classesStartDate` opcionales). Aplicada en: `/students/attendance-summary` (lista), `/students/:id/report` (ficha), `/reports/student|group|professor`, `/reports/home` (asistencias efectivas + distribución), `/reports/strategy`, `/parent/attendance/:studentId`, `GET /groups/:id/students` (`classesSeen`), `attachStudentStatus` (un festival previo al inicio ya no convierte a un PREINSCRITO en INSCRITO) y las alertas de asistencia (el conteo de "vistas"; las clases esperadas ya tenían el piso en `classesStartDate`, nota 41). PRESENTE siempre cuenta aunque sea anterior al inicio (asistió de verdad). Sin `classesStartDate` todo cuenta como antes. Unit tests en `attendanceStats`, `studentStatus` y `attendanceAlerts`.

52. **Semestre completado, panel del coordinador y desvío por festivos:** todo derivado, sin migración (`services/semesterProgress.js`, unit-testeado).
    - **Semestre completado** (desde la nota 55: estado **🎓 GRADUADO**, y cuenta lo **consumido** = vistas + faltas, no solo lo visto) = clases vistas (regla canónica de `attendanceStats`, con unidades) ≥ `classesAcquired + previousClasses` (paquete > 0, no prueba). `GET /groups/:id/students` **oculta** a esos estudiantes del roster (flag `semesterCompleted`; `?includeCompleted=true` los devuelve). Step3 manda `?date=` de la clase que se reporta: solo cuentan las sesiones **anteriores**, así quien terminó justo en esa clase sigue visible al editar su reporte. Badge "🎓 Semestre completado" en `StudentsPage` (lista y ficha) y 🎓 en el Seguimiento de Estudiantes, vía `GET /alerts/semester-completed` (ADMIN/Coordinador/Recepción).
    - **Criterio de reposición:** definido en "Reglas de negocio del paquete" (`reposicion` = lluvia + OTRA + justificadas; los festivos son `calendario`, no reposición). Esta nota ya no lo repite.
    - **Panel del coordinador** (`components/CoordinatorStudentsPanel`; desde la nota 54 vive **solo** en el Panel de gestión `/admin`, ya no en el inicio "Grupos del día") sobre `GET /alerts/coordinator`: `makeups` = clases de **reposición** por agendar **≥ 3** (lluvia + justificadas − repuestas; los festivos no cuentan aquí; los que ya completaron no entran) y `nearEnd` = les faltan **1 a 3** clases para completar el paquete, con fecha estimada de su última clase (`projectEndDate`: n-ésima clase programada de sus grupos saltando festivos, **sigue más allá del fin del semestre** y marca `endsBeyondSemester`). Umbrales en `MAKEUP_ALERT_THRESHOLD` / `SEMESTER_END_THRESHOLD`. (Las alertas individuales de `/admin/alerts` están obsoletas y se eliminan: D8, nota 26.)
    - **Plan de 40 clases por grupo (20 si es de un solo día):** el plan de cada grupo es de `tuition_plan_classes` clases (SystemConfig, 40), contadas desde el inicio del semestre — no "las que alcancen en el calendario". Los grupos con **un solo día a la semana** tienen la mitad (20; `planForGroup` en `semesterProgress.js`), así que `plan` por grupo puede diferir del `plan` base de la respuesta. `plannedEnd` = clase 40 sin festivos ni pérdidas; `estimatedEnd` = faltan `plan − dadas` clases desde hoy (mañana si la de hoy ya está dada), saltando fechas excluidas — esto recupera automáticamente lluvia y cualquier clase no dictada; `delayDays` = estimada − plan. Función `holidayDeviationForGroup` (opciones `plan/given/rain/givenToday/todayStr`).
    - **Calendario por grupo** (`/admin/alerts` → pestaña "Calendario", `GET /alerts/holidays`, ADMIN/Coordinador): cada grupo contra su plan de 40: festivos / fechas excluidas que caen en sus días dentro del plan (con fecha y motivo), lluvia, `extraVsBest` (cuánto más pierde que el grupo menos afectado) y fecha final estimada.
    - **Avance de grupos** (Reportes → pestaña "Avance de grupos", `GroupsProgress.jsx`, `GET /reports/groups-progress`, ADMIN/SUPERADMIN/Coordinador; `computeGroupsProgress`): una tarjeta por grupo con **inicio del plan** (primera clase del calendario del semestre), **fecha estimada final** (nota anterior), **clases dadas** (`ClassSession` REALIZADA a hoy) de las 40 del plan, **no dadas por festivos y recesos** (a hoy, indicando las que faltan por venir) y **no dadas por lluvia**, más barra de avance (dadas / plan). Al tocar la tarjeta se despliegan los estudiantes del grupo (activos, no de prueba, no suspendidos) con vistas/paquete, % de avance coloreado contra el ritmo del grupo (verde ≥ −10 pts, amarillo ≥ −25, rojo menos), por reponer (lluvia + justificadas) y fecha estimada de fin. `computeStudentProgress` ahora proyecta la fecha de fin de **todo** estudiante con clases por ver (antes solo los "por terminar") y devuelve `pct`. Al final del reporte, **tabla resumen ordenable** ("¿dónde poner el esfuerzo?"): % avance, dadas, faltan, festivos, lluvia, estudiantes con reposición, clases por reponer (suma de sus estudiantes; un estudiante en 2 grupos cuenta en ambos), retraso en días y fin estimado, con fila de totales; orden inicial por clases por reponer.

47. **Diccionario de datos + export completo de la BD:** el diccionario vive en `server/src/services/dataDictionary.js` (en inglés: cada tabla, columna, tipo SQL, nulabilidad, clave y significado de negocio, más los 14 enums). De ahí salen dos cosas: (a) `docs/database-dictionary.md`, generado con `cd server && npm run docs:dictionary` (**archivo generado — no editar a mano**; incluye convenciones, índice por área, diagrama ER en mermaid derivado de las FK declaradas y la sección de export), y (b) el **export completo de la base de datos**: `GET /api/system/export/database?format=xlsx|json` (ADMIN/SUPERADMIN), botón "⬇️ Exportar base de datos" en la sección **Base de datos** de `/admin/config`. El Excel trae hoja *Overview* (filas por tabla), *Data Dictionary*, *Enums* y **una hoja por tabla** con las columnas en el orden del diccionario; el JSON es el mismo volcado como respaldo lógico. Las columnas marcadas `sensitive` (hoy `users.password_hash`) salen siempre como `[REDACTED]`. Lógica de lectura/serialización en `services/databaseExport.js` (Decimal→número, `date`→`YYYY-MM-DD`, timestamp→ISO, Json→texto en Excel). `tests/unit/dataDictionary.test.js` parsea `schema.prisma` y **falla si un modelo/columna/enum cambia sin documentarse** (guardia anti-deriva); `tests/integration/databaseExport.test.js` cubre el gate de rol, los formatos y la redacción.

48. **Seguimiento de Estudiantes (Reportes → Estudiantes):** la pestaña *Estudiantes* de `/admin/reports` dejó de ser un selector de un estudiante y es ahora una **tabla de todos los estudiantes activos** con el consumo de su paquete de clases en el semestre activo (o el rango `from/to`): Documento · Nombre (con su ícono de estado) · Grupo · **Adq.** (adquiridas + pendientes del semestre anterior, nota 46) · **Asist.** · **Aus.** (solo desde `classesStartDate`, nota 46) · **Just.** · **N/A** (nota 45) · **Rep.** (sesión `kind=MAKEUP` o registro `REPOSICION`) · **Lluvia** (clases de sus grupos canceladas por LLUVIA, informativa) · **Total** · **% Avance** con barra semáforo. Columnas ordenables, filtros de búsqueda/grupo/nivel/estado, fila de totales y cards en móvil. **Dos lecturas de "consumida"**: el interruptor "las faltas consumen clase" (encendido por defecto) suma las ausencias al Total — el estudiante pagó la clase y no vino; apagado cuenta solo lo efectivamente visto (asistencias + reposiciones, la regla canónica de `attendanceStats`). El interruptor se resuelve en el cliente, sin volver al servidor. Al tocar una fila se abre el detalle clase por clase (`/reports/student/:id`), que reemplazó al viejo `StudentReport`. **Fichas PDF** (desde la nota 66, **mismo contenido que el correo semanal**): el botón 📄 por fila (y "🖨️ Fichas PDF (N)" para todo lo filtrado) pide `POST /reports/students/fichas` (tandas de 100) — el servidor arma cada ficha con `buildStudentFicha` (`services/progressEmail.js`), que comparte con el correo `reportParts` y los bloques HTML (avance, reposiciones, detalle clase a clase con "Qué significa", reglas, aviso de inconsistencias, fin del semestre); cambia solo el encabezado (documento, grupo, profesor, estado) y no lleva saludo ni enlace de agendamiento. Datos: ledger + `loadProgressInputs` (`services/progressReportData.js`, compartido con el correo), ventana del semestre (D4). `printFichas` carga el documento en un iframe oculto (`srcdoc`) y lo manda a imprimir — el navegador hace el PDF con *Guardar como PDF*, así que **no se agregó ninguna librería de PDF**. **En celulares y tabletas** (Safari de iPhone/iPad, Chrome de Android) imprimir un iframe —o una pestaña abierta desde la app— imprime la página completa de la app (la lista con las tarjetas de todos los estudiantes, ~22 páginas), así que ahí `printFichas` muestra la ficha **encima de la página** (`showFichasOverlay`, capa `#stmc-print-root` a pantalla completa con barra "🖨️ Imprimir / Guardar PDF · Cerrar") y una regla `@media print` oculta todo lo demás (`body > *:not(#stmc-print-root)`), así lo impreso es solo la ficha. La impresión la dispara el toque de la persona. En el computador sigue el iframe. Backend: `GET /reports/students-tracking(/export)` en `routes/reports.js` (3 queries agregadas + `attachStudentStatus`, sin montos de matrícula en la respuesta) con la lógica de conteo pura en `services/studentTracking.js`; tests en `tests/unit/studentTracking.test.js` y `tests/integration/studentsTracking.test.js`.

49. **Reposiciones sencillas y dobles — las unidades cuentan asistencias, no solo pago:** al programar una reposición el coordinador declara "por cuántas asistencias cuenta" (`ClassSession.effectiveUnits`: **sencilla = 1, doble = 2**, con presets en `/admin/makeups`). Ese valor ya movía el pago del profesor (`getBracketRate(presentes) × effectiveUnits`) pero **no** se aplicaba al consumo del paquete del estudiante: una reposición doble sumaba 1 sola clase vista. Ahora la regla es central en `services/attendanceStats.js` — `attendanceUnits(session)` (unidades de la sesión, 1 si no hay dato válido: clases regulares, festivales y sesiones legadas), `seenUnits(record, session, classesStartDate)` (0 si no es clase vista, si no las unidades) y `roundUnits()` (las unidades admiten 0.5, así que los acumulados se redondean a un decimal) — y se aplica en **todo lo que consume paquete**: roster del flujo de asistencia (`GET /groups/:id/students` → `classesSeen`), ficha del estudiante (`/students/:id/report`), `/reports/student/:id`, portal de padres, columna **Rep.** y **Total** del Seguimiento de Estudiantes (`services/studentTracking.js`), KPI "asistencias efectivas" de `/reports/home` (suma las unidades *extra* de las sesiones con `effectiveUnits > 1` sobre el `count` base) y las **alertas de asistencia** (`deviation = expected − seen − na`, donde una reposición doble descuenta 2). Los **porcentajes de asistencia** (P vs A) y los conteos de faltas NO se ponderan: son tasas de comportamiento, no consumo — un ausente a una reposición doble sigue siendo **1 falta**. Tests: `attendanceStats` (`attendanceUnits`/`seenUnits`/`roundUnits`), `studentTracking`, `attendanceAlerts` e integración `makeupUnits.test.js`.

50. **Gastos fijos y variables (Contabilidad — 3.ª pestaña, "🧾 Fijos y variables"):** los gastos de la academia que no salen de la liquidación de clases se registran a mano en `/admin/accounting` (solo ADMIN/SUPERADMIN, mismo gate de router). Modelo `OperatingExpense` con dos naturalezas:
    - **FIJO** — el monto es **por quincena** y se causa en **cada** quincena que toque la vigencia `[startDate, endDate]`; `endDate` vacío = vigente indefinidamente. Si la vigencia arranca o termina a mitad de quincena, esa quincena cuenta **completa** (no se prorratea por días — decisión explícita: un arriendo quincenal no se parte).
    - **VARIABLE** — gasto de una sola vez, cargado a la quincena de su `expenseDate` (el `period` se deriva en el servidor).
    Nueve categorías (`OperatingExpenseCategory`: arriendo, servicios, nómina administrativa, mantenimiento, implementos, transporte, marketing, impuestos/seguros, otro) para el desglose. El **pago se marca por quincena** (`OperatingExpensePayment`, `@@unique[expenseId, period]`), así que un fijo puede estar pagado en una quincena y pendiente en la siguiente; `PATCH /accounting/expenses/:id/paid` rechaza (400) una quincena en la que el gasto no se causa. "Eliminar" **archiva** (`active=false`): deja de causarse pero el histórico se conserva; `?permanent=true` borra de verdad (la marca de pago cae por cascada).
    La expansión es **lógica pura** en `services/accounting.js` — `periodBounds(period)`, `expenseCoversPeriod(expense, period)` (solapamiento de rangos para FIJO, igualdad de quincena para VARIABLE) y `expandOperatingExpenses(expenses, periods)` → ocurrencias + agregados por quincena/mes/categoría — así que las definiciones se guardan una vez y el rango de la vista decide cuántos cobros se ven. Entra a **todos** los agregados de gasto: `/accounting/summary` (clave `operating`), la pestaña **Gastos** (KPI "Gasto causado total" = nómina + operativos, con su tabla por quincena), el **Balance** (columnas Nómina de clases / Fijos y variables), la hoja **Gastos Operativos** del export y la **Visión Estratégica** (nota 43). El cierre de quincena (`payroll/close`) **no** los bloquea: no son parte de la liquidación a profesores. Migración `20260910010000_operating_expenses` (defensiva). Tests: `tests/unit/accounting.test.js` (`periodBounds`, `expenseCoversPeriod`, `expandOperatingExpenses`, `buildBalance` con el 4.º argumento) y `tests/integration/accounting.routes.test.js` (CRUD, validaciones, gate de rol, marca de pago) + `strategy.test.js`.

53. **Agendamiento público de reposiciones (`/reponer/:token`):** el acudiente agenda las reposiciones de su hijo **sin login y sin formulario**, con un **enlace personal** (`Student.bookingToken`, código aleatorio de 24 caracteres; migración `20261023010000_makeup_booking`, defensiva). Pensado como puente hasta la plataforma completa con cuentas.
    - **Turnos** (`services/makeupBooking.js`, lógica pura unit-testeada): viernes 5:15–6:00 y 6:00–6:45 p. m.; sábado 1:30–2:15 y 2:15–3:00 p. m. (una cancha, 45 min). Cupo **8** (antes 6; migración `20261108010000_makeup_capacity_8`), **todos los niveles comparten turno**, cada turno vale **una clase regular** (`effectiveUnits = 1`). Se ven 14 días hacia adelante, saltando las fechas excluidas del semestre. Se reserva hasta **2 h antes** y se cancela hasta **24 h antes**. Desde la nota 62 los turnos, el cupo y las ventanas se cambian en `/admin/config` (las constantes `SLOT_*` son solo los valores por defecto).
    - **Cuánto puede reservar** = clases **de reposición** (lluvia + justificadas; los festivos no dan derecho a reservar desde la nota 54) (`computeMakeupDebt`, nota 52; acepta `{ studentIds }` para calcular uno solo) − reposiciones `PROGRAMADA` en las que ya está (las agendadas aún no bajan la deuda porque no se han visto).
    - **Cada turno reservado es una reposición normal**: la primera reserva crea un `ClassSession kind=MAKEUP` con `bookingSlot` (`@@unique[date, bookingSlot]`) **sin profesor**; cada reserva es un `MakeupParticipant` con `bookedAt`. La reserva corre en transacción `Serializable` con reintentos, así que reservas simultáneas no pasan del cupo (validado contra Postgres con 7 reservas a la vez por el último cupo). Si se cancela la última reserva, la reposición vacía se borra. El acudiente solo cancela lo que **él** reservó (`bookedAt`); lo que programó la Escuela no.
    - **Coordinación** (`/admin/makeup-booking`, ADMIN/Coordinador, menú "📅 Agendar reposiciones"): pestaña **Agenda** (turnos con quién reservó, alerta de turnos sin profesor y selector de profesor → `PUT /makeups/:id`; desde ahí sigue el flujo de reposiciones de siempre: panel del profesor, asistencia, costos), **Enviar enlaces** (estudiantes con deuda; crea el enlace y lo envía por **WhatsApp** — enlace `wa.me` con el mensaje listo, **sin conexión de API** —, **correo** — `mailto:` — o copia el mensaje; "Cambiar enlace" invalida el anterior) y **Sugerencias** (lo que pidieron los acudientes cuando nada les servía, con botón "Atendida").
    - Tests: `tests/unit/makeupBooking.test.js` e `tests/integration/makeupBooking.test.js`.

54. **Reposición vs. recuperar por calendario + Cumplimiento en el Panel de gestión:** lo que le falta a un estudiante se separa en dos conceptos (`splitDebt` en `services/semesterProgress.js`, unit-testeado; todo derivado, **sin migración ni cambios de datos**: ningún registro se borra o reescribe, solo cambia cómo se lee):
    - **Clases de reposición** (`pending`) = canceladas por **LLUVIA** + **JUSTIFICADAS** − reposiciones vistas (sesión MAKEUP o registro REPOSICION, con unidades). La Escuela las **programa**: alimentan la alerta "3+ clases de reposición", el agendamiento público (`/reponer/:token`, nota 53), la pestaña Enviar enlaces y "por reponer" de Avance de grupos.
    - **Clases por recuperar por calendario** (`calendar`) = **festivos y recesos** (fechas excluidas ya pasadas en días de su grupo). **No se reponen**: el calendario regular se corre y las devuelve (la proyección de fin ya salta las exclusiones). Se muestran en azul, aparte.
    - **Orden de descuento**: lo repuesto baja primero la reposición; si vio más de las que debía, el excedente también recupera festivos (una clase vista es una clase vista). Ambas cifras se topan en lo que le queda del paquete (reposición primero).
    - **Reglas de conteo** (aplican a ambas): los días de la semana en que el estudiante solo tiene **N/A** no le generan lluvia ni festivo (`notMyDays`); un festivo en el que el grupo igual tuvo clase (o ya contó como lluvia) no cuenta; una fecha excluida cargada dos veces cuenta una vez (y `POST /semesters/:id/exclusions` ya rechaza duplicados, 409). Un estudiante en dos grupos el mismo día suma por cada grupo (pierde dos clases).
    - **Trazabilidad**: `computeMakeupDebt` devuelve `items` (cada clase de origen: tipo RAIN/JUSTIFIED/HOLIDAY, fecha, grupo, motivo de la exclusión) y `madeUpItems` (reposiciones vistas). `GET /students/:id/makeup-debt` (ADMIN/SUPERADMIN/Coordinador/Recepción) los expone y la ficha del estudiante los lista **antes del historial de asistencia** en dos bloques: "Clases de reposición" y "Por recuperar por calendario".
    - **Cumplimiento ("¿damos las clases que pagaron?")**: **regla vigente: D10** — entra todo estudiante activo, no de prueba, con paquete > 0, sin importar su estado de pago (reemplazó a la regla anterior de matriculados/inscritos, T6). `GET /alerts/coordinator` devuelve `summary` — estudiantes con paquete, completaron, clases **pagadas** (adquiridas + previas), **dadas** (vistas, topadas en el paquete), faltan, % — y de dónde saldrá lo que falta: `coveredByCalendar` (clases regulares que quedan en SUS días hasta el cierre, sin festivos ni días N/A: `classesLeftInSemester`), `makeupPending`, `calendarPending` y `shortfall` (lo que **no alcanza** antes del cierre = faltan − calendario que queda, por estudiante). Listas: `shortfall` (no alcanzan), `makeups` (3+ de reposición), `nearEnd`. `computeStudentProgress` ahora también respeta los días N/A en la fecha estimada de fin. UI: tarjeta "🎯 Cumplimiento" + "📋 Estudiantes que requieren atención" en el **Panel de gestión** (`/admin`, ADMIN/SUPERADMIN/Coordinador); se quitó del inicio.
    - Tests: `tests/unit/studentLedger.test.js`, `tests/integration/semesterCompleted.test.js`, `groupsProgress.test.js`.

55. **Las faltas consumen la clase + estado 🎓 GRADUADO con fecha de fin de semestre:** una sola definición de "le quedan" en todo el sistema (decisión del cliente: la falta sin justificar se pierde — no se repone — así que también gasta la clase del paquete). Todo derivado, **sin migración ni cambios de datos**.
    - **Consumo del paquete** (`consumptionFromRecords` / `loadConsumption` en `services/semesterProgress.js`, unit-testeado): `consumed` = clases vistas (PRESENTE, o AUSENTE en festival) + **faltas sin justificar** (AUSENTE en clase regular o reposición), con unidades y solo desde `classesStartDate`. JUSTIFICADA y N/A **no** consumen (la justificada va a reposición). `seen` (solo vistas) se sigue mostrando aparte para asistencia. `computeCompletion({ acquired, previous, consumed })` → `remaining = paquete − consumidas`, `completed = consumidas ≥ paquete`.
    - Aplica en **todo** lo que usa "le quedan" / "completó": roster del flujo de asistencia (`GET /groups/:id/students` oculta al graduado; `?date=` sigue contando solo sesiones anteriores), panel de Cumplimiento (`summary.seen` = consumidas), "Por completar el semestre", "No alcanzan", tope de reposición/calendario (`splitDebt`), agendamiento público (cuánto puede reservar), Avance de grupos (`pct` = consumidas/paquete) y la fecha estimada de fin.
    - **"Vistas" = clases consumidas** (una sola definición, decisión del cliente): `consumidas.total` = presentes + ausentes + reposiciones vistas, tal como lo define "Reglas de negocio del paquete" (J y N/A no consumen). Es lo que muestra el roster del flujo de asistencia ("Clases: vistas/adquiridas"), la ficha, `/reports/student/:id` y el portal de padres. Hoy lo calcula `consumedUnits` en `services/attendanceStats.js`; el servicio `studentLedger` lo unifica (tareas T4–T6). `seenUnits`/`isSeenRecord` (solo PRESENTE o AUSENTE de festival) **no** son una segunda definición de "vistas": solo siguen vigentes mientras no se migren el estado y los conteos de asistencia.
    - **Falta a una reposición**: la reposición se perdió, así que también **salda** la deuda de reposición (`madeUp` cuenta las reposiciones vistas **o** con falta sin justificar); la ficha la muestra como "✖ Faltó (perdida)".
    - **🎓 GRADUADO** (`services/studentStatus.js`): nuevo estado derivado — solo con semestre activo — cuando consumió todo su paquete; prioridad INACTIVO > SUSPENDIDO > PRUEBA > **GRADUADO** > MATRICULADO > INSCRITO > PREINSCRITO. `graduatedOn` = **fecha de fin de semestre** = la clase con la que llegó al total. El graduado **sale de las listas de asistencia**, se ve con 🎓 en el registro de estudiantes (contador + filtro "🎓 Graduados") y en todas las vistas con ícono de estado. `tuitionStatus` conserva el estado de pago sin la graduación: Contabilidad y la conversión de Visión Estratégica siguen contando al graduado que pagó completo como matriculado (la **ocupación** de cupo sí lo libera). En el panel de Cumplimiento los graduados cuentan como clases entregadas (`COMMITTED_STATUSES` incluye GRADUADO).
    - **Ficha del estudiante**: "🎓 Fin de semestre <fecha>" si ya graduó, o "Fin de semestre estimado <fecha>" si sigue en curso (`GET /students/:id/makeup-debt` → `progress {total, seen, consumed, remaining, pct, completedOn, projectedEnd}`), más el recuadro "Avance (asistencias + faltas) · le quedan N".
    - Todos los `select` de estudiantes que alimentan `attachStudentStatus` incluyen `previousClasses` y `classesStartDate` (festivales, horarios, reposiciones, buscador, Visión Estratégica).
    - Tests: `tests/unit/studentLedger.test.js` (caso Aria), `tests/unit/studentStatus.test.js` (GRADUADO + `tuitionStatus`), integración `semesterCompleted`, `groupsProgress`.

56. **Días que toma el estudiante en cada grupo (D9, tarea T2):** `StudentEnrollment.weekdays` (`Int[]`, migración `20261101010000_enrollment_weekdays`, defensiva). Convención: números de `getUTCDay()` — 0 = domingo … 6 = sábado. **`null` o lista vacía = todos los días del grupo** (Prisma no distingue NULL de `{}` en listas, así que el servidor guarda `[]` para "todos" y `storedWeekdays()` lo lee como `null`). Lógica en `server/src/lib/weekdays.js` (`normalizeWeekdays`, `parseDayLetters`, `groupWeekdays`, `storedWeekdays`, unit-testeada) y en el cliente `utils/weekdays.jsx` (`WeekdayPicker`, `weekdaysLabel`).
    - **API:** `POST /students` acepta `primaryWeekdays` / `secondaryWeekdays` (para `primaryGroupId` / `secondaryGroupId`); `transfer` y `enrollments` aceptan `weekdays`; `PATCH /students/:id/enrollments/:groupId` edita solo los días. Se **valida contra el horario del grupo**: un día que el grupo no tiene → 400 (nombrando el día), lista vacía/no-lista/fuera de 0–6 → 400, grupo inexistente → 404; marcar **todos** los días del grupo equivale a `null`. En `transfer` la validación ocurre **antes** de mover nada. Re-agregar a un grupo sin `weekdays` vuelve a "todos".
    - **Importación** (`services/enrollmentImport.js`): columna **"Días"** (¡no confundir con **"DÍAS"**, que es el horario del grupo; la búsqueda distingue mayúsculas) con las letras **L M X J V S D** (L lunes, M martes, X miércoles, J jueves, V viernes, S sábado, D domingo), separadas por coma/guion/espacio o pegadas (`LXV`). Sin columna o celda vacía → todos los días. Letras desconocidas o un día que el grupo no tiene → **aviso** en `warnings` y la matrícula queda con todos los días (no se detiene la carga). Re-importar sin la columna **no pisa** los días ya guardados.
    - **UI:** en `StudentsPage`, diálogo **"Gestionar grupos"** — casillas por día del grupo en cada matrícula actual (con botón "Guardar días") y al elegir el grupo destino al cambiar/agregar (todas marcadas = `null`; no deja desmarcar el último). La **ficha** muestra un chip por matrícula con sus días ("LMV1 · Lun · Vie") cuando toma solo algunos.
    - **Estado:** el ledger lo usa (`takesDay` / `isMine`) para no generarle lluvia, festivos ni clases esperadas en los días que no toma. N/A queda como excepción puntual.
    - Tests: `tests/unit/weekdays.test.js`, `tests/integration/enrollmentWeekdays.test.js`.

57. **Ventana del semestre y permisos de reporte (D4, tarea T3):**
    - **`server/src/lib/semesterWindow.js`** — `semesterWindow(semester, allSemesters)` → `{ from, to }` con `from` = `startDate` del semestre y `to` = `startDate` del semestre inmediatamente posterior (**exclusivo**), o `null` si no hay uno posterior; `inWindow(window, date)`. `Semester.endDate` **no** es el límite: una clase dictada después del cierre y antes del siguiente semestre sigue siendo del semestre actual (solo se usa para proyecciones). Todavía no la usa ningún cálculo — la consume el cargador del ledger (T5); el código actual sigue filtrando por `startDate`–`endDate`.
    - **`server/src/lib/permissions.js`** — `canReport(user, session, professorId)` (ver "Autorización por recurso"). Corrige el 403 que recibía SUPERADMIN al finalizar o cancelar una reposición (`canReportMakeup` no lo contemplaba); ADMIN conserva su acceso a reposiciones y festivales. `routes/sessions.js`, `makeups.js` y `festivals.js` llaman a `canReport` directamente.
    - Tests: `tests/unit/semesterWindow.test.js`, `tests/unit/permissions.test.js`, `tests/integration/makeups.flow.test.js` (SUPERADMIN/ADMIN finalizan y cancelan una reposición).

58. **Servicio puro `studentLedger` (tarea T4):** `server/src/services/studentLedger.js` → `buildLedger(input)`, implementación literal de la sección 1 de "Reglas de negocio del paquete". **Función pura**: sin Prisma ni fecha del sistema (recibe `today`); fechas como `YYYY-MM-DD` (acepta `Date`, incluso en `exclusions`, que pueden ser cadena, `Date` o `{ date, reason }`). Devuelve `{ studentId, name, status, tuitionStatus, graduadoEl, semaforo, paquete, consumidas, noConsumen, reposicion, calendario, pendientes, sinConsolidar, proyeccion, asistencia, tuition }`.
    - **Cómo está armado:** cada consumo (presente, ausencia que cuenta, reposición vista, ausencia derivada de SIN_ESTUDIANTES) es un *evento* con fecha; de ahí salen `consumidas.*` y `graduadoEl` (la fecha con la que se alcanzó el paquete), así que no puede haber dos definiciones. Las clases que le tocan son pares **(grupo, fecha)**: un estudiante en dos grupos el mismo día tiene dos clases (y suma un festivo por grupo). `pendientes.total` se reparte siempre entre cuatro cubetas — `cubreCalendario + agendadasAplicadas + porAgendar + deficit` — y la prueba lo verifica sobre 200 entradas aleatorias.
    - **Notas de implementación:** `weekdays` null **o lista vacía** = todos los días del grupo (así guarda Prisma el "todos", nota 56). La ventana (D4) se aplica a registros, sesiones **y** exclusiones. Redondeos con `roundUnits` (un decimal). `heldOn` solo reconoce REALIZADA y CANCELADA (no el legado CANCELADA_MITAD).
    - **Rendimiento:** ≈ 0,4 ms por estudiante (800 estudiantes ≈ 0,3 s).
    - **Tests:** `tests/unit/studentLedger.test.js` — casos A–J del brief (Aria: consumidas 17, derecho 4, pendientes 23 = 13 + 1 + 2 + 7, semáforo ROJO), reglas D1/D2/D5/D7, semáforo, y el invariante de 200 semillas.
    - **Siguiente:** T6 (nota 60, hecho). Pendientes T7–T10 del brief.

59. **Cargador y endpoints del ledger (tarea T5):**
    - **`loadLedgers({ studentIds?, groupIds?, semester? })`** en `services/studentLedger.js`: lee todo en **una consulta por tabla** (estudiantes con matrículas, registros de asistencia de la ventana, sesiones REGULAR de sus grupos, participaciones `PROGRAMADA`, sumas de pago y tarifas), arma la ventana D4 con `semesterWindow` y llama a `buildLedger` por estudiante. Devuelve `{ semester, window, today, exclusions, ledgers }`; sin semestre activo, `ledgers: []`. Cada ledger lleva además `document`, `groups` (`{ id, code, enrollmentType }`) y `missingBirthDate`. `studentIds` carga a esos estudiantes aunque estén inactivos; sin él, solo activos. Los `require` de Prisma son perezosos para que `buildLedger` siga siendo probable sin base de datos.
    - **`summarizeLedgers(ledgers)`** (pura): sumas sobre estudiantes con `paquete.total > 0` que no sean INACTIVO ni PRUEBA (D10) — `paquete`, `consumidas` (topadas en el paquete), `pct`, `pendientes.*` (las cuatro cubetas), `reposicion.*`, `calendario.*`, `sinConsolidar.*` y el conteo por semáforo. En `GET /ledger` el resumen cubre el grupo pedido (`groupId`), **no** el filtro de semáforo ni la búsqueda, así los contadores siguen sumando el total.
    - **Rutas** (`routes/ledger.js`, montada en `/api/ledger`): ver "Ledger del paquete" en API Endpoints. `/groups` va antes de `/:studentId`. **`tuition` solo para ADMIN/SUPERADMIN** (y el padre en su propio hijo): Recepción, Coordinador y Profesor reciben el ledger sin `tuition` (brief §1.5; ojo, `stripTuition` de la nota 44 sí deja ver montos a Recepción — aquí se aplica la regla del brief). `/groups` usa `holidayDeviationForGroup` + `loadGroupSessionCounts` (ahora acepta la ventana D4) + `getPlanClasses`, exportados de `semesterProgress.js`.
    - **Rendimiento:** cada petición a `/api/ledger` recalcula todos los ledgers (≈ 0,4 ms por estudiante); no hay caché.
    - Tests: `tests/integration/ledger.routes.test.js` (roles, filtros, resumen, ledger individual idéntico al de la lista, una consulta por tabla, ventana en las consultas, `/groups`).


60. **T6 — todo el sistema lee del ledger (se borraron los motores duplicados):**
    - **Migrado a `loadLedgers`/`buildLedger`:** `studentStatus.js` (`attachStudentStatus` toma el estado del ledger; `deriveStatus` es la única prioridad de estados; sin semestre activo cae a pagos), `GET /groups/:id/students` (`classesSeen` = `consumidas.total`, graduado oculto, `?date=` → `before`), `/students/attendance-summary`, `/students/:id/makeup-debt` (mismos nombres de campo de antes, derivados del ledger), `/students/:id/report` y `/reports/student/:id` (vista común en `services/studentAttendance.js`), Seguimiento de Estudiantes, `/reports/strategy`, `/reports/groups-progress`, `/alerts/coordinator`, `/alerts/semester-completed`, agendamiento público (`/reponer/:token` reserva hasta `reposicion.porAgendar`), portal de padres y `/api/ledger`.
    - **Eliminado:** `services/attendanceAlerts.js`, `services/studentTracking.js`, `GET /alerts/attendance`, las funciones `seenUnits`/`isSeenRecord`/`seenAttendanceFilter`, `computeMakeupDebt`, `consumptionFromRecords`, `computeCompletion`, `splitDebt`, `projectEndDate` y el interruptor "las faltas consumen clase" (siempre consumen). `semesterProgress.js` conserva solo los datos de calendario/plan por grupo (`holidayDeviationForGroup`, `loadGroupSessionCounts(groups, semester, today, window)`, `getPlanClasses`, `computeGroupHolidayDeviation`, `computeGroupsProgress`).
    - **Cambios de cifras visibles:** el estado ya no depende de la asistencia (D7: PREINSCRITO sin pagos, INSCRITO con pago parcial); Cumplimiento cuenta a todo estudiante con paquete (D10); la ventana del semestre es `[inicio, inicio del siguiente)` (D4); OTRA cuenta como reposición, SIN_ESTUDIANTES consume (D1/D2); la suspensión congela el paquete (D5); % de asistencia = P/(P+A) (D6).
    - **Contrato:** las respuestas migradas adjuntan `ledger` (`ledgerBrief`) y `tests/integration/ledger.contract.test.js` verifica que el roster, el seguimiento, la ficha y `/api/ledger/:id` den la misma cifra. Recepción ve `tuition` (ADMIN, SUPERADMIN, RECEPTION: `TUITION_ROLES`); Coordinador y Profesor no. Helper de pruebas `mockLedgerDeps` en `tests/helpers/mockPrisma.js`.


61. **Front end del ledger (revisión de consistencia, sección 4):**
    - **Una sola pantalla de gestión**, `/admin` ("Reposiciones y reprogramación", `LedgerPage.jsx`, ADMIN/Coordinador; **reemplazó al Panel de gestión**: se borraron `AdminDashboard.jsx` y `CoordinatorStudentsPanel.jsx`; `/admin/ledger` redirige a `/admin`; Recepción que entra a `/admin` va a Estudiantes). Tres pestañas: **Estudiantes por reponer** (por defecto: solo `reposicion.pendientes > 0` — lluvia, justificadas y canceladas por la Escuela; cifras arriba y, al tocar, las fechas de origen y las reposiciones vistas), **Estudiantes por reponer y reprogramar** (semáforo, filtros Rojos/Ámbar/Sin paquete/Sin consolidar, acción por fila según el color) y **Grupos** (`GET /api/ledger/groups`): arriba tres cifras (grupos activos, grupos con estudiantes que no alcanzan, déficit total — tomado del resumen general, cada estudiante una vez; la suma por grupo puede ser mayor porque un estudiante en dos grupos aparece en ambos); cada grupo muestra primero sus números (dadas/plan con barra, festivos y recesos, lluvia, días de retraso, estudiantes que no alcanzan) y al tocarlo despliega el detalle (fin planeado → estimado, festivos con fecha y motivo, déficit, reposición por agendar, sin consolidar). Sin botón de acción. Reemplazó la pestaña **Individuales** y la pestaña **Calendario** de `/admin/alerts` (que quedó con Lluvia y Preinscritos).
    - **Componentes/utilidades únicos:** `components/StudentLedgerCard.jsx` (pagadas · vistas · faltan + los cuatro sumandos calendario/agendadas/por agendar/déficit, "+N de más" si hay excedente, "sin consolidar") usada en la ficha, el portal de padres y la pantalla de gestión; `utils/glossary.js` (`GLOSSARY` y `SEMAFORO`, los textos de ayuda y los colores). Los colores de tablas salen del `semaforo` del servidor: se eliminaron `trafficColor`/`vsGroupColor` de Seguimiento y Avance de grupos y el hook `useSemesterCompleted` (el estado GRADUADO ya viene en `studentStatus`).
    - **Cumplimiento** (`CoordinatorStudentsPanel`): las cuatro cajas suman lo que falta; los festivos son una nota informativa.
    - **Ficha:** `GET /students/:id/report` entrega en cada fila de `timeline` el `effect` (CONSUME / DERECHO / REPROGRAMADA / NO_CUENTA), las `units` y el `acumulado` de vistas (termina en `consumidas.total` del ledger; lo verifica la prueba de contrato). Los festivos y recesos aparecen como filas "REPROGRAMADA".
    - **Flujo de asistencia:** aviso "genera una reposición" al marcar J; al cancelar se muestra el efecto de cada motivo (lluvia/otra = se repone a todos; sin estudiantes = consume); "Sin paquete" en vez de "0/0".
    - **Textos de políticas** (`politicas.txt` y `client/src/utils/policies.js`, lo que acepta el acudiente) alineados con el sistema: festivos y receso se **reprograman** (no se reponen); lluvia y cancelación por causa del Club se reponen; "no llegaron alumnos" cuenta como recibida. Ya no mencionan la clase doble. Si cambia una regla D1–D10, cambiar también esos dos textos.
    - **Pendiente:** T10 (turnos y umbrales configurables, excedente visible, retiro de tablas/columnas legadas). El sitio Netlify/Google Sheets, `SISTEMA.md` y el README de fase 1 ya no existen en el repositorio.


62. **T10 (parte 1): reglas de agendamiento configurables y excedente visible:**
    - **Turnos y reglas de reposición en `SystemConfig`** (sin migración): `makeup_slots` (JSON `[{weekday 0-6, start 'HH:MM', end 'HH:MM'}]`; la clave `DIA-HHMM`, p. ej. `VIE-1715`, se deriva sola, así las reservas existentes siguen valiendo), `makeup_capacity` (1-30), `makeup_horizon_days` (1-60), `makeup_book_cutoff_hours` (0-168), `makeup_cancel_cutoff_hours` (0-336). Se editan en `/admin/config` → "Reposiciones: turnos y reglas de agendamiento" (solo ADMIN). `PUT /api/config` valida (400 sin guardar nada si algo es inválido) y normaliza los turnos. `services/makeupBooking.js`: `validateSlots`, `resolveBookingConfig` (valores inválidos o JSON dañado caen al valor por defecto), `loadBookingConfig`, `describeSlots`; `findTemplate/upcomingSlots/canBookAt/canCancelAt` reciben las reglas. Las constantes `SLOT_TEMPLATES`, `SLOT_CAPACITY`, etc. son ahora solo los **valores por defecto**. `rules.slots` viaja en las respuestas de agendamiento y el mensaje de WhatsApp/correo arma el texto de turnos desde ahí (ya no está escrito a mano). Cambiar los turnos no toca las reservas ya hechas.
    - **Excedente (vistas > pagadas)**: `summary.excedente {clases, students}` en `GET /api/ledger` (el avance sigue topado en el paquete, el excedente se muestra aparte); chip "+N de más" en la tarjeta del estudiante, filtro **Con excedente** y línea de aviso en "Reposiciones y reprogramación", y "· +N de más" en el roster del flujo de asistencia.
    - Tests: `tests/unit/makeupBooking.test.js` (reglas configurables), `tests/integration/config.makeup.test.js`, `ledger.contract.test.js` (excedente).
    - **Pendiente de T10 (parte 2):** retirar tablas y columnas legadas (`MakeupClass`, `Event`/`EventsPage`, `paymentComplete`, `classUnits`, `CANCELADA_MITAD`). Requiere respaldo previo y migración defensiva; **no** se ha tocado.

63. **Enlaces de reprogramación (festivos y recesos) en el agendamiento:** además del enlace de reposición (`/reponer/:token`), la Escuela envía un enlace de **reprogramación** (`/reprogramar/:token`, mismo `bookingToken`) para que el acudiente agende las clases no vistas por festivos o días de receso. **Comparten la agenda**: mismos turnos, cupo y reglas de `/admin/config` (nota 62); un turno puede tener reservas de los dos tipos (cuentan juntas para el cupo) y un estudiante no puede tener dos reservas en el mismo turno.
    - **Dato:** `MakeupParticipant.reprogramming` (Boolean, default `false` = reposición; migración `20261103010000_makeup_reprogramming`, defensiva). Todo lo existente queda como reposición.
    - **Ledger:** `reposicion.agendadas` cuenta solo las reservas de reposición; `calendario.agendadas` las de reprogramación; `calendario.porAgendar` = recuperables − reprogramaciones agendadas. Tope común: lo que se puede agendar entre las dos no pasa de `reposicion.pendientes + calendario.recuperables − todo lo agendado` (como una clase vista salda primero la reposición, sin el tope se podría reservar de más). `pendientes.agendadasAplicadas` y `proyeccion.n` usan **todo** lo agendado; `pendientes.porAgendar` sigue siendo solo de reposición. Sin reservas de reprogramación las cifras son idénticas a antes. `summary.calendario` suma `agendadas`, `porAgendar`, `studentsPorAgendar`.
    - **API:** `purpose` (`REPOSICION` | `REPROGRAMACION`) en `GET /:token?purpose=`, `POST /:token/book` y `/suggestions` (la sugerencia queda con prefijo "[Reprogramación]"). Cancelar no lo necesita (sale de la reserva). `GET /admin/overview` trae `reprogStudents` (estudiantes con `calendario.recuperables > 0`) y `participants[].reprogramming`. Cada slot público trae `busyOther` (ya tiene ahí una reserva del otro tipo).
    - **UI:** `/admin/makeup-booking` tiene pestañas separadas **🔁 Enlaces reposición** y **📆 Enlaces reprogramación** (mensaje de WhatsApp/correo propio, con el enlace `/reprogramar/…`); en la Agenda las reservas de reprogramación llevan 📆. "Cambiar enlace" rota el código y por tanto invalida los dos enlaces.
    - Tests: `tests/unit/studentLedger.test.js` (reprogramaciones agendadas + invariante), `tests/integration/makeupBooking.test.js`; validado contra Postgres real.

64. **Enlace de reprogramación por grupo (`/reprogramar/g/:groupToken`):** un solo enlace por grupo que **sirve a todos sus estudiantes**, pensado para el chat del grupo. `Group.bookingToken` (migración `20261104010000_group_booking_token`, defensiva). El acudiente abre el enlace, ve la lista de estudiantes del grupo con clases por reprogramar (`calendario.recuperables > 0` o reprogramaciones ya agendadas; sin prueba ni inactivos), toca a su hijo y agenda con la misma página del enlace personal (`MakeupBookingPage` con `apiBase`). Todo lo que se hace por este enlace es **siempre** reprogramación (`req.fixedPurpose`, el `purpose` del body se ignora) y solo se cancelan reprogramaciones. El estudiante debe estar inscrito en ese grupo (si no, 404). Las rutas públicas comparten handlers con el enlace personal vía el middleware `resolveStudent`. Coordinación: en `/admin/makeup-booking` → **📆 Enlaces reprogramación** → selector **👤 Por estudiante / 👥 Por grupo**; por grupo muestra estudiantes, por reprogramar, agendadas y faltan (`reprogGroups` en `/admin/overview`; un estudiante en dos grupos cuenta en ambos), y los botones Crear enlace, WhatsApp (`wa.me/?text=`, sin número: se elige el chat), Copiar mensaje y Cambiar enlace (invalida solo el del grupo). **Decisión aceptada:** quien tenga el enlace puede agendar por cualquier estudiante del grupo. Tests: `tests/integration/makeupBooking.test.js`; validado contra Postgres real.

65. **Edición de la agenda de reposiciones por la coordinación:** en `/admin/makeup-booking` → **Agenda**, cada turno aún no reportado (`PROGRAMADA`, o vacío) permite **+ Agregar estudiante** (sugiere a quienes tienen clases por reponer o reprogramar sin agendar, con selector 🔁 Reposición / 📆 Reprogramación, y busca a cualquier estudiante activo vía `/search`), **↔ Mover a…** otro turno del horizonte (muestra ocupación y deshabilita los llenos) y **✕ Quitar**. Endpoints `POST /admin/agenda/participants`, `DELETE /admin/agenda/:sessionId/participants/:studentId`, `POST .../move`. Todo pasa por **`reserveSeat`** en `routes/makeupBooking.js`, la misma función transaccional (Serializable + reintentos) que usa la reserva del acudiente, así el **cupo es uno solo** y los cambios se ven de inmediato en los enlaces de los padres (`taken`/`full`/`bookable` se calculan de los participantes). Reglas: lo que agrega la Escuela queda sin `bookedAt` (el acudiente no lo puede cancelar, se ve "· por la Escuela"); **mover conserva** `bookedAt` y `reprogramming` y ocurre en una sola transacción (si el turno de origen queda vacío se borra); quitar al último también borra el turno; la coordinación puede usar turnos pasada la hora límite de reserva del acudiente (no los fuera del horizonte); no se pasa del cupo (409), y una reposición ya reportada/cancelada o de quincena cerrada no se edita aquí (409, se edita en `/admin/makeups`). No valida la deuda del estudiante: decide la coordinación. Tests: `tests/integration/makeupBooking.test.js`; validado contra Postgres real (agregar hasta llenar, rechazo por cupo visto también en el enlace del acudiente, mover una reserva del acudiente, quitar el último).

66. **Correo semanal de avance a acudientes:** guía completa en `docs/correo-semanal.md`. Cada semana se escribe a los acudientes de **todos los MATRICULADOS e INSCRITOS** (`isRecipient`: `status` ∈ {MATRICULADO, INSCRITO}; no preinscritos, graduados, prueba, suspendidos ni inactivos): avance del paquete, reposiciones (si `reposicion.pendientes > 0`: origen, ya agendadas, botón a `/reponer/:token` y turnos con cupo solo si `porAgendar > 0`; si no, "No tiene clases por reponer") y detalle clase a clase con lo que significa cada registro (incluye lluvia/OTRA sin registro y festivos). **No** muestra la fecha estimada de fin (decisión del cliente). Cierra con el aviso de inconsistencias ("si no responde, la información se da por correcta") y "El semestre finaliza el <`Semester.endDate`>. Participa en las jornadas de reposiciones…". Todo sale del ledger.
    - **El servidor arma, no envía:** `services/progressEmail.js` (`buildProgressEmail`, `classRows`, puras) + `routes/notifications.js` (`buildWeeklyBatch`, montado sin auth global: vista previa con JWT ADMIN/Coordinador, feed con `X-Api-Key` comparada en tiempo constante). Destinatario = `Student.email`, o el de `parentUser` si no hay; sin correo → `skipped`. Crea el `bookingToken` si faltaba, solo para quien tiene reposiciones por agendar. Sin cambios de schema.
    - **Envío:** Google Apps Script (`docs/apps-script/correo-semanal.gs`) con `MailApp`: disparador diario 8 a. m., la tanda arranca el `SEND_DAY`; si el cupo diario de Gmail (100 gratis / 1.500 Workspace) no alcanza, termina al día siguiente sin repetir (registro en la hoja "Envíos", `CYCLE_DONE` en propiedades). `probar` manda 3 a `TEST_EMAIL`. Cambiar de servicio (Brevo/Resend) solo cambia quién lee el feed.
    - **Correo = ficha (mismo reporte):** los dos se arman con `headerHtml` (escuela, semestre y corte; título; línea de identificación `identLine`: documento · grupo · profesor · estado, tomada del ledger si no viene en `student`) y `reportSectionsHtml` (Avance → Reposiciones → lo propio del canal → ⏳ Clases pendientes `pendingClassesHtml` → Detalle → cierre). Lo único que cambia: el correo agrega el saludo y, en Reposiciones, el botón al enlace personal y los turnos con cupo; la ficha, "agendar con el enlace que envía la Escuela"; y el aviso de inconsistencias dice "responde este correo" vs. "comunícate con el Club". El texto plano del correo incluye "CLASES PENDIENTES" (`pendingClassesText`, mismas cifras). **Colores:** paleta Santa María (`C` en `progressEmail.js`, la misma de `client/src/index.css`): navy `#141E45` texto, índigo `#3F52A8` encabezado y botón, verde `#1FA971` barra, y variantes oscuras para texto sobre blanco (verde `#178A5C`, rojo `#D9405A`, ámbar `#B97A1E`); grises de la marca para bordes y fondos.
    - **Fichas PDF** (nota 48): mismo contenido, armado por `buildStudentFicha` con las mismas piezas (`reportParts`, `avanceHtml`, `reposicionesHeadHtml`, `detailHtml`, `closingHtml`); la carga de asistencia y reservas es `services/progressReportData.js` → `loadProgressInputs`, usada por los dos. Cambiar un texto del reporte cambia ambos.
    - **UI:** pestaña **📧 Correo semanal** en `/admin/makeup-booking` (`components/WeeklyEmailPanel.jsx`): destinatarios (filtro "Solo con reposiciones"), cada correo en un iframe y lista de los que no tienen correo.
    - **Cupo de turnos de reposición = 8** (migración de datos `20261108010000_makeup_capacity_8`, idempotente; sigue editable en `/admin/config`).
    - Tests: `tests/unit/progressEmail.test.js`, `tests/integration/notifications.test.js`; validado contra Postgres real.

67. **Ampliar el semestre (`/admin/config` → Semestres → 📅 Ampliar):** corre `Semester.endDate` hacia adelante. `POST /semesters/:id/extend { endDate, dryRun }` (ADMIN/SUPERADMIN): con `dryRun` (por defecto) devuelve la vista previa — días que se agregan, festivos/recesos ya cargados en el período nuevo y, si el semestre está activo, el **impacto en el déficit** antes/después (`summarizeLedgers` de `loadLedgers({ semester })` con la fecha actual y con la nueva: `deficit`, `studentsWithDeficit`, `cubreCalendario`); con `dryRun: false` guarda. Reglas (`services/semesterExtension.js`, puro): fecha válida y posterior al fin actual, **anterior al inicio del semestre siguiente** (si no, esos días ya serían de la ventana D4 del otro semestre) y máximo 120 días. `PUT /semesters/:id` aplica la misma validación de fechas (`validateSemesterDates`) y `POST /semesters` exige fin ≥ inicio. Como la fecha de fin solo alimenta proyecciones (D4), ampliar **no cambia** ningún registro ni lo consumido: recalcula solo `restantesEnSemestre`, déficit, `excedeSemestre`, el tope de suspensiones y el cierre del correo semanal (nota 66). UI: `components/ExtendSemesterPanel.jsx`, recuerda agregar los festivos del período nuevo. Tests: `tests/unit/semesterExtension.test.js`, `tests/integration/semesterExtend.test.js`; validado contra Postgres real.

68. **Avance de las reposiciones (`/admin`, tarjeta "🔁 Avance de las reposiciones" sobre las pestañas):** `GET /ledger/makeups-progress` (ADMIN/SUPERADMIN/Coordinador) → `buildMakeupProgress` (`services/makeupProgress.js`, puro): suma los ledgers con el mismo alcance que `summarizeLedgers` (paquete > 0, sin PRUEBA/INACTIVO). **Totales:** `causadas` = Σ `reposicion.derecho` (lluvia/otras/justificadas), `dictadas` = Σ `repuestas` (`asistidas` + `perdidas`, una falta a la reposición la salda), `aplicadas` = Σ min(repuestas, derecho) (lo dictado de más recupera festivos), `pendientes` = Σ `reposicion.pendientes` = `programadas` (Σ min(agendadas, pendientes)) + `porAgendar`, `sinReponer` = causadas − aplicadas − pendientes (completaron el paquete con otras clases). Siempre `causadas = aplicadas + programadas + porAgendar + sinReponer`. **Por semana** (lunes–domingo): causadas por fecha de la clase de origen (`reposicion.items`), asistidas/perdidas por fecha de la reposición (`repuestasItems`), programadas por fecha del turno (`MakeupParticipant` sin `reprogramming`, sesión PROGRAMADA) y `saldo` = lo que se debía al cierre de cada semana, calculado **estudiante por estudiante** (por estudiante: acumulado = anterior + causadas − dictadas, puede quedar a favor como en el ledger; se suma solo lo que se debe, máx(0, acumulado)) para que lo dictado de más por un estudiante (festivos) no salde la deuda de otro — la última semana pasada = `pendientes + sinReponer`. (La primera versión restaba los totales globales y daba 0 con 121 pendientes.) UI: `components/MakeupProgress.jsx` (tres cifras Pendientes/Programadas/Ya dictadas, barra apilada, botón "Ver reporte por semana" con tabla y totales). Tests: `tests/unit/makeupProgress.test.js`, `ledger.routes.test.js`; validado contra Postgres real.

69. **Profesor L (`User.leadTeacher`) + menú:** "Profesor L" **no** es un valor nuevo del enum `Role`: es una cuenta `TEACHER` con `leadTeacher = true` (migración `20261113010000_lead_teacher`, defensiva). Así conserva **todo** lo del profesor (sus grupos, doble reporte, reposiciones asignadas, Mi quincena) sin tocar ninguna puerta existente, y además entra donde una puerta lista la pseudo-rol **`TEACHER_L`**.
    - **Servidor:** `authMiddleware` carga `leadTeacher` (solo cuenta si el rol es TEACHER) y `requireRole(..., 'TEACHER_L')` lo deja pasar (`isLeadTeacher` en `middleware/auth.js`). Abierto a TEACHER_L: `GET /ledger`, `GET /ledger/groups`, `GET /ledger/:studentId` (todos los estudiantes, no solo sus grupos), `GET /search`, `GET /makeup-booking/admin/overview` (**sin** contactos, enlaces, enlaces de grupo ni sugerencias; `canManage: false`), `POST /makeup-booking/admin/agenda/participants` (agregar) y `.../move` (mover). **No** puede quitar estudiantes, asignar profesor, crear/rotar enlaces ni atender sugerencias (403). Sin montos de matrícula (el ledger ya se entrega sin `tuition` al profesor).
    - **Cliente:** `utils/roles.js` → `isLeadTeacher`, `userRoles`, `hasAnyRole` (usado por `RequireAuth` y la navegación) y `userRoleLabel` ("Profesor L" en la barra superior y en Usuarios y roles). El token de login trae `leadTeacher` para que la app lo sepa al recargar (el servidor lo revalida en BD en cada petición). En `MakeupBookingAdminPage`, con `canManage = false` solo se ve la Agenda, sin ✕ Quitar ni selector de profesor. En `LedgerPage` el Profesor L no abre el panel rápido del estudiante (trae la ficha completa con contacto) ni ve las acciones "Extender calendario" / "Enviar enlace".
    - **Cómo se asigna:** `/admin/professors` → Editar → casilla **Profesor L** (`PUT /professors/:id { leadTeacher }`; requiere cuenta de acceso, 400 si no la tiene). Badge "Profesor L" en la lista.
    - **Menú:** "Agendar reposiciones" pasó a la sección Principal, justo debajo de "Reposiciones y reprogramación".
    - Tests: `tests/integration/auth.middleware.test.js` (puerta TEACHER_L) y `tests/integration/makeupBooking.test.js` (agrega sí, quitar/enlaces/sugerencias no); revisado en el navegador contra Postgres real.

70. **Turnos de reposición: fecha específica, edades permitidas y botón Guardar (`/admin/config`):** cada turno de `makeup_slots` es **semanal** (`{ weekday, start, end }`, key `DIA-HHMM`) o de **fecha específica** (`{ date: 'YYYY-MM-DD', start, end }`, key `FYYYYMMDD-HHMM`, p. ej. `F20261121-0900`), y ambos aceptan **edades permitidas** opcionales `{ minAge, maxAge }` (años enteros 3–99, mín ≤ máx). Sin migración (todo vive en `SystemConfig.makeup_slots`).
    - **Lógica pura** (`services/makeupBooking.js`): `validateSlots` (fecha válida; "Falta la fecha" si el turno es de fecha sin fecha; edades; sin repetidos; ordena semanales y luego fechados), `storableSlots` (lo que se guarda, sin `key`), `ageOn(birthDate, date)` (años cumplidos **el día del turno**), `ageAllows(slot, birthDate)` → `{ ok, reason }` y `agesLabel` ("6 a 10 años", "desde 12 años", "hasta 8 años"). `upcomingSlots` ofrece los fechados desde hoy **aunque estén más allá del horizonte o caigan en una fecha excluida** (la Escuela los programó a propósito) y ordena todo por fecha y hora; `describeSlots(templates, today)` omite los fechados ya pasados y da `day` "Sábado 21 nov" y `ages`.
    - **Dónde aplica la edad:** solo a lo que reserva el **acudiente** (enlace personal, de reprogramación y de grupo): el turno sale "No disponible para su edad" (`ageOk`/`ageReason` en cada slot) y `POST /:token/book` responde 409 con el motivo. Con restricción y **sin fecha de nacimiento** no se puede reservar ("comunícate con la Escuela"). El **correo semanal** solo lista los turnos que la edad del estudiante permite. La **coordinación** (Agenda, nota 65) puede agregar a cualquiera. Turnos sin edades = todas las edades.
    - **UI:** por turno, selector **Cada semana / Fecha específica**, campos **Edades permitidas** (mín./máx.; vacío = todas), botones **+ Turno semanal** / **+ Turno con fecha específica**, aviso "Fecha pasada: ya no se ofrece", y botón **💾 Guardar turnos y reglas** dentro de la sección (el de abajo pasó a llamarse "Guardar configuración"; ambos guardan todo el formulario, recargan lo normalizado y muestran un aviso). La Agenda marca "Fecha especial" y las edades; los mensajes de WhatsApp/correo agregan "(6 a 10 años)".
    - Tests: `tests/unit/makeupBooking.test.js` (fechas, edades, horizonte/festivo, `ageAllows`); revisado en el navegador contra Postgres real (guardar desde la sección, recargar, enlace del padre con un turno fuera de su edad y reserva forzada rechazada).

71. **Orden de las listas de agendamiento + "Clases pendientes" en la ficha PDF:**
    - **Orden:** en `/admin/makeup-booking`, las listas de **🔁 Enlaces reposición**, **📆 Enlaces reprogramación** (por estudiante) y **👥 Por grupo** salen ordenadas de **mayor a menor número de clases pendientes** (`pending`), luego por las que faltan por agendar y luego por nombre/código. El orden lo da el servidor (`GET /makeup-booking/admin/overview`); el cliente solo filtra.
    - **Ledger:** `pendientes.fechasCalendario` = `[{ date, groupCode }]`, las primeras `ceil(cubreCalendario)` fechas de su horario regular desde `pendientes.from` hasta el cierre del semestre (las mismas que cuenta `restantesEnSemestre`, en orden). Campo nuevo, no cambia ninguna cifra.
    - **Ficha PDF** (`buildStudentFicha`, nota 48): apartado **⏳ Clases pendientes** (`pendingClassesHtml(ledger, semesterEnd, reservations)` en `services/progressEmail.js`) entre Reposiciones y el Detalle. **Regla de claridad: las cifras de "cómo las verá" siempre suman el total** (la versión anterior mostraba 4 programadas + 3 por reponer + 1 por reprogramar = 8 frente a "le faltan 5" y confundía). Estructura: "Le faltan **N** clases. Así las verá:" → filas que suman N (invariante del ledger) — *En su horario regular hasta el <cierre>* (`cubreCalendario`, con las fechas de `fechasCalendario`; código de grupo solo si son varios), *En reposiciones ya agendadas* (`agendadasAplicadas`, con las fechas de las reservas), *Por agendar en las jornadas de reposición* (`porAgendar`), *N clases pendientes de reprogramar. Póngase en contacto con la Escuela para coordinar la reprogramación de estas clases.* (`deficit`, en rojo; texto del cliente, con singular "Clase pendiente… esta clase") con su **desglose** debajo (`deficitBreakdown(ledger)`, puro; las partes siempre suman el déficit y se reparten en este orden sin pasarse: **festivos o días de receso** = `calendario.porAgendar` — las jornadas de reposición no los cubren, así que siempre caen aquí —; **clases ya dictadas sin asistencia registrada** = `sinConsolidar.clases` — al reportarlas la cifra baja sola —; y el resto, **no caben en su horario antes del cierre**) — se ocultan las filas en cero, y fila **Total que le falta**. Debajo, **"¿Por qué tiene clases por recuperar?"**: por reponer (`reposicion.pendientes`) y por reprogramar (`calendario.recuperables`) como **origen**, con la aclaración "ya están incluidas en las N clases que le faltan: no se suman" (siempre cierto: ambas están topadas en `pendientes.total`). Solo la ficha: el correo semanal no cambia.
    - Tests: `tests/unit/progressEmail.test.js` (apartado de pendientes), `studentLedger` sin cambios de cifras; revisado contra Postgres real (orden de la lista y ficha generada).

72. **Excel de pendientes de los matriculados (`/admin` → "⬇️ Excel de pendientes (matriculados)"):** `GET /ledger/pending-export` (ADMIN/SUPERADMIN/Coordinador; el Profesor L no ve el botón). Una fila por estudiante con `status === 'MATRICULADO'` (los graduados, inscritos y preinscritos no entran): Documento, Estudiante, Grupo(s), Profesor (del grupo principal), **Por reposición** (`reposicion.pendientes`), Reposición ya agendada, **Por reprogramación** (`calendario.recuperables`), Reprogramación ya agendada y **Total por recuperar** (reposición + reprogramación), ordenado de mayor a menor total y con fila TOTAL. Lógica pura en `services/pendingExport.js` (`buildPendingRows`, `totalsRow`, `toSheetData`). Archivo `clases-pendientes-<semestre>.xlsx`. Tests: `tests/unit/pendingExport.test.js`, `ledger.routes.test.js`; validado contra Postgres real.

73. **Fecha de fin de semestre (D11):** cuando un estudiante completa su paquete (🎓 GRADUADO, derivado del ledger) el admin confirma si **se retira** y registra su **fecha de fin de semestre**. Antes de esto el graduado solo se ocultaba del roster pero seguía matriculado (ocupando cupo, contado en los grupos, con lluvias/festivos generándose); ahora hay un cierre explícito y fechado.
    - **Dato:** modelo `StudentSemesterEnd` (tabla `student_semester_ends`, migración `20261201010000_student_semester_end`, defensiva): `studentId`, `semesterId`, `endDate` (@db.Date), `groups` (Json: foto de las matrículas que se quitan — grupo, tipo, `enrolledAt`, `weekdays` y horario/código/profesor del grupo), `summary` (Json: cifras del ledger ese día), `note`, `confirmedById/Name`. Una por estudiante y semestre. Cascada al borrar estudiante o semestre.
    - **Reglas** (`services/semesterEnd.js`, puro): solo con semestre activo, solo a un GRADUADO (409 con el motivo: le faltan N clases, inactivo, prueba, sin paquete…), una vez por semestre (409). La fecha: válida, **no futura**, dentro de la ventana D4, **no antes de `graduadoEl`** (la clase con que completó) **ni de su última clase registrada**. Fecha sugerida = la mayor de esas dos. Observación ≤ 500.
    - **Qué hace la confirmación** (`POST /students/:id/semester-end`, una transacción): crea el registro, **borra todas sus matrículas** (sale de los grupos, de las listas de asistencia del flujo de 5 pasos —`GET /groups/:id/students` lee matrículas— de la ocupación de cupo y de los filtros por grupo), deja `StudentGroupHistory` `REMOVE_GROUP` con motivo "Fin de semestre (fecha) · nota", y **libera las reservas de reposición posteriores a la fecha** (si un turno de agendamiento queda vacío, se borra, como al cancelar una reserva). No toca asistencia, pagos, costos ni el estado `active`.
    - **El histórico no cambia — por qué hace falta la foto:** el ledger usa las matrículas para la lluvia/OTRA, los festivos, las clases "sin estudiantes" (D2, que **consumen** sin registro) y lo sin consolidar. Borrar la matrícula a secas haría que un graduado perdiera esas clases derivadas y **dejara de figurar como graduado** (lo cubre una prueba). Por eso `loadLedgers` carga `semesterEnds` del semestre y `enrollmentsForLedger` agrega las matrículas de la foto con `endedAt = endDate`; `buildLedger` las cuenta solo hasta esa fecha (`isMine` exige `date ≤ until`). Así el estado, lo consumido y `graduadoEl` se mantienen, y después de la fecha no se le generan lluvias, festivos ni clases sin consolidar. `ledger.groups` sigue siendo solo las matrículas actuales; el ledger expone `finSemestre { fecha, grupos (códigos), confirmadoPor, confirmadoEl, nota }` (también en `ledgerBrief`) y `attachStudentStatus` lo pasa como `semesterEnd` en toda lista de estudiantes. Funciones `enrollmentSnapshot` / `enrollmentsForLedger` en `studentLedger.js`.
    - **Deshacer** (`DELETE /students/:id/semester-end`, error del admin): re-matricula en los grupos de la foto que sigan activos (con su `enrolledAt` y días originales; historial `ADD_GROUP` "Se deshizo el fin de semestre"), avisa los que no se pudieron (grupo inactivo) y borra el registro. Las reservas liberadas no se recuperan.
    - **UI:** ficha del estudiante (`StudentsPage`) — para un graduado sin cierre, tarjeta verde "🏁 Registrar fin de semestre" (solo ADMIN/SUPERADMIN) que abre `components/SemesterEndModal.jsx` (vista previa: grupos que se quitan, reservas que se liberan, fecha con mínimo/máximo, observación); con cierre, recuadro "🏁 Fin de semestre: fecha · estuvo en G1 · confirmado por…" y botón **Deshacer**. La línea de fechas distingue "🎓 Completó su paquete <graduadoEl>" (automático) de la fecha de fin de semestre (confirmada). Lista: contador y filtro "🏁 Fin de semestre", filtro "🎓 Graduados sin fecha de fin", aviso verde con cuántos graduados falta confirmar, chip "🏁 Fin <fecha>" y "Estuvo en G1"; ya no cuentan como "Sin grupo". **Seguimiento de Estudiantes**: los que tienen fin de semestre se ocultan por defecto (casilla "Incluir con fin de semestre (N)", marca 🏁), la columna Grupo muestra el que tenían y el Excel trae la columna "Fin de semestre". Export de estudiantes: columnas "Fin de semestre" y "Grupos al cierre" (y ahora la etiqueta "Graduado"). Fichas PDF: grupos al cierre.
    - **Si después se le suman clases** (nuevo paquete en el mismo semestre) deja de estar graduado: hay que **Deshacer** el fin de semestre (o matricularlo de nuevo) para que vuelva a las listas.
    - Tests: `tests/unit/semesterEnd.test.js` (reglas, foto, ledger con matrícula cerrada vs. borrada) y `tests/integration/semesterEnd.routes.test.js` (vista previa, confirmar, reservas, permisos, deshacer, histórico); validado contra Postgres real y en el navegador (graduado con una clase "sin estudiantes" conserva 6/6 tras salir del grupo).

74. **Correo de fin de semestre a los graduados:** para los acudientes de los estudiantes 🎓 GRADUADO **sin fecha de fin de semestre** (`isGraduationRecipient`: `status === 'GRADUADO'` y sin `finSemestre`, nota 73). Avisa que terminó (fecha `graduadoEl`), manda el **reporte detallado** (avance, asistencia —presentes, faltas, justificadas, % D6— y detalle clase a clase, los mismos bloques del correo semanal y la ficha), agradece, invita a **renovar la matrícula con el valor de 2026** (`RENEWAL_TEXT`) con botón **"Renovar por WhatsApp"** y cierra con "si tienes inquietudes respecto al detalle de las clases, puedes responder este correo" (`GRADUATION_QUESTIONS`). Sin secciones de reposiciones ni clases pendientes (no tiene).
    - **Servidor** (arma, no envía, como la nota 66): `buildGraduationEmail`, `isGraduationRecipient`, `renewalWhatsappUrl` en `services/progressEmail.js` (`headerHtml` acepta `title`); `buildGraduationBatch` + `GET /notifications/graduation` (vista previa ADMIN/Coordinador) y `/graduation/feed` (`X-Api-Key`) en `routes/notifications.js`. Destinatario = `Student.email` o el del `parentUser`; sin correo → `skipped`.
    - **WhatsApp de la Escuela:** `SystemConfig.school_whatsapp` (sin migración), en `/admin/config` → "WhatsApp de la Escuela"; `PUT /config` lo valida (7–15 dígitos o vacío). El botón abre `wa.me/<número>` (un celular de 10 dígitos lleva el 57) con "Hola, quiero renovar la matrícula de <nombre> para el próximo semestre." Sin número: el correo dice "Comunícate con el Club" y la vista previa lo advierte (`whatsappConfigured`).
    - **Envío:** funciones `enviarGraduados` / `probarGraduados` / `vistaPreviaGraduados` / `configurarGraduados` (diario 9 a. m., opcional) / `detenerGraduados` en `docs/apps-script/correo-semanal.gs`; feed deducido de `API_URL` (o `GRAD_API_URL`). **Una sola vez por estudiante y semestre**: registro en la hoja "Graduados" (clave `studentId|semesterId`). Guía en `docs/correo-semanal.md`.
    - **UI:** pestaña **🎓 Correo graduados** en `/admin/makeup-booking` (`components/GraduationEmailPanel.jsx`): lista, cada correo en un iframe, sin correo, aviso si falta el WhatsApp.
    - **Detalle con las canceladas "sin estudiantes":** el detalle clase a clase (correo semanal, ficha PDF y este correo) no listaba las clases canceladas SIN_ESTUDIANTES (D2), que consumen sin registro, así que "clases recibidas" no cuadraba con las filas. Ahora el ledger expone `consumidas.sinEstudiantesItems` `[{ date, groupCode }]` (no cambia ninguna cifra) y `classRows` las muestra como "Cancelada: no llegaron estudiantes · Cuenta como clase recibida".
    - Tests: `tests/unit/graduationEmail.test.js`, `tests/unit/progressEmail.test.js` (fila D2), `tests/integration/notifications.test.js` (destinatarios, feed, sin WhatsApp), `tests/integration/config.makeup.test.js` (validación del número); revisado contra Postgres real.

75. **Reporte de clases que se deben (`/admin` → fecha de "Corte" + "⬇️ Clases que se deben"):** `GET /ledger/debt-export?until=YYYY-MM-DD` (ADMIN/SUPERADMIN/Coordinador; sin `until` = fin del semestre). El corte reemplaza a `Semester.endDate` solo para contar las clases que quedan (`loadLedgers({ semester: { ...active, endDate: until } })`, como Ampliar semestre). Una fila por estudiante con paquete > 0, sin PRUEBA/INACTIVO (D10, **cualquier estado de pago**) y `pendientes.total > 0`, de mayor a menor: **Clases que le debemos** (`pendientes.total`), **Por qué** (síntesis), **Las cubre la programación hasta el <corte>** (`cubreCalendario`, si asiste a todas) y **Deben convocarse a reponer** (= total − cubre; siempre suman) + "De esas, ya agendadas" (`agendadasAplicadas`), con fila TOTAL. Hojas extra: **Resumen** (totales, de dónde viene la deuda, al día/excedente y cómo se calcula) y **Detalle** (las cifras de cada explicación).
    - **Por qué** (`services/debtReport.js`, puro): primero la cuenta, que siempre cierra — "Inicio clases <fecha>. Tiene <pagadas> clases (<adquiridas> de este semestre + <previas> del semestre anterior) − recibió <consumidas> = le debemos <N>" — y después "Motivos:" en orden fijo: *no caben en su horario* = pagadas − clases que da su horario hasta el corte (`oferta.pasadas + calendario.festivos + oferta.restantes`), con el motivo: trae clases del semestre anterior, empezó tarde (> 14 días después del inicio del semestre) o viene 1 vez por semana; faltas justificadas; festivos y recesos; lluvia; canceladas por la Escuela; sin reporte cerrado; N/A; y "Ya repuso N". Las faltas sin justificar no aparecen (consumen). Los motivos explican la deuda pero no se restan, y no siempre suman lo que se debe: si el horario da más clases que el paquete, parte de lo perdido ya se compensó.
    - **Hoja "Clases sin reporte"**: una fila por grupo y fecha de su horario (ya pasada) sin clase REALIZADA ni CANCELADA — Fecha, Día, Grupo, Profesor, **Qué falta** (`unclosedReason`: nadie la reportó / falta el reporte del coordinador / falta el del profesor / los dos no coinciden) y los estudiantes a los que les tocaba (con paquete, sin prueba ni inactivos). No se sabe si se dictó: si se dictó y se reporta, la deuda de esos estudiantes baja; si no se dictó, hay que cancelarla con su motivo. `buildUnclosedRows` / `toUnclosedData` (puras).
    - **Ledger:** campos nuevos `oferta { pasadas, restantes, diasPorSemana, inicio }` y `sinConsolidar.items [{ date, groupId, groupCode }]` (informativos, no cambian ninguna cifra).
    - Tests: `tests/unit/debtReport.test.js`, `tests/integration/ledger.routes.test.js`.

76. **Cierre de semestre anticipado (D11):** el fin de semestre (nota 73) ya no es solo para 🎓 GRADUADOS. En la ficha del estudiante (`StudentsPage`, solo ADMIN/SUPERADMIN) un estudiante activo, no de prueba y con paquete que aún no completa tiene el botón **"🏁 Cerrar semestre de este estudiante"** → `SemesterEndModal` en modo cierre anticipado (fecha sugerida: hoy; motivo obligatorio; dice cuántas clases se dan por vistas y cuántas tenía por reponer).
    - **Dato:** `StudentSemesterEnd.assumedClasses` (Decimal(5,1), default 0; migración `20261210010000_semester_end_assumed_classes`, defensiva) = `pendientes.total` del día del cierre (`assumedClassesFor` en `services/semesterEnd.js`). La foto `summary` agrega `asumidas` y `pendientes`.
    - **Ledger** (`buildLedger`): con `finSemestre.assumedClasses > 0` agrega un consumo `kind: 'cierre'` con fecha `endDate` por `min(assumedClasses, paquete − consumido real)`. Así `consumidas.total = paquete`, `pendientes.total = 0` → GRADUADO (`graduadoEl` = fecha del cierre), semáforo GRIS, y `reposicion.pendientes`, `calendario.recuperables` y el déficit quedan en 0 por los topes que ya existían (sale del conteo de reposiciones, de "Agendar reposiciones", del correo semanal y del Excel de deudas). El derecho causado (lluvia, justificadas) sigue en el histórico: en Avance de las reposiciones cuenta como "sin reponer". Campos nuevos: `consumidas.cierre`, `consumidas.cierreItem { date, units }` y `finSemestre.asumidas` (también en `ledgerBrief`). El tope evita que un reporte tardío de una clase anterior lo pase del paquete; si después le suben el paquete, el cierre **no** cubre las clases nuevas (hay que **Deshacer**, que funciona igual que en la nota 73).
    - **Detalle clase a clase:** fila "🏁 Cierre de semestre · N clases dadas por vistas" en la ficha (`timeline`, `effect: 'CIERRE'`, cuenta en el acumulado) y en correo/ficha PDF (`classRows`, "Completa el paquete"). La ficha muestra "Cierre anticipado: se dieron por vistas N clases".
    - Tests: `tests/unit/semesterEnd.test.js` (reglas, ledger con cierre, reporte tardío, paquete ampliado), `tests/integration/semesterEnd.routes.test.js` (vista previa, motivo obligatorio, guardado, ledger después), `tests/unit/progressEmail.test.js` (fila); validado contra Postgres real y en el navegador (3/20 con 1 por reponer → 20/20 GRADUADO, 0 por reponer; Deshacer lo devuelve a 3/20 en G1).

77. **Reposiciones en otros programas del Club (`/admin/external-makeups`, ADMIN/Coordinador, menú Operación):** clases que un estudiante repone en **otra oferta del Club**. La coordinación registra fecha, **hora**, **créditos** (cuántas clases repone cada estudiante: 1, 2 o 0.5–10), programa (opcional) y uno o más estudiantes, y listo: no hay reporte posterior.
    - **Dato:** un `ClassSession` `kind=MAKEUP`, sin grupo ni profesor, con `externalProgram = true`, `startTime` y `effectiveUnits = créditos`, creado ya `REALIZADA`, con sus `MakeupParticipant` y un `AttendanceRecord` **PRESENTE** por estudiante (`attendanceType REGULAR`, como las reposiciones grupales). Título "Reposición en otro programa[: programa]", que es lo que se ve en el detalle clase a clase. Migración `20261215010000_external_program_makeups` (defensiva).
    - **Ledger:** sin cambios — cuenta como reposición vista (`reposicionesVistas`, `repuestas`) con sus unidades: consume paquete y salda primero la deuda de reposición; lo que sobra recupera festivos, como cualquier reposición.
    - **Sin pago:** no pasa por `costEngine` (no hay `CostRecord`). Se excluye de `GET /makeups` (listas de reposiciones, panel del profesor y del asistente), del calendario de Liquidación, de "Clases dadas" (`/reports/class-log`), de los conteos de clases realizadas del dashboard y del emparejamiento de la importación de asistencia. Las rutas de `/makeups/:id` (detalle, editar, reportar, cancelar, borrar) responden 409 para estos registros: se gestionan solo en su página.
    - **Reglas:** fecha no futura (se registra el día que la tomó o después); hora `HH:MM`; estudiantes existentes y activos. Para corregir, se elimina y se vuelve a registrar.
    - **UI:** `ExternalMakeupsPage.jsx` — el selector de estudiantes sale del ledger, muestra 🔁 por reponer / 📆 por reprogramar, ordena por deuda y por defecto muestra solo quienes deben clases.
    - Tests: `tests/integration/externalMakeups.test.js`; validado contra Postgres real (3 lluvias + registro de 2 créditos → 1 por reponer; al eliminar vuelve a 3; sin costos).

78. **Después de la fecha final del semestre no hay clases programadas:** `Semester.endDate` sigue siendo solo para proyecciones (D4: lo dictado después cuenta para el semestre), pero ya no se **esperan** clases regulares después de esa fecha. En `buildLedger`, `lastExpected = min(today, semesterEnd)` acota `sinConsolidar` (clases sin reporte), los festivos por reprogramar (`calendario.festivos/items`) y `oferta.pasadas`; `cubreCalendario` ya era 0 tras el cierre. En "Grupos del día" (`DashboardPage`) una fecha posterior al cierre se trata como día excluido: aviso "🏁 El semestre terminó el …", sin grupos para reportar (solo reposiciones); lo mismo en la vista del asistente. `/alerts/pending-reports` ya cortaba en `endDate`. Para dar clases regulares más allá, se **amplía el semestre** (nota 67). Tests: `tests/unit/studentLedger.test.js` ("después de la fecha final del semestre").

79. **Interruptor de correos automáticos (`/admin/config` → "Correos automáticos"):** `SystemConfig.auto_emails_enabled` (`'true'`/`'false'`, **apagado por defecto**, sin migración). Apagado, `/weekly-progress/feed` y `/graduation/feed` responden 200 con `{ recipients: [], skipped: [], paused: true }` (siguen exigiendo la clave), así el script de Google no envía nada y no falla. Las vistas previas siguen funcionando y traen `autoEmailsEnabled`; los paneles 📧/🎓 muestran un aviso rojo si está apagado. Ojo: con la lista vacía el script da por terminada la tanda de esa semana, así que si se enciende a mitad de semana el correo semanal sale la semana siguiente (o corriendo `enviarSemana` tras borrar `CYCLE_DONE`). Tests: `tests/integration/notifications.test.js`.

45. **Estado de asistencia N/A (`NO_APLICA`):** para estudiantes que **compran menos clases** que los días del grupo (p. ej. vienen 1 vez/semana en un grupo de 3 días). No cuenta **ni como asistencia ni como ausencia**: no consume paquete (no es "clase vista" — allowlist de `attendanceStats`), no genera reposición, no suma al pago del profesor (costEngine solo cuenta PRESENTE), no dispara INSCRITO, queda **fuera del denominador** de `attendanceRate` (reportes de clase/estudiante/profesor y portal padres) y **fuera de la distribución** del dashboard. (Las alertas de asistencia que descontaban N/A de las clases esperadas están **obsoletas**: D8. Desde D9 los días que toma el estudiante se registran en la matrícula, `StudentEnrollment.weekdays`; N/A queda como excepción puntual.) Cuarto botón **N/A** (gris) solo en el flujo regular (Step3); reposiciones y festivales no lo muestran (participantes asignados a mano) aunque el server lo acepta en las 3 whitelists. En la doble consolidación ambos reportes deben coincidir también en N/A (igualdad de string). Migración aislada `20260725010000_attendance_status_no_aplica` (`ADD VALUE IF NOT EXISTS`). Tests: `attendanceStats`, `consolidation`, `attendanceAlerts` (nuevo) y whitelist en `finalize.dual`.

51. **Importar asistencia desde Excel (carga masiva, solo SUPERADMIN):** para reportes tomados por fuera del sistema, sin que profesores, asistentes ni coordinador tengan que reportar. UI: tarjeta "Importar asistencia (Excel)" en la sección **Base de datos** de `/admin/config` (solo Superadmin) → **Vista previa** (no escribe) → **Importar**. Endpoint `POST /system/import-attendance`, lógica en `services/attendanceImport.js`. Formato: una fila por estudiante con **Fecha, Grupo, Estudiante, Marca** (P/A/J/NA) y opcionales **Detalle** («repone de X» → `attendanceType=REPOSICION`), **Profesor** (vacío = titular; distinto del titular = sustituto con nota "Importado desde Excel") y **Asistente** (vacío = sin asistente). Grupo **REP** = reposición grupal: se reporta la `MAKEUP` programada esa fecha que contenga a esos estudiantes (o se crea si viene Profesor). Cada clase regular entra como **dos `ClassReport` idénticos** (PROFESSOR + COORDINATOR) → `consolidateSession()` → MATCHED, `AttendanceRecord` y costos por el camino normal; así desaparece de "clases sin reportar". Pago: no se suspende por reporte tardío (estampa `paymentUnlockedAt/ById` = quien importa) y el asistente queda confirmado (`assistantConfirmed*`, triple coincidencia) → PAYABLE, pendiente de **aprobar** en Liquidación como cualquier clase. Estudiantes por nombre normalizado (sin tildes/mayúsculas); ante homónimos prefiere activo y luego inscrito en el grupo (o en el grupo del que repone). Reglas de seguridad: una clase con cualquier error no se carga entera; quincena cerrada → error. **Clases ya cargadas (reimportación):** el motor compara el archivo con lo que hay en el sistema y **el archivo nuevo manda**: sin diferencias → `omitir` («sin cambios»); con diferencias → `actualizar` (la vista previa lista cada cambio: marca distinta, estudiante que se agrega, tipo regular/reposición, profesor o asistente distinto). Solo cuenta lo que el archivo dice: un **estudiante que el archivo no trae se conserva** (los exports salen del roster actual y pierden a quien ya cambió de grupo) y un **Profesor/Asistente en blanco no borra** el que ya estaba. La actualización rehace los dos reportes y la consolidación (`diffClass()` es lógica pura, unit-testeada), deja constancia en `SessionEditLog` (`previousState`/`newState`, fuente «importación de Excel») y **conserva aprobación/pago/retención de Liquidación si el monto de esa persona no cambia**; si cambia (p. ej. otro tramo por un presente más), el pago vuelve a pendiente de aprobar y la respuesta trae `warnings` (en rojo en la tarjeta). Reposiciones: se empareja con la `MAKEUP` de esa fecha que más estudiantes comparta y se suman los participantes nuevos. Una clase **CANCELADA** en el sistema no se toca (se avisa). Totales: `toUpdate`/`updated` además de `toImport`/`imported`. Sin cambios de schema. Tests: `tests/unit/attendanceImport.test.js`, `tests/integration/attendanceImport.test.js`; validado contra Postgres real con el archivo de asistencia del 13–17 oct 2026 (los costos coinciden con la liquidación esperada).

52. **Estudiantes en otros grupos (Reportes → Otros grupos):** responde "¿quién asiste regularmente a un segundo grupo, a cuál y desde cuándo?" con la asistencia real del sistema. `GET /reports/second-groups` (ADMIN/SUPERADMIN/Coordinador; rango por defecto el semestre activo) toma los `AttendanceRecord` **PRESENTE** de clases **REGULARES** con grupo (las reposiciones grupales y festivales no tienen grupo y no cuentan) y, por cada pareja estudiante + grupo distinto de su **grupo principal** (primera inscripción PRIMARY), devuelve veces (días distintos), semanas distintas (lunes a domingo), días de la semana, primera y última asistencia, y si está inscrito ahí (`enrollmentType`, `enrolledAt`). También lista los grupos secundarios inscritos sin asistencias (veces = 0). Lógica pura en `services/secondGroups.js`. "Regular" = mínimo de veces y de semanas, ajustable en la vista (por defecto 3 veces en 2 semanas) sin recargar; el export (`/second-groups/export?minVisits&minWeeks`) usa el mismo umbral. Solo lectura: no inscribe a nadie. Sin montos. Tests: `tests/unit/secondGroups.test.js`, `tests/integration/secondGroups.test.js`; consulta validada contra Postgres real.
