import { useState, useEffect, Fragment } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { fmtDate } from '../../utils/dates';
import { buildPeriodOptions, getCurrentPeriod, periodLabel, periodRange } from '../../utils/periods';
import { toast } from '../../utils/toast';
import PayrollCalendar, { ClassDetailModal } from './PayrollCalendar';

function fmt(n) {
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n || 0);
}

function fmtDateTime(d) {
  if (!d) return '';
  return new Date(d).toLocaleString('es-CO', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

const PAY_STATUS_BADGE = {
  SUSPENDED_LATE: { cls: 'badge-red', label: 'Suspendido' },
  PENDING_MATCH: { cls: 'badge-yellow', label: 'Pendiente' },
};

// Traducción de los códigos de "falta" de la triple coincidencia (igual que en
// la página de Validación) para decir qué reporte hace falta.
const MISSING_LABEL = {
  professor: 'Falta el reporte del profesor (no registró al asistente)',
  assistant: 'Falta la confirmación del asistente',
  assistant_mismatch: 'El asistente confirmado no coincide con el que reportó el profesor',
  coordinator: 'Falta la validación/coincidencia del coordinador',
};

const rowBtn = { minHeight: 26, padding: '0 8px', fontSize: '0.8125rem' };

// Gastos fijos y variables (mismas etiquetas que Contabilidad).
const EXPENSE_KIND_LABEL = { FIJO: 'Fijo', VARIABLE: 'Variable' };
const EXPENSE_KIND_BADGE = { FIJO: 'badge-blue', VARIABLE: 'badge-yellow' };
const EXPENSE_CATEGORY_LABEL = {
  ARRIENDO: 'Arriendo',
  SERVICIOS: 'Servicios',
  NOMINA_ADMINISTRATIVA: 'Nómina administrativa',
  MANTENIMIENTO: 'Mantenimiento',
  IMPLEMENTOS: 'Implementos',
  TRANSPORTE: 'Transporte',
  MARKETING: 'Marketing',
  IMPUESTOS_SEGUROS: 'Impuestos y seguros',
  OTRO: 'Otro',
};

// Estado derivado de un CostRecord para el flujo Aprobado → Pagado.
// Verde = coincidencia total (habilitado); rojo = conflicto/retención.
function recordState(r) {
  if (r.payStatus === 'PENDING_MATCH' || r.payStatus === 'SUSPENDED_LATE') {
    return { key: 'CONFLICT', label: r.payStatus === 'SUSPENDED_LATE' ? 'Retenido (tardío)' : 'Conflicto', color: 'var(--red)', bg: 'rgba(232,82,106,0.12)' };
  }
  if (r.paidAt) return { key: 'PAID', label: '✓ Pagado', color: 'var(--green)', bg: 'rgba(31,169,113,0.16)' };
  if (r.approvedAt) return { key: 'APPROVED', label: 'Aprobado', color: 'var(--green)', bg: 'rgba(31,169,113,0.14)' };
  if (r.heldAt) return { key: 'HELD', label: 'Retenido', color: '#6F7BA6', bg: 'rgba(111,123,166,0.14)' };
  return { key: 'PENDING', label: 'Por validar', color: '#B4780A', bg: 'rgba(232,162,59,0.16)' };
}

const AVATAR_COLORS = ['#3D4E8A', '#4F9FB2', '#7A5AF8', '#E8A23B', '#1FA971', '#E8526A', '#6F7BA6'];
function initials(name) {
  const p = String(name || '').trim().split(/\s+/);
  return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase() || '·';
}
function colorFor(str) {
  let h = 0;
  for (const c of String(str || '')) h = (h + c.charCodeAt(0)) % AVATAR_COLORS.length;
  return AVATAR_COLORS[h];
}

// Tarjeta KPI (mismo lenguaje visual que el panel de Bienvenida).
function StatCard({ icon, tint, label, value, sub, subColor }) {
  return (
    <div className="card">
      <div className="kpi-ico" style={{ background: tint.bg, color: tint.fg }}>{icon}</div>
      <div className="kpi-lbl">{label}</div>
      <div className="kpi-num" style={{ fontSize: '1.5rem' }}>{value}</div>
      {sub && <div className="kpi-sub" style={{ color: subColor || 'var(--text-soft)' }}>{sub}</div>}
    </div>
  );
}

// Gastos fijos y variables causados en la quincena. No hacen parte de la
// liquidación a profesores (no se aprueban ni se retienen acá): se muestran para
// que el total de la quincena sea el desembolso real de la academia. Se crean y
// se marcan como pagados en Contabilidad → "Fijos y variables".
function OperatingExpensesTable({ operating, onGoToAccounting }) {
  const t = operating?.totals || { count: 0, fixedTotal: 0, variableTotal: 0, total: 0, paidTotal: 0, unpaidTotal: 0 };
  const rows = operating?.occurrences || [];

  return (
    <div className="mb-4">
      <div className="flex items-center justify-between mb-2" style={{ gap: 8, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, fontSize: '1rem' }}>🧾 Gastos fijos y variables de la quincena</h3>
        <button className="btn btn-ghost" style={{ minHeight: 30, fontSize: '0.8125rem', padding: '0 10px' }}
          onClick={onGoToAccounting}>Gestionar en Contabilidad →</button>
      </div>

      {rows.length === 0 ? (
        <div className="alert alert-info">
          No hay gastos fijos ni variables causados en esta quincena.
        </div>
      ) : (
        <>
          {/* Escritorio: tabla */}
          <div className="only-desktop table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 80 }}>Tipo</th>
                  <th>Concepto</th>
                  <th>Categoría</th>
                  <th className="num">Monto</th>
                  <th style={{ textAlign: 'right' }}>Estado</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={`${o.expenseId}-${o.period}`}>
                    <td>
                      <span className={`badge ${EXPENSE_KIND_BADGE[o.kind] || 'badge-gray'}`}>
                        {EXPENSE_KIND_LABEL[o.kind] || o.kind}
                      </span>
                    </td>
                    <td>
                      <div className="font-medium">{o.concept}</div>
                      {o.provider && <div className="text-xs text-gray">{o.provider}</div>}
                    </td>
                    <td className="text-sm">{EXPENSE_CATEGORY_LABEL[o.category] || o.category}</td>
                    <td className="num font-medium">{fmt(o.amount)}</td>
                    <td style={{ textAlign: 'right' }}>
                      {o.paid
                        ? <span className="badge badge-green">✓ Pagado</span>
                        : <span className="badge badge-yellow">Pendiente</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td></td>
                  <td>Total gastos fijos y variables</td>
                  <td className="text-xs text-gray">
                    Fijos {fmt(t.fixedTotal)} · Variables {fmt(t.variableTotal)}
                  </td>
                  <td className="num" style={{ color: 'var(--brand-indigo, var(--blue))' }}>{fmt(t.total)}</td>
                  <td className="text-xs" style={{ textAlign: 'right', color: 'var(--text-soft)' }}>
                    {fmt(t.paidTotal)} pagado
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Móvil: cards */}
          <div className="only-mobile">
            {rows.map((o) => (
              <div key={`${o.expenseId}-${o.period}`} className="card mb-2">
                <div className="flex items-center justify-between" style={{ gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="font-medium">{o.concept}</div>
                    <div className="text-xs text-gray">
                      {EXPENSE_KIND_LABEL[o.kind] || o.kind} · {EXPENSE_CATEGORY_LABEL[o.category] || o.category}
                      {o.provider ? ` · ${o.provider}` : ''}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div className="cost-total">{fmt(o.amount)}</div>
                    {o.paid
                      ? <span className="badge badge-green">✓ Pagado</span>
                      : <span className="badge badge-yellow">Pendiente</span>}
                  </div>
                </div>
              </div>
            ))}
            <div className="card mb-2" style={{ background: 'var(--gray-50)' }}>
              <div className="flex items-center justify-between">
                <span className="font-medium">Total gastos</span>
                <span className="cost-total">{fmt(t.total)}</span>
              </div>
              <div className="text-xs text-gray mt-1">
                Fijos {fmt(t.fixedTotal)} · Variables {fmt(t.variableTotal)} · {fmt(t.paidTotal)} pagado
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// La fila que suma todo: nómina de clases (profesores + asistentes) + gastos
// fijos y variables = desembolso total de la quincena. El retenido se muestra
// aparte porque NO entra al total (aún no es un gasto en firme).
function PeriodTotals({ summaryData, retainedTotal }) {
  const operatingTotals = summaryData?.operating?.totals || { count: 0, total: 0 };
  const payroll = summaryData?.grandTotal || 0;
  const classes = (summaryData?.classesProfessors || 0) + (summaryData?.classesAssistants || 0);
  const total = summaryData?.periodTotal ?? (payroll + operatingTotals.total);

  const line = (label, detail, amount, strong = false) => (
    <div className="flex items-center justify-between" style={{ gap: 12, padding: '6px 0' }}>
      <span style={{ minWidth: 0 }}>
        <span className={strong ? 'font-medium' : ''}>{label}</span>
        {detail && <span className="text-xs text-gray"> · {detail}</span>}
      </span>
      <span className={strong ? 'cost-total' : 'font-medium'} style={{ whiteSpace: 'nowrap' }}>{fmt(amount)}</span>
    </div>
  );

  return (
    <div className="card mb-4" style={{ borderLeft: '4px solid var(--brand-indigo, var(--blue))' }}>
      <div className="font-medium mb-1" style={{ fontSize: '1rem' }}>Total de la quincena</div>
      {line('Profesores', `${summaryData?.classesProfessors || 0} clases`, summaryData?.totalProfessors || 0)}
      {line('Asistentes', `${summaryData?.classesAssistants || 0} clases`, summaryData?.totalAssistants || 0)}
      {line('Nómina de clases', `${classes} clases en total`, payroll)}
      {line('Gastos fijos y variables', `${operatingTotals.count} gasto${operatingTotals.count !== 1 ? 's' : ''}`, operatingTotals.total)}
      <div style={{ borderTop: '2px solid var(--gray-200)', marginTop: 6, paddingTop: 2 }}>
        {line('TOTAL A DESEMBOLSAR', null, total, true)}
      </div>
      {retainedTotal > 0 && (
        <div className="text-xs mt-1" style={{ color: 'var(--red)' }}>
          No incluye {fmt(retainedTotal)} retenido (suspendido / pendiente de validación).
        </div>
      )}
    </div>
  );
}

export default function PayrollPage() {
  const navigate = useNavigate();
  const [period, setPeriod] = useState(getCurrentPeriod());
  const [summaryData, setSummaryData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [detailMap, setDetailMap] = useState({});
  const [exporting, setExporting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [closure, setClosure] = useState(null);
  const [semester, setSemester] = useState(null);
  const [view, setView] = useState('list'); // 'list' | 'calendar'
  const [classDetailId, setClassDetailId] = useState(null); // modal de detalle de clase (vista Lista)
  const [payingAll, setPayingAll] = useState(false); // "Pagar todo" de la quincena completa

  const locked = !!closure?.locked;

  // Semestre activo → numeración correlativa de quincenas en las etiquetas.
  useEffect(() => {
    api.get('/semesters/active').then(setSemester).catch(() => setSemester(null));
  }, []);

  async function load() {
    setLoading(true);
    try {
      const [data, closureData] = await Promise.all([
        api.get('/payroll/summary', { period }),
        api.get('/payroll/closure', { period }).catch(() => null),
      ]);
      setSummaryData(data);
      setClosure(closureData);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  async function loadDetail(payeeId) {
    if (expanded === payeeId) { setExpanded(null); return; }
    setExpanded(payeeId);
    if (!detailMap[payeeId]) {
      const data = await api.get('/payroll', { period, payeeId });
      const entry = Array.isArray(data) ? data.find((d) => d.payeeId === payeeId) : null;
      setDetailMap((prev) => ({ ...prev, [payeeId]: entry }));
    }
  }

  async function handleExport() {
    setExporting(true);
    try {
      const token = localStorage.getItem('stmc_token');
      const base = import.meta.env.VITE_API_URL || '/api';
      const res = await fetch(`${base}/payroll/export?period=${encodeURIComponent(period)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Error al exportar');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `liquidacion-${period}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setExporting(false);
    }
  }

  async function refreshDetail(payeeId) {
    const data = await api.get('/payroll', { period, payeeId });
    const entry = Array.isArray(data) ? data.find((d) => d.payeeId === payeeId) : null;
    setDetailMap((prev) => ({ ...prev, [payeeId]: entry }));
  }

  async function handleMarkPaid(record, payeeId) {
    try {
      await api.patch(`/payroll/records/${record.id}/paid`, { paid: !record.paidAt });
      await refreshDetail(payeeId);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleApprove(record, payeeId, approved) {
    try {
      await api.patch(`/payroll/records/${record.id}/approved`, { approved });
      await refreshDetail(payeeId);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleHold(record, payeeId, held) {
    try {
      await api.patch(`/payroll/records/${record.id}/held`, { held });
      await refreshDetail(payeeId);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  // "Validar todo" de un beneficiario: aprueba todas sus clases habilitadas y
  // pendientes de aprobar. Necesita el detalle cargado; si no, lo trae.
  async function handleValidateAll(payeeId) {
    let detail = detailMap[payeeId];
    if (!detail) { await refreshDetail(payeeId); detail = (await api.get('/payroll', { period, payeeId })).find?.((d) => d.payeeId === payeeId); }
    const ids = (detail?.records || [])
      .filter((r) => r.payStatus === 'PAYABLE' && !r.approvedAt && !r.paidAt && !r.heldAt)
      .map((r) => r.id);
    if (ids.length === 0) { toast.info('No hay pagos pendientes por aprobar de este beneficiario.'); return; }
    try {
      const r = await api.post('/payroll/records/bulk', { ids, action: 'approve' });
      await refreshDetail(payeeId);
      await load();
      toast.success(`${r.updated} pago(s) aprobado(s).`);
    } catch (err) {
      toast.error(err.message);
    }
  }

  // "Pagar todo" de un beneficiario: marca como pagadas todas sus clases ya
  // aprobadas y aún no pagadas. Necesita el detalle cargado; si no, lo trae.
  async function handlePayAllPayee(payeeId) {
    let detail = detailMap[payeeId];
    if (!detail) { await refreshDetail(payeeId); detail = (await api.get('/payroll', { period, payeeId })).find?.((d) => d.payeeId === payeeId); }
    const ids = (detail?.records || [])
      .filter((r) => r.payStatus === 'PAYABLE' && r.approvedAt && !r.paidAt)
      .map((r) => r.id);
    if (ids.length === 0) { toast.info('No hay pagos aprobados pendientes de pago de este beneficiario.'); return; }
    try {
      const r = await api.post('/payroll/records/bulk', { ids, action: 'pay' });
      await refreshDetail(payeeId);
      await load();
      toast.success(`${r.updated} pago(s) marcado(s) como realizado(s).`);
    } catch (err) {
      toast.error(err.message);
    }
  }

  // "Pagar todo" de la quincena: marca como pagadas TODAS las clases ya
  // aprobadas (de cualquier profesor/asistente) que aún no se han pagado.
  async function handlePayAllPeriod() {
    const pending = summaryData?.progress?.approved || 0;
    if (pending === 0) return;
    if (!confirm(`¿Marcar como pagados los ${pending} registro(s) ya aprobados de esta quincena?`)) return;
    setPayingAll(true);
    try {
      const all = await api.get('/payroll', { period });
      const ids = (Array.isArray(all) ? all : [])
        .flatMap((d) => (d.records || []).filter((r) => r.payStatus === 'PAYABLE' && r.approvedAt && !r.paidAt).map((r) => r.id));
      if (ids.length === 0) { toast.info('No hay pagos aprobados pendientes de pago.'); return; }
      const r = await api.post('/payroll/records/bulk', { ids, action: 'pay' });
      setDetailMap({});
      setExpanded(null);
      await load();
      toast.success(`${r.updated} pago(s) marcado(s) como realizado(s).`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPayingAll(false);
    }
  }

  async function handleClose() {
    const toPay = summaryData?.progress?.approved || 0;
    const payLine = toPay > 0
      ? `\n\nSe marcarán como PAGADOS los ${toPay} pago(s) aprobados (el cierre certifica que ya se desembolsaron).`
      : '';
    if (!confirm(`¿Cerrar la quincena ${period}?${payLine}\n\nSe congela la liquidación: no se podrán editar reportes ni pagos, los pagos suspendidos pasan a la siguiente quincena, y queda registrado. Podrás reabrirla si hace falta.`)) return;
    setApproving(true);
    try {
      const r = await api.post('/payroll/close', { period });
      await load();
      setDetailMap({});
      const parts = [];
      if (r?.markedPaid > 0) parts.push(`${r.markedPaid} pago(s) quedaron marcados como realizados`);
      if (r?.carried > 0) parts.push(`${r.carried} clase(s) suspendida(s) se arrastraron a ${r.nextPeriod}`);
      toast.success(parts.length > 0 ? `Quincena cerrada. ${parts.join(' · ')}.` : 'Quincena cerrada.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setApproving(false);
    }
  }

  async function handleReopen() {
    if (!confirm('¿Reabrir esta quincena? Podrás volver a editar reportes y pagos.')) return;
    setApproving(true);
    try {
      await api.post('/payroll/reopen', { period });
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setApproving(false);
    }
  }

  useEffect(() => {
    load();
    setExpanded(null);
    setDetailMap({});
  }, [period]);

  const professors = summaryData?.items?.filter((s) => s.payeeType === 'PROFESSOR') || [];
  const assistants = summaryData?.items?.filter((s) => s.payeeType === 'ASSISTANT') || [];

  async function handleUnlock(sessionId, payeeId) {
    if (!confirm('¿Desbloquear el pago de esta clase reportada tarde?')) return;
    try {
      await api.post(`/sessions/${sessionId}/unlock-payment`, {});
      // Refresh both the detail and the summary totals
      const data = await api.get('/payroll', { period, payeeId });
      const entry = Array.isArray(data) ? data.find((d) => d.payeeId === payeeId) : null;
      setDetailMap((prev) => ({ ...prev, [payeeId]: entry }));
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  // Motivo por el que un pago de asistente sigue PENDING_MATCH (retenido): qué
  // reporte falta de la triple coincidencia. El servidor calcula `assistantMissing`
  // (misma fuente que la cola de validación); aquí solo traducimos a texto.
  function pendingReason(r) {
    if (r.payeeType !== 'ASSISTANT' || r.payStatus !== 'PENDING_MATCH') return null;
    const missing = r.assistantMissing || [];
    if (missing.length === 0) {
      // Coincide todo por estado actual pero el costo aún está retenido:
      // suele faltar la validación del coordinador (o recalcular). Guiamos allí.
      return ['Falta la validación del coordinador (revísala en Validación).'];
    }
    return missing.map((m) => MISSING_LABEL[m] || m);
  }

  function DetailRows({ detail, payeeId }) {
    return (
      <>
        {detail.records?.map((r) => {
          const st = recordState(r);
          const reason = pendingReason(r);
          return (
            <div key={r.id} style={{ padding: '6px 0 8px', borderLeft: `3px solid ${st.color}`, paddingLeft: 8, marginBottom: 4 }}>
              <div className="cost-row text-sm">
                <span>
                  {/* Toca la clase para ver su detalle (mismo modal del calendario) */}
                  <button className="link-name" style={{ font: 'inherit' }} title="Ver detalle de la clase"
                    onClick={() => setClassDetailId(r.sessionId)}>
                    {fmtDate(r.session.date, { day: 'numeric', month: 'short' })}
                    {' · '}{r.session.group?.code || r.session.title} ›
                  </button>
                  {r.presentCount > 0 && <span className="text-gray"> · {r.presentCount} est.</span>}
                  <span className="badge" style={{ marginLeft: 6, background: st.bg, color: st.color }}>{st.label}</span>
                  {r.carriedFromPeriod && <span className="badge badge-gray" style={{ marginLeft: 6 }}>arrastrada de {r.carriedFromPeriod}</span>}
                </span>
                <span>{fmt(r.total)}</span>
              </div>
              {reason && reason.map((line, i) => (
                <div key={i} className="text-xs" style={{ color: 'var(--text-soft)', paddingLeft: 2, marginTop: 2 }}>
                  ⓘ {line}
                </div>
              ))}
              {!locked && (
                <div className="flex gap-1 mt-1" style={{ flexWrap: 'wrap' }}>
                  {/* Conflicto (no PAYABLE): solo desbloquear si es reporte tardío */}
                  {st.key === 'CONFLICT' && r.payStatus === 'SUSPENDED_LATE' && (
                    <button className="btn btn-ghost" style={rowBtn}
                      onClick={() => handleUnlock(r.sessionId, payeeId)}>🔓 Desbloquear pago</button>
                  )}
                  {/* Por validar → Aprobar o Retener */}
                  {st.key === 'PENDING' && (
                    <>
                      <button className="btn btn-success" style={rowBtn} onClick={() => handleApprove(r, payeeId, true)}>✓ Validar</button>
                      <button className="btn btn-ghost" style={{ ...rowBtn, color: 'var(--red)' }} onClick={() => handleHold(r, payeeId, true)}>Retener</button>
                    </>
                  )}
                  {/* Retenido → reactivar (aprobar) */}
                  {st.key === 'HELD' && (
                    <button className="btn btn-success" style={rowBtn} onClick={() => handleApprove(r, payeeId, true)}>✓ Validar</button>
                  )}
                  {/* Aprobado → Marcar pago o quitar aprobación */}
                  {st.key === 'APPROVED' && (
                    <>
                      <button className="btn btn-ghost" style={{ ...rowBtn, color: 'var(--green)' }} onClick={() => handleMarkPaid(r, payeeId)}>💵 Marcar pago realizado</button>
                      <button className="btn btn-ghost" style={{ ...rowBtn, color: 'var(--red)' }} onClick={() => handleApprove(r, payeeId, false)}>Quitar aprobación</button>
                    </>
                  )}
                  {/* Pagado → deshacer */}
                  {st.key === 'PAID' && (
                    <button className="btn btn-ghost" style={{ ...rowBtn, color: 'var(--red)' }} onClick={() => handleMarkPaid(r, payeeId)}>Deshacer pago</button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </>
    );
  }

  // Card (móvil / columna angosta) — con avatar del beneficiario.
  function PayeeCard({ s }) {
    const detail = detailMap[s.payeeId];
    const retained = (s.suspendedTotal || 0) + (s.pendingTotal || 0);
    const isOpen = expanded === s.payeeId;
    return (
      <div className="card mb-2">
        <div className="flex items-center gap-3" onClick={() => loadDetail(s.payeeId)}
          style={{ cursor: 'pointer' }}>
          <span className="avatar" style={{ background: colorFor(s.name) }}>{initials(s.name)}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="font-medium">{s.name}</div>
            <div className="text-xs text-gray">{s.classCount} clases</div>
            {retained > 0 && (
              <div className="text-xs" style={{ color: 'var(--red)' }}>Retenido: {fmt(retained)}</div>
            )}
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div className="cost-total">{fmt(s.payableTotal ?? s.total)}</div>
            <div className="text-xs text-gray">{isOpen ? '▲ ocultar' : '▼ detalle'}</div>
          </div>
        </div>
        {!locked && ((s.pendingApprovalCount || 0) > 0 || (s.approvedUnpaidCount || 0) > 0) && (
          <div className="flex items-center gap-2 mt-2" style={{ flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
            {(s.pendingApprovalCount || 0) > 0 && (
              <>
                <span className="badge badge-yellow">{s.pendingApprovalCount} por validar</span>
                <button className="btn btn-outline" style={{ minHeight: 30, fontSize: '0.8125rem', padding: '0 10px' }}
                  onClick={() => handleValidateAll(s.payeeId)}>Validar todo</button>
              </>
            )}
            {(s.approvedUnpaidCount || 0) > 0 && (
              <>
                <span className="badge badge-green">{s.approvedUnpaidCount} por pagar</span>
                <button className="btn btn-success" style={{ minHeight: 30, fontSize: '0.8125rem', padding: '0 10px' }}
                  onClick={() => handlePayAllPayee(s.payeeId)}>💵 Pagar todo</button>
              </>
            )}
          </div>
        )}
        {isOpen && detail && (
          <div style={{ marginTop: 12, borderTop: '1px solid var(--gray-200)', paddingTop: 12 }}>
            <DetailRows detail={detail} payeeId={s.payeeId} />
          </div>
        )}
      </div>
    );
  }

  // Tabla (escritorio / pantalla ancha) — con avatar en la columna de nombre.
  function PayeeTable({ items, label }) {
    if (items.length === 0) return null;
    const totalPayable = items.reduce((sum, s) => sum + (s.payableTotal ?? s.total), 0);
    const totalRetained = items.reduce((sum, s) => sum + (s.suspendedTotal || 0) + (s.pendingTotal || 0), 0);
    const totalClasses = items.reduce((sum, s) => sum + (s.classCount || 0), 0);
    return (
      <div className="table-wrap mb-4">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: 24 }}></th>
              <th>{label}</th>
              <th className="num">Clases</th>
              <th className="num">Habilitado</th>
              <th className="num">Retenido</th>
              <th style={{ textAlign: 'right' }}>Estado</th>
            </tr>
          </thead>
          <tbody>
            {items.map((s) => {
              const detail = detailMap[s.payeeId];
              const retained = (s.suspendedTotal || 0) + (s.pendingTotal || 0);
              const isOpen = expanded === s.payeeId;
              const pend = s.pendingApprovalCount || 0;
              const payReady = s.approvedUnpaidCount || 0;
              return (
                <Fragment key={s.payeeId}>
                  <tr className="clickable" onClick={() => loadDetail(s.payeeId)}>
                    <td>{isOpen ? '▲' : '▼'}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <span className="avatar" style={{ width: 30, height: 30, fontSize: '0.8125rem', background: colorFor(s.name) }}>{initials(s.name)}</span>
                        <span className="font-medium">{s.name}</span>
                      </div>
                    </td>
                    <td className="num">{s.classCount}</td>
                    <td className="num font-medium" style={{ color: 'var(--brand-indigo, var(--blue))' }}>{fmt(s.payableTotal ?? s.total)}</td>
                    <td className="num" style={{ color: retained > 0 ? 'var(--red)' : 'var(--gray-400)' }}>
                      {retained > 0 ? fmt(retained) : '—'}
                    </td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      {pend > 0 || payReady > 0 ? (
                        <div className="flex items-center gap-2" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          {pend > 0 && (
                            <>
                              <span className="badge badge-yellow">{pend} por validar</span>
                              {!locked && <button className="btn btn-outline" style={{ minHeight: 28, fontSize: '0.8125rem', padding: '0 8px' }}
                                onClick={() => handleValidateAll(s.payeeId)}>Validar todo</button>}
                            </>
                          )}
                          {payReady > 0 && (
                            <>
                              <span className="badge badge-green">{payReady} por pagar</span>
                              {!locked && <button className="btn btn-success" style={{ minHeight: 28, fontSize: '0.8125rem', padding: '0 8px' }}
                                onClick={() => handlePayAllPayee(s.payeeId)}>💵 Pagar todo</button>}
                            </>
                          )}
                        </div>
                      ) : (
                        <span className="badge badge-green">✓ Todo validado</span>
                      )}
                    </td>
                  </tr>
                  {isOpen && detail && (
                    <tr>
                      <td></td>
                      <td colSpan={5} style={{ background: 'var(--gray-50)' }}>
                        <DetailRows detail={detail} payeeId={s.payeeId} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td></td>
              <td>Total {label.toLowerCase()}</td>
              <td className="num">{totalClasses}</td>
              <td className="num" style={{ color: 'var(--brand-indigo, var(--blue))' }}>{fmt(totalPayable)}</td>
              <td className="num" style={{ color: totalRetained > 0 ? 'var(--red)' : 'inherit' }}>
                {totalRetained > 0 ? fmt(totalRetained) : '—'}
              </td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }

  const hasItems = summaryData && summaryData.items?.length > 0;
  const retainedTotal = summaryData
    ? (summaryData.suspendedGrandTotal || 0) + (summaryData.pendingGrandTotal || 0) : 0;
  const operatingTotals = summaryData?.operating?.totals
    || { count: 0, fixedTotal: 0, variableTotal: 0, total: 0, paidTotal: 0, unpaidTotal: 0 };
  const headerPeriodLabel = periodLabel(period, semester);

  return (
    <div className="page page-wide">
      <div className="page-content" style={{ paddingTop: 8 }}>
        {/* Encabezado */}
        <div className="flex items-center justify-between mb-4" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
            <button className="nav-back" onClick={() => navigate('/admin')}>←</button>
            <div>
              <h1 style={{ fontSize: '1.9rem' }}>Liquidación</h1>
              <p className="text-gray text-sm">Pago quincenal a profesores y asistentes · {headerPeriodLabel}</p>
            </div>
          </div>
          <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
            {/* Alternar vista Lista / Calendario */}
            <div className="flex" style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
              <button className={`btn ${view === 'list' ? 'btn-primary' : 'btn-ghost'}`}
                style={{ minHeight: 40, borderRadius: 0, fontSize: '0.85rem' }} onClick={() => setView('list')}>📋 Lista</button>
              <button className={`btn ${view === 'calendar' ? 'btn-primary' : 'btn-ghost'}`}
                style={{ minHeight: 40, borderRadius: 0, fontSize: '0.85rem' }} onClick={() => setView('calendar')}>📅 Calendario</button>
            </div>
            <select className="form-input form-select" style={{ minHeight: 40, width: 'auto', fontSize: '0.85rem' }}
              value={period} onChange={(e) => setPeriod(e.target.value)}>
              {buildPeriodOptions(semester, period).map((p) => (
                <option key={p} value={p}>{periodLabel(p, semester)}</option>
              ))}
            </select>
            <button className="btn btn-outline" style={{ minHeight: 40 }}
              onClick={handleExport} disabled={exporting}>
              {exporting ? 'Exportando…' : '⬇ Excel'}
            </button>
            {/* Pagar de una vez todo lo ya aprobado de la quincena (profesores y asistentes) */}
            {view === 'list' && !locked && (summaryData?.progress?.approved || 0) > 0 && (
              <button className="btn btn-success" style={{ minHeight: 40 }}
                onClick={handlePayAllPeriod} disabled={payingAll}>
                {payingAll ? 'Pagando…' : `💵 Pagar todo (${summaryData.progress.approved})`}
              </button>
            )}
          </div>
        </div>

        {view === 'calendar' && (
          <PayrollCalendar range={periodRange(period)} semester={semester} />
        )}

        {view === 'list' && (loading ? <div className="spinner" /> : (
          <>
            {/* Progreso de validación */}
            {summaryData?.progress && summaryData.progress.total > 0 && (() => {
              const p = summaryData.progress;
              const pct = Math.round((p.validated / p.total) * 100);
              return (
                <div className="card mb-3">
                  <div className="flex items-center justify-between mb-1" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <strong>Progreso de validación</strong>
                    <span className="text-sm text-gray">
                      <strong style={{ color: 'var(--green)' }}>{p.validated}</strong> de {p.total} pagos validados · {p.pending} pendientes
                      {p.conflict > 0 && <> · <span style={{ color: 'var(--red)' }}>{p.conflict} en conflicto</span></>}
                    </span>
                  </div>
                  <div className="load-bar" style={{ height: 10 }}>
                    <span style={{ width: `${pct}%`, background: 'var(--green)' }} />
                  </div>
                </div>
              );
            })()}

            {/* KPIs */}
            {summaryData && (
              <div className="home-kpis">
                <StatCard icon="✓" tint={{ bg: 'rgba(31,169,113,0.14)', fg: '#1FA971' }}
                  label="Gran total habilitado" value={fmt(summaryData.grandTotal)}
                  sub="listo para pagar" subColor="var(--success)" />
                <StatCard icon="🎓" tint={{ bg: 'rgba(61,78,138,0.12)', fg: '#3D4E8A' }}
                  label="Profesores" value={fmt(summaryData.totalProfessors)}
                  sub={`${professors.length} beneficiario${professors.length !== 1 ? 's' : ''}`} />
                <StatCard icon="🤝" tint={{ bg: 'rgba(79,159,178,0.14)', fg: '#4F9FB2' }}
                  label="Asistentes" value={fmt(summaryData.totalAssistants)}
                  sub={`${assistants.length} beneficiario${assistants.length !== 1 ? 's' : ''}`} />
                <StatCard icon="🧾" tint={{ bg: 'rgba(232,162,59,0.16)', fg: '#B4780A' }}
                  label="Gastos fijos y variables" value={fmt(operatingTotals.total)}
                  sub={operatingTotals.count > 0
                    ? `${operatingTotals.count} gasto${operatingTotals.count !== 1 ? 's' : ''} · ${fmt(operatingTotals.unpaidTotal)} sin pagar`
                    : 'sin gastos en la quincena'} />
                <StatCard icon="⏸" tint={{ bg: 'rgba(232,82,106,0.12)', fg: '#E8526A' }}
                  label="Retenido" value={fmt(retainedTotal)}
                  sub={retainedTotal > 0 ? 'suspendido / pendiente' : 'sin retenciones'}
                  subColor={retainedTotal > 0 ? 'var(--red)' : 'var(--text-soft)'} />
              </div>
            )}

            {/* Cierre de quincena */}
            {hasItems && (
              locked ? (
                <div className="card mb-4" style={{ borderLeft: '4px solid var(--gray-400)', background: 'var(--gray-50)' }}>
                  <div className="flex items-center justify-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <div className="flex items-center gap-3">
                      <span className="kpi-ico" style={{ background: 'rgba(120,120,120,0.14)', color: '#666', marginBottom: 0 }}>🔒</span>
                      <div>
                        <div className="font-medium">Quincena cerrada</div>
                        <div className="text-xs text-gray mt-1">
                          Por {closure.closedByName || '—'} · {fmtDateTime(closure.closedAt)}
                        </div>
                        <div className="text-xs text-gray">
                          Edición de reportes y pagos bloqueada para este período.
                        </div>
                      </div>
                    </div>
                    <button className="btn btn-ghost" style={{ minHeight: 34, fontSize: '0.8rem', color: 'var(--red)' }}
                      onClick={handleReopen} disabled={approving}>
                      Reabrir
                    </button>
                  </div>
                </div>
              ) : (
                <div className="card mb-4" style={{ borderLeft: '4px solid var(--green)' }}>
                  <div className="flex items-center justify-between" style={{ gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ flex: 1, minWidth: 180 }}>
                      <div className="font-medium">Cerrar quincena</div>
                      <div className="text-xs text-gray mt-1">
                        {(summaryData?.progress?.pending || 0) > 0
                          ? `Faltan ${summaryData.progress.pending} pago(s) por validar o retener antes de cerrar.`
                          : (summaryData?.progress?.approved || 0) > 0
                            ? `Marca como pagados los ${summaryData.progress.approved} pago(s) aprobados, arrastra los suspendidos a la siguiente quincena y bloquea la edición. Reversible.`
                            : 'Congela la liquidación, arrastra los suspendidos a la siguiente quincena y bloquea la edición. Reversible.'}
                      </div>
                    </div>
                    <button className="btn btn-success" style={{ minHeight: 40 }}
                      onClick={handleClose} disabled={approving || (summaryData?.progress?.pending || 0) > 0}>
                      {approving ? 'Cerrando…' : '🔒 Cerrar quincena'}
                    </button>
                  </div>
                </div>
              )
            )}

            {!hasItems ? (
              <div className="alert alert-info">No hay registros de pago para este período.</div>
            ) : (
              <>
                {/* Nómina de clases — escritorio: tablas anchas */}
                <div className="only-desktop">
                  <PayeeTable items={professors} label="Profesores" />
                  <PayeeTable items={assistants} label="Asistentes" />
                </div>

                {/* Móvil: cards */}
                <div className="only-mobile">
                  {professors.length > 0 && (
                    <>
                      <h3 className="mb-2" style={{ color: 'var(--gray-600)', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        Profesores
                      </h3>
                      {professors.map((s) => <PayeeCard key={s.payeeId} s={s} />)}
                    </>
                  )}
                  {assistants.length > 0 && (
                    <>
                      <h3 className="mb-2 mt-3" style={{ color: 'var(--gray-600)', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        Asistentes
                      </h3>
                      {assistants.map((s) => <PayeeCard key={s.payeeId} s={s} />)}
                    </>
                  )}
                  {/* Totales de la nómina de clases (el pie de tabla es solo de escritorio) */}
                  <div className="card mb-2" style={{ background: 'var(--gray-50)' }}>
                    <div className="flex items-center justify-between">
                      <span className="font-medium">Total nómina de clases</span>
                      <span className="cost-total">{fmt(summaryData.grandTotal)}</span>
                    </div>
                    <div className="text-xs text-gray mt-1">
                      {summaryData.classesProfessors || 0} clases de profesores · {summaryData.classesAssistants || 0} de asistentes
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* Gastos fijos y variables causados en la quincena */}
            {summaryData && (
              <OperatingExpensesTable operating={summaryData.operating}
                onGoToAccounting={() => navigate('/admin/accounting')} />
            )}

            {/* La fila que suma todo */}
            {summaryData && (hasItems || operatingTotals.count > 0) && (
              <PeriodTotals summaryData={summaryData} retainedTotal={retainedTotal} />
            )}
          </>
        ))}

        {/* Detalle de clase (vista Lista) */}
        {classDetailId && <ClassDetailModal sessionId={classDetailId} onClose={() => setClassDetailId(null)} />}
      </div>
    </div>
  );
}
