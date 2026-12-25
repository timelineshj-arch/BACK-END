import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { ALLOWED_ORIGINS } from "./config/env";
import { verifyCsrf } from "./middleware/auth";
import { preventDuplicateSubmissions } from "./middleware/idempotency";
import { requestPerfLogger } from "./middleware/perfLogger";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import authRoutes from "./routes/auth.routes";
import dashboardRoutes from "./routes/dashboard.routes";
import companyRoutes from "./routes/company.routes";
import employeeRoutes from "./routes/employee.routes";
import documentRoutes from "./routes/document.routes";
import workRoutes from "./routes/work.routes";
import notificationRoutes from "./routes/notification.routes";
import adminRoutes from "./routes/admin.routes";

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || ALLOWED_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error("Origin not allowed by CORS"));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-CSRF-Token",
        "X-Requested-With",
      ],
    })
  );

  app.use(cookieParser());
  app.use(requestPerfLogger);
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true, limit: "2mb" }));

  app.get("/api/v1/health", (_req, res) => {
    res.json({
      success: true,
      data: {
        status: "ok",
        timestamp: new Date().toISOString(),
      },
    });
  });

  app.use("/api/v1", verifyCsrf);
  app.use("/api/v1", preventDuplicateSubmissions);

  app.use("/api/v1/auth", authRoutes);
  app.use("/api/v1/dashboard", dashboardRoutes);
  app.use("/api/v1/companies", companyRoutes);
  app.use("/api/v1/employees", employeeRoutes);
  app.use("/api/v1/documents", documentRoutes);
  app.use("/api/v1/works", workRoutes);
  app.use("/api/v1/notifications", notificationRoutes);
  app.use("/api/v1/admins", adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
