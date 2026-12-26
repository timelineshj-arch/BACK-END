-- AlterEnum
ALTER TYPE "DocumentEntityType" ADD VALUE IF NOT EXISTS 'COMPANY_OWNER';

-- AlterTable
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "company_owner_id" UUID;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "documents_company_owner_id_idx" ON "documents"("company_owner_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "documents_company_owner_id_category_idx" ON "documents"("company_owner_id", "category");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'documents_company_owner_id_fkey'
  ) THEN
    ALTER TABLE "documents"
      ADD CONSTRAINT "documents_company_owner_id_fkey"
      FOREIGN KEY ("company_owner_id")
      REFERENCES "company_owners"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
