-- Cierre anticipado del semestre de un estudiante (nota 76): clases que se dan
-- por vistas al cerrar. 0 = fin de semestre normal de un graduado.
--
-- Migración defensiva/idempotente (ver ensure-baseline.js): segura de repetir.
ALTER TABLE "student_semester_ends" ADD COLUMN IF NOT EXISTS "assumed_classes" DECIMAL(5,1) NOT NULL DEFAULT 0;
