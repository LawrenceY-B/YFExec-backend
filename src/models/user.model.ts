import { Schema, model } from "mongoose";
import { IUser, ROLES } from "../interfaces/IUser";

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true },
    email: { type: String, required: true },
    phone: { type: String, required: true },
    password: { type: String, default: null },
    role: { type: String, enum: ROLES, required: true, default: "USER" },
    user_id: { type: String, required: true },
    isVerified: { type: Boolean, default: false },
    // Cleared (null) once the email is verified, so it can't be required.
    verificationToken: { type: String, default: null },
  },
  { timestamps: true }
);

const UserData = model<IUser>("users", UserSchema);

export default UserData;
