ALTER TABLE "stories"
  ADD COLUMN "internal_name" TEXT,
  ADD COLUMN "is_published" BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE "stories"
SET "internal_name" = COALESCE(NULLIF(LEFT(BTRIM("title"), 160), ''), 'Story ' || TO_CHAR("created_at", 'DD/MM/YYYY HH24:MI'))
WHERE "internal_name" IS NULL;
