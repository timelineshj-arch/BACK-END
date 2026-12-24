import { prisma } from "../config/prisma";
import { seedInitialSuperAdmin } from "../services/seed.service";

async function main() {
  await seedInitialSuperAdmin();
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
