// Exec sign-up flow (yf-exec docs/backend-requests/exec-signup.md). DB calls and emails are stubbed.
process.env.NODE_ENV = "test";
process.env.JWTSECRETKEY = "test-secret";

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import jwt from "jsonwebtoken";
import request from "supertest";
import { app } from "../src/app";
import OTPData from "../src/models/otp.model";
import UserData from "../src/models/user.model";
import { mailer, verificationUrl } from "../src/services/auth.service";

const AUTH = "/api/v1/admin/auth";
const real = {
  findOne: UserData.findOne,
  find: UserData.find,
  findOneAndUpdate: UserData.findOneAndUpdate,
  updateOne: UserData.updateOne,
  save: UserData.prototype.save,
  otpDelete: OTPData.deleteMany,
  otpSave: OTPData.prototype.save,
  mailer: { ...mailer },
  frontend: process.env.FRONTEND_URL,
};
afterEach(() => {
  Object.assign(UserData, { findOne: real.findOne, find: real.find, findOneAndUpdate: real.findOneAndUpdate, updateOne: real.updateOne });
  UserData.prototype.save = real.save;
  OTPData.deleteMany = real.otpDelete;
  OTPData.prototype.save = real.otpSave;
  Object.assign(mailer, real.mailer);
  if (real.frontend === undefined) delete process.env.FRONTEND_URL;
  else process.env.FRONTEND_URL = real.frontend;
});

/** Records calls to every mailer function, without sending anything. */
const captureMail = () => {
  const sent: { kind: string; args: unknown[] }[] = [];
  for (const kind of Object.keys(mailer) as (keyof typeof mailer)[]) {
    (mailer as any)[kind] = async (...args: unknown[]) => void sent.push({ kind, args });
  }
  return sent;
};
const tick = () => new Promise((r) => setImmediate(r));

const ama = { user_id: "u-ama", name: "Ama", email: "ama@example.com", phone: "+233244123456", role: "USER" };

describe("verification link", () => {
  it("opens the website when FRONTEND_URL is set", () => {
    process.env.FRONTEND_URL = "https://lic-youth.vercel.app/";
    assert.equal(verificationUrl("t 1", "u1"), "https://lic-youth.vercel.app/admin/verify?token=t+1&userid=u1");
  });
  it("falls back to the API route without it", () => {
    delete process.env.FRONTEND_URL;
    assert.match(verificationUrl("t", "u1"), /\/api\/v1\/admin\/auth\/verify\?token=t&userid=u1$/);
  });
});

describe("GET /verify", () => {
  it("already verified: 200 with alreadyVerified true", async () => {
    (UserData as any).findOne = async () => ({ ...ama, isVerified: true });
    const res = await request(app).get(`${AUTH}/verify?token=x&userid=u-ama`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { success: true, message: "User Already Verified", data: { alreadyVerified: true } });
  });

  it("fresh verification: 200 with alreadyVerified false, and super admins are told", async () => {
    const sent = captureMail();
    (UserData as any).findOne = async () => ({ ...ama, isVerified: false });
    (UserData as any).findOneAndUpdate = async () => ({ ...ama, isVerified: true });
    (UserData as any).find = () => ({ select: () => ({ lean: async () => [{ email: "boss@example.com" }] }) });
    const res = await request(app).get(`${AUTH}/verify?token=tok&userid=u-ama`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.alreadyVerified, false);
    await tick();
    assert.equal(sent[0].kind, "approvalRequest");
    assert.deepEqual(sent[0].args, [[{ email: "boss@example.com" }], { name: "Ama", email: "ama@example.com" }]);
  });

  it("errors stay 400 with success false", async () => {
    (UserData as any).findOne = async () => ({ ...ama, isVerified: false });
    (UserData as any).findOneAndUpdate = async () => null; // wrong token
    const res = await request(app).get(`${AUTH}/verify?token=bad&userid=u-ama`);
    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
  });
});

