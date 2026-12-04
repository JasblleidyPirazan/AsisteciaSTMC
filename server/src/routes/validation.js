// Validación de datos + aceptación de políticas (flujo público).
// El acudiente/estudiante entra con el DOCUMENTO del estudiante, ve sus datos
// (y los de sus hermanos: mismo acudiente o teléfono), corrige el contacto y
// acepta las políticas. La Escuela lleva el control de quién completó el proceso.
const express = require('express');
const prisma = require('../lib/prisma');
const { authMiddleware, requireRole } = require('../middleware/auth');

const router = express.Router();

// La validación pública por documento está CERRADA (decisión de la Escuela,
// 2026-12-04): con solo el documento de un estudiante mostraba correo, teléfono,
// acudiente y fecha de nacimiento de menores y permitía cambiar el correo.
// Las rutas responden 410 para que la página pública muestre el aviso de cierre.
// El control interno (/status) sigue disponible con login.
const CLOSED = {
  success: false,
  closed: true,
  error: 'La validación de datos en línea está cerrada. Si necesitas actualizar tus datos, comunícate con la Escuela.',
};
router.post(['/lookup', '/submit'], (req, res) => res.status(410).json(CLOSED));

// Control para la Escuela: quién completó la validación (autenticado).
router.get('/status', authMiddleware, requireRole('ADMIN', 'SUPERADMIN', 'PHYSICAL_TRAINER', 'RECEPTION'), async (req, res, next) => {
  try {
    const students = await prisma.student.findMany({
      where: { active: true },
      select: {
        id: true, name: true, document: true, validatedAt: true, policiesAcceptedAt: true,
        enrollments: { include: { group: { select: { code: true } } } },
      },
      orderBy: [{ validatedAt: 'asc' }, { name: 'asc' }],
    });
    const list = students.map((s) => ({
      id: s.id,
      name: s.name,
      document: s.document || '',
      group: s.enrollments.find((e) => e.enrollmentType === 'PRIMARY')?.group?.code
        || s.enrollments[0]?.group?.code || '',
      validatedAt: s.validatedAt,
      policiesAcceptedAt: s.policiesAcceptedAt,
    }));
    const validated = list.filter((s) => s.validatedAt).length;
    res.json({
      success: true,
      data: { total: list.length, validated, pending: list.length - validated, students: list },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
