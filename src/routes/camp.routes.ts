import { Router } from "express";
import { exportCampAttendees, getFormSchema, listCampAttendees, submitCampForm } from "../controllers/camp/camp";
import { getAttendanceSheets, getCampDocsOverview, getHealthList, planRooms } from "../controllers/camp/campDocs";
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

// Staff only: printable documents ("Generate docs"). Add ?format=xlsx to download a workbook.
CampRoutes.get("/:year/docs", ...staff, getCampDocsOverview);
CampRoutes.get("/:year/docs/health", ...staff, getHealthList);
CampRoutes.get("/:year/docs/attendance", ...staff, getAttendanceSheets);
CampRoutes.post("/:year/docs/rooms", ...staff, planRooms);

export default CampRoutes;
