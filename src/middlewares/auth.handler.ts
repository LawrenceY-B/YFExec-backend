import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { Schema } from "mongoose";
import { Role } from "../interfaces/IUser";
import UserData from "../models/user.model";

//this module extends Request to create a new object, in this case, the user object
declare module "express-serve-static-core" {
  interface Request {
    user: {
      mongoID: Schema.Types.ObjectId;
      userId: string;
      name: string;
      email: string;
      phone: string;
      role: string;
      iat: number;
      exp: number;
    };
  }
}

export const getJwtSecret = (): string => {
  const secret = process.env.JWTSECRETKEY;
  if (!secret) throw new Error("JWTSECRETKEY is not configured");
  return secret;
};

export const verifyToken = (req: Request, res: Response, next: NextFunction) => {
  const authorization = req.get("Authorization");
  if (!authorization || !authorization.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, message: "Invalid Authorization header" });
  }

  const token = authorization.slice("Bearer ".length).trim();
  try {
    // jwt.verify throws on a bad signature or an expired token.
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ["HS512"] });
    if (!payload || typeof payload === "string") {
      return res.status(401).json({ success: false, message: "Invalid access token" });
    }
    req.user = payload as Request["user"];
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({ success: false, message: "Token has expired" });
    }
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ success: false, message: "Invalid access token" });
    }
    next(error);
  }
};

/**
 * Allows the request only if the logged-in user currently holds one of the given roles.
 * The role is read from the database rather than the token, so promotions and demotions
 * take effect immediately instead of when the token expires. Use after verifyToken.
 */
export const requireRole =
  (...allowed: Role[]) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.userId;
      if (typeof userId !== "string") {
        return res.status(401).json({ success: false, message: "Please sign in again" });
      }
      const user = await UserData.findOne({ user_id: userId }).select("role isVerified");
      if (!user || !user.isVerified) {
        return res.status(401).json({ success: false, message: "Please sign in again" });
      }
      if (!allowed.includes(user.role)) {
        return res.status(403).json({ success: false, message: "You don't have permission to do this" });
      }
      req.user.role = user.role;
      next();
    } catch (error) {
      next(error);
    }
  };
