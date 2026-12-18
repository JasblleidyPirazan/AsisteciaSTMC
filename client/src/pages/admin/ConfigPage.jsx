import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { fmtDate, bogotaTodayStr } from '../../utils/dates';
import { useAuth } from '../../hooks/useAuth';
import ExtendSemesterPanel from '../../components/ExtendSemesterPanel';
import { toast } from '../../utils/toast';
import AttendanceImportCard from '../../components/AttendanceImportCard';

const EMPTY_CONFIG = {
  rate_2_students: '',
  rate_3_students: '',
  rate_4_students: '',
  rate_5plus_students: '',
  assistant_fixed_rate: '',
  rain_alert_threshold: '',
  school_whatsapp: '',
  auto_emails_enabled: 'false',
  tuition_adult_total: '',
  tuition_child_total: '',
  tuition_plan_classes: '',
  tuition_adult_age: '',
  makeup_slots: '[]',
  makeup_capacity: '',
  makeup_horizon_days: '',
  makeup_book_cutoff_hours: '',
  makeup_cancel_cutoff_hours: '',
};

const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
function parseSlots(v) {
  try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; }
}

const EMPTY_SEMESTER = { name: '', startDate: '', endDate: '' };

function fmt(n) {
  return Number(n || 0).toLocaleString('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
}

export default function ConfigPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isSuperadmin = user?.role === 'SUPERADMIN';
  const [config, setConfig] = useState(EMPTY_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');

  // Export completo de la base de datos (Excel o JSON)
  const [exporting, setExporting] = useState(null);

  async function handleExportDatabase(format) {
    setExporting(format);
    try {
      const token = localStorage.getItem('stmc_token');
      const res = await fetch(`/api/system/export/database?format=${format}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('No se pudo exportar la base de datos');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `base-de-datos-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Descarga lista.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setExporting(null);
    }
  }

  // Zona de peligro: reinicio de datos de clases (solo Superadmin)
  const [wipeText, setWipeText] = useState('');
  const [wiping, setWiping] = useState(false);

  async function handleWipeClasses() {
    if (wipeText !== 'BORRAR CLASES') return;
    if (!confirm('¿Seguro? Se borrarán TODAS las sesiones, asistencia, reposiciones, festivales y costos. Esto NO se puede deshacer.')) return;
    setWiping(true);
    try {
      const r = await api.post('/system/wipe-classes', { confirm: 'BORRAR CLASES' });
      toast.success(`Listo. Se borraron ${r.total} registros de clases. Estudiantes, grupos y config quedaron intactos.`);
      setWipeText('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setWiping(false);
    }
  }

  // Semesters
  const [semesters, setSemesters] = useState([]);
  const [semForm, setSemForm] = useState(EMPTY_SEMESTER);
  const [showSemForm, setShowSemForm] = useState(false);
  const [semSaving, setSemSaving] = useState(false);
  const [semError, setSemError] = useState('');

  // Exclusions
  const [expandedSem, setExpandedSem] = useState(null);
  const [extendingSem, setExtendingSem] = useState(null);
  const [exclDate, setExclDate] = useState('');
  const [exclReason, setExclReason] = useState('');

  useEffect(() => {
    Promise.all([
      api.get('/config'),
      api.get('/semesters'),
    ]).then(([cfg, sems]) => {
      setConfig({ ...EMPTY_CONFIG, ...cfg });
      setSemesters(sems);
    }).finally(() => setLoading(false));
  }, []);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setSaveError('');
    try {
      await api.put('/config', config);
      // Recarga lo guardado: el servidor ordena y normaliza los turnos
      const fresh = await api.get('/config');
      setConfig({ ...EMPTY_CONFIG, ...fresh });
      setSaved(true);
      toast.success('Configuración guardada.');
    } catch (err) {
      setSaveError(err.message);
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateSemester(e) {
    e.preventDefault();
    setSemSaving(true);
    setSemError('');
    try {
      const sem = await api.post('/semesters', semForm);
      setSemesters([sem, ...semesters]);
      setShowSemForm(false);
      setSemForm(EMPTY_SEMESTER);
    } catch (err) {
      setSemError(err.message);
    } finally {
      setSemSaving(false);
    }
  }

  async function handleActivateSemester(id) {
    try {
      const updated = await api.put(`/semesters/${id}`, { active: true });
      setSemesters(semesters.map((s) => ({ ...s, active: s.id === id })));
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleDeleteSemester(id) {
    if (!confirm('¿Eliminar este semestre y sus fechas excluidas?')) return;
    try {
      await api.delete(`/semesters/${id}`);
      setSemesters(semesters.filter((s) => s.id !== id));
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleAddExclusion(semId) {
    if (!exclDate) return;
    try {
      const excl = await api.post(`/semesters/${semId}/exclusions`, { date: exclDate, reason: exclReason || undefined });
      setSemesters(semesters.map((s) =>
        s.id === semId ? { ...s, exclusions: [...(s.exclusions || []), excl] } : s
      ));
      setExclDate('');
      setExclReason('');
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleDeleteExclusion(semId, exclId) {
    try {
      await api.delete(`/semesters/${semId}/exclusions/${exclId}`);
      setSemesters(semesters.map((s) =>
        s.id === semId ? { ...s, exclusions: s.exclusions.filter((e) => e.id !== exclId) } : s
      ));
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading) return <div className="page"><div className="spinner" /></div>;

  return (
    <div className="page">
      <div className="page-header">
        <button className="nav-back" onClick={() => navigate('/admin')}>←</button>
        <h1>Configuración</h1>
      </div>

      <div className="page-content">

        {/* ── Tarifas ──────────────────────────────────────────── */}
        <h2 className="mb-3">Tarifas de pago</h2>
        <p className="text-sm text-gray mb-3">
          El pago al profesor se basa en el número de estudiantes presentes (tarifa plana por sesión × unidades).
        </p>
        {saved && <div className="alert alert-success mb-3">Configuración actualizada.</div>}

        <form onSubmit={handleSave}>
          <div className="card mb-3">
            <h3 className="mb-3" style={{ fontSize: '0.9rem' }}>Tarifas por estudiantes presentes — Profesor</h3>
            {[
              { key: 'rate_2_students', label: '2 estudiantes (COP)', placeholder: '30000' },
              { key: 'rate_3_students', label: '3 estudiantes (COP)', placeholder: '45000' },
              { key: 'rate_4_students', label: '4 estudiantes (COP)', placeholder: '60000' },
              { key: 'rate_5plus_students', label: '5 o más estudiantes (COP)', placeholder: '75000' },
            ].map(({ key, label, placeholder }) => (
              <div className="form-group" key={key}>
                <label className="form-label">{label}</label>
                <input
                  type="number"
                  className="form-input"
                  value={config[key]}
                  onChange={(e) => setConfig({ ...config, [key]: e.target.value })}
                  placeholder={placeholder}
                  min="0"
                />
              </div>
            ))}
            <div className="card mb-2" style={{ background: 'var(--blue-light)', marginTop: 8 }}>
              <div className="text-xs text-gray mb-1">Ejemplo · 3 estudiantes presentes:</div>
              <div className="text-sm font-medium">
                Profesor: {fmt(config.rate_3_students)} por la sesión
              </div>
            </div>
          </div>

          <div className="card mb-4">
            <h3 className="mb-3" style={{ fontSize: '0.9rem' }}>Asistente</h3>
            <div className="form-group">
              <label className="form-label">Tarifa fija — Asistente por clase (COP)</label>
              <input
                type="number"
                className="form-input"
                value={config.assistant_fixed_rate}
                onChange={(e) => setConfig({ ...config, assistant_fixed_rate: e.target.value })}
                placeholder="12000"
                min="0"
              />
              <span className="text-xs text-gray">Pago fijo al asistente × unidades de clase</span>
            </div>
          </div>

          <div className="card mb-4">
            <h3 className="mb-3" style={{ fontSize: '0.9rem' }}>Matrícula de estudiantes</h3>
            <p className="text-xs text-gray mb-3">
              Valor del plan por categoría de edad. El estado <strong>Matriculado</strong> (pago completo)
              se deriva comparando los pagos registrados contra el valor de las clases adquiridas:
              esperado = clases adquiridas × (valor del plan ÷ clases del plan).
            </p>
            <div className="form-group">
              <label className="form-label">Valor adulto — plan de {config.tuition_plan_classes || 40} clases (COP)</label>
              <input type="number" className="form-input" min="0" placeholder="2789000"
                value={config.tuition_adult_total}
                onChange={(e) => setConfig({ ...config, tuition_adult_total: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Valor pequeños — plan de {config.tuition_plan_classes || 40} clases (COP)</label>
              <input type="number" className="form-input" min="0" placeholder="2425000"
                value={config.tuition_child_total}
                onChange={(e) => setConfig({ ...config, tuition_child_total: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="form-group">
                <label className="form-label">Clases del plan</label>
                <input type="number" className="form-input" min="1" placeholder="40"
                  value={config.tuition_plan_classes}
                  onChange={(e) => setConfig({ ...config, tuition_plan_classes: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Edad adulto (desde, años)</label>
                <input type="number" className="form-input" min="1" placeholder="16"
                  value={config.tuition_adult_age}
                  onChange={(e) => setConfig({ ...config, tuition_adult_age: e.target.value })} />
              </div>
            </div>
            <span className="text-xs text-gray">
              La categoría se calcula con la fecha de nacimiento; los estudiantes sin fecha quedan marcados con error ⚠️.
            </span>
          </div>

          <div className="card mb-4">
            <h3 className="mb-3" style={{ fontSize: '0.9rem' }}>Reposiciones: turnos y reglas de agendamiento</h3>
            <p className="text-xs text-gray mb-3">
              Turnos que el acudiente ve en su enlace de agendamiento. Cada turno vale una clase regular y todos los niveles lo comparten.
              Los cambios aplican de inmediato a los turnos aún no reservados; las reservas ya hechas se conservan.
            </p>
            {parseSlots(config.makeup_slots).map((t, i, arr) => {
              const update = (patch) => setConfig({ ...config, makeup_slots: JSON.stringify(arr.map((x, j) => (j === i ? { ...x, ...patch } : x))) });
              const dated = !!t.date || t.kind === 'date';
              const past = t.date && t.date < bogotaTodayStr();
              const setKind = (kind) => {
                // eslint-disable-next-line no-unused-vars
                const { weekday, date, kind: _k, ...rest } = t;
                update(kind === 'date'
                  ? { ...rest, weekday: undefined, kind: 'date', date: date || bogotaTodayStr() }
                  : { ...rest, date: undefined, kind: undefined, weekday: weekday ?? 6 });
              };
              const ageInput = (field, placeholder) => (
                <input type="number" className="form-input" min="3" max="99" placeholder={placeholder}
                  style={{ width: 84 }} value={t[field] ?? ''}
                  onChange={(e) => update({ [field]: e.target.value === '' ? undefined : Number(e.target.value) })} />
              );
              return (
                <div key={i} className="mb-2" style={{ padding: 8, border: '1px solid var(--gray-200)', borderRadius: 10, opacity: past ? 0.6 : 1 }}>
                  <div className="flex gap-2" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                    <select className="form-input" style={{ width: 'auto', minWidth: 150 }} value={dated ? 'date' : 'week'}
                      onChange={(e) => setKind(e.target.value)} title="Tipo de turno">
                      <option value="week">Cada semana</option>
                      <option value="date">Fecha específica</option>
                    </select>
                    {dated ? (
                      <input type="date" className="form-input" style={{ flex: 2, minWidth: 140 }} value={t.date || ''}
                        onChange={(e) => update({ date: e.target.value })} />
                    ) : (
                      <select className="form-input" style={{ flex: 2, minWidth: 120 }} value={t.weekday}
                        onChange={(e) => update({ weekday: Number(e.target.value) })}>
                        {DAY_NAMES.map((d, n) => <option key={n} value={n}>{d}</option>)}
                      </select>
                    )}
                    <input type="time" className="form-input" style={{ flex: 1, minWidth: 100 }} value={t.start} onChange={(e) => update({ start: e.target.value })} />
                    <input type="time" className="form-input" style={{ flex: 1, minWidth: 100 }} value={t.end} onChange={(e) => update({ end: e.target.value })} />
                    <button type="button" className="btn btn-outline" style={{ minHeight: 38, color: 'var(--red)' }} title="Quitar turno"
                      onClick={() => setConfig({ ...config, makeup_slots: JSON.stringify(arr.filter((_, j) => j !== i)) })}>✕</button>
                  </div>
                  <div className="flex gap-2 mt-2 text-xs text-gray" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                    <span>Edades permitidas:</span>
                    {ageInput('minAge', 'mín.')}
                    <span>a</span>
                    {ageInput('maxAge', 'máx.')}
                    <span>años{t.minAge == null && t.maxAge == null ? ' · vacío = todas las edades' : ''}</span>
                    {past && <span className="badge badge-gray">Fecha pasada: ya no se ofrece</span>}
                  </div>
                </div>
              );
            })}
            <div className="flex gap-2 mb-3" style={{ flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-outline" style={{ minHeight: 36 }}
                onClick={() => setConfig({ ...config, makeup_slots: JSON.stringify([...parseSlots(config.makeup_slots), { weekday: 6, start: '13:30', end: '14:15' }]) })}>
                + Turno semanal
              </button>
              <button type="button" className="btn btn-outline" style={{ minHeight: 36 }}
                onClick={() => setConfig({ ...config, makeup_slots: JSON.stringify([...parseSlots(config.makeup_slots), { kind: 'date', date: bogotaTodayStr(), start: '09:00', end: '09:45' }]) })}>
                + Turno con fecha específica
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="form-group">
                <label className="form-label">Cupo por turno</label>
                <input type="number" className="form-input" min="1" max="30" value={config.makeup_capacity}
                  onChange={(e) => setConfig({ ...config, makeup_capacity: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Días hacia adelante</label>
                <input type="number" className="form-input" min="1" max="60" value={config.makeup_horizon_days}
                  onChange={(e) => setConfig({ ...config, makeup_horizon_days: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Reservar hasta (horas antes)</label>
                <input type="number" className="form-input" min="0" max="168" value={config.makeup_book_cutoff_hours}
                  onChange={(e) => setConfig({ ...config, makeup_book_cutoff_hours: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Cancelar hasta (horas antes)</label>
                <input type="number" className="form-input" min="0" max="336" value={config.makeup_cancel_cutoff_hours}
                  onChange={(e) => setConfig({ ...config, makeup_cancel_cutoff_hours: e.target.value })} />
              </div>
            </div>
            <p className="text-xs text-gray mb-2">
              Los turnos con fecha específica se ofrecen aunque caigan en un festivo o receso, y aunque estén más allá de los días hacia
              adelante. Las edades permitidas solo aplican a lo que reservan los acudientes desde su enlace; la coordinación puede
              agregar a cualquier estudiante desde la Agenda.
            </p>
            {saveError && <div className="alert alert-error mb-2">{saveError}</div>}
            <button type="submit" className="btn btn-primary btn-full" disabled={saving}>
              {saving ? 'Guardando…' : '💾 Guardar turnos y reglas'}
            </button>
          </div>

          <div className="card mb-4">
            <h3 className="mb-3" style={{ fontSize: '0.9rem' }}>Alertas</h3>
            <div className="form-group">
              <label className="form-label">Umbral de alerta por lluvia (clases canceladas)</label>
              <input
                type="number"
                className="form-input"
                value={config.rain_alert_threshold}
                onChange={(e) => setConfig({ ...config, rain_alert_threshold: e.target.value })}
                placeholder="3"
                min="1"
              />
              <span className="text-xs text-gray">
                Un grupo entra en alerta cuando acumula este número de clases canceladas por lluvia en el semestre.
              </span>
            </div>
          </div>

          <div className="card mb-4">
            <h3 className="mb-3" style={{ fontSize: '0.9rem' }}>Correos automáticos</h3>
            <label className="text-sm" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                checked={config.auto_emails_enabled === 'true'}
                onChange={(e) => setConfig({ ...config, auto_emails_enabled: e.target.checked ? 'true' : 'false' })}
              />
              <b>{config.auto_emails_enabled === 'true' ? '✅ Encendidos' : '⏸️ Apagados'}</b>
            </label>
            <span className="text-xs text-gray">
              Controla el correo semanal de avance y el correo de fin de semestre a los graduados. Apagados, el sistema no le
              entrega ningún correo al script de envío, así que no sale ninguno. Las vistas previas siguen disponibles.
              Recuerda guardar la configuración.
            </span>
          </div>

          <div className="card mb-4">
            <h3 className="mb-3" style={{ fontSize: '0.9rem' }}>WhatsApp de la Escuela</h3>
            <div className="form-group">
              <label className="form-label">Número de WhatsApp de Santa María</label>
              <input
                type="tel"
                className="form-input"
                value={config.school_whatsapp || ''}
                onChange={(e) => setConfig({ ...config, school_whatsapp: e.target.value })}
                placeholder="Ej: 3001234567"
              />
              <span className="text-xs text-gray">
                Lo usa el botón “Renovar por WhatsApp” del correo de fin de semestre a los graduados. Un celular de 10 dígitos se marca con el 57 de Colombia.
              </span>
            </div>
          </div>

          {saveError && <div className="alert alert-error mb-3">{saveError}</div>}
          <button type="submit" className="btn btn-primary btn-full btn-lg" disabled={saving}>
            {saving ? 'Guardando...' : 'Guardar configuración'}
          </button>
        </form>

        {/* ── Semestres ─────────────────────────────────────────── */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 28, marginBottom: 12 }}>
          <h2>Semestres</h2>
          <button className="btn btn-primary" style={{ minHeight: 34, padding: '0 12px', fontSize: '0.8rem' }}
            onClick={() => setShowSemForm(true)}>
            + Nuevo
          </button>
        </div>

        {showSemForm && (
          <div className="card mb-3">
            <h3 className="mb-3">Nuevo semestre</h3>
            {semError && <div className="alert alert-error mb-2">{semError}</div>}
            <form onSubmit={handleCreateSemester}>
              <div className="form-group">
                <label className="form-label">Nombre *</label>
                <input type="text" className="form-input" required placeholder="Ej: Semestre 2026-1"
                  value={semForm.name} onChange={(e) => setSemForm({ ...semForm, name: e.target.value })} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">Inicio *</label>
                  <input type="date" className="form-input" required value={semForm.startDate}
                    onChange={(e) => setSemForm({ ...semForm, startDate: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Fin *</label>
                  <input type="date" className="form-input" required value={semForm.endDate}
                    onChange={(e) => setSemForm({ ...semForm, endDate: e.target.value })} />
                </div>
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn btn-outline" style={{ flex: 1 }}
                  onClick={() => setShowSemForm(false)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" style={{ flex: 2 }} disabled={semSaving}>
                  {semSaving ? 'Guardando...' : 'Crear semestre'}
                </button>
              </div>
            </form>
          </div>
        )}

        {semesters.length === 0 && (
          <div className="alert alert-info">No hay semestres creados.</div>
        )}

        {semesters.map((sem) => (
          <div key={sem.id} className="card mb-2">
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{sem.name}</span>
                  {sem.active && (
                    <span className="badge" style={{ background: 'var(--green)', color: '#fff', fontSize: '0.65rem' }}>
                      Activo
                    </span>
                  )}
                </div>
                <div className="text-xs text-gray">
                  {fmtDate(sem.startDate)}{' — '}{fmtDate(sem.endDate)}
                </div>
                <div className="text-xs text-gray">{sem.exclusions?.length || 0} fechas excluidas</div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                {!sem.active && (
                  <button className="btn btn-ghost" style={{ minHeight: 28, padding: '0 8px', fontSize: '0.75rem' }}
                    onClick={() => handleActivateSemester(sem.id)}>
                    Activar
                  </button>
                )}
                <button className="btn btn-ghost" style={{ minHeight: 28, padding: '0 8px', fontSize: '0.75rem' }}
                  onClick={() => setExtendingSem(extendingSem === sem.id ? null : sem.id)}>
                  📅 Ampliar
                </button>
                <button className="btn btn-ghost" style={{ minHeight: 28, padding: '0 8px', fontSize: '0.75rem' }}
                  onClick={() => setExpandedSem(expandedSem === sem.id ? null : sem.id)}>
                  {expandedSem === sem.id ? '▲' : '▼'}
                </button>
                <button className="btn btn-ghost" style={{ minHeight: 28, padding: '0 6px', fontSize: '0.75rem', color: 'var(--red)' }}
                  onClick={() => handleDeleteSemester(sem.id)}>
                  ✕
                </button>
              </div>
            </div>

            {extendingSem === sem.id && (
              <ExtendSemesterPanel
                semester={sem}
                onClose={() => setExtendingSem(null)}
                onExtended={(updated) => {
                  setSemesters(semesters.map((s) => (s.id === updated.id ? updated : s)));
                  setExtendingSem(null);
                  toast.success(`Semestre ampliado hasta ${fmtDate(updated.endDate)}`);
                }}
              />
            )}

            {expandedSem === sem.id && (
              <div style={{ marginTop: 12, borderTop: '1px solid var(--gray-200)', paddingTop: 12 }}>
                <div className="text-xs text-gray mb-2">Fechas excluidas (festivos, vacaciones, etc.)</div>

                {sem.exclusions?.map((excl) => (
                  <div key={excl.id} className="flex items-center justify-between mb-1">
                    <span className="text-sm">
                      {fmtDate(excl.date)}
                      {excl.reason && <span className="text-gray"> — {excl.reason}</span>}
                    </span>
                    <button className="btn btn-ghost" style={{ minHeight: 24, padding: '0 6px', fontSize: '0.7rem', color: 'var(--red)' }}
                      onClick={() => handleDeleteExclusion(sem.id, excl.id)}>✕</button>
                  </div>
                ))}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, marginTop: 8, alignItems: 'end' }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.75rem' }}>Fecha</label>
                    <input type="date" className="form-input" style={{ fontSize: '0.8rem' }}
                      value={exclDate} onChange={(e) => setExclDate(e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.75rem' }}>Motivo</label>
                    <input type="text" className="form-input" style={{ fontSize: '0.8rem' }}
                      placeholder="Ej: Festivo" value={exclReason} onChange={(e) => setExclReason(e.target.value)} />
                  </div>
                  <button className="btn btn-primary" style={{ minHeight: 38, padding: '0 10px', fontSize: '0.8rem' }}
                    disabled={!exclDate} onClick={() => handleAddExclusion(sem.id)}>
                    +
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}

        {/* ── Base de datos ─────────────────────────────────────── */}
        <h2 style={{ marginTop: 28 }} className="mb-3">Base de datos</h2>
        <div className="card mb-3">
          <div className="text-sm font-medium">Exportar base de datos completa</div>
          <div className="text-xs text-gray mb-3" style={{ marginTop: 4 }}>
            Descarga <strong>todas</strong> las tablas del sistema — estudiantes, grupos, clases,
            asistencia, pagos, liquidación, auditoría y configuración. El Excel trae una hoja por
            tabla, un resumen con el número de filas y el <strong>diccionario de datos</strong> con la
            descripción de cada columna. Las contraseñas nunca se exportan.
          </div>
          <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
            <button className="btn btn-primary" style={{ flex: 1, minWidth: 200 }}
              disabled={!!exporting} onClick={() => handleExportDatabase('xlsx')}>
              {exporting === 'xlsx' ? 'Preparando…' : '⬇️ Exportar base de datos (Excel)'}
            </button>
            <button className="btn btn-outline" style={{ minWidth: 120 }}
              disabled={!!exporting} onClick={() => handleExportDatabase('json')}>
              {exporting === 'json' ? 'Preparando…' : 'JSON'}
            </button>
          </div>
          <div className="text-xs text-gray" style={{ marginTop: 8 }}>
            El diccionario también está en el repositorio: <code>docs/database-dictionary.md</code>.
          </div>
        </div>

        {isSuperadmin && <AttendanceImportCard />}

        {/* Zona de peligro — reinicio de datos de clases (solo Superadmin) */}
        {isSuperadmin && (
          <div className="card mt-4" style={{ borderLeft: '4px solid var(--red)' }}>
            <h3 style={{ color: 'var(--red)' }}>⚠️ Zona de peligro</h3>
            <div className="text-sm font-medium mt-2">Reiniciar datos de clases</div>
            <div className="text-xs text-gray mb-2">
              Borra <strong>todas</strong> las sesiones, asistencia, reposiciones, festivales y costos, para
              el arranque limpio de semestre. <strong>Conserva</strong> estudiantes, grupos, usuarios y config.
              Es irreversible — haz backup antes.
            </div>
            <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
              <input className="form-input" style={{ flex: 1, minWidth: 180 }}
                placeholder='Escribe "BORRAR CLASES"' value={wipeText}
                onChange={(e) => setWipeText(e.target.value)} />
              <button className="btn" style={{ background: 'var(--red)', color: '#fff' }}
                disabled={wiping || wipeText !== 'BORRAR CLASES'} onClick={handleWipeClasses}>
                {wiping ? 'Borrando…' : 'Reiniciar datos de clases'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
