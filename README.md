# Timeline Businessmen Services – Backend API

Express + TypeScript + PostgreSQL (Prisma) backend for the Timeline Businessmen Services Management System.

## Environment Configuration

Copy `.env.example` to `.env` for local development, or configure the environment variables directly in your production host:

- `DATABASE_URL`: PostgreSQL connection string (local PostgreSQL, Neon, Supabase, RDS, etc.).
- `FRONTEND_URL`: Comma-separated allowed frontend origins for CORS (e.g. `https://app.example.com`).
- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`: Strong random 32+ character secrets.
- `INITIAL_SUPER_ADMIN_NAME`, `INITIAL_SUPER_ADMIN_EMAIL`, `INITIAL_SUPER_ADMIN_PASSWORD`: Idempotent initial Super Admin account created on first startup.
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: Runtime Cloudinary credentials for document uploads.
- `COOKIE_SECURE`: Set `true` in production over HTTPS, `false` for local HTTP development.
- `AUTO_MIGRATE_ON_STARTUP`: Defaults to `true` so `prisma migrate deploy` runs non-destructively on startup before seeding. Set `false` if running migrations as a separate CI/CD release step.

## Commands

```bash
npm install
npx prisma migrate deploy
npm run seed
npm run dev
```

For production:

```bash
npm run build
npm start
```
