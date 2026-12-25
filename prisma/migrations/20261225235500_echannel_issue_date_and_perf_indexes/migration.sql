-- AlterTable
ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "e_channel_issue_date" DATE;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "companies_is_deleted_created_date_idx" ON "companies"("is_deleted", "created_date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "documents_is_deleted_entity_type_expiry_date_idx" ON "documents"("is_deleted", "entity_type", "expiry_date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "employees_company_id_is_deleted_idx" ON "employees"("company_id", "is_deleted");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "notifications_status_is_read_days_remaining_created_date_idx" ON "notifications"("status", "is_read", "days_remaining", "created_date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "works_is_deleted_todo_date_completion_status_created_date_idx" ON "works"("is_deleted", "todo_date", "completion_status", "created_date");
