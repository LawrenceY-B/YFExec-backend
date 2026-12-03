import { toInternationalPhone } from "../../utils/phone.util";
import bcrypt from "bcrypt";
import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { IUser } from "../../interfaces/IUser";
import { getJwtSecret } from "../../middlewares/auth.handler";
import OTPData from "../../models/otp.model";
import UserData from "../../models/user.model";
import {
  ValidateSignUp,
  generateOTP,
  validateRoleChange,
  generateToken,
  mailer,
  sendMail,
  sendSMS,
} from "../../services/auth.service";

/** Returns the value only if it is a non-empty string (blocks `{ "$ne": null }`-style query injection). */
const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

// Same format as stored at registration; falls back to the input so lookups behave as before for odd values.
const normalisePhone = (phone: string) => toInternationalPhone(phone) ?? phone;

const signUserToken = (user: { _id: unknown; user_id: string; name: string; email: string; phone: string; role: string }) =>
  jwt.sign(
    {
      mongoID: user._id,
      userId: user.user_id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
    },
    getJwtSecret(),
    { expiresIn: "12h", algorithm: "HS512" }
  );

/** Creates a fresh OTP for the user, replacing any earlier one so the latest code is always the valid one. */
const issueOTP = async (userId: string): Promise<string> => {
  const otp = await generateOTP();
  const hashedOTP = await bcrypt.hash(otp, 12);
  await OTPData.deleteMany({ user_id: userId });
  await new OTPData({ user_id: userId, otp: hashedOTP }).save();
  return otp;
};

/** Checks the user's current OTP and deletes it if it matches. */
const consumeOTP = async (userId: string, otp: string): Promise<"ok" | "expired" | "invalid"> => {
  const record = await OTPData.findOne({ user_id: userId }).sort({ createdAt: -1 });
  if (!record) return "expired";
  const valid = await bcrypt.compare(otp, record.otp);
  if (!valid) return "invalid";
  await OTPData.deleteMany({ user_id: userId });
  return "ok";
};

export const register = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { error, value } = ValidateSignUp(req.body);
    if (error) {
      return res.status(400).json({ success: false, message: error.details[0].message });
    }
    const { name, email, phone } = value;
    const phonenumber = normalisePhone(phone as string);
    const existing = await UserData.find({
      $or: [{ phone: phonenumber }, { email: email }],
    });
    if (existing.length >= 1)
      return res.status(403).json({ success: false, message: "Phone number or email already in use" });
    const token = await generateToken();
    const user: IUser = {
      name: name,
      email: email,
      password: null,
      phone: phonenumber,
      role: "USER",
      user_id: crypto.randomUUID(),
      isVerified: false,
      verificationToken: token,
    };

    const saveUser = await new UserData(user).save();
    if (!saveUser) return res.status(400).json({ success: false, message: "user not saved" });

    // Fire-and-forget, but never let a failed email become an unhandled rejection.
    sendMail(email, token, user.user_id, name).catch((err) => console.error("Failed to send verification email:", err));
    return res.status(200).json({ success: true, message: "user saved" });
  } catch (error) {
    next(error);
  }
};
export const verify = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = asString(req.query.token);
    const userid = asString(req.query.userid);
    if (!token || !userid) return res.status(400).json({ success: false, message: "invalid token" });

    const user = await UserData.findOne({ user_id: userid });
    if (!user) return res.status(400).json({ success: false, message: "User Does Not Exist" });
    if (user.isVerified)
      return res.status(200).json({ success: true, message: "User Already Verified", data: { alreadyVerified: true } });
    const update = {
      isVerified: true,
      verificationToken: null,
    };

    const verification = await UserData.findOneAndUpdate(
      {
        user_id: userid,
        verificationToken: token,
      },
      update,
      { returnDocument: "after" }
    );
    if (!verification) return res.status(400).json({ success: false, message: "Something went wrong" });
    const data = {
      email: verification.email,
      user_id: verification.user_id,
      isVerified: verification.isVerified,
      alreadyVerified: false,
    };

    // A new sign-up (still USER) now needs a super admin's approval: let them know. Best effort.
    if (verification.role === "USER") {
      UserData.find({ role: "SUPER_ADMIN", isVerified: true })
        .select("email -_id")
        .lean()
        .then((admins) => mailer.approvalRequest(admins, { name: verification.name, email: verification.email }))
        .catch((err) => console.error("Failed to notify super admins:", err));
    }

    return res.status(200).json({ success: true, message: "user verified", data: data });
  } catch (error) {
    next(error);
  }
};

export const login = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const email = asString(req.body.email);
    const password = asString(req.body.password);
    if (!email || !password) return res.status(400).json({ success: false, message: "Email and password are required" });

    const user = await UserData.findOne({ email: email });
    if (!user) return res.status(400).json({ success: false, message: "User does not exist" });
    if (!user.password) return res.status(400).json({ success: false, message: "Password has not been set" });
    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) return res.status(400).json({ success: false, message: "Wrong Password" });
    if (!user.isVerified) return res.status(400).json({ success: false, message: "User not verified" });

    return res.status(200).json({ success: true, message: "user logged in", data: signUserToken(user) });
  } catch (error) {
    next(error);
  }
};

/** Finds the user named by `userid` or, failing that, `email` in the request body. */
const findUserFromBody = (body: Record<string, unknown>) => {
  const userid = asString(body.userid);
  const email = asString(body.email);
  if (userid) return UserData.findOne({ user_id: userid });
  if (email) return UserData.findOne({ email });
  return null;
};

/**
 * Sets or resets a password. Requires a valid OTP for the user (obtained from
 * /signin-email or /signin-phone), so knowing a user_id alone is not enough.
 */
