import { Router } from "express";
import {
  closeForm,
  createForm,
  createTemplate,
  deleteForm,
  deleteTemplate,
  getBuilderMeta,
  getForm,
  getTemplate,
  listForms,
  listTemplates,
  publishForm,
  saveFormAsTemplate,
  scheduleForm,
  unpublishForm,
  updateForm,
  updateTemplate,
  validateStructure,
} from "../controllers/forms/forms";
import { STAFF_ROLES } from "../interfaces/IUser";
import { requireRole, verifyToken } from "../middlewares/auth.handler";

// Mounted at /api/v1/admin/forms. Staff (SUPER_ADMIN, ADMIN) only.
const FormRoutes = Router();
FormRoutes.use(verifyToken, requireRole(...STAFF_ROLES));

FormRoutes.get("/meta", getBuilderMeta);
FormRoutes.post("/validate", validateStructure);

FormRoutes.get("/templates", listTemplates);
FormRoutes.post("/templates", createTemplate);
FormRoutes.get("/templates/:templateId", getTemplate);
FormRoutes.put("/templates/:templateId", updateTemplate);
FormRoutes.delete("/templates/:templateId", deleteTemplate);

FormRoutes.get("/", listForms);
FormRoutes.post("/", createForm);
FormRoutes.get("/:formId/:year", getForm);
FormRoutes.put("/:formId/:year", updateForm);
FormRoutes.delete("/:formId/:year", deleteForm);
FormRoutes.put("/:formId/:year/schedule", scheduleForm);
FormRoutes.post("/:formId/:year/publish", publishForm);
FormRoutes.post("/:formId/:year/close", closeForm);
FormRoutes.post("/:formId/:year/unpublish", unpublishForm);
FormRoutes.post("/:formId/:year/save-as-template", saveFormAsTemplate);

export default FormRoutes;
