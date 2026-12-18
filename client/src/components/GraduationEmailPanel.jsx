import { useState, useEffect } from 'react';
import { api } from '../api/client';

// Correo de fin de semestre a los graduados sin fecha de fin (nota 74): vista
// previa de lo que el script de envío (Google Apps Script) mandará. Cada
// estudiante lo recibe una sola vez por semestre. Aquí no se envía nada.
export default function GraduationEmailPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    api.get('/notifications/graduation').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="alert alert-error">{error}</div>;
  if (!data) return <div className="text-sm text-gray">Armando los correos…</div>;

  const term = q.trim().toLowerCase();
  const list = data.recipients.filter((r) => !term || r.name.toLowerCase().includes(term) || r.to.toLowerCase().includes(term));
  const fmt = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) : '');

  return (
    <>
      <p className="text-sm text-gray mb-2">
        Correo para los acudientes de los estudiantes <b>🎓 graduados</b> (completaron su paquete) que todavía
        <b> no tienen fecha de fin de semestre</b>: les avisa que terminaron, les envía el reporte detallado de clases,
        les agradece e invita a <b>renovar la matrícula con el valor de 2026</b> con un botón al WhatsApp de la Escuela.
        Cada estudiante lo recibe una sola vez. Esta es la vista previa; lo envía el script de Google
        (función <code>enviarGraduados</code>, ver <code>docs/correo-semanal.md</code>).
      </p>
      {!data.whatsappConfigured && (
        <div className="alert alert-error mb-2">
          Falta el <b>WhatsApp de la Escuela</b> en Configuración: sin él, el correo sale sin el botón de renovación.
        </div>
      )}
      {data.autoEmailsEnabled === false && (
        <div className="alert alert-error mb-2">
          ⏸️ <b>Los correos automáticos están apagados</b>: no se está enviando nada. Se encienden en Configuración → Correos automáticos.
        </div>
      )}
      {!data.feedEnabled && (
        <div className="alert alert-info mb-2">
          El envío automático aún no está conectado: falta la variable <code>NOTIFY_API_KEY</code> en Railway y el script de Google.
        </div>
      )}
      <div className="flex items-center mb-2" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className="badge">✉️ {data.recipients.length} correos</span>
        {data.skipped.length > 0 && <span className="badge" style={{ background: '#fef3c7' }}>⚠️ {data.skipped.length} sin correo</span>}
        <input className="form-input" style={{ flex: 1, minWidth: 160 }} placeholder="Buscar estudiante o correo"
          value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {data.recipients.length === 0 && <div className="alert alert-info">No hay graduados sin fecha de fin de semestre con correo registrado.</div>}
      {list.map((r) => (
        <div key={r.studentId} className="card mb-2">
          <div className="flex items-center justify-between" style={{ gap: 8, cursor: 'pointer' }}
            onClick={() => setOpen(open === r.studentId ? null : r.studentId)}>
            <div style={{ minWidth: 0 }}>
              <div className="font-medium">{r.name}</div>
              <div className="text-xs text-gray">{r.to}{r.graduadoEl ? ` · completó su paquete el ${fmt(r.graduadoEl)}` : ''}</div>
            </div>
            <span className="text-sm">{open === r.studentId ? '▲' : '▼'}</span>
          </div>
          {open === r.studentId && (
            <div className="mt-2">
              <div className="text-xs text-gray mb-1">Asunto: <b>{r.subject}</b></div>
              <iframe title={`Correo ${r.name}`} srcDoc={r.html} sandbox=""
                style={{ width: '100%', height: 640, border: '1px solid #e5e7eb', borderRadius: 8, background: '#fff' }} />
            </div>
          )}
        </div>
      ))}

      {data.skipped.length > 0 && (
        <div className="card mt-3">
          <div className="font-medium mb-1">⚠️ Graduados sin correo registrado</div>
          <p className="text-xs text-gray mb-2">Agrega el correo en su ficha (Estudiantes) para que les llegue.</p>
          {data.skipped.map((s) => <div key={s.studentId} className="text-sm">{s.name}</div>)}
        </div>
      )}
    </>
  );
}
