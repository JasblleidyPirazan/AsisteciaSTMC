-- Fin de semestre del estudiante (nota 73): registro histórico de que un
-- estudiante que completó su paquete se retira, con la foto de sus matrículas.
--
-- Migración defensiva/idempotente (ver ensure-baseline.js): segura de repetir.

-- CreateTable
CREATE TABLE IF NOT EXISTS "student_semester_ends" (
    "id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "semester_id" TEXT NOT NULL,
    "end_date" DATE NOT NULL,
    "groups" JSONB NOT NULL,
    "summary" JSONB,
    "note" TEXT,
    "confirmed_by_id" TEXT,
    "confirmed_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_semester_ends_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "student_semester_ends_student_id_semester_id_key" ON "student_semester_ends"("student_id", "semester_id");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'student_semester_ends_student_id_fkey') THEN
    ALTER TABLE "student_semester_ends" ADD CONSTRAINT "student_semester_ends_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'student_semester_ends_semester_id_fkey') THEN
    ALTER TABLE "student_semester_ends" ADD CONSTRAINT "student_semester_ends_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
