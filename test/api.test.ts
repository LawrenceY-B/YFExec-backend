// These tests cover request handling that happens before any database call
// (routing, auth, input validation), so they run without MongoDB.
process.env.NODE_ENV = "test";
process.env.JWTSECRETKEY = "test-secret";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import jwt from "jsonwebtoken";
import request from "supertest";
import { app } from "../src/app";
import { verifyToken } from "../src/middlewares/auth.handler";

const sign = (payload: object, options: jwt.SignOptions = {}, secret = "test-secret") =>
  jwt.sign(payload, secret, { algorithm: "HS512", expiresIn: "1h", ...options });

describe("routing", () => {
  it("returns 404 JSON for unknown routes (Express 5 catch-all)", async () => {
    const res = await request(app).get("/does-not-exist");
    assert.equal(res.status, 404);
    assert.equal(res.body.message, "Page Not Found");
  });
});

describe("member routes require authentication", () => {
  const memberRoutes: [method: "get" | "post" | "put", path: string][] = [
    ["get", "/api/members/get-all"],
    ["get", "/api/members/download-excel"],
    ["get", "/api/members/search?data=ama"],
    ["get", "/api/members/get/Ama"],
    ["get", "/api/members/remove-duplicates"],
    ["post", "/api/members/add"],
    ["post", "/api/members/upload"],
    ["put", "/api/members/update/123"],
  ];

  for (const [method, path] of memberRoutes) {
    it(`${method.toUpperCase()} ${path} -> 401 without a token`, async () => {
      const res = await request(app)[method](path);
      assert.equal(res.status, 401);
    });
  }

  it("rejects a token signed with the wrong secret", async () => {
    const res = await request(app)
      .get("/api/members/get-all")
      .set("Authorization", `Bearer ${sign({ userId: "u1" }, {}, "wrong-secret")}`);
    assert.equal(res.status, 401);
    assert.equal(res.body.message, "Invalid access token");
  });

  it("rejects an expired token", async () => {
    const expired = jwt.sign({ userId: "u1", exp: Math.floor(Date.now() / 1000) - 60 }, "test-secret", {
      algorithm: "HS512",
    });
    const res = await request(app).get("/api/members/get-all").set("Authorization", `Bearer ${expired}`);
    assert.equal(res.status, 401);
    assert.equal(res.body.message, "Token has expired");
  });

  it("GET /api/v1/admin/auth/getusers -> 401 without a token", async () => {
    const res = await request(app).get("/api/v1/admin/auth/getusers");
    assert.equal(res.status, 401);
  });
});

describe("verifyToken", () => {
  const run = (authorization?: string) => {
    let status: number | undefined;
    let nextCalled = false;
    const req: any = { get: () => authorization };
    const res: any = {
      status(code: number) {
        status = code;
        return this;
      },
      json() {
        return this;
      },
    };
    verifyToken(req, res, () => {
      nextCalled = true;
    });
    return { req, status, nextCalled };
  };

  it("accepts a valid token and sets req.user", () => {
    const { req, status, nextCalled } = run(`Bearer ${sign({ userId: "u1", role: "ADMIN" })}`);
    assert.equal(status, undefined);
    assert.equal(nextCalled, true);
    assert.equal(req.user.userId, "u1");
  });

  it("stops after responding to a missing header (does not call next)", () => {
    const { status, nextCalled } = run(undefined);
    assert.equal(status, 401);
    assert.equal(nextCalled, false);
  });
});

describe("auth input validation", () => {
  it("POST /reset without an OTP is rejected", async () => {
    const res = await request(app).post("/api/v1/admin/auth/reset").send({ userid: "u1", password: "newpassword" });
    assert.equal(res.status, 400);
  });

  it("POST /reset rejects non-string (query-injection) values", async () => {
    const res = await request(app)
      .post("/api/v1/admin/auth/reset")
      .send({ userid: { $ne: null }, password: "newpassword", otp: "123456" });
    assert.equal(res.status, 400);
  });

  it("POST /register runs the real controller validation", async () => {
    const res = await request(app).post("/api/v1/admin/auth/register").send({});
    assert.equal(res.status, 400);
    assert.match(res.body.message, /"name" is required/);
  });

  it("POST /signin-password without a body returns 400, not 500", async () => {
    const res = await request(app).post("/api/v1/admin/auth/signin-password");
    assert.equal(res.status, 400);
  });

  it("POST /signin-email without a body returns 400, not 500", async () => {
    const res = await request(app).post("/api/v1/admin/auth/signin-email");
    assert.equal(res.status, 400);
  });
});

