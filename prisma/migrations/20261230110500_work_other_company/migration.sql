ALTER TABLE "works"
ALTER COLUMN "company_id" DROP NOT NULL,
ADD COLUMN IF NOT EXISTS "custom_company_name" TEXT;
