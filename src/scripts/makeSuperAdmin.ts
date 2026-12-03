/**
 * Promotes an existing, verified account to SUPER_ADMIN.
 * There is deliberately no API route for this: it needs database access.
 *
 * Usage: npm run make:super-admin -- you@example.com
 */
import "dotenv/config";
import mongoose from "mongoose";
import UserData from "../models/user.model";

async function main() {
  const email = process.argv[2]?.trim();
  if (!email) {
    console.error("Usage: npm run make:super-admin -- <email>");
    process.exit(1);
  }

  await mongoose.connect(`${process.env.DB_URL}`);

  const user = await UserData.findOne({ email });
  if (!user) throw new Error(`No account found for ${email}. Register first, then run this again.`);
  if (!user.isVerified) throw new Error(`${email} hasn't verified their email yet. Verify first, then run this again.`);

  const others = await UserData.find({ role: "SUPER_ADMIN", user_id: { $ne: user.user_id } }).select("email");
  if (others.length > 0) {
    console.warn(`Note: these accounts are also SUPER_ADMIN: ${others.map((o) => o.email).join(", ")}`);
  }

  // updateOne, not save(): verified accounts have no verificationToken left, which save() would reject.
  await UserData.updateOne({ user_id: user.user_id }, { $set: { role: "SUPER_ADMIN" } });
  console.log(`✅ ${user.name} (${email}) is now SUPER_ADMIN. Sign in again to use it.`);
}

main()
  .then(() => mongoose.disconnect())
  .catch(async (err) => {
    console.error("❌", err instanceof Error ? err.message : err);
    await mongoose.disconnect();
    process.exit(1);
  });