describe("camp routes", () => {
  it("GET /get-questions with an invalid year returns a single 400", async () => {
    const res = await request(app).get("/api/camp/get-questions/abc/camp-registration");
    assert.equal(res.status, 400);
    assert.equal(res.body.responseCode, "A10");
  });

  it("POST /submit validates the payload", async () => {
    const res = await request(app).post("/api/camp/submit").send({});
    assert.equal(res.status, 400);
  });
});

describe("roles", () => {
  // Stub the DB lookup requireRole does, so the real middleware runs without MongoDB.
  const UserData = require("../src/models/user.model").default;
  const realFindOne = UserData.findOne;
  const asRole = (role: string) => {
    UserData.findOne = () => ({ select: async () => ({ role, isVerified: true }) });
    return `Bearer ${sign({ userId: `user-${role}`, role })}`;
  };
  const restore = () => {
    UserData.findOne = realFindOne;
  };

  it("registration ignores any role the client sends", () => {
    const { ValidateSignUp } = require("../src/services/auth.service");
    const { error, value } = ValidateSignUp({
      name: "Ama Mensah",
      phone: "0241234567",
      email: "ama@example.com",
      role: "SUPER_ADMIN",
    });
    assert.equal(error, undefined);
    assert.equal(value.role, undefined);
  });

  it("only ADMIN and USER can be assigned (not SUPER_ADMIN or the removed WELFARE)", () => {
    const { validateRoleChange } = require("../src/services/auth.service");
    assert.equal(validateRoleChange({ role: "ADMIN" }).error, undefined);
    assert.ok(validateRoleChange({ role: "SUPER_ADMIN" }).error);
    assert.ok(validateRoleChange({ role: "WELFARE" }).error);
    assert.ok(validateRoleChange({}).error);
  });

  it("a plain USER can't read member data", async () => {
    const res = await request(app).get("/api/members/get-all").set("Authorization", asRole("USER"));
    restore();
    assert.equal(res.status, 403);
  });

  it("a plain USER can't list users", async () => {
    const res = await request(app).get("/api/v1/admin/auth/getusers").set("Authorization", asRole("USER"));
    restore();
    assert.equal(res.status, 403);
  });

  for (const role of ["ADMIN", "USER"]) {
    it(`${role} can't change roles`, async () => {
      const res = await request(app)
        .put("/api/v1/admin/auth/users/someone/role")
        .set("Authorization", asRole(role))
        .send({ role: "ADMIN" });
      restore();
      assert.equal(res.status, 403);
    });
  }

  it("changing roles without a token is rejected", async () => {
    const res = await request(app).put("/api/v1/admin/auth/users/someone/role").send({ role: "ADMIN" });
    assert.equal(res.status, 401);
  });

  it("SUPER_ADMIN gets past the role check (then body validation applies)", async () => {
    const res = await request(app)
      .put("/api/v1/admin/auth/users/someone/role")
      .set("Authorization", asRole("SUPER_ADMIN"))
      .send({ role: "SUPER_ADMIN" });
    restore();
    assert.equal(res.status, 400);
  });

  it("SUPER_ADMIN can't change their own role", async () => {
    const res = await request(app)
      .put("/api/v1/admin/auth/users/user-SUPER_ADMIN/role")
      .set("Authorization", asRole("SUPER_ADMIN"))
      .send({ role: "USER" });
    restore();
    assert.equal(res.status, 400);
    assert.match(res.body.message, /own role/);
  });
});

describe("upcoming birthdays endpoint", () => {
  it("requires a staff login", async () => {
    const res = await request(app).get("/api/members/birthdays/upcoming");
    assert.equal(res.status, 401);
  });
});

