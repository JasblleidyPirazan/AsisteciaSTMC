import StudentLedgerCard from '../../components/StudentLedgerCard';
import SemesterEndModal from '../../components/SemesterEndModal';
import { GLOSSARY } from '../../utils/glossary';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { api } from '../../api/client';
import { useAuth } from '../../hooks/useAuth';
import { bogotaTodayStr } from '../../utils/dates';
import { WeekdayPicker, weekdaysLabel, storedWeekdays } from '../../utils/weekdays';
import PageBack from '../../components/PageBack';
import EmptyState from '../../components/EmptyState';
import { toast } from '../../utils/toast';
import { STUDENT_STATUS, StudentStatusBadge } from '../../utils/studentStatus';

const BALL_COLOR = { Roja: '#E8526A', Naranja: '#EA8A2E', Verde: '#1FA971', Amarilla: '#E8A23B' };
const AVATAR_COLORS = ['#3F52A8', '#4F9FB2', '#7A5AF8', '#E8A23B', '#1FA971', '#E8526A', '#6F7BA6'];

function initials(name) {
  const p = String(name || '').trim().split(/\s+/);
  return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase() || '·';
}
function colorFor(str) {
  let h = 0;
  for (const c of String(str || '')) h = (h + c.charCodeAt(0)) % AVATAR_COLORS.length;
  return AVATAR_COLORS[h];
}
function primaryEnrollment(s) {
  return s.enrollments?.find((e) => e.enrollmentType === 'PRIMARY') || s.enrollments?.[0] || null;
}
function groupedByCode(list) {
  const out = {};
  for (const s of list) {
    const code = primaryEnrollment(s)?.group?.code || 'Sin grupo';
    (out[code] ||= []).push(s);
  }
  return out;
}
const HISTORY_BADGE = {
  PRESENTE: ['badge-green', 'Presente'],
  AUSENTE: ['badge-red', 'Ausente'],
  JUSTIFICADA: ['badge-blue', 'Justificado'],
  NO_APLICA: ['badge-gray', 'No aplica'],
};
// Efecto de cada clase en el balance del paquete (lo calcula el servidor)
const EFFECT = {
  CONSUME: { label: 'Consume', color: 'var(--green)' },
  DERECHO: { label: 'Derecho a reposición', color: 'var(--yellow)' },
  REPROGRAMADA: { label: 'Reprogramada', color: 'var(--blue)' },
  CIERRE: { label: 'Dadas por vistas al cerrar el semestre', color: 'var(--blue)' },
  NO_CUENTA: { label: 'No cuenta', color: 'var(--gray-400)' },
};
function historyBadge(t) {
  if (t.studentStatus === 'REPROGRAMADA') {
    return <span className="badge badge-blue" title={t.reason || 'Festivo o receso'}>Festivo / receso</span>;
  }
  if (t.studentStatus === 'CIERRE') {
    return <span className="badge badge-blue" title={t.reason || ''}>🏁 Cierre de semestre</span>;
  }
  if (t.studentStatus === 'CANCELADA') {
    return <span className="badge badge-gray">Cancelado{t.cancellationCategory === 'LLUVIA' ? ' por lluvia' : ''}</span>;
  }
  const m = HISTORY_BADGE[t.studentStatus];
  return m ? <span className={`badge ${m[0]}`}>{m[1]}</span> : <span className="badge badge-gray">—</span>;
}
function ageFrom(birthDate) {
  if (!birthDate) return null;
  const b = new Date(birthDate);
  if (isNaN(b)) return null;
  const now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) a--;
  return a >= 0 && a < 120 ? a : null;
}
function fmtDay(d) {
  if (!d) return '';
  return new Date(d).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
function fmtFullDate(d) {
  if (!d) return '';
  return new Date(d).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function fmtCOP(n) {
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n || 0);
}
const PAYMENT_METHODS = [
  { value: 'TRANSFERENCIA', label: 'Transferencia' },
  { value: 'EFECTIVO', label: 'Efectivo' },
  { value: 'WOMPI', label: 'Wompi' },
  { value: 'BOLD', label: 'Bold' },
];
const PAYMENT_METHOD_LABEL = Object.fromEntries(PAYMENT_METHODS.map((m) => [m.value, m.label]));

export default function StudentsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isReception = user?.role === 'RECEPTION';
  // Clases de semestre anterior: solo Admin y Superadmin (no Coordinador).
  const isAdmin = ['ADMIN', 'SUPERADMIN'].includes(user?.role);
  // Gestión avanzada (suspender / desactivar / grupos): ADMIN / SUPERADMIN / Coordinador.
  const canManage = ['ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER'].includes(user?.role);
  // Crear y editar datos básicos: la anterior + Recepción.
  const canEdit = canManage || isReception;
  const canImport = canManage;                        // importar Excel (no Recepción)
  // Registro de pagos: solo Recepción, Admin y Superadmin.
  const canSeePayments = ['ADMIN', 'SUPERADMIN', 'RECEPTION'].includes(user?.role);
  const canDeletePayment = ['ADMIN', 'SUPERADMIN'].includes(user?.role);
  // Borrado permanente: solo Admin y Superadmin.
  const canHardDelete = ['ADMIN', 'SUPERADMIN'].includes(user?.role);

  // Import modal (ADMIN) — subir Excel de matrícula
  const [showImport, setShowImport] = useState(false);
  const [importB64, setImportB64] = useState('');
  const [importName, setImportName] = useState('');
  const [importPreview, setImportPreview] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const [importError, setImportError] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [students, setStudents] = useState([]);
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', document: '', phone: '', guardianName: '', birthDate: '', classesStartDate: bogotaTodayStr(), primaryGroupId: '', secondaryGroupId: '', classesAcquired: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Edit modal
  const [editTarget, setEditTarget] = useState(null); // student object
  const [editForm, setEditForm] = useState({ name: '', email: '', classesAcquired: '' });
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  // Suspension modal
  const [suspendTarget, setSuspendTarget] = useState(null); // student object
  const [suspendForm, setSuspendForm] = useState({ from: '', until: '', reason: '' });
  const [suspendError, setSuspendError] = useState('');
  const [suspendSaving, setSuspendSaving] = useState(false);

  // Sort: 'name' | 'group' | 'attendance'
  const [sortBy, setSortBy] = useState('name');
  // Búsqueda y filtros
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVOS');
  const [groupFilter, setGroupFilter] = useState('');
  const [attendance, setAttendance] = useState({});
  const [semester, setSemester] = useState(null);

  // Ficha del estudiante (modal de detalle)
  const [detailTarget, setDetailTarget] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [prevAmount, setPrevAmount] = useState('');
  const [prevSaving, setPrevSaving] = useState(false);

  // Registro de pagos (dentro de la ficha)
  const [payments, setPayments] = useState(null);
  const [makeupDebt, setMakeupDebt] = useState(null);
  const emptyPayForm = { paymentDate: bogotaTodayStr(), method: 'TRANSFERENCIA', amount: '', note: '' };
  const [payForm, setPayForm] = useState(emptyPayForm);
  const [paySaving, setPaySaving] = useState(false);
  const [payError, setPayError] = useState('');

  // Deactivation modal
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [deactivateReason, setDeactivateReason] = useState('');
  const [deactivating, setDeactivating] = useState(false);

  // Permanent-delete modal (Admin/Superadmin)
  const [hardDelTarget, setHardDelTarget] = useState(null);
  const [hardDelText, setHardDelText] = useState('');
  const [hardDeleting, setHardDeleting] = useState(false);

  // Fecha de fin de semestre (nota 73): graduado que se retira
  const [semesterEndTarget, setSemesterEndTarget] = useState(null);

  // Group management modal
  const [manageTarget, setManageTarget] = useState(null); // student object
  const [groupAction, setGroupAction] = useState('transfer'); // 'transfer' | 'add'
  const [fromGroupId, setFromGroupId] = useState('');
  const [targetGroupId, setTargetGroupId] = useState('');
  // Días que toma en el grupo destino (null = todos) y borrador de días por matrícula actual
  const [targetDays, setTargetDays] = useState(null);
  const [daysDraft, setDaysDraft] = useState({}); // { [groupId]: días | null }
  const [daysSaving, setDaysSaving] = useState('');
  const [groupReason, setGroupReason] = useState('');
  const [groupSaving, setGroupSaving] = useState(false);
  const [groupError, setGroupError] = useState('');

  const location = useLocation();

  useEffect(() => {
    Promise.all([
      api.get('/students', { active: 'false' }),          // todos (activos e inactivos)
      api.get('/groups', { active: 'true' }),
      api.get('/students/attendance-summary').catch(() => ({})),
      api.get('/semesters/active').catch(() => null),
    ]).then(([s, g, att, sem]) => {
      setStudents(s); setGroups(g); setAttendance(att || {}); setSemester(sem);
      // Enlace profundo desde otra vista (Alertas, Contabilidad…): abre la
      // ficha del estudiante indicado en location.state.focusStudentId.
      const fid = location.state?.focusStudentId;
      if (fid) {
        const target = s.find((x) => x.id === fid);
        if (target) openDetail(target);
      }
    }).finally(() => setLoading(false));
  }, []);

  // Un estudiante "sin grupo" = activo (no inactivo) y sin ninguna matrícula a grupo.
  // Quien tiene fin de semestre confirmado salió de sus grupos a propósito (nota 73).
  const hasNoGroup = (s) => s.studentStatus !== 'INACTIVO' && !s.semesterEnd && !s.enrollments?.some((e) => e.group);
  // Completó su paquete y aún no se le registra la fecha de fin de semestre
  const pendingSemesterEnd = (s) => s.studentStatus === 'GRADUADO' && !s.semesterEnd;

  // Resumen por estado (tarjeta superior)
  const summary = useMemo(() => {
    const c = { total: students.length, activos: 0, matriculados: 0, inscritos: 0, graduados: 0, porConfirmar: 0, finSemestre: 0, preinscritos: 0, prueba: 0, suspendidos: 0, inactivos: 0, sinGrupo: 0, sinNacimiento: 0 };
    for (const s of students) {
      if (s.studentStatus === 'INACTIVO') c.inactivos++;
      else {
        c.activos++;
        if (s.studentStatus === 'MATRICULADO') c.matriculados++;
        else if (s.studentStatus === 'INSCRITO') c.inscritos++;
        else if (s.studentStatus === 'GRADUADO') c.graduados++;
        else if (s.studentStatus === 'PREINSCRITO') c.preinscritos++;
        else if (s.studentStatus === 'PRUEBA') c.prueba++;
        else if (s.studentStatus === 'SUSPENDIDO') c.suspendidos++;
      }
      if (hasNoGroup(s)) c.sinGrupo++;
      if (pendingSemesterEnd(s)) c.porConfirmar++;
      if (s.semesterEnd) c.finSemestre++;
      if (s.missingBirthDate) c.sinNacimiento++;
    }
    return c;
  }, [students]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    let arr = students.filter((s) => {
      // "PRUEBA" filtra los estudiantes de clase de prueba (isTrial), sin importar su estado.
      if (statusFilter === 'PRUEBA') { if (!s.isTrial) return false; }
      else if (statusFilter === 'SIN_NACIMIENTO') { if (!s.missingBirthDate) return false; }
      else if (statusFilter === 'SIN_GRUPO') { if (!hasNoGroup(s)) return false; }
      else if (statusFilter === 'POR_CONFIRMAR_FIN') { if (!pendingSemesterEnd(s)) return false; }
      else if (statusFilter === 'FIN_SEMESTRE') { if (!s.semesterEnd) return false; }
      else if (statusFilter === 'ACTIVOS' && s.studentStatus === 'INACTIVO') return false;
      else if (statusFilter !== 'ACTIVOS' && statusFilter !== 'TODOS' && s.studentStatus !== statusFilter) return false;
      if (groupFilter && !s.enrollments?.some((e) => e.group?.id === groupFilter)) return false;
      if (q && !s.name.toLowerCase().includes(q)) return false;
      return true;
    });
    const rate = (s) => attendance[s.id]?.rate ?? -1;
    arr.sort((a, b) => {
      if (sortBy === 'attendance') return rate(b) - rate(a) || a.name.localeCompare(b.name);
      if (sortBy === 'group') {
        const ga = primaryEnrollment(a)?.group?.code || 'zzz';
        const gb = primaryEnrollment(b)?.group?.code || 'zzz';
        if (ga !== gb) return ga.localeCompare(gb, 'es', { numeric: true, sensitivity: 'base' });
      }
      return a.name.localeCompare(b.name);
    });
    return arr;
  }, [students, search, statusFilter, groupFilter, sortBy, attendance]);

  function openDetail(s) {
    setDetailTarget(s); setDetail(null); setDetailLoading(true); setPrevAmount('');
    api.get(`/students/${s.id}/report`)
      .then(setDetail).catch(() => setDetail({ error: true })).finally(() => setDetailLoading(false));
    setMakeupDebt(null);
    api.get(`/students/${s.id}/makeup-debt`).then((d) => setMakeupDebt(d || { none: true })).catch(() => setMakeupDebt({ error: true }));
    if (canSeePayments) {
      setPayments(null); setPayForm(emptyPayForm); setPayError('');
      api.get(`/students/${s.id}/payments`).then(setPayments).catch(() => setPayments({ error: true }));
    }
  }

  async function addPayment(e) {
    e.preventDefault();
    setPayError('');
    if (!payForm.amount || parseFloat(payForm.amount) <= 0) { setPayError('Ingresa un valor válido'); return; }
    setPaySaving(true);
    try {
      await api.post(`/students/${detailTarget.id}/payments`, {
        paymentDate: payForm.paymentDate,
        method: payForm.method,
        amount: parseFloat(payForm.amount),
        note: payForm.note || null,
      });
      const data = await api.get(`/students/${detailTarget.id}/payments`);
      setPayments(data); setPayForm(emptyPayForm);
      toast.success('Pago registrado');
      await refreshStudentStatus(detailTarget.id);
    } catch (err) {
      setPayError(err.message);
    } finally {
      setPaySaving(false);
    }
  }

  // El estado (Matriculado/Inscrito/…) se deriva de los pagos: al registrar o
  // eliminar uno, se refresca el estudiante en la lista y en la ficha abierta.
  async function refreshStudentStatus(studentId) {
    try {
      const [fresh, rep] = await Promise.all([
        api.get(`/students/${studentId}`),
        api.get(`/students/${studentId}/report`),
      ]);
      setStudents((prev) => prev.map((s) => (s.id === studentId ? { ...s, ...fresh } : s)));
      setDetail(rep);
    } catch { /* refresco best-effort */ }
  }

  async function deletePayment(paymentId) {
    if (!confirm('¿Eliminar este pago?')) return;
    try {
      await api.delete(`/students/${detailTarget.id}/payments/${paymentId}`);
      const data = await api.get(`/students/${detailTarget.id}/payments`);
      setPayments(data);
      await refreshStudentStatus(detailTarget.id);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function addPreviousClasses() {
    const amount = parseInt(prevAmount, 10);
    if (!Number.isFinite(amount) || amount === 0) return;
    setPrevSaving(true);
    try {
      const updated = await api.post(`/students/${detailTarget.id}/previous-classes`, { amount });
      setStudents(students.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));
      const rep = await api.get(`/students/${detailTarget.id}/report`);
      setDetail(rep); setPrevAmount('');
    } catch (err) { toast.error(err.message); } finally { setPrevSaving(false); }
  }

  function StudentRow({ s }) {
    const pe = primaryEnrollment(s);
    const g = pe?.group;
    const secondaries = (s.enrollments?.length || 0) - (pe ? 1 : 0);
    const rate = attendance[s.id]?.rate;
    return (
      <div className="card card-tap mb-2" onClick={() => openDetail(s)}>
        <div className="flex items-center gap-3">
          <span className="avatar" style={{ background: colorFor(s.name) }}>{initials(s.name)}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
              <span className="font-medium">{s.name}</span>
              <StudentStatusBadge status={s.studentStatus} missingBirthDate={s.missingBirthDate} />
              {hasNoGroup(s) && !s.isTrial && <span className="badge badge-red">Sin grupo</span>}
              {s.semesterEnd && <span className="badge badge-gray" title="Fecha de fin de semestre">🏁 Fin {fmtDay(s.semesterEnd.fecha)}</span>}
            </div>
            <div className="text-xs text-gray" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {g?.code || (s.semesterEnd ? `Estuvo en ${s.semesterEnd.grupos.join(', ') || '—'}` : 'Sin grupo')}{secondaries > 0 ? ` +${secondaries}` : ''}{g?.professor?.name ? ` · ${g.professor.name}` : ''}
            </div>
          </div>
          <div className="flex items-center gap-2" style={{ flexShrink: 0 }}>
            {rate != null && (
              <span className="font-medium text-sm" style={{ color: rate >= 90 ? 'var(--green)' : rate >= 75 ? 'var(--yellow)' : 'var(--red)' }}>{rate}%</span>
            )}
            {g?.ballLevel && <span className="legend-dot" style={{ background: BALL_COLOR[g.ballLevel] || 'var(--gray-400)' }} />}
          </div>
        </div>
      </div>
    );
  }

  async function exportStudents() {
    setExporting(true);
    try {
      const token = localStorage.getItem('stmc_token');
      const base = import.meta.env.VITE_API_URL || '/api';
      const res = await fetch(`${base}/students/export`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error('Error al exportar');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'estudiantes.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setExporting(false);
    }
  }

  function openImport() {
    setShowImport(true);
    setImportB64(''); setImportName('');
    setImportPreview(null); setImportResult(null); setImportError('');
  }

  function onImportFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportName(file.name);
    setImportPreview(null); setImportResult(null); setImportError('');
    const reader = new FileReader();
    reader.onload = () => setImportB64(String(reader.result).split(',')[1] || '');
    reader.onerror = () => setImportError('No se pudo leer el archivo');
    reader.readAsDataURL(file);
  }

  async function runImport(dryRun) {
    if (!importB64) { setImportError('Selecciona un archivo .xlsx'); return; }
    setImportBusy(true); setImportError('');
    try {
      const data = await api.post('/students/import', { fileBase64: importB64, dryRun });
      if (dryRun) { setImportPreview(data); setImportResult(null); }
      else {
        setImportResult(data);
        const s = await api.get('/students', { active: 'true' });
        setStudents(s);
      }
    } catch (err) {
      setImportError(err.message);
    } finally {
      setImportBusy(false);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const s = await api.post('/students', form);
      setStudents([...students, s]);
      setShowForm(false);
      setForm({ name: '', email: '', document: '', phone: '', guardianName: '', birthDate: '', classesStartDate: bogotaTodayStr(), primaryGroupId: '', secondaryGroupId: '', classesAcquired: '' });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function openEdit(student) {
    setEditTarget(student);
    setEditForm({
      name: student.name,
      email: student.email || '',
      document: student.document || '',
      phone: student.phone || '',
      guardianName: student.guardianName || '',
      birthDate: student.birthDate ? String(student.birthDate).slice(0, 10) : '',
      classesStartDate: student.classesStartDate ? String(student.classesStartDate).slice(0, 10) : '',
      classesAcquired: student.classesAcquired != null ? String(student.classesAcquired) : '',
      isTrial: !!student.isTrial,
    });
    setEditError('');
  }

  async function handleEdit(e) {
    e.preventDefault();
    setEditSaving(true);
    setEditError('');
    try {
      let updated = editTarget;
      // General fields — solo si tiene permiso de editar estudiantes
      if (canEdit) {
        updated = await api.put(`/students/${editTarget.id}`, {
          name: editForm.name,
          email: editForm.email || null,
          document: editForm.document || null,
          phone: editForm.phone || null,
          guardianName: editForm.guardianName || null,
          birthDate: editForm.birthDate || null,
          classesStartDate: editForm.classesStartDate || null,
          classesAcquired: parseInt(editForm.classesAcquired) || 0,
          isTrial: editForm.isTrial,
        });
      }
      setStudents(students.map((s) => (s.id === editTarget.id ? { ...s, ...updated } : s)));
      setEditTarget(null);
    } catch (err) {
      setEditError(err.message);
    } finally {
      setEditSaving(false);
    }
  }

  function openSuspend(student) {
    setSuspendTarget(student);
    setSuspendForm({ from: '', until: '', reason: '' });
    setSuspendError('');
  }

  async function handleSuspend(e) {
    e.preventDefault();
    setSuspendSaving(true);
    setSuspendError('');
    try {
      const updated = await api.post(`/students/${suspendTarget.id}/suspend`, suspendForm);
      setStudents(students.map((s) => (s.id === suspendTarget.id ? { ...s, ...updated } : s)));
      setSuspendTarget(null);
    } catch (err) {
      setSuspendError(err.message);
    } finally {
      setSuspendSaving(false);
    }
  }

  async function handleUnsuspend(student) {
    if (!confirm(`¿Levantar la suspensión de ${student.name}?`)) return;
    try {
      const updated = await api.post(`/students/${student.id}/unsuspend`, {});
      setStudents(students.map((s) => (s.id === student.id ? { ...s, ...updated } : s)));
    } catch (err) {
      toast.error(err.message);
    }
  }

  function openDeactivate(student) {
    setDeactivateTarget(student);
    setDeactivateReason('');
  }

  async function confirmDeactivate() {
    if (!deactivateReason.trim()) return;
    setDeactivating(true);
    try {
      await api.delete(`/students/${deactivateTarget.id}`, { reason: deactivateReason.trim() });
      setStudents(students.map((s) => (s.id === deactivateTarget.id ? { ...s, active: false, studentStatus: 'INACTIVO' } : s)));
      setDeactivateTarget(null);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDeactivating(false);
    }
  }

  async function confirmHardDelete() {
    if (hardDelText.trim().toLowerCase() !== hardDelTarget.name.trim().toLowerCase()) return;
    setHardDeleting(true);
    try {
      await api.delete(`/students/${hardDelTarget.id}/permanent`, { confirm: true });
      setStudents(students.filter((s) => s.id !== hardDelTarget.id));
      setHardDelTarget(null);
      setDetailTarget(null);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setHardDeleting(false);
    }
  }

  // Fin de semestre registrado: el estudiante ya no tiene grupos (lista y ficha)
  async function onSemesterEndDone(res) {
    const id = semesterEndTarget.id;
    setSemesterEndTarget(null);
    toast.success(`${res?.assumedClasses > 0 ? `Semestre cerrado · ${res.assumedClasses} clase${res.assumedClasses === 1 ? '' : 's'} dadas por vistas` : 'Fin de semestre registrado'}${res?.removedGroups?.length ? ` · salió de ${res.removedGroups.join(', ')}` : ''}`);
    await refreshStudentStatus(id);
    reloadLedgerCard(id);
  }

  // La tarjeta del paquete (ledger) cambia al cerrar o reabrir las matrículas
  function reloadLedgerCard(studentId) {
    api.get(`/students/${studentId}/makeup-debt`).then((d) => setMakeupDebt(d || { none: true })).catch(() => {});
  }

  async function undoSemesterEnd() {
    if (!confirm('¿Deshacer el fin de semestre? Vuelve a los grupos en que estaba (si siguen activos).')) return;
    try {
      const res = await api.delete(`/students/${detailTarget.id}/semester-end`);
      toast.success(`Se deshizo el fin de semestre${res?.restoredGroups?.length ? ` · vuelve a ${res.restoredGroups.join(', ')}` : ''}`);
      if (res?.skippedGroups?.length) toast.error(`No se restauró ${res.skippedGroups.join(', ')}: el grupo ya no está activo`);
      await refreshStudentStatus(detailTarget.id);
      reloadLedgerCard(detailTarget.id);
    } catch (err) {
      toast.error(err.message);
    }
  }

  function openManageGroups(student) {
    setManageTarget(student);
    setGroupAction('transfer');
    setFromGroupId(student.enrollments?.[0]?.group?.id || '');
    setTargetGroupId('');
    setTargetDays(null);
    setDaysDraft({});
    setGroupReason('');
    setGroupError('');
  }

  async function handleGroupAction() {
    if (!targetGroupId) { setGroupError('Selecciona el grupo de destino'); return; }
    setGroupSaving(true);
    setGroupError('');
    try {
      let updated;
      if (groupAction === 'transfer') {
        updated = await api.post(`/students/${manageTarget.id}/transfer`, {
          fromGroupId: fromGroupId || undefined,
          toGroupId: targetGroupId,
          reason: groupReason || undefined,
          weekdays: targetDays,
        });
      } else {
        await api.post(`/students/${manageTarget.id}/enrollments`, {
          groupId: targetGroupId,
          enrollmentType: 'SECONDARY',
          weekdays: targetDays,
        });
        updated = await api.get(`/students/${manageTarget.id}`);
      }
      setStudents(students.map((s) => (s.id === manageTarget.id ? { ...s, ...updated } : s)));
      setManageTarget(null);
    } catch (err) {
      setGroupError(err.message);
    } finally {
      setGroupSaving(false);
    }
  }

  // Guarda los días que el estudiante toma en un grupo en el que ya está
  async function saveEnrollmentDays(enrollment) {
    const groupId = enrollment.group?.id;
    const weekdays = groupId in daysDraft ? daysDraft[groupId] : storedWeekdays(enrollment.weekdays);
    setDaysSaving(groupId);
    setGroupError('');
    try {
      const saved = await api.patch(`/students/${manageTarget.id}/enrollments/${groupId}`, { weekdays });
      const apply = (s) => (s.id === manageTarget.id
        ? { ...s, enrollments: s.enrollments.map((e) => (e.group?.id === groupId ? { ...e, weekdays: saved.weekdays } : e)) }
        : s);
      setStudents((prev) => prev.map(apply));
      setManageTarget((m) => apply(m));
      setDetail((d) => (d?.student ? { ...d, student: apply(d.student) } : d));
      setDaysDraft((d) => { const { [groupId]: _gone, ...rest } = d; return rest; });
      toast.success('Días guardados');
    } catch (err) {
      setGroupError(err.message);
    } finally {
      setDaysSaving('');
    }
  }

  async function handleRemoveGroup(studentId, groupId) {
    if (!confirm('¿Quitar al estudiante de este grupo?')) return;
    try {
      await api.delete(`/students/${studentId}/enrollments/${groupId}`);
      setStudents(students.map((s) =>
        s.id === studentId
          ? { ...s, enrollments: s.enrollments.filter((e) => e.group?.id !== groupId) }
          : s
      ));
    } catch (err) {
      toast.error(err.message);
    }
  }

  function renderDetail() {
    if (detailLoading || !detail) return <div className="spinner" />;
    if (detail.error) return <div className="alert alert-error">No se pudo cargar la ficha.</div>;
    const st = detail.student;
    const sum = detail.summary;
    const g = primaryEnrollment(st)?.group;
    const age = ageFrom(st.birthDate);
    const totalClasses = (st.classesAcquired || 0) + (st.previousClasses || 0);
    const wa = String(st.phone || '').replace(/\D/g, '');
    return (
      <>
        <div className="flex items-center gap-3 mb-3">
          <span className="avatar" style={{ width: 52, height: 52, fontSize: '1rem', background: colorFor(st.name) }}>{initials(st.name)}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
              <h3>{st.name}</h3>
              <StudentStatusBadge status={st.studentStatus} missingBirthDate={st.missingBirthDate} />
            </div>
            <div className="flex items-center gap-2 mt-1" style={{ flexWrap: 'wrap' }}>
              {g?.ballLevel && <span className="chip"><span className="legend-dot" style={{ background: BALL_COLOR[g.ballLevel] || 'var(--gray-400)' }} /> {g.ballLevel}{g.subLevel || ''}</span>}
              {(st.enrollments || []).length > 0
                ? [...st.enrollments].sort((a, b) => (a.enrollmentType === 'PRIMARY' ? -1 : 1) - (b.enrollmentType === 'PRIMARY' ? -1 : 1)).map((e) => (
                  <span key={e.group?.id} className="chip" title={weekdaysLabel(e.weekdays) ? 'Días que toma en este grupo' : 'Toma todos los días del grupo'}>
                    {e.group?.code}{weekdaysLabel(e.weekdays) ? ` · ${weekdaysLabel(e.weekdays)}` : ''}
                  </span>
                ))
                : g?.code && <span className="chip">{g.code}</span>}
              {g?.professor?.name && <span className="chip">{g.professor.name}</span>}
              {age != null && <span className="chip">{age} años</span>}
            </div>
          </div>
        </div>

        <div className="text-sm text-gray mb-1">
          {st.guardianName && <>Acudiente: <strong>{st.guardianName}</strong></>}
          {st.phone && <> · 📞 {st.phone}</>}
        </div>
        <div className="text-xs text-gray mb-3">
          {st.email && <>✉️ {st.email}</>}
          {primaryEnrollment(st)?.enrolledAt && <> · Ingreso {fmtFullDate(primaryEnrollment(st).enrolledAt)}</>}
          {st.classesStartDate && <> · Inicio de clases {fmtFullDate(st.classesStartDate)}</>}
          {/* Fin del paquete: real si ya lo completó, estimado si sigue en curso. La
              fecha de fin de semestre (retiro confirmado por el admin) va aparte. */}
          {st.graduatedOn
            ? <> · <strong style={{ color: 'var(--green)' }}>🎓 Completó su paquete {fmtFullDate(st.graduatedOn)}</strong></>
            : makeupDebt?.progress?.projectedEnd && (
              <> · Fin del paquete estimado {fmtFullDate(makeupDebt.progress.projectedEnd)}{makeupDebt.progress.endsBeyondSemester ? ' (después del cierre)' : ''}</>
            )}
        </div>

        {/* Fecha de fin de semestre (nota 73) */}
        {st.semesterEnd ? (
          <div className="card mb-3" style={{ background: 'var(--surface-2)', borderLeft: '4px solid var(--gray-400)' }}>
            <div className="text-sm"><strong>🏁 Fin de semestre: {fmtFullDate(st.semesterEnd.fecha)}</strong></div>
            <div className="text-xs text-gray mt-1">
              Ya no está en grupos ni en las listas de asistencia; su historial del semestre se conserva.
              {st.semesterEnd.grupos.length > 0 && <> Estuvo en <strong>{st.semesterEnd.grupos.join(', ')}</strong>.</>}
              {st.semesterEnd.confirmadoPor && <> Confirmado por {st.semesterEnd.confirmadoPor}.</>}
              {st.semesterEnd.nota && <> “{st.semesterEnd.nota}”</>}
            </div>
            {st.semesterEnd.asumidas > 0 && (
              <div className="text-xs mt-1" style={{ color: 'var(--blue)' }}>
                Cierre anticipado: se dieron por vistas <strong>{st.semesterEnd.asumidas}</strong> clase{st.semesterEnd.asumidas === 1 ? '' : 's'} que le faltaban.
              </div>
            )}
            {isAdmin && (
              <button className="btn btn-outline mt-2" style={{ minHeight: 32, fontSize: '0.8rem' }} onClick={undoSemesterEnd}>
                Deshacer (volver a sus grupos)
              </button>
            )}
          </div>
        ) : st.studentStatus === 'GRADUADO' && isAdmin && (
          <div className="card mb-3" style={{ background: 'var(--green-light)' }}>
            <div className="text-sm">🎓 Completó su paquete de clases. Si ya se retira, registra su <strong>fecha de fin de semestre</strong>: sale de sus grupos y de las listas de asistencia y queda como registro histórico.</div>
            <button className="btn btn-primary mt-2" style={{ minHeight: 36 }} onClick={() => setSemesterEndTarget(detailTarget)}>
              🏁 Registrar fin de semestre
            </button>
          </div>
        )}
        {/* Cierre anticipado (nota 76): le faltan clases, pero se retira; las que
            le faltan se dan por vistas y sale del conteo de reposiciones */}
        {!st.semesterEnd && isAdmin && !['GRADUADO', 'INACTIVO', 'PRUEBA'].includes(st.studentStatus)
          && ((st.classesAcquired || 0) + (st.previousClasses || 0)) > 0 && (
          <div className="mb-3">
            <button className="btn btn-outline" style={{ minHeight: 34, fontSize: '0.82rem', width: '100%' }}
              onClick={() => setSemesterEndTarget(detailTarget)}
              title="Saca al estudiante de sus grupos y da por vistas las clases que le faltan">
              🏁 Cerrar semestre de este estudiante
            </button>
          </div>
        )}

        <div className="flex gap-2 mb-3">
          {wa && <a className="btn btn-success" style={{ flex: 1 }} href={`https://wa.me/57${wa}`} target="_blank" rel="noreferrer">WhatsApp</a>}
          {st.email && <a className="btn btn-outline" style={{ flex: 1 }} href={`mailto:${st.email}`}>Enviar correo</a>}
        </div>

        {makeupDebt && !makeupDebt.error && !makeupDebt.none && (
          <div className="card mb-3" style={{ background: 'var(--surface-2)' }}>
            <StudentLedgerCard ledger={makeupDebt} />
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(108px, 1fr))', gap: 8 }} className="mb-3">
          <div className="stat-box"><div className="num">{totalClasses}</div><div className="lbl">Clases adquiridas</div></div>
          <div className="stat-box"><div className="num">{sum.attendanceRate != null ? `${sum.attendanceRate}%` : '—'}</div><div className="lbl" title={GLOSSARY.vistas}>Asistencia · {sum.classesSeen} vistas</div></div>
          <div className="stat-box"><div className="num" style={{ color: 'var(--red)' }}>{sum.absent}</div><div className="lbl">Faltas</div></div>
          <div className="stat-box"><div className="num" style={{ color: 'var(--blue)' }}>{sum.cancelledRain}</div><div className="lbl">Canceladas · lluvia</div></div>
        </div>

        {isAdmin && (
          <div className="card mb-3" style={{ background: 'var(--surface-2)' }}>
            <div className="text-sm font-medium">Clases de semestre anterior</div>
            <div className="text-xs text-gray mb-2">Se suman a las adquiridas ({st.classesAcquired} de este semestre + {st.previousClasses} previas).</div>
            <div className="flex gap-2">
              <input type="number" className="form-input" style={{ maxWidth: 130 }} placeholder="Ej: 8"
                value={prevAmount} onChange={(e) => setPrevAmount(e.target.value)} />
              <button className="btn btn-primary" onClick={addPreviousClasses} disabled={prevSaving || !prevAmount}>
                {prevSaving ? '...' : 'Sumar'}
              </button>
            </div>
          </div>
        )}

        {canSeePayments && (
          <div className="card mb-3">
            <div className="flex items-center justify-between mb-2" style={{ flexWrap: 'wrap', gap: 6 }}>
              <h3>Registro de pagos</h3>
              {payments && !payments.error && (
                <span className="badge badge-green">{fmtCOP(payments.total)} · {payments.count} pago{payments.count !== 1 ? 's' : ''}</span>
              )}
            </div>

            {/* Estado del plan: valor esperado vs pagado (deriva Matriculado/Inscrito) */}
            {st.tuition && (
              st.missingBirthDate ? (
                <div className="alert alert-error mb-2" style={{ fontSize: '0.8rem' }}>
                  ⚠️ Sin fecha de nacimiento no se puede calcular la tarifa (adulto/pequeño) ni el saldo.
                  Edita al estudiante e ingrésala.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(108px, 1fr))', gap: 8 }} className="mb-3">
                  <div className="stat-box">
                    <div className="num" style={{ fontSize: '0.95rem' }}>{st.tuition.category === 'ADULTO' ? 'Adulto' : st.tuition.category === 'PEQUENO' ? 'Pequeño' : '—'}</div>
                    <div className="lbl">Categoría</div>
                  </div>
                  <div className="stat-box">
                    <div className="num" style={{ fontSize: '0.95rem' }}>{st.tuition.expectedTotal != null ? fmtCOP(st.tuition.expectedTotal) : '—'}</div>
                    <div className="lbl">Valor plan · {st.classesAcquired || 0} clases</div>
                  </div>
                  <div className="stat-box">
                    <div className="num" style={{ fontSize: '0.95rem', color: 'var(--green)' }}>{fmtCOP(st.tuition.totalPaid)}</div>
                    <div className="lbl">Pagado</div>
                  </div>
                  <div className="stat-box">
                    <div className="num" style={{ fontSize: '0.95rem', color: st.tuition.balance > 0 ? 'var(--red)' : 'var(--green)' }}>
                      {st.tuition.balance != null ? fmtCOP(st.tuition.balance) : '—'}
                    </div>
                    <div className="lbl">{st.tuition.balance === 0 ? 'Sin deuda ✅' : 'Saldo pendiente'}</div>
                  </div>
                </div>
              )
            )}

            {payError && <div className="alert alert-error mb-2">{payError}</div>}

            {/* Nuevo pago */}
            <form onSubmit={addPayment} className="mb-3">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="form-group" style={{ marginBottom: 8 }}>
                  <label className="form-label">Fecha de pago</label>
                  <input type="date" className="form-input" required value={payForm.paymentDate}
                    onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} />
                </div>
                <div className="form-group" style={{ marginBottom: 8 }}>
                  <label className="form-label">Medio de pago</label>
                  <select className="form-input form-select" value={payForm.method}
                    onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                    {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="form-group" style={{ marginBottom: 8 }}>
                  <label className="form-label">Valor</label>
                  {/* step="any": acepta cualquier monto (no solo múltiplos de 1000) */}
                  <input type="number" className="form-input" min={0} step="any" required placeholder="Ej: 120000"
                    value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} />
                </div>
                <div className="form-group" style={{ marginBottom: 8 }}>
                  <label className="form-label">Nota (opcional)</label>
                  <input type="text" className="form-input" maxLength={200} placeholder="Ref, concepto…"
                    value={payForm.note} onChange={(e) => setPayForm({ ...payForm, note: e.target.value })} />
                </div>
              </div>
              <button type="submit" className="btn btn-primary btn-full" disabled={paySaving}>
                {paySaving ? 'Registrando…' : '＋ Registrar pago'}
              </button>
            </form>

            {/* Historial de pagos */}
            {!payments ? (
              <div className="spinner" />
            ) : payments.error ? (
              <div className="alert alert-error">No se pudieron cargar los pagos.</div>
            ) : payments.payments.length === 0 ? (
              <div className="text-sm text-gray">Sin pagos registrados.</div>
            ) : (
              <div style={{ maxHeight: 220, overflowY: 'auto' }}>
                {payments.payments.map((p) => (
                  <div key={p.id} className="home-list-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="text-sm font-medium">{fmtCOP(p.amount)} <span className="badge badge-gray" style={{ fontSize: '0.66rem' }}>{PAYMENT_METHOD_LABEL[p.method] || p.method}</span></div>
                      <div className="text-xs text-gray">
                        {fmtFullDate(p.paymentDate)}{p.receivedByName ? ` · recibió ${p.receivedByName}` : ''}{p.note ? ` · ${p.note}` : ''}
                      </div>
                    </div>
                    {canDeletePayment && (
                      <button className="btn btn-ghost" style={{ minHeight: 26, padding: '0 6px', fontSize: '0.7rem', color: 'var(--red)' }}
                        onClick={() => deletePayment(p.id)}>Eliminar</button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {makeupDebt && !makeupDebt.error && !makeupDebt.none && (() => {
          // Dos conceptos separados (trazabilidad: cada clase con su origen)
          const makeupItems = makeupDebt.items.filter((it) => it.type !== 'HOLIDAY');
          const calendarItems = makeupDebt.items.filter((it) => it.type === 'HOLIDAY');
          const row = (it, i, badge) => (
            <div key={i} className="home-list-row">
              <span className="text-sm text-gray" style={{ width: 56 }}>{fmtDay(it.date)}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="text-sm font-medium">{it.groupCode || it.label || '—'}</div>
                {it.reason && <div className="text-xs text-gray">{it.reason}</div>}
              </div>
              {badge}
            </div>
          );
          return (
            <>
              {(makeupItems.length > 0 || makeupDebt.madeUpItems.length > 0) && (
                <>
                  <div className="flex items-center justify-between mb-2" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <h3>Clases de reposición</h3>
                    <span className={`badge ${makeupDebt.pending > 0 ? 'badge-red' : 'badge-green'}`}>
                      {makeupDebt.pending} por reponer
                    </span>
                  </div>
                  <div className="card mb-3" style={{ maxHeight: 260, overflowY: 'auto' }}>
                    {makeupItems.map((it, i) => row(it, `o${i}`, it.type === 'RAIN'
                      ? <span className="badge badge-gray">🌧️ Lluvia</span>
                      : <span className="badge badge-blue">Justificada</span>))}
                    {makeupDebt.madeUpItems.map((it, i) => row(it, `m${i}`, it.absent
                      ? <span className="badge badge-red" title="Faltó a la reposición: la perdió y salda la deuda">✖ Faltó (perdida)</span>
                      : <span className="badge badge-green">✔ Repuso{it.units !== 1 ? ` ${it.units}` : ''}</span>))}
                    <div className="text-xs text-gray" style={{ paddingTop: 6 }}>
                      Lluvia + justificadas: {makeupItems.length} − {makeupDebt.madeUp} ya repuesta{makeupDebt.madeUp !== 1 ? 's' : ''} o perdida{makeupDebt.madeUp !== 1 ? 's' : ''}
                      {makeupItems.length - makeupDebt.madeUp > makeupDebt.pending
                        ? ` · tope: le quedan ${makeupDebt.remaining} clase${makeupDebt.remaining !== 1 ? 's' : ''} del paquete`
                        : ''}
                    </div>
                  </div>
                </>
              )}
              {calendarItems.length > 0 && (
                <>
                  <div className="flex items-center justify-between mb-2" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <h3>Por recuperar por calendario</h3>
                    <span className="badge" style={{ background: 'var(--blue)', color: '#fff' }}>
                      {makeupDebt.calendar} por calendario
                    </span>
                  </div>
                  <div className="card mb-3" style={{ maxHeight: 220, overflowY: 'auto' }}>
                    {calendarItems.map((it, i) => row(it, `h${i}`,
                      <span className="badge" style={{ background: 'var(--blue)', color: '#fff' }}>Festivo / receso</span>))}
                    <div className="text-xs text-gray" style={{ paddingTop: 6 }}>
                      No son reposición: el calendario regular se corre y se las devuelve, siempre que alcance antes del cierre del semestre.
                    </div>
                  </div>
                </>
              )}
            </>
          );
        })()}

        <div className="flex items-center justify-between mb-2" style={{ flexWrap: 'wrap', gap: 6 }}>
          <h3>Historial de asistencia</h3>
          <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
            <span className="badge badge-green">{sum.present} Presente</span>
            <span className="badge badge-red">{sum.absent} Ausente</span>
            <span className="badge badge-gray">{sum.cancelledRain} Lluvia</span>
            <span className="badge badge-blue">{sum.justified} Justif.</span>
          </div>
        </div>
        <div className="card" style={{ maxHeight: 320, overflowY: 'auto' }}>
          {detail.timeline.length === 0 ? <div className="text-sm text-gray">Sin registros.</div> : detail.timeline.map((t, i) => (
            <div key={i} className="home-list-row">
              <span className="text-sm text-gray" style={{ width: 56 }}>{fmtDay(t.date)}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="text-sm font-medium">{t.groupCode} {t.effect !== 'CIERRE' && <span className="text-xs text-gray">{t.kind === 'MAKEUP' ? 'Reposición' : t.kind === 'FESTIVAL' ? 'Festival' : 'Regular'}</span>}</div>
                {t.effect !== 'CIERRE' && <div className="text-xs text-gray">{t.professor}</div>}
                {EFFECT[t.effect] && (
                  <div className="text-xs" style={{ color: EFFECT[t.effect].color }}>
                    {EFFECT[t.effect].label}{t.units > 1 ? ` (cuenta ${t.units})` : ''}
                  </div>
                )}
              </div>
              <span className="text-xs text-gray" style={{ marginRight: 8 }} title="Clases vistas acumuladas hasta esta fecha">
                {t.acumulado}/{sum.classesAcquired}
              </span>
              {historyBadge(t)}
            </div>
          ))}
        </div>

        <div className="flex gap-2 mt-3" style={{ flexWrap: 'wrap' }}>
          {canEdit && <button className="btn btn-outline" style={{ flex: 1 }} onClick={() => { const s = detailTarget; openEdit(s); }}>Editar</button>}
          {canManage && <button className="btn btn-outline" style={{ flex: 1 }} onClick={() => { const s = detailTarget; openManageGroups(s); }}>Grupos</button>}
          {canManage && st.studentStatus === 'SUSPENDIDO' && <button className="btn btn-outline" style={{ flex: 1, color: 'var(--green)' }} onClick={() => handleUnsuspend(detailTarget)}>Levantar</button>}
          {canManage && st.studentStatus !== 'SUSPENDIDO' && st.studentStatus !== 'INACTIVO' && <button className="btn btn-outline" style={{ flex: 1, color: 'var(--yellow)' }} onClick={() => openSuspend(detailTarget)}>Suspender</button>}
          {canManage && st.active && <button className="btn btn-outline" style={{ flex: 1, color: 'var(--red)' }} onClick={() => openDeactivate(detailTarget)}>Desactivar</button>}
          {canHardDelete && <button className="btn btn-outline" style={{ flex: 1, color: '#fff', background: 'var(--red)', borderColor: 'var(--red)' }} onClick={() => { setHardDelTarget(detailTarget); setHardDelText(''); }}>Eliminar definitivamente</button>}
        </div>
      </>
    );
  }

  if (loading) return <div className="page"><div className="spinner" /></div>;

  return (
    <div className="page page-wide">
      <div className="page-header">
        <PageBack fallback="/admin" />
        <div style={{ flex: 1 }}>
          <h1>Estudiantes</h1>
          <p className="text-xs text-gray">{summary.activos} estudiantes{semester ? ` · ${semester.name}` : ''}</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-outline" style={{ minHeight: 36, padding: '0 12px', fontSize: '0.875rem' }}
            onClick={exportStudents} disabled={exporting}>
            {exporting ? '...' : '⬇ Exportar'}
          </button>
          {canImport && (
            <button className="btn btn-outline" style={{ minHeight: 36, padding: '0 12px', fontSize: '0.875rem' }}
              onClick={openImport}>
              ⬆ Importar
            </button>
          )}
          {canEdit && (
            <button className="btn btn-primary" style={{ minHeight: 36, padding: '0 12px', fontSize: '0.875rem' }}
              onClick={() => setShowForm(true)}>
              + Nuevo
            </button>
          )}
        </div>
      </div>

      <div className="page-content">
        {/* Resumen por estado */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(84px, 1fr))', gap: 8 }} className="mb-3">
          <div className="stat-box"><div className="num">{summary.total}</div><div className="lbl">Total</div></div>
          <div className="stat-box" style={{ cursor: 'pointer' }} onClick={() => setStatusFilter('MATRICULADO')}>
            <div className="num" style={{ color: 'var(--green)' }}>{summary.matriculados}</div><div className="lbl">✅ Matriculados</div>
          </div>
          <div className="stat-box" style={{ cursor: 'pointer' }} onClick={() => setStatusFilter('INSCRITO')}>
            <div className="num" style={{ color: 'var(--blue)' }}>{summary.inscritos}</div><div className="lbl">🔵 Inscritos</div>
          </div>
          <div className="stat-box" style={{ cursor: 'pointer' }} onClick={() => setStatusFilter('GRADUADO')}>
            <div className="num" style={{ color: 'var(--green)' }}>{summary.graduados}</div><div className="lbl">🎓 Graduados</div>
          </div>
          <div className="stat-box" style={{ cursor: 'pointer' }} onClick={() => setStatusFilter('FIN_SEMESTRE')}
            title="Retiro confirmado con fecha de fin de semestre">
            <div className="num" style={{ color: 'var(--gray-600)' }}>{summary.finSemestre}</div><div className="lbl">🏁 Fin de semestre</div>
          </div>
          <div className="stat-box" style={{ cursor: 'pointer' }} onClick={() => setStatusFilter('PREINSCRITO')}>
            <div className="num" style={{ color: 'var(--gray-600)' }}>{summary.preinscritos}</div><div className="lbl">📝 Preinscritos</div>
          </div>
          <div className="stat-box" style={{ cursor: 'pointer' }} onClick={() => setStatusFilter('PRUEBA')}>
            <div className="num" style={{ color: 'var(--yellow)' }}>{summary.prueba}</div><div className="lbl">🧪 Prueba</div>
          </div>
          <div className="stat-box" style={{ cursor: 'pointer' }} onClick={() => setStatusFilter('SUSPENDIDO')}>
            <div className="num" style={{ color: 'var(--yellow)' }}>{summary.suspendidos}</div><div className="lbl">⏸️ Suspendidos</div>
          </div>
          <div className="stat-box" style={{ cursor: summary.sinGrupo > 0 ? 'pointer' : 'default' }}
            onClick={() => summary.sinGrupo > 0 && setStatusFilter('SIN_GRUPO')}>
            <div className="num" style={{ color: summary.sinGrupo > 0 ? 'var(--red)' : 'var(--gray-400)' }}>{summary.sinGrupo}</div>
            <div className="lbl">Sin grupo</div>
          </div>
          <div className="stat-box" style={{ cursor: summary.sinNacimiento > 0 ? 'pointer' : 'default' }}
            onClick={() => summary.sinNacimiento > 0 && setStatusFilter('SIN_NACIMIENTO')}>
            <div className="num" style={{ color: summary.sinNacimiento > 0 ? 'var(--red)' : 'var(--gray-400)' }}>{summary.sinNacimiento}</div>
            <div className="lbl">⚠️ Sin fecha nac.</div>
          </div>
        </div>

        {/* Alerta: estudiantes sin fecha de nacimiento (no se puede derivar su tarifa) */}
        {summary.sinNacimiento > 0 && statusFilter !== 'SIN_NACIMIENTO' && (
          <div className="alert alert-error mb-3" style={{ cursor: 'pointer' }}
            onClick={() => setStatusFilter('SIN_NACIMIENTO')}>
            ⚠️ {summary.sinNacimiento} estudiante{summary.sinNacimiento !== 1 ? 's' : ''} sin fecha de nacimiento:
            no se puede calcular su tarifa (adulto/pequeño) ni su estado de pago. Toca para verlos e ingresarla.
          </div>
        )}

        {/* Graduados a los que falta confirmar si se retiran (nota 73) */}
        {isAdmin && summary.porConfirmar > 0 && statusFilter !== 'POR_CONFIRMAR_FIN' && (
          <div className="alert alert-success mb-3" style={{ cursor: 'pointer' }}
            onClick={() => setStatusFilter('POR_CONFIRMAR_FIN')}>
            🎓 {summary.porConfirmar} estudiante{summary.porConfirmar !== 1 ? 's' : ''} ya completó su paquete. Toca para verlos y registrar la fecha de fin de semestre de quienes se retiran.
          </div>
        )}

        {/* Alerta: estudiantes activos sin grupo asignado */}
        {summary.sinGrupo > 0 && statusFilter !== 'SIN_GRUPO' && (
          <div className="alert alert-info mb-3" style={{ borderLeft: '4px solid var(--red)', cursor: 'pointer' }}
            onClick={() => setStatusFilter('SIN_GRUPO')}>
            ⚠️ {summary.sinGrupo} estudiante{summary.sinGrupo !== 1 ? 's' : ''} activo{summary.sinGrupo !== 1 ? 's' : ''} sin grupo asignado. Toca para verlos y asignarles grupo.
          </div>
        )}

        <div className="students-layout">
        <div className="students-list">
        {/* Búsqueda */}
        <input className="form-input mb-2" placeholder="🔎 Buscar estudiante..." value={search}
          onChange={(e) => setSearch(e.target.value)} />

        {/* Filtros */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
          <select className="form-input form-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ACTIVOS">Activos</option>
            <option value="TODOS">Todos</option>
            <option value="MATRICULADO">✅ Matriculados</option>
            <option value="INSCRITO">🔵 Inscritos</option>
            <option value="GRADUADO">🎓 Graduados</option>
            <option value="POR_CONFIRMAR_FIN">🎓 Graduados sin fecha de fin</option>
            <option value="FIN_SEMESTRE">🏁 Con fin de semestre</option>
            <option value="PREINSCRITO">📝 Preinscritos</option>
            <option value="PRUEBA">🧪 Clases de prueba</option>
            <option value="SUSPENDIDO">⏸️ Suspendidos</option>
            <option value="INACTIVO">⛔ Inactivos</option>
            <option value="SIN_GRUPO">⚠️ Sin grupo</option>
            <option value="SIN_NACIMIENTO">⚠️ Sin fecha de nacimiento</option>
          </select>
          <select className="form-input form-select" value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
            <option value="">Todos los grupos</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.code}</option>)}
          </select>
        </div>
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs text-gray">{visible.length} de {students.length}</span>
          <select className="form-input form-select" style={{ minHeight: 34, width: 'auto', fontSize: '0.85rem' }}
            value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="name">Nombre</option>
            <option value="group">Grupo</option>
            <option value="attendance">% Asistencia</option>
          </select>
        </div>

        {showForm && (
          <div className="card mb-4">
            <h3 className="mb-3">Nuevo estudiante</h3>
            {error && <div className="alert alert-error">{error}</div>}
            <form onSubmit={handleCreate}>
              <div className="form-group">
                <label className="form-label">Nombre *</label>
                <input type="text" className="form-input" required value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Email</label>
                <input type="email" className="form-input" value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Documento</label>
                <input type="text" className="form-input" value={form.document} maxLength={40}
                  onChange={(e) => setForm({ ...form, document: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">WhatsApp</label>
                <input type="text" className="form-input" value={form.phone} maxLength={40}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Acudiente</label>
                <input type="text" className="form-input" value={form.guardianName} maxLength={200}
                  onChange={(e) => setForm({ ...form, guardianName: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Fecha de nacimiento *</label>
                <input type="date" className="form-input" required value={form.birthDate}
                  onChange={(e) => setForm({ ...form, birthDate: e.target.value })} />
                <span className="text-xs text-gray">Obligatoria: define la tarifa (adulto/pequeño) y el estado de pago.</span>
              </div>
              <div className="form-group">
                <label className="form-label">Fecha de inicio de clases *</label>
                <input type="date" className="form-input" required value={form.classesStartDate}
                  onChange={(e) => setForm({ ...form, classesStartDate: e.target.value })} />
                <span className="text-xs text-gray">Desde cuándo empieza a asistir. Por defecto, hoy (día del registro).</span>
              </div>
              <div className="form-group">
                <label className="form-label">Grupo principal</label>
                <select className="form-input form-select" value={form.primaryGroupId}
                  onChange={(e) => setForm({ ...form, primaryGroupId: e.target.value })}>
                  <option value="">Sin grupo</option>
                  {groups.map((g) => <option key={g.id} value={g.id}>{g.code}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Grupo secundario (opcional)</label>
                <select className="form-input form-select" value={form.secondaryGroupId}
                  onChange={(e) => setForm({ ...form, secondaryGroupId: e.target.value })}>
                  <option value="">Sin grupo</option>
                  {groups.map((g) => <option key={g.id} value={g.id}>{g.code}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Clases adquiridas</label>
                <input type="number" className="form-input" min={0} placeholder="Ej: 40"
                  value={form.classesAcquired}
                  onChange={(e) => setForm({ ...form, classesAcquired: e.target.value })} />
                <span className="text-xs text-gray">Total de clases que el estudiante compró para el semestre.</span>
              </div>
              <div className="alert alert-info mb-3" style={{ fontSize: '0.8rem' }}>
                El estado se calcula solo: 📝 Preinscrito al registrarse, 🔵 Inscrito con
                alguna asistencia o pago, y ✅ Matriculado cuando los pagos registrados
                cubren el valor de sus clases adquiridas.
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => setShowForm(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 2 }} disabled={saving}>
                  {saving ? 'Guardando...' : 'Crear estudiante'}
                </button>
              </div>
            </form>
          </div>
        )}

        {visible.length === 0 ? (
          students.length === 0 ? (
            <EmptyState icon="🎓" title="Aún no hay estudiantes"
              hint={canEdit ? 'Crea el primero o importa la matrícula desde Excel.' : undefined}
              action={canEdit ? { label: '+ Nuevo estudiante', onClick: () => setShowForm(true) } : undefined} />
          ) : (
            <EmptyState icon="🔎" title="Ningún estudiante coincide"
              hint="Ajusta la búsqueda o los filtros."
              action={{ label: 'Limpiar filtros', onClick: () => { setSearch(''); setStatusFilter('ACTIVOS'); setGroupFilter(''); } }} />
          )
        ) : sortBy === 'group' ? (
          Object.entries(groupedByCode(visible)).map(([code, list]) => (
            <div key={code} className="mb-3">
              <h3 className="mb-2" style={{ color: 'var(--gray-600)', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                {code} · {list.length}
              </h3>
              {list.map((s) => <StudentRow key={s.id} s={s} />)}
            </div>
          ))
        ) : (
          visible.map((s) => <StudentRow key={s.id} s={s} />)
        )}
        </div>
        <div className="students-detail">
          {detailTarget ? <div className="card">{renderDetail()}</div> : (
            <div className="card text-center text-gray" style={{ padding: 40 }}>Selecciona un estudiante para ver su ficha.</div>
          )}
        </div>
        </div>
      </div>

      {/* Ficha en modal (móvil/tablet) */}
      {detailTarget && (
        <div className="modal-overlay detail-modal" onClick={() => setDetailTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
            {renderDetail()}
          </div>
        </div>
      )}

      {/* Edit modal */}
      {editTarget && (
        <div className="modal-overlay" onClick={() => setEditTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-3">Editar estudiante</h3>
            {editError && <div className="alert alert-error">{editError}</div>}
            <form onSubmit={handleEdit}>
              <div className="form-group">
                <label className="form-label">Nombre *</label>
                <input type="text" className="form-input" required maxLength={200} disabled={!canEdit}
                  value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Email</label>
                <input type="email" className="form-input" maxLength={254} disabled={!canEdit}
                  value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">Documento</label>
                  <input type="text" className="form-input" maxLength={40} disabled={!canEdit}
                    value={editForm.document} onChange={(e) => setEditForm({ ...editForm, document: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">WhatsApp</label>
                  <input type="text" className="form-input" maxLength={40} disabled={!canEdit}
                    value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Acudiente</label>
                <input type="text" className="form-input" maxLength={200} disabled={!canEdit}
                  value={editForm.guardianName} onChange={(e) => setEditForm({ ...editForm, guardianName: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Fecha de nacimiento {!editTarget.isTrial && '*'}</label>
                <input type="date" className="form-input" disabled={!canEdit}
                  style={!editForm.birthDate && !editTarget.isTrial ? { borderColor: 'var(--red)' } : undefined}
                  value={editForm.birthDate} onChange={(e) => setEditForm({ ...editForm, birthDate: e.target.value })} />
                {editForm.birthDate && ageFrom(editForm.birthDate) != null ? (
                  <span className="text-xs text-gray">Edad: {ageFrom(editForm.birthDate)} años</span>
                ) : !editTarget.isTrial && (
                  <span className="text-xs" style={{ color: 'var(--red)' }}>
                    ⚠️ Falta la fecha de nacimiento: sin ella no se puede calcular la tarifa (adulto/pequeño) ni el estado de pago.
                  </span>
                )}
              </div>
              <div className="form-group">
                <label className="form-label">Fecha de inicio de clases</label>
                <input type="date" className="form-input" disabled={!canEdit}
                  value={editForm.classesStartDate} onChange={(e) => setEditForm({ ...editForm, classesStartDate: e.target.value })} />
                <span className="text-xs text-gray">Desde cuándo asiste; piso de las clases esperadas en alertas.</span>
              </div>
              <div className="form-group">
                <label className="form-label">Clases adquiridas</label>
                <input type="number" className="form-input" min={0} disabled={!canEdit}
                  value={editForm.classesAcquired}
                  onChange={(e) => setEditForm({ ...editForm, classesAcquired: e.target.value })} />
                <span className="text-xs text-gray">Total de clases que el estudiante compró para el semestre.</span>
              </div>
              {editTarget.isTrial && canEdit && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, cursor: 'pointer' }}>
                  <input type="checkbox" checked={editForm.isTrial}
                    onChange={(e) => setEditForm({ ...editForm, isTrial: e.target.checked })} />
                  <span className="text-sm">
                    🧪 Clase de prueba
                    <span className="text-xs text-gray" style={{ display: 'block' }}>
                      Desmárcala para convertirlo en estudiante regular (asígnale grupo desde su ficha).
                    </span>
                  </span>
                </label>
              )}
              <div className="alert alert-info mb-3" style={{ fontSize: '0.8rem' }}>
                El estado (📝 Preinscrito / 🔵 Inscrito / ✅ Matriculado) se deriva de los
                pagos registrados y la asistencia — se actualiza solo al registrar pagos.
              </div>
              <div className="flex gap-2 mt-2">
                <button type="button" className="btn btn-outline" style={{ flex: 1 }}
                  onClick={() => setEditTarget(null)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 2 }} disabled={editSaving}>
                  {editSaving ? 'Guardando...' : 'Guardar cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import modal (ADMIN) */}
      {showImport && (
        <div className="modal-overlay" onClick={() => !importBusy && setShowImport(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-1">Importar matrícula (Excel)</h3>
            <p className="text-xs text-gray mb-3">
              Sube el archivo <strong>.xlsx</strong> de preinscripción. Se leen los estudiantes de la hoja
              «Consolidado Matrícula». Actualiza los existentes (por documento) y agrega los nuevos; no borra a nadie.
              <br />Si el archivo no trae esa hoja pero tiene columnas <strong>NOMBRE COMPLETO</strong> y{' '}
              <strong>FECHA DE NACIMIENTO</strong>, se rellenan solo las fechas de nacimiento faltantes
              (por documento; nunca pisa una fecha ya registrada).
            </p>

            {importError && <div className="alert alert-error">{importError}</div>}

            <div className="form-group">
              <label className="form-label">Archivo</label>
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={onImportFile} disabled={importBusy} />
              {importName && <span className="text-xs text-gray mt-1">{importName}</span>}
            </div>

            {importPreview && !importResult && (
              <div className="card mb-3" style={{ background: 'var(--surface-2)' }}>
                <div className="font-medium mb-1">Vista previa</div>
                {importPreview.mode === 'birthdates' ? (
                  <>
                    <div className="text-sm">
                      🎂 Solo fechas de nacimiento: {importPreview.counts.rows} en el archivo ·{' '}
                      {importPreview.counts.matched} estudiantes encontrados
                    </div>
                    <div className="text-sm mt-1" style={{ color: 'var(--green)' }}>
                      Se rellenarán {importPreview.counts.toFill} fechas faltantes
                      {importPreview.counts.alreadySet > 0 ? ` · ${importPreview.counts.alreadySet} ya tenían fecha (no se tocan)` : ''}
                    </div>
                    {importPreview.counts.unmatched > 0 && (
                      <div className="text-xs mt-1" style={{ color: 'var(--red)' }}>
                        ⚠️ {importPreview.counts.unmatched} del Excel no existen en el sistema:{' '}
                        {importPreview.unmatchedSamples?.join(', ')}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="text-sm">
                      {importPreview.counts.students} estudiantes · {importPreview.counts.groups} grupos ·{' '}
                      {importPreview.counts.professors} profesores
                    </div>
                    <div className="text-xs text-gray mt-1">
                      {importPreview.counts.multiGroup} con más de un grupo · Profesores: {importPreview.professors.join(', ')}
                    </div>
                    {importPreview.counts.payments > 0 && (
                      <div className="text-sm mt-2" style={{ color: 'var(--green)' }}>
                        💵 {importPreview.counts.payments} pagos recibidos{importPreview.paymentsTotal ? ` · ${fmtCOP(importPreview.paymentsTotal)}` : ''}
                      </div>
                    )}
                  </>
                )}
                <div className="text-xs text-gray mt-2">
                  Revisa que los números cuadren y luego presiona <strong>Importar</strong>.
                </div>
              </div>
            )}

            {importResult && (
              <div className="alert alert-success">
                {importResult.mode === 'birthdates' ? (
                  <>
                    ✅ Fechas de nacimiento: {importResult.counts.filled} rellenadas
                    {importResult.counts.alreadySet > 0 ? ` · ${importResult.counts.alreadySet} ya tenían fecha` : ''}
                    {importResult.counts.unmatched > 0 ? ` · ${importResult.counts.unmatched} sin coincidencia` : ''}
                  </>
                ) : (
                  <>
                    ✅ Importación completa: {importResult.result.created} creados,{' '}
                    {importResult.result.updated} actualizados, {importResult.result.moved} cambios de grupo.
                    {importResult.result.paymentsCreated != null && (
                      <div className="text-sm mt-1">
                        💵 {importResult.result.paymentsCreated} pagos registrados
                        {importResult.result.paymentsSkipped > 0 ? ` · ${importResult.result.paymentsSkipped} ya existían` : ''}
                      </div>
                    )}
                  </>
                )}
                {importResult.warnings?.length > 0 && (
                  <div className="text-xs mt-1">Avisos: {importResult.warnings.join('; ')}</div>
                )}
              </div>
            )}

            <div className="flex gap-2 mt-2">
              <button type="button" className="btn btn-outline" style={{ flex: 1 }}
                onClick={() => setShowImport(false)} disabled={importBusy}>
                {importResult ? 'Cerrar' : 'Cancelar'}
              </button>
              {!importResult && (
                <>
                  <button type="button" className="btn btn-outline" style={{ flex: 1 }}
                    onClick={() => runImport(true)} disabled={importBusy || !importB64}>
                    {importBusy ? '...' : 'Previsualizar'}
                  </button>
                  <button type="button" className="btn btn-primary" style={{ flex: 1 }}
                    onClick={() => runImport(false)} disabled={importBusy || !importB64}>
                    {importBusy ? 'Importando...' : 'Importar'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Suspension modal */}
      {suspendTarget && (
        <div className="modal-overlay" onClick={() => setSuspendTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-1">Suspender estudiante</h3>
            <p className="text-sm text-gray mb-3">{suspendTarget.name}</p>
            <p className="text-xs text-gray mb-3">
              Retiro temporal mayor a dos semanas y menor al semestre. Mientras dure, el
              estudiante no aparece en los grupos ni en las listas de asistencia; al vencer
              la fecha de fin reaparece automáticamente.
            </p>
            {suspendError && <div className="alert alert-error mb-2">{suspendError}</div>}
            <form onSubmit={handleSuspend}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">Desde *</label>
                  <input type="date" className="form-input" required value={suspendForm.from}
                    onChange={(e) => setSuspendForm({ ...suspendForm, from: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Hasta *</label>
                  <input type="date" className="form-input" required value={suspendForm.until}
                    onChange={(e) => setSuspendForm({ ...suspendForm, until: e.target.value })} />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Razón *</label>
                <textarea className="form-input" rows={2} required
                  placeholder="Ej: Lesión, intercambio, viaje..."
                  value={suspendForm.reason}
                  onChange={(e) => setSuspendForm({ ...suspendForm, reason: e.target.value })}
                  style={{ resize: 'vertical' }} />
              </div>
              <div className="flex gap-2 mt-2">
                <button type="button" className="btn btn-outline" style={{ flex: 1 }}
                  onClick={() => setSuspendTarget(null)}>
                  Cancelar
                </button>
                <button type="submit" className="btn" disabled={suspendSaving}
                  style={{ flex: 2, background: 'var(--yellow)', color: '#fff' }}>
                  {suspendSaving ? 'Suspendiendo...' : 'Suspender'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deactivation modal */}
      {deactivateTarget && (
        <div className="modal-overlay" onClick={() => setDeactivateTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-3">Desactivar estudiante</h3>
            <p className="text-sm mb-3">
              Vas a desactivar a <strong>{deactivateTarget.name}</strong>. Esta acción requiere un motivo.
            </p>
            <div className="form-group">
              <label className="form-label">Motivo *</label>
              <textarea
                className="form-input"
                rows={3}
                placeholder="Ej: Retirado de la academia, se mudó de ciudad..."
                value={deactivateReason}
                onChange={(e) => setDeactivateReason(e.target.value)}
                style={{ resize: 'vertical' }}
              />
            </div>
            <div className="flex gap-2 mt-2">
              <button className="btn btn-outline" style={{ flex: 1 }} onClick={() => setDeactivateTarget(null)}>
                Cancelar
              </button>
              <button
                className="btn"
                style={{ flex: 2, background: 'var(--red)', color: '#fff' }}
                disabled={!deactivateReason.trim() || deactivating}
                onClick={confirmDeactivate}
              >
                {deactivating ? 'Desactivando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanent delete modal */}
      {semesterEndTarget && (
        <SemesterEndModal student={semesterEndTarget} onClose={() => setSemesterEndTarget(null)} onDone={onSemesterEndDone} />
      )}

      {hardDelTarget && (
        <div className="modal-overlay" onClick={() => setHardDelTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-2" style={{ color: 'var(--red)' }}>Eliminar definitivamente</h3>
            <div className="alert alert-error mb-3">
              Esto borra a <strong>{hardDelTarget.name}</strong> y <strong>todos</strong> sus registros
              (matrículas, asistencia, pagos, historial). <strong>No se puede deshacer.</strong>
            </div>
            <div className="form-group">
              <label className="form-label">Escribe el nombre del estudiante para confirmar</label>
              <input type="text" className="form-input" value={hardDelText} autoFocus
                placeholder={hardDelTarget.name}
                onChange={(e) => setHardDelText(e.target.value)} />
            </div>
            <div className="flex gap-2 mt-2">
              <button className="btn btn-outline" style={{ flex: 1 }} onClick={() => setHardDelTarget(null)}>Cancelar</button>
              <button className="btn" style={{ flex: 2, background: 'var(--red)', color: '#fff' }}
                disabled={hardDeleting || hardDelText.trim().toLowerCase() !== hardDelTarget.name.trim().toLowerCase()}
                onClick={confirmHardDelete}>
                {hardDeleting ? 'Eliminando…' : 'Eliminar para siempre'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Group management modal */}
      {manageTarget && (
        <div className="modal-overlay" onClick={() => setManageTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-1">Gestionar grupos</h3>
            <p className="text-sm text-gray mb-3">{manageTarget.name}</p>

            {manageTarget.enrollments?.length > 0 && (
              <div className="mb-3">
                <div className="text-xs text-gray mb-1">Grupos actuales:</div>
                {manageTarget.enrollments.map((e) => {
                  const gid = e.group?.id;
                  const draft = gid in daysDraft;
                  return (
                    <div key={gid} className="mb-2" style={{ paddingBottom: 6, borderBottom: '1px solid var(--border)' }}>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm">{e.group?.code} <span className="text-xs text-gray">({e.enrollmentType === 'PRIMARY' ? 'Principal' : 'Secundario'})</span></span>
                        <button
                          className="btn btn-ghost"
                          style={{ minHeight: 26, padding: '0 6px', fontSize: '0.7rem', color: 'var(--red)' }}
                          onClick={() => { handleRemoveGroup(manageTarget.id, gid); setManageTarget(null); }}
                        >
                          Quitar
                        </button>
                      </div>
                      <div className="text-xs text-gray mb-1">Días que toma:</div>
                      <WeekdayPicker group={groups.find((g) => g.id === gid) || e.group} value={draft ? daysDraft[gid] : e.weekdays}
                        onChange={(v) => setDaysDraft({ ...daysDraft, [gid]: v })} />
                      {draft && (
                        <button className="btn btn-primary mt-1" style={{ minHeight: 28, fontSize: '0.75rem' }}
                          disabled={daysSaving === gid} onClick={() => saveEnrollmentDays(e)}>
                          {daysSaving === gid ? 'Guardando…' : 'Guardar días'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <button
                className={`btn ${groupAction === 'transfer' ? 'btn-primary' : 'btn-outline'}`}
                style={{ flex: 1, minHeight: 32, fontSize: '0.8rem' }}
                onClick={() => setGroupAction('transfer')}
              >
                Cambiar grupo
              </button>
              <button
                className={`btn ${groupAction === 'add' ? 'btn-primary' : 'btn-outline'}`}
                style={{ flex: 1, minHeight: 32, fontSize: '0.8rem' }}
                onClick={() => setGroupAction('add')}
              >
                Agregar grupo
              </button>
            </div>

            {groupError && <div className="alert alert-error mb-2">{groupError}</div>}

            {groupAction === 'transfer' && (
              <div className="form-group">
                <label className="form-label">Desde grupo</label>
                <select className="form-input form-select" value={fromGroupId}
                  onChange={(e) => setFromGroupId(e.target.value)}>
                  <option value="">Grupo principal actual</option>
                  {manageTarget.enrollments?.map((e) => (
                    <option key={e.group?.id} value={e.group?.id}>{e.group?.code}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Grupo destino *</label>
              <select className="form-input form-select" value={targetGroupId}
                onChange={(e) => { setTargetGroupId(e.target.value); setTargetDays(null); }}>
                <option value="">Seleccionar grupo</option>
                {groups
                  .filter((g) => !manageTarget.enrollments?.some((e) => e.group?.id === g.id))
                  .map((g) => <option key={g.id} value={g.id}>{g.code}</option>)}
              </select>
            </div>

            {targetGroupId && (
              <div className="form-group">
                <label className="form-label">Días que toma en el grupo</label>
                <WeekdayPicker group={groups.find((g) => g.id === targetGroupId)} value={targetDays} onChange={setTargetDays} />
              </div>
            )}

            {groupAction === 'transfer' && (
              <div className="form-group">
                <label className="form-label">Motivo del cambio</label>
                <input type="text" className="form-input" placeholder="Opcional"
                  value={groupReason} onChange={(e) => setGroupReason(e.target.value)} />
              </div>
            )}

            <div className="flex gap-2 mt-2">
              <button className="btn btn-outline" style={{ flex: 1 }} onClick={() => setManageTarget(null)}>
                Cancelar
              </button>
              <button className="btn btn-primary" style={{ flex: 2 }} disabled={!targetGroupId || groupSaving}
                onClick={handleGroupAction}>
                {groupSaving ? 'Guardando...' : groupAction === 'transfer' ? 'Cambiar grupo' : 'Agregar grupo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
