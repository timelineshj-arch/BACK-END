import { Router } from "express";
import multer from "multer";
import { env } from "../config/env";
import { authenticate, requirePermission } from "../middleware/auth";
import { validateBody, validateParams } from "../middleware/validate";
import {
  documentIdParamSchema,
  replaceDocumentBodySchema,
  uploadDocumentBodySchema,
} from "../validators/document.validator";
import {
  deleteDocumentController,
  downloadDocumentController,
  getDocumentController,
  replaceDocumentController,
  uploadDocumentController,
} from "../controllers/document.controller";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_FILE_SIZE_MB * 1024 * 1024,
    files: 1,
  },
});

router.use(authenticate);

router.post(
  "/upload",
  requirePermission("documents.upload"),
  upload.single("file"),
  validateBody(uploadDocumentBodySchema),
  uploadDocumentController
);

router.post(
  "/:id/replace",
  requirePermission("documents.upload"),
  validateParams(documentIdParamSchema),
  upload.single("file"),
  validateBody(replaceDocumentBodySchema),
  replaceDocumentController
);

router.get(
  "/:id",
  requirePermission("documents.view"),
  validateParams(documentIdParamSchema),
  getDocumentController
);

router.get(
  "/:id/download",
  requirePermission("documents.download"),
  validateParams(documentIdParamSchema),
  downloadDocumentController
);

router.delete(
  "/:id",
  requirePermission("documents.delete"),
  validateParams(documentIdParamSchema),
  deleteDocumentController
);

export default router;