describe("camp attendee endpoints", () => {
  for (const path of ["/api/camp/2027/attendees", "/api/camp/2027/attendees/export"]) {
    it(`${path} requires a staff login`, async () => {
      const res = await request(app).get(path);
      assert.equal(res.status, 401);
    });
  }
});

describe("form builder endpoints", () => {
  const UserData = require("../src/models/user.model").default;
  const realFindOne = UserData.findOne;
  const asRole = (role: string) => {
    UserData.findOne = () => ({ select: async () => ({ role, isVerified: true }) });
    return `Bearer ${sign({ userId: `user-${role}`, role, name: role })}`;
  };
  const restore = () => {
    UserData.findOne = realFindOne;
  };

  it("all routes need a login", async () => {
    for (const [method, path] of [
      ["get", "/api/v1/admin/forms"],
      ["get", "/api/v1/admin/forms/meta"],
      ["get", "/api/v1/admin/forms/templates"],
      ["post", "/api/v1/admin/forms"],
      ["put", "/api/v1/admin/forms/camp-registration/2027"],
      ["post", "/api/v1/admin/forms/camp-registration/2027/publish"],
    ] as const) {
      const res = await (request(app) as any)[method](path);
      assert.equal(res.status, 401, `${method} ${path}`);
    }
  });

  it("ADMIN can load builder settings", async () => {
    const meta = await request(app).get("/api/v1/admin/forms/meta").set("Authorization", asRole("ADMIN"));
    restore();
    assert.equal(meta.status, 200);
    assert.ok(meta.body.data.fieldTypes.some((t: any) => t.type === "select" && t.hasOptions));
    assert.ok(meta.body.data.coreFields["camp-registration"].some((f: any) => f.id === "email"));
  });

  it("a leftover WELFARE account is refused", async () => {
    const res = await request(app).get("/api/v1/admin/forms/meta").set("Authorization", asRole("WELFARE"));
    restore();
    assert.equal(res.status, 403);
  });

  it("USER can't see anything", async () => {
    const res = await request(app).get("/api/v1/admin/forms/meta").set("Authorization", asRole("USER"));
    restore();
    assert.equal(res.status, 403);
  });

  it("POST /validate returns problems with paths, or the cleaned schema and warnings", async () => {
    const auth = asRole("ADMIN");
    const bad = await request(app)
      .post("/api/v1/admin/forms/validate")
      .set("Authorization", auth)
      .send({ schema: { formTitle: "T", sections: [] } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.errors[0].path, "sections");

    const good = await request(app)
      .post("/api/v1/admin/forms/validate")
      .set("Authorization", auth)
      .send({ schema: { formTitle: "T", sections: [{ title: "About you", fields: [{ label: "Nickname", type: "text" }] }] } });
    restore();
    assert.equal(good.status, 200);
    assert.equal(good.body.data.schema.sections[0].fields[0].id, "nickname");
    assert.equal(good.body.data.warnings.length, 6); // all six core fields missing
  });

  it("rejects unknown form types and bad years before touching the database", async () => {
    const auth = asRole("ADMIN");
    const a = await request(app).get("/api/v1/admin/forms/retreat/2027").set("Authorization", auth);
    const b = await request(app).get("/api/v1/admin/forms/camp-registration/abc").set("Authorization", auth);
    const c = await request(app)
      .post("/api/v1/admin/forms")
      .set("Authorization", auth)
      .send({ formId: "camp-registration", year: 2027, templateId: "x", copyFromYear: 2026 });
    restore();
    assert.equal(a.status, 400);
    assert.equal(b.status, 400);
    assert.equal(c.status, 400);
  });
});

describe("health check", () => {
  it("GET /health answers without a login", async () => {
    const res = await request(app).get("/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.database, "disconnected"); // no DB in tests
  });
});

describe("user model", () => {
  it("a verified user with no verificationToken is valid (role changes save)", async () => {
    const UserData = (await import("../src/models/user.model")).default;
    const u = new UserData({ name: "A", email: "a@x.com", phone: "+233200000000", role: "ADMIN", user_id: "u", isVerified: true, verificationToken: null });
    await u.validate();
  });
});
