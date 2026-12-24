-- AlterEnum
ALTER TYPE "DocumentCategory" ADD VALUE 'E_CHANNEL';

-- CreateIndex
CREATE INDEX "documents_company_id_category_idx" ON "documents"("company_id", "category");

-- CreateIndex
CREATE INDEX "documents_employee_id_category_idx" ON "documents"("employee_id", "category");