export const resetPassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const password = asString(req.body.password);
    const otp = asString(req.body.otp);
    if (!(req.body.userid || req.body.email) || !password || !otp)
      return res.status(400).json({ success: false, message: "Missing details ‼️" });
    if (password.length < 8)
      return res.status(400).json({ success: false, message: "Password must be at least 8 characters" });

    const user = await findUserFromBody(req.body);
    if (!user) return res.status(400).json({ success: false, message: "User Does Not Exist" });
    if (!user.isVerified) return res.status(400).json({ success: false, message: "User not verified" });

    const otpResult = await consumeOTP(user.user_id, otp);
    if (otpResult === "expired") return res.status(400).json({ success: false, message: "OTP Expired" });
    if (otpResult === "invalid") return res.status(400).json({ success: false, message: "Invalid OTP" });

    const hashedPassword = await bcrypt.hash(password, 12);
    const reset = await UserData.findOneAndUpdate(
      { user_id: user.user_id },
      { password: hashedPassword },
      { returnDocument: "after" }
    );
    if (!reset) return res.status(400).json({ success: false, message: "Something went wrong" });
    return res.status(200).json({ success: true, message: "Password Reset Successful" });
  } catch (error) {
    next(error);
  }
};
/**
 * Sign-in codes are only for verified accounts. For an unverified one, send a fresh verification link
 * (so someone who lost the first email can recover) and answer 400 with reason "not_verified".
 */
const refuseUnverified = async (user: { user_id: string; email: string; name: string }, res: Response) => {
  const token = await generateToken();
  await UserData.updateOne({ user_id: user.user_id }, { $set: { verificationToken: token } });
  mailer.verification(user.email, token, user.user_id, user.name).catch((err) => console.error("Failed to resend verification email:", err));
  return res.status(400).json({
    success: false,
    reason: "not_verified",
    message: "Verify your email first. We've sent you a new link.",
  });
};

export const signinwithPhone = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const phone = asString(req.body.phone);
    if (!phone) return res.status(400).json({ success: false, message: "Phone number is required" });
    const phonenumber = normalisePhone(phone);
    const user = await UserData.findOne({ phone: phonenumber });
    if (!user) return res.status(400).json({ success: false, message: "Phone number does not exist" });
    if (!user.isVerified) return refuseUnverified(user, res);

    const otp = await issueOTP(user.user_id);
    const text = `Your verification code is ${otp}.\n\nThis password will expire in 5 minutes.\n\n`;
    const sms = await sendSMS(phonenumber, text);
    if (!sms.success) return res.status(502).json({ success: false, message: "Could not send OTP" });
    return res.status(200).json({ success: true, message: "OTP sent" });
  } catch (error) {
    next(error);
  }
};
export const signinwithEmail = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const email = asString(req.body.email);
    if (!email) return res.status(400).json({ success: false, message: "Email is required" });

    const user = await UserData.findOne({ email: email });
    if (!user) return res.status(400).json({ success: false, message: "Email does not exist" });
    if (!user.isVerified) return refuseUnverified(user, res);

    const otp = await issueOTP(user.user_id);
    try {
      await mailer.otp(email, otp, user.name);
    } catch (err) {
      // Don't claim the code was sent when it wasn't: people would wait for an email that never comes.
      console.error("Error sending OTP email:", err);
      return res.status(502).json({ success: false, reason: "email_failed", message: "We couldn't send your code. Please try again in a moment." });
    }
    return res.status(200).json({ success: true, message: "OTP sent" });
  } catch (error) {
    next(error);
  }
};

export const getALLUsers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Newest sign-ups first (accounts from before timestamps existed have no createdAt and sort last).
    const users = await UserData.find().select("name email phone user_id role isVerified createdAt -_id").sort({ createdAt: -1 });
    return res.status(200).json({ success: true, message: "users found", data: users });
  } catch (error) {
    next(error);
  }
};

export const verifyOTP = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const otp = asString(req.body.otp);
    if (!(req.body.userid || req.body.email) || !otp)
      return res.status(400).json({ success: false, message: "Missing details ‼️" });
    const user = await findUserFromBody(req.body);
    if (!user) return res.status(400).json({ success: false, message: "User Does Not Exist" });

    const otpResult = await consumeOTP(user.user_id, otp);
    if (otpResult === "expired") return res.status(400).json({ success: false, message: "OTP Expired" });
    if (otpResult === "invalid") return res.status(400).json({ success: false, message: "Invalid OTP" });

    return res.status(200).json({ success: true, message: "OTP Verified", token: signUserToken(user) });
  } catch (error) {
    next(error);
  }
};

/** SUPER_ADMIN only: change another user's role (ADMIN or USER). */
export const changeUserRole = async (req: Request<{ userid: string }>, res: Response, next: NextFunction) => {
  try {
    const { error, value } = validateRoleChange(req.body);
    if (error) return res.status(400).json({ success: false, message: error.details[0].message });
    const { userid } = req.params;

    if (userid === req.user.userId) {
      return res.status(400).json({ success: false, message: "You can't change your own role" });
    }
    const target = await UserData.findOne({ user_id: userid });
    if (!target) return res.status(404).json({ success: false, message: "User Does Not Exist" });
    if (target.role === "SUPER_ADMIN") {
      return res.status(403).json({ success: false, message: "The super admin's role can't be changed here" });
    }

    const wasUser = target.role === "USER";
    target.role = value.role;
    await target.save();
    if (wasUser && value.role === "ADMIN") mailer.approved({ name: target.name, email: target.email });
    return res.status(200).json({
      success: true,
      message: `${target.name} is now ${value.role}`,
      data: { user_id: target.user_id, name: target.name, email: target.email, role: target.role },
    });
  } catch (error) {
    next(error);
  }
};
