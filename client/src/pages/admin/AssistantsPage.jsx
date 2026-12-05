import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';

const EMPTY_FORM = { name: '', email: '', password: '', createAccount: false };

export default function AssistantsPage() {
  const navigate = useNavigate();
  const [assistants, setAssistants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Edit modal
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', email: '', password: '' });
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  useEffect(() => {
    // active:'false' = todos (activos e inactivos); los desactivados se
    // muestran en su propia sección para poder editarlos o reactivarlos.
    api.get('/assistants', { active: 'false' })
      .then(setAssistants)
      .finally(() => setLoading(false));
  }, []);

  function setField(key, val) {
    setForm((f) => ({ ...f, [key]: val }));
  }

  async function handleCreate(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = { name: form.name };
      if (form.createAccount && form.email && form.password) {
        payload.email = form.email;
        payload.password = form.password;
      }
      const a = await api.post('/assistants', payload);
      setAssistants([...assistants, a]);
      setShowForm(false);
      setForm(EMPTY_FORM);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeactivate(id) {
    if (!confirm('¿Desactivar asistente?')) return;
    const updated = await api.put(`/assistants/${id}`, { active: false });
    setAssistants(assistants.map((a) => (a.id === id ? { ...a, ...updated } : a)));
  }

  async function handleReactivate(id) {
    const updated = await api.put(`/assistants/${id}`, { active: true });
    setAssistants(assistants.map((a) => (a.id === id ? { ...a, ...updated } : a)));
  }

  function openEdit(a) {
    setEditTarget(a);
    setEditForm({ name: a.name, email: a.user?.email || '', password: '' });
    setEditError('');
  }

  async function handleEdit(e) {
    e.preventDefault();
    setEditSaving(true);
    setEditError('');
    try {
      const payload = { name: editForm.name };
      if (editForm.email.trim()) payload.email = editForm.email.trim();
      if (editForm.password) payload.password = editForm.password;
      const updated = await api.put(`/assistants/${editTarget.id}`, payload);
      setAssistants(assistants.map((a) => (a.id === editTarget.id ? { ...a, ...updated } : a)));
      setEditTarget(null);
    } catch (err) {
      setEditError(err.message);
    } finally {
      setEditSaving(false);
    }
  }

  if (loading) return <div className="page"><div className="spinner" /></div>;

  const activeAssistants = assistants.filter((a) => a.active);
  const inactiveAssistants = assistants.filter((a) => !a.active);

  return (
    <div className="page">
      <div className="page-header">
        <button className="nav-back" onClick={() => navigate('/admin')}>←</button>
        <h1>Asistentes</h1>
        <button
          className="btn btn-primary"
          style={{ marginLeft: 'auto', minHeight: 36, padding: '0 12px', fontSize: '0.875rem' }}
          onClick={() => setShowForm(true)}
        >
          + Nuevo
        </button>
      </div>

      <div className="page-content">
        {showForm && (
          <div className="card mb-4">
            <h3 className="mb-3">Nuevo asistente</h3>
            {error && <div className="alert alert-error">{error}</div>}
            <form onSubmit={handleCreate}>
              <div className="form-group">
                <label className="form-label">Nombre *</label>
                <input type="text" className="form-input" required
                  value={form.name} onChange={(e) => setField('name', e.target.value)} maxLength={200} />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.createAccount}
                  onChange={(e) => setField('createAccount', e.target.checked)} />
                <span className="text-sm">Crear cuenta de acceso</span>
              </label>

              {form.createAccount && (
                <>
                  <div className="form-group">
                    <label className="form-label">Correo electrónico</label>
                    <input type="email" className="form-input" value={form.email}
                      onChange={(e) => setField('email', e.target.value)} maxLength={254} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Contraseña inicial (mín. 8 caracteres)</label>
                    <input type="password" className="form-input" value={form.password} minLength={8}
                      onChange={(e) => setField('password', e.target.value)} maxLength={128} />
                  </div>
                </>
              )}

              <div className="flex gap-2 mt-2">
                <button type="button" className="btn btn-outline" style={{ flex: 1 }}
                  onClick={() => setShowForm(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 2 }} disabled={saving}>
                  {saving ? 'Guardando...' : 'Crear asistente'}
                </button>
              </div>
            </form>
          </div>
        )}

        {activeAssistants.length === 0 ? (
          <div className="alert alert-info">No hay asistentes activos.</div>
        ) : (
          <>
            {/* Escritorio: tabla */}
            <div className="only-desktop table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Nombre</th><th>Cuenta de acceso</th><th></th></tr>
                </thead>
                <tbody>
                  {activeAssistants.map((a) => (
                    <tr key={a.id}>
                      <td className="font-medium">{a.name}</td>
                      <td className="text-gray">{a.user?.email || '— sin cuenta'}</td>
                      <td className="num">
                        <div className="flex gap-1" style={{ justifyContent: 'flex-end' }}>
                          <button className="btn btn-ghost" style={{ minHeight: 30, padding: '0 8px', fontSize: '0.8125rem' }}
                            onClick={() => openEdit(a)}>Editar</button>
                          <button className="btn btn-ghost" style={{ minHeight: 30, padding: '0 8px', fontSize: '0.8125rem', color: 'var(--red)' }}
                            onClick={() => handleDeactivate(a.id)}>Desactivar</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Móvil: cards */}
            <div className="only-mobile">
              {activeAssistants.map((a) => (
                <div key={a.id} className="card mb-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-medium">{a.name}</div>
                      {a.user?.email && (
                        <div className="text-xs text-gray">{a.user.email}</div>
                      )}
                    </div>
                    <div className="flex gap-1">
                      <button className="btn btn-ghost" style={{ minHeight: 32, padding: '0 8px', fontSize: '0.8rem' }}
                        onClick={() => openEdit(a)}>Editar</button>
                      <button className="btn btn-ghost" style={{ minHeight: 32, padding: '0 8px', fontSize: '0.8rem', color: 'var(--red)' }}
                        onClick={() => handleDeactivate(a.id)}>Desactivar</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Asistentes desactivados: visibles para poder editarlos o reactivarlos */}
        {inactiveAssistants.length > 0 && (
          <>
            <h3 className="mb-2 mt-4" style={{ color: 'var(--gray-600)', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Desactivados · {inactiveAssistants.length}
            </h3>
            {inactiveAssistants.map((a) => (
              <div key={a.id} className="card mb-2" style={{ opacity: 0.75 }}>
                <div className="flex items-center justify-between">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="font-medium">
                      {a.name} <span className="badge badge-gray" style={{ marginLeft: 6 }}>Inactivo</span>
                    </div>
                    {a.user?.email && <div className="text-xs text-gray">{a.user.email}</div>}
                  </div>
                  <div className="flex gap-1" style={{ flexShrink: 0 }}>
                    <button className="btn btn-ghost" style={{ minHeight: 32, padding: '0 8px', fontSize: '0.8rem' }}
                      onClick={() => openEdit(a)}>Editar</button>
                    <button className="btn btn-ghost" style={{ minHeight: 32, padding: '0 8px', fontSize: '0.8rem', color: 'var(--green)' }}
                      onClick={() => handleReactivate(a.id)}>Reactivar</button>
                  </div>
                </div>
              </div>
            ))}
          </>
        )}
      </div>

      {/* Edit modal */}
      {editTarget && (
        <div className="modal-overlay" onClick={() => setEditTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-3">Editar asistente</h3>
            {editError && <div className="alert alert-error">{editError}</div>}
            <form onSubmit={handleEdit}>
              <div className="form-group">
                <label className="form-label">Nombre *</label>
                <input type="text" className="form-input" required maxLength={200}
                  value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Correo de acceso</label>
                <input type="email" className="form-input" maxLength={254}
                  value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
                <span className="text-xs text-gray">
                  {editTarget.user?.email ? 'Cuenta existente. Cambia el correo si hace falta.' : 'Escribe un correo y contraseña para crearle cuenta de acceso.'}
                  {' '}Rol dual: si ya tiene cuenta como profesor, escribe ese <strong>mismo correo</strong> y deja la contraseña vacía para vincularlo.
                </span>
              </div>
              <div className="form-group">
                <label className="form-label">{editTarget.user?.email ? 'Nueva contraseña (opcional)' : 'Contraseña inicial'}</label>
                <input type="password" className="form-input" minLength={8} maxLength={128}
                  placeholder="Mín. 8 caracteres" value={editForm.password}
                  onChange={(e) => setEditForm({ ...editForm, password: e.target.value })} />
              </div>
              <div className="flex gap-2 mt-2">
                <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => setEditTarget(null)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" style={{ flex: 2 }} disabled={editSaving}>
                  {editSaving ? 'Guardando...' : 'Guardar cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
