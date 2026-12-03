import express from "express";
import { requireRole, verifyToken } from "../middlewares/auth.handler";
import {
  changeUserRole,
  getALLUsers,
  login,
  register,
  resetPassword,
  signinwithEmail,
  signinwithPhone,
  verify,
  verifyOTP,
} from "../controllers/authentication/auth";

const AuthRoutes = express.Router();

AuthRoutes.post("/register", register);
AuthRoutes.post("/reset", resetPassword);
AuthRoutes.get("/verify", verify);
AuthRoutes.post("/signin-phone", signinwithPhone);
AuthRoutes.post("/signin-email", signinwithEmail);
AuthRoutes.post("/signin-password", login);
AuthRoutes.get("/getusers", verifyToken, requireRole("SUPER_ADMIN", "ADMIN"), getALLUsers);
AuthRoutes.put("/users/:userid/role", verifyToken, requireRole("SUPER_ADMIN"), changeUserRole);
AuthRoutes.post("/verify-otp", verifyOTP);

export default AuthRoutes;
