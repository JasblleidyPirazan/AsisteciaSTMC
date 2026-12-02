import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  buildGraduationEmail, isGraduationRecipient, renewalWhatsappUrl, RENEWAL_TEXT, GRADUATION_QUESTIONS,
} = require('../../src/services/progressEmail.js');

// Correo de fin de semestre a los graduados sin fecha de fin (nota 74).

const graduado = (over = {}) => ({
  status: 'GRADUADO',
  graduadoEl: '2026-11-20',
  finSemestre: null,
  classesStartDate: '2026-08-01',
  paquete: { total: 3 },
  consumidas: { total: 3 },
  pendientes: { total: 0 },
  reposicion: { lluvia: 0, otras: 0, justificadas: 0, repuestas: 0, pendientes: 0, agendadas: 0, porAgendar: 0, items: [] },
  calendario: { items: [] },
  asistencia: { presentes: 2, faltas: 1, justificadas: 0, tasa: 67 },
  groups: [{ code: 'LMV1', professor: 'Profe Uno' }],
  ...over,
});
const records = [
  { date: '2026-11-16', kind: 'REGULAR', attendanceType: 'REGULAR', status: 'PRESENTE', groupCode: 'LMV1', units: 1 },
  { date: '2026-11-18', kind: 'REGULAR', attendanceType: 'REGULAR', status: 'AUSENTE', groupCode: 'LMV1', units: 1 },
  { date: '2026-11-20', kind: 'REGULAR', attendanceType: 'REGULAR', status: 'PRESENTE', groupCode: 'LMV1', units: 1 },
];
const student = { name: 'Bea Ramírez Soto', guardianName: 'Laura Soto' };
const wa = 'https://wa.me/573001234567?text=x';

describe('isGraduationRecipient', () => {
  it('solo graduados sin fecha de fin de semestre', () => {
    expect(isGraduationRecipient(graduado())).toBe(true);
    expect(isGraduationRecipient(graduado({ finSemestre: { fecha: '2026-11-25' } }))).toBe(false);
    for (const status of ['MATRICULADO', 'INSCRITO', 'PREINSCRITO', 'PRUEBA', 'SUSPENDIDO', 'INACTIVO']) {
      expect(isGraduationRecipient(graduado({ status }))).toBe(false);
    }
  });
});

describe('renewalWhatsappUrl', () => {
  it('celular colombiano de 10 dígitos lleva el 57 y el mensaje de renovación', () => {
    const url = renewalWhatsappUrl('300 123 4567', 'Bea');
    expect(url.startsWith('https://wa.me/573001234567?text=')).toBe(true);
    expect(decodeURIComponent(url.split('text=')[1])).toBe('Hola, quiero renovar la matrícula de Bea para el próximo semestre.');
  });
  it('respeta un número con indicativo y devuelve null si no hay número', () => {
    expect(renewalWhatsappUrl('+57 300 123 4567', 'Bea')).toContain('wa.me/573001234567');
    expect(renewalWhatsappUrl('', 'Bea')).toBeNull();
    expect(renewalWhatsappUrl(null, 'Bea')).toBeNull();
  });
});

describe('buildGraduationEmail', () => {
  const e = buildGraduationEmail({ student, ledger: graduado(), records, whatsappUrl: wa, semesterName: '2026-2', today: '2026-12-02' });

  it('asunto y aviso de que terminó el semestre', () => {
    expect(e.subject).toBe('🎓 Bea terminó el semestre 2026-2 en la Escuela de Tenis Santa María');
    expect(e.html).toContain('Hola, Laura Soto:');
    expect(e.text).toContain('Bea completó su paquete de 3 clases el viernes 20 de nov. Con esto termina el semestre 2026-2.');
  });

  it('agradece, invita a renovar con el valor de 2026 y trae el botón de WhatsApp', () => {
    expect(e.text).toContain('Muchas gracias por hacer parte de la Escuela de Tenis Santa María');
    expect(RENEWAL_TEXT).toContain('valor de 2026');
    expect(e.html).toContain(RENEWAL_TEXT);
    expect(e.html).toContain(`href="${wa}"`);
    expect(e.html).toContain('Renovar por WhatsApp');
    expect(e.text).toContain(wa);
  });

  it('incluye el reporte detallado: avance, asistencia y detalle clase a clase', () => {
    expect(e.html).toContain('📈 Avance');
    expect(e.html).toContain('🎾 Asistencia');
    expect(e.html).toContain('67 %');
    expect(e.html).toContain('📋 Detalle de clases');
    expect(e.text).toContain('AVANCE: 3 de 3 clases (100 %).');
    expect(e.text.match(/^- /gm)).toHaveLength(3);
  });

  it('invita a responder el correo si hay inquietudes sobre el detalle', () => {
    expect(GRADUATION_QUESTIONS).toContain('responder este correo');
    expect(e.html).toContain(GRADUATION_QUESTIONS);
    expect(e.text).toContain(GRADUATION_QUESTIONS);
  });

  it('sin WhatsApp configurado no muestra el botón y pide comunicarse con el Club', () => {
    const sin = buildGraduationEmail({ student, ledger: graduado(), records, whatsappUrl: null, today: '2026-12-02' });
    expect(sin.html).not.toContain('wa.me');
    expect(sin.html).toContain('Comunícate con el Club');
    expect(sin.subject).toBe('🎓 Bea terminó su semestre en la Escuela de Tenis Santa María');
  });

  it('no muestra secciones de reposiciones ni clases pendientes', () => {
    expect(e.html).not.toContain('🔁 Reposiciones');
    expect(e.html).not.toContain('Clases pendientes');
  });
});
