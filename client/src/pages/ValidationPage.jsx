// Validación pública de datos: CERRADA (2026-12-04). Con solo el documento de un
// estudiante mostraba datos personales de menores y permitía cambiar el correo,
// así que la Escuela decidió apagarla. Los datos se actualizan con la Escuela.
export default function ValidationPage() {
  return (
    <div className="page">
      <div className="page-header">
        <div style={{ flex: 1 }}>
          <h1>🎾 Validación de datos</h1>
          <p className="text-xs text-gray">Escuela de Tenis Santa María</p>
        </div>
      </div>
      <div className="page-content">
        <div className="card">
          <div className="text-sm font-medium mb-1">La validación de datos en línea está cerrada</div>
          <div className="text-sm text-gray">
            Si necesitas actualizar el correo, el teléfono o los datos del acudiente,
            comunícate directamente con la Escuela.
          </div>
        </div>
      </div>
    </div>
  );
}
