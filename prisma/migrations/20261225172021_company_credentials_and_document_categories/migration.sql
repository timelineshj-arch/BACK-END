-- Add new DocumentCategory values safely
ALTER TYPE "DocumentCategory" ADD VALUE IF NOT EXISTS 'EMIRATES_ID_COPY';
ALTER TYPE "DocumentCategory" ADD VALUE IF NOT EXISTS 'PASSPORT_COPY';
ALTER TYPE "DocumentCategory" ADD VALUE IF NOT EXISTS 'CONTRACT';

-- Preserve existing company_additional_fields rows by migrating field_name -> title and field_value -> username
ALTER TABLE "company_additional_fields"
  ADD COLUMN IF NOT EXISTS "title" TEXT,
  ADD COLUMN IF NOT EXISTS "username" TEXT,
  ADD COLUMN IF NOT EXISTS "password_encrypted" TEXT;

UPDATE "company_additional_fields"
  SET "title" = COALESCE("title", "field_name", ''),
      "username" = COALESCE("username", "field_value", '')
  WHERE "title" IS NULL OR "username" IS NULL;

ALTER TABLE "company_additional_fields"
  ALTER COLUMN "title" SET NOT NULL,
  ALTER COLUMN "username" SET NOT NULL,
  DROP COLUMN IF EXISTS "field_name",
  DROP COLUMN IF EXISTS "field_value";
