-- Reposiciones en otros programas del Club (nota 77): una reposición que el
-- estudiante tomó en otra oferta del Club. Sin profesor ni pago.
--
-- Migración defensiva/idempotente (ver ensure-baseline.js): segura de repetir.
ALTER TABLE "class_sessions" ADD COLUMN IF NOT EXISTS "external_program" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "class_sessions" ADD COLUMN IF NOT EXISTS "start_time" TEXT;