describe("sign-in codes", () => {
  for (const [path, body] of [
    ["/signin-email", { email: "ama@example.com" }],
    ["/signin-phone", { phone: "0244123456" }],
  ] as const) {
    it(`${path}: unverified accounts get not_verified and a fresh link`, async () => {
      const sent = captureMail();
      let newToken: string | undefined;
      (UserData as any).findOne = async () => ({ ...ama, isVerified: false });
      (UserData as any).updateOne = async (_f: unknown, u: any) => void (newToken = u.$set.verificationToken);
      const res = await request(app).post(`${AUTH}${path}`).send(body);
      assert.equal(res.status, 400);
      assert.deepEqual(res.body, {
        success: false,
        reason: "not_verified",
        message: "Verify your email first. We've sent you a new link.",
      });
      assert.ok(newToken && newToken.length > 20);
      assert.equal(sent[0].kind, "verification");
      assert.deepEqual(sent[0].args, ["ama@example.com", newToken, "u-ama", "Ama"]);
    });
  }

  it("/signin-email: 502 when the email can't be sent (not a false 'OTP sent')", async () => {
    (UserData as any).findOne = async () => ({ ...ama, isVerified: true });
    OTPData.deleteMany = (async () => ({})) as any;
    OTPData.prototype.save = async function () { return this; } as any;
    mailer.otp = async () => { throw new Error("Connection timeout"); };
    const res = await request(app).post(`${AUTH}/signin-email`).send({ email: "ama@example.com" });
    assert.equal(res.status, 502);
    assert.equal(res.body.reason, "email_failed");
  });

  it("/signin-email: 200 once the email is sent", async () => {
    const sent = captureMail();
    (UserData as any).findOne = async () => ({ ...ama, isVerified: true });
    OTPData.deleteMany = (async () => ({})) as any;
    OTPData.prototype.save = async function () { return this; } as any;
    const res = await request(app).post(`${AUTH}/signin-email`).send({ email: "ama@example.com" });
    assert.equal(res.status, 200);
    assert.equal(sent[0].kind, "otp");
    assert.match(String(sent[0].args[1]), /^\d{6}$/);
  });
});

const superAdmin = () => {
  (UserData as any).findOne = () => ({ select: async () => ({ role: "SUPER_ADMIN", isVerified: true }) });
  return `Bearer ${jwt.sign({ userId: "u-boss" }, "test-secret", { algorithm: "HS512", expiresIn: "1h" })}`;
};

describe("users list and approval", () => {
  it("GET /getusers returns createdAt, newest first", async () => {
    const auth = superAdmin();
    let selected = "", sort: unknown;
    (UserData as any).find = () => ({
      select: (s: string) => ((selected = s), { sort: async (o: unknown) => ((sort = o), [{ ...ama, createdAt: "2026-12-01T10:00:00.000Z" }]) }),
    });
    const res = await request(app).get(`${AUTH}/getusers`).set("Authorization", auth);
    assert.equal(res.status, 200);
    assert.match(selected, /\bcreatedAt\b/);
    assert.deepEqual(sort, { createdAt: -1 });
    assert.equal(res.body.data[0].createdAt, "2026-12-01T10:00:00.000Z");
  });

  it("approving a USER as ADMIN emails them", async () => {
    const auth = superAdmin();
    const sent = captureMail();
    const target = new UserData({ ...ama, isVerified: true });
    UserData.prototype.save = async function () { return this; } as any;
    const roleLookup = UserData.findOne;
    (UserData as any).findOne = (q: any) => (q.user_id === "u-ama" ? Promise.resolve(target) : (roleLookup as any)(q));
    const res = await request(app).put(`${AUTH}/users/u-ama/role`).set("Authorization", auth).send({ role: "ADMIN" });
    assert.equal(res.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].kind, "approved");
    assert.deepEqual(sent[0].args, [{ name: "Ama", email: "ama@example.com" }]);
  });
});
