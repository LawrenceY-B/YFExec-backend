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
  unpublishForm,
  updateForm,
  updateTemplate,
  validateStructure,
} from "../controllers/forms/forms";
import { requireRole, verifyToken } from "../middlewares/auth.handler";

// Mounted at /api/v1/admin/forms. Anyone on staff can look; only admins can change forms.
const FormRoutes = Router();
const canView = requireRole("SUPER_ADMIN", "ADMIN", "WELFARE");
const canEdit = requireRole("SUPER_ADMIN", "ADMIN");

FormRoutes.use(verifyToken);

FormRoutes.get("/meta", canView, getBuilderMeta);
FormRoutes.post("/validate", canView, validateStructure);

FormRoutes.get("/templates", canView, listTemplates);
FormRoutes.post("/templates", canEdit, createTemplate);
FormRoutes.get("/templates/:templateId", canView, getTemplate);
FormRoutes.put("/templates/:templateId", canEdit, updateTemplate);
FormRoutes.delete("/templates/:templateId", canEdit, deleteTemplate);

FormRoutes.get("/", canView, listForms);
FormRoutes.post("/", canEdit, createForm);
FormRoutes.get("/:formId/:year", canView, getForm);
FormRoutes.put("/:formId/:year", canEdit, updateForm);
FormRoutes.delete("/:formId/:year", canEdit, deleteForm);
FormRoutes.post("/:formId/:year/publish", canEdit, publishForm);
FormRoutes.post("/:formId/:year/close", canEdit, closeForm);
FormRoutes.post("/:formId/:year/unpublish", canEdit, unpublishForm);
FormRoutes.post("/:formId/:year/save-as-template", canEdit, saveFormAsTemplate);

export default FormRoutes;
