import { Router } from "express";
import multer from "multer";
import {
  addMember,
  downloadExcel,
  editMembers,
  findAllMembers,
  getMemberByFirstName,
  removeDuplicates,
  searchMembers,
  upcomingBirthdays,
  uploadExcel,
} from "../controllers/users/users";
import { STAFF_ROLES } from "../interfaces/IUser";
import { requireRole, verifyToken } from "../middlewares/auth.handler";

const storage = multer.memoryStorage();
const upload = multer({ storage: storage });
const UserRoutes = Router();

// Every member route exposes or changes personal data. Anyone can register (as USER),
// so a login alone isn't enough: the account must also hold a staff role.
UserRoutes.use(verifyToken, requireRole(...STAFF_ROLES));

UserRoutes.post("/add", addMember);
UserRoutes.put("/update/:id", editMembers);
UserRoutes.get("/remove-duplicates", removeDuplicates);
UserRoutes.post("/upload", upload.single("file"), uploadExcel);
UserRoutes.get("/get-all", findAllMembers);
// UserRoutes.get("/get/:firstname", checkCache ,getMemberByFirstName)
UserRoutes.get("/get/:firstname", getMemberByFirstName);
UserRoutes.get("/search", searchMembers);
UserRoutes.get("/download-excel", downloadExcel);
UserRoutes.get("/birthdays/upcoming", upcomingBirthdays);

export default UserRoutes;
