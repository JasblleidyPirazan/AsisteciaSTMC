import { useEffect, useState } from 'react';
import { api } from '../api/client';

// Fecha de fin de semestre (nota 73). El estudiante ya completó su paquete
// (🎓 Graduado) y el admin confirma que se retira: se pide la fecha, se le
// quitan los grupos (sale de las listas de asistencia) y queda como registro
// histórico del semestre.

function fmt(d) {
  if (!d) return '—';
  return new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });
}

export default function SemesterEndModal({ student, onClose, onDone }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [endDate, setEndDate] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get(`/students/${student.id}/semester-end`)
      .then((p) => { setPreview(p); setEndDate(p.suggestedDate || ''); })
      .catch((e) => setError(e.message));
  }, [student.id]);

  async function confirm(e) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const res = await api.post(`/students/${student.id}/semester-end`, { endDate, note: note.trim() || null });
      onDone(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const dropped = (preview?.reservations || []).filter((r) => endDate && r.date > endDate);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-1">🏁 Fecha de fin de semestre</h3>
        <p className="text-sm text-gray mb-3">{student.name}</p>

        {!preview && !error && <div className="spinner" />}
        {error && <div className="alert alert-error mb-2">{error}</div>}

        {preview && !preview.eligible && (
          <>
            <div className="alert alert-info mb-3">{preview.reason}</div>
            <button className="btn btn-outline" style={{ width: "100%" }} onClick={onClose}>Cerrar</button>
          </>
        )}

        {preview && preview.eligible && (
          <form onSubmit={confirm}>
            <div className="alert alert-info mb-3" style={{ fontSize: '0.85rem' }}>
              🎓 Completó su paquete el <strong>{fmt(preview.graduadoEl)}</strong>
              {preview.ledger?.paquete?.total ? <> ({preview.ledger.consumidas.total} de {preview.ledger.paquete.total} clases)</> : null}.
              Al confirmar que se retira:
              <ul style={{ margin: '6px 0 0 18px' }}>
                <li>
                  Sale de {preview.groups.length === 1 ? 'su grupo' : 'sus grupos'}
                  {preview.groups.length > 0 ? <> (<strong>{preview.groups.map((g) => g.code).join(', ')}</strong>)</> : ' (no tiene)'}
                  {' '}y de las listas de asistencia.
                </li>
                <li>Su asistencia, pagos y cifras del semestre quedan como registro histórico.</li>
                {dropped.length > 0 && (
                  <li>Se liberan {dropped.length} reserva{dropped.length !== 1 ? 's' : ''} de reposición posteriores a la fecha ({dropped.map((r) => fmt(r.date)).join(', ')}).</li>
                )}
              </ul>
            </div>

            <div className="form-group">
              <label className="form-label">Fecha de fin de semestre</label>
              <input type="date" className="form-input" required value={endDate}
                min={preview.minDate || undefined} max={preview.today}
                onChange={(e) => setEndDate(e.target.value)} />
              <div className="text-xs text-gray mt-1">
                Entre el {fmt(preview.minDate)} ({preview.lastClassDate && preview.lastClassDate > (preview.graduadoEl || '') ? 'su última clase registrada' : 'la clase con la que completó el paquete'}) y hoy.
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Observación (opcional)</label>
              <textarea className="form-input" rows={2} maxLength={500} value={note}
                placeholder="Ej: no renueva para el próximo semestre"
                onChange={(e) => setNote(e.target.value)} />
            </div>
            <div className="flex gap-2 mt-2">
              <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={onClose}>Cancelar</button>
              <button type="submit" className="btn btn-primary" style={{ flex: 2 }} disabled={saving || !endDate}>
                {saving ? 'Guardando…' : 'Confirmar fin de semestre'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
