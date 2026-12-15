import { useState, useEffect, useMemo } from 'react';
import { api } from '../../api/client';
import EmptyState from '../../components/EmptyState';
import { fmtDate, bogotaTodayStr } from '../../utils/dates';
import { toast } from '../../utils/toast';

// Reposiciones en otros programas del Club (nota 77): el estudiante repone en otra
// oferta del Club. Se registra fecha, hora, créditos y estudiantes, y queda como
// reposición vista (todos presentes). Sin profesor ni pago.

const CREDIT_PRESETS = [1, 2];

function emptyForm() {
  return { date: bogotaTodayStr(), startTime: '', credits: '1', program: '', studentIds: [] };
}

function norm(s) {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function creditsLabel(c) {
  return `${c} crédito${c === 1 ? '' : 's'}`;
}

export default function ExternalMakeupsPage() {
  const [records, setRecords] = useState([]);
  const [ledgers, setLedgers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [search, setSearch] = useState('');
  const [onlyPending, setOnlyPending] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { loadAll(); }, []);

  async function loadAll() {
    setLoading(true);
    try {
      const [r, l] = await Promise.all([
        api.get('/external-makeups'),
        api.get('/ledger').catch(() => ({ ledgers: [] })),
      ]);
      setRecords(r);
      setLedgers(l.ledgers || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  // Estudiantes elegibles: los del ledger (activos), sin los de prueba. Primero
  // los que deben reposición, de más a menos; luego por nombre.
  const students = useMemo(() => ledgers
    .filter((l) => l.status !== 'PRUEBA' && l.status !== 'INACTIVO')
    .map((l) => ({
      id: l.studentId,
      name: l.name,
      document: l.document,
      groups: (l.groups || []).map((g) => g.code).join(', '),
      pending: l.reposicion?.pendientes || 0,
      calendar: l.calendario?.recuperables || 0,
    }))
    .sort((a, b) => (b.pending + b.calendar) - (a.pending + a.calendar) || a.name.localeCompare(b.name, 'es')),
  [ledgers]);
  const byId = useMemo(() => Object.fromEntries(students.map((s) => [s.id, s])), [students]);

  const visible = useMemo(() => {
    const q = norm(search.trim());
    return students
      .filter((s) => !onlyPending || q || s.pending + s.calendar > 0)
      .filter((s) => !q || norm(s.name).includes(q) || norm(s.document).includes(q) || norm(s.groups).includes(q))
      .slice(0, 40);
  }, [students, search, onlyPending]);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function toggleStudent(id) {
    setForm((f) => ({
      ...f,
      studentIds: f.studentIds.includes(id) ? f.studentIds.filter((x) => x !== id) : [...f.studentIds, id],
    }));
  }

  function close() {
    setCreating(false);
    setForm(emptyForm());
    setSearch('');
    setError('');
  }

  async function handleSave() {
    setError('');
    if (!form.date) { setError('Selecciona la fecha'); return; }
    if (form.date > bogotaTodayStr()) { setError('La fecha no puede ser futura'); return; }
    if (!form.startTime) { setError('Selecciona la hora'); return; }
    if (!(parseFloat(form.credits) > 0)) { setError('Define los créditos'); return; }
    if (form.studentIds.length === 0) { setError('Selecciona al menos un estudiante'); return; }
    setSaving(true);
    try {
      await api.post('/external-makeups', {
        date: form.date,
        startTime: form.startTime,
        credits: parseFloat(form.credits),
        program: form.program || undefined,
        studentIds: form.studentIds,
      });
      toast.success(`Reposición registrada para ${form.studentIds.length} estudiante${form.studentIds.length === 1 ? '' : 's'}.`);
      close();
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(r) {
    if (!confirm(`¿Eliminar la reposición del ${fmtDate(r.date)} (${r.students.length} estudiante${r.students.length === 1 ? '' : 's'})? Se les devuelven los créditos como clases por reponer.`)) return;
    try {
      await api.delete(`/external-makeups/${r.id}`);
      setRecords((list) => list.filter((x) => x.id !== r.id));
      toast.success('Registro eliminado.');
      api.get('/ledger').then((l) => setLedgers(l.ledgers || [])).catch(() => {});
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading) return <div className="page"><div className="spinner" /></div>;

  return (
    <div className="page">
      <div className="page-header">
        <h1>Reposiciones en otros programas</h1>
      </div>

      <div className="page-content">
        <p className="text-sm text-gray mb-3">
          Clases que el estudiante repone en otra oferta del Club. Cada registro cuenta como
          una reposición vista: descuenta sus clases por reponer y suma a su paquete. No tiene
          profesor ni genera pago en la liquidación.
        </p>

        {!creating ? (
          <button className="btn btn-primary btn-full mb-4" onClick={() => setCreating(true)}>
            + Registrar reposición en otro programa
          </button>
        ) : (
          <div className="card mb-4">
            <h3 className="mb-3">Nueva reposición en otro programa</h3>
            {error && <div className="alert alert-error mb-3">{error}</div>}

            <div className="flex gap-2">
              <div className="form-group" style={{ flex: 1 }}>
                <label className="form-label">Fecha *</label>
                <input type="date" className="form-input" value={form.date} max={bogotaTodayStr()}
                  onChange={(e) => update('date', e.target.value)} />
              </div>
              <div className="form-group" style={{ flex: 1 }}>
                <label className="form-label">Hora *</label>
                <input type="time" className="form-input" value={form.startTime}
                  onChange={(e) => update('startTime', e.target.value)} />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Créditos * <span className="text-xs text-gray">(cuántas clases repone cada estudiante)</span></label>
              <div className="flex gap-2 mb-2">
                {CREDIT_PRESETS.map((c) => (
                  <button key={c} type="button"
                    className={`btn ${parseFloat(form.credits) === c ? 'btn-primary' : 'btn-outline'}`}
                    style={{ flex: 1, minHeight: 40 }}
                    onClick={() => update('credits', String(c))}>
                    {creditsLabel(c)}
                  </button>
                ))}
              </div>
              <input type="number" className="form-input" value={form.credits} min="0.5" max="10" step="0.5"
                onChange={(e) => update('credits', e.target.value)} />
            </div>

            <div className="form-group">
              <label className="form-label">Programa (opcional)</label>
              <input type="text" className="form-input" value={form.program} maxLength={150}
                placeholder="Ej: Clínica de adultos, Escuela de competencia…"
                onChange={(e) => update('program', e.target.value)} />
            </div>

            <div className="form-group">
              <label className="form-label">Estudiantes * ({form.studentIds.length})</label>
              {form.studentIds.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                  {form.studentIds.map((id) => (
                    <span key={id} className="chip chip-active" style={{ cursor: 'pointer' }} onClick={() => toggleStudent(id)}>
                      {byId[id]?.name || id} ✕
                    </span>
                  ))}
                </div>
              )}
              <input type="text" className="form-input mb-2" placeholder="Buscar por nombre, documento o grupo…"
                value={search} onChange={(e) => setSearch(e.target.value)} />
              <label className="text-sm flex items-center gap-2 mb-2" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} />
                Solo los que tienen clases por reponer o reprogramar
              </label>
              <div style={{ maxHeight: 280, overflowY: 'auto' }}>
                {visible.length === 0 && <div className="text-sm text-gray">Ningún estudiante coincide.</div>}
                {visible.map((s) => {
                  const selected = form.studentIds.includes(s.id);
                  return (
                    <button key={s.id} type="button"
                      className={`btn btn-full mb-1 ${selected ? 'btn-primary' : 'btn-outline'}`}
                      style={{ justifyContent: 'space-between', minHeight: 40, textAlign: 'left' }}
                      onClick={() => toggleStudent(s.id)}>
                      <span>{selected ? '✓ ' : ''}{s.name}{s.groups && <span className="text-xs" style={{ opacity: 0.7 }}> · {s.groups}</span>}</span>
                      <span className="text-xs" style={{ opacity: 0.8, whiteSpace: 'nowrap' }}>
                        {s.pending > 0 && `🔁 ${s.pending}`}{s.pending > 0 && s.calendar > 0 && ' · '}{s.calendar > 0 && `📆 ${s.calendar}`}
                      </span>
                    </button>
                  );
                })}
              </div>
              <span className="text-xs text-gray">🔁 clases por reponer · 📆 por reprogramar (festivos y recesos)</span>
            </div>

            <div className="flex gap-2 mt-3">
              <button className="btn btn-outline" style={{ flex: 1 }} onClick={close}>Cancelar</button>
              <button className="btn btn-success" style={{ flex: 2 }} onClick={handleSave} disabled={saving}>
                {saving ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </div>
        )}

        <h2 className="mb-3">Registradas ({records.length})</h2>
        {records.length === 0 ? (
          <EmptyState icon="🏟️" title="Aún no hay reposiciones en otros programas"
            hint="Registra aquí las clases que un estudiante repone en otra oferta del Club."
            action={{ label: '+ Registrar', onClick: () => setCreating(true) }} />
        ) : records.map((r) => (
          <div key={r.id} className="card mb-3">
            <div className="flex items-center justify-between mb-1">
              <span className="font-medium">{r.program || 'Otro programa'}</span>
              <span className="badge badge-green">{creditsLabel(r.credits)}</span>
            </div>
            <div className="text-sm text-gray">📅 {fmtDate(r.date)} · 🕒 {r.startTime || '—'}</div>
            <div className="text-sm text-gray">👥 {r.students.map((s) => s.name).join(', ')}</div>
            <div className="flex gap-2 mt-2">
              <button className="btn btn-outline" style={{ color: 'var(--red)', minHeight: 36 }}
                onClick={() => handleDelete(r)}>
                Eliminar
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
