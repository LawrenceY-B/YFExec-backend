import { Router } from "express";
import { exportCampAttendees, getFormSchema, listCampAttendees, submitCampForm } from "../controllers/camp/camp";
import { STAFF_ROLES } from "../interfaces/IUser";
import { requireRole, verifyToken } from "../middlewares/auth.handler";

const CampRoutes = Router();

// Public: the registration form itself.
CampRoutes.get("/get-questions/:year/:type", getFormSchema);
CampRoutes.post("/submit", submitCampForm);

// Staff only: registrations include medical details and information about minors.
const staff = [verifyToken, requireRole(...STAFF_ROLES)];
CampRoutes.get("/:year/attendees", ...staff, listCampAttendees);
CampRoutes.get("/:year/attendees/export", ...staff, exportCampAttendees);

export default CampRoutes;
