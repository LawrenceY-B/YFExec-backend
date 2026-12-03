import Joi from "joi";
import { Twilio } from "twilio";
import { ASSIGNABLE_ROLES, IUser } from "../interfaces/IUser";
import { sendEmail, sendBirthdayMail as sendBirthdayMailUtil, sendOTPEmail } from "../utils/email.util";

export const generateOTP = (): Promise<string> => {
  return new Promise((resolve, reject) => {
    try {
      const otpLength = 6;
      const otpArray = new Uint8Array(otpLength);

      crypto.getRandomValues(otpArray);

      const OTP = otpArray.map((value) => value % 10).join("");

      resolve(OTP);
    } catch (error) {
      reject(error);
    }
  });
};
export const sendSMS = async (phone: string, text: string) => {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const MessageSID = process.env.TWILIO_MESSAGING_SERVICE_SID;
  try {
    // Constructed inside the try: Twilio throws synchronously if credentials are missing.
    const client = new Twilio(accountSid, authToken);
    const message = await client.messages.create({
      body: `${text}`,
      messagingServiceSid: `${MessageSID}`,
      to: `${phone}`,
    });
    return { success: true, messageId: message.sid };
  } catch (error) {
    console.error("Error sending SMS:", error);
    return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
  }
};

/** The staff website's address (FRONTEND_URL, e.g. https://lic-youth.vercel.app), or "" if not set. */
export const frontendUrl = () => (process.env.FRONTEND_URL || "").trim().replace(/\/+$/, "");

/**
 * Link in the verification email. With FRONTEND_URL set it opens the website's /admin/verify page,
 * which calls GET /verify itself. Otherwise it points at the API: PUBLIC_API_URL, then Render's
 * RENDER_EXTERNAL_URL, then http://localhost:PORT.
 */
export const verificationUrl = (token: string, userid: string) => {
  const query = new URLSearchParams({ token, userid });
  const site = frontendUrl();
  if (site) return `${site}/admin/verify?${query}`;
  const base = (process.env.PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${(process.env.PORT || "8080").trim()}`).replace(/\/+$/, "");
  return `${base}/api/v1/admin/auth/verify?${query}`;
};

export const sendMail = async (email: string, token: string, userid: string, name: string): Promise<void> => {
  try {
    await sendEmail({
      to: email,
      subject: "User Verification",
      template: "email",
      context: {
        name,
        verifyUrl: verificationUrl(token, userid),
        preheader: "Verify your email to switch on your Youth Exec portal account.",
      },
    });
  } catch (error) {
    throw error;
  }
};
export const sendMailOTP = async (email: string, otp: string, name: string) => {
  try {
    await sendOTPEmail(email, name, otp);
  } catch (error) {
    console.error("Error sending OTP email:", error);
  }
};

const staffLink = (path: string) => {
  const site = frontendUrl();
  return site ? `${site}${path}` : null;
};

/**
 * Emails for staff accounts, in one object so tests can swap them out.
 * otp and verification throw on failure; the notifications are best effort and only log.
 */
export const mailer = {
  otp: (email: string, otp: string, name: string) => sendOTPEmail(email, name, otp),
  verification: (email: string, token: string, userid: string, name: string) => sendMail(email, token, userid, name),

  /** Tells every super admin that a newly verified account is waiting for approval. */
  approvalRequest: async (superAdmins: { email: string }[], person: { name: string; email: string }) => {
    for (const admin of superAdmins) {
      await sendEmail({
        to: admin.email,
        subject: `${person.name} is waiting for exec access`,
        template: "exec-approval-request",
        context: { person, usersUrl: staffLink("/admin/users"), preheader: `${person.name} verified their email and needs approval.` },
      }).catch((err) => console.error("Failed to send approval request to", admin.email, err));
    }
  },

  /** Tells someone they've been made an admin. */
  approved: async (person: { name: string; email: string }) => {
    await sendEmail({
      to: person.email,
      subject: "You now have exec access",
      template: "exec-approved",
      context: { name: person.name, signInUrl: staffLink("/admin/sign-in"), preheader: "Your Youth Exec portal access is switched on." },
    }).catch((err) => console.error("Failed to send approval email to", person.email, err));
  },
};
export const sendBirthdayMail = async (email: string, name: string) => {
  try {
    await sendBirthdayMailUtil(email, name);
  } catch (error) {
    console.error("Error sending birthday email:", error);
  }
};

export const generateToken = (): Promise<string> => {
  return new Promise((resolve, reject) => {
    try {
      const token = crypto.randomUUID();
      resolve(token);
    } catch (error) {
      reject(error);
    }
  });
};

export const ValidateSignUp = (person: IUser) => {
  const schema = Joi.object({
    name: Joi.string().min(3).max(30).required(),
    phone: Joi.string().pattern(new RegExp("^(?:\\+233\\d{9}|0\\d{9})$")).required(),
    email: Joi.string().email().required(),
    // Users can't pick their own role. Every new account is a USER; anything sent is dropped.
    role: Joi.any().strip(),
  });
  return schema.validate(person);
};

export const validateRoleChange = (body: unknown) => {
  const schema = Joi.object({
    role: Joi.string()
      .valid(...ASSIGNABLE_ROLES)
      .required(),
  });
  return schema.validate(body);
};
