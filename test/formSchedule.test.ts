process.env.NODE_ENV = "test";
process.env.JWTSECRETKEY = "test-secret";

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import jwt from "jsonwebtoken";
import request from "supertest";
import { app } from "../src/app";
import { CampAttendeesData, campFormData } from "../src/models/camp.model";
import UserData from "../src/models/user.model";
import { buildCampForm, CAMPS } from "../src/scripts/seedFormSchema";
import {
  publishScheduleProblems,
  registrationState,
  unavailableBody,
  validateSchedule,
} from "../src/services/formSchedule.service";

const T = (iso: string) => new Date(iso);
const NOW = T("2026-12-03T12:00:00.000Z");
const schema = buildCampForm(CAMPS[2026]);

describe("registrationState", () => {
  const opensAt = T("2026-12-01T08:00:00.000Z");
  const closesAt = T("2026-12-20T23:59:00.000Z");
  const published = { status: "published" as const, opensAt, closesAt };

  it("draft and closed follow status regardless of dates", () => {
    assert.equal(registrationState({ status: "draft", opensAt, closesAt }, NOW), "draft");
    assert.equal(registrationState({ status: "closed", opensAt, closesAt }, NOW), "closed");
  });

  it("is scheduled until exactly opensAt, then open", () => {
    assert.equal(registrationState(published, T("2026-12-01T07:59:59.999Z")), "scheduled");
    assert.equal(registrationState(published, T("2026-12-01T08:00:00.000Z")), "open");
  });

  it("is open until just before closesAt, then ended from exactly closesAt", () => {
    assert.equal(registrationState(published, T("2026-12-20T23:58:59.999Z")), "open");
    assert.equal(registrationState(published, T("2026-12-20T23:59:00.000Z")), "ended");
  });

  it("null dates mean open from publishing and until Close", () => {
    assert.equal(registrationState({ status: "published", opensAt: null, closesAt: null }, NOW), "open");
  });
});

describe("validateSchedule", () => {
  const none = { closesAt: null };

  it("accepts ISO dates with a timezone, and null", () => {
    const r = validateSchedule({ opensAt: "2026-12-01T08:00:00.000Z", closesAt: "2026-12-20T23:59:00+00:00" }, none, NOW);
    assert.equal(r.value?.closesAt?.toISOString(), "2026-12-20T23:59:00.000Z");
    assert.deepEqual(validateSchedule({ opensAt: null, closesAt: null }, none, NOW).value, { opensAt: null, closesAt: null });
  });

  it("requires both keys and rejects bad or zone-less dates", () => {
    const paths = (b: object) => validateSchedule(b, none, NOW).problems.map((p) => p.path);
    assert.deepEqual(paths({ closesAt: null }), ["opensAt"]);
    assert.deepEqual(paths({ opensAt: "2026-12-20", closesAt: "tomorrow" }), ["opensAt", "closesAt"]);
    assert.deepEqual(paths({ opensAt: "2026-12-20T10:00:00", closesAt: null }), ["opensAt"]); // no timezone
  });

  it("closesAt must be after opensAt", () => {
    const r = validateSchedule({ opensAt: "2026-12-21T00:00:00Z", closesAt: "2026-12-20T00:00:00Z" }, none, NOW);
    assert.deepEqual(r.problems.map((p) => p.path), ["closesAt"]);
  });

  it("a new closesAt can't be in the past", () => {
    const r = validateSchedule({ opensAt: null, closesAt: "2026-12-02T00:00:00Z" }, none, NOW);
    assert.match(r.problems[0].message, /can't be in the past/);
  });

  it("an unchanged past closesAt is allowed (editing opensAt on an ended form)", () => {
    const stored = { closesAt: T("2026-12-02T00:00:00.000Z") };
    const r = validateSchedule({ opensAt: "2026-11-01T00:00:00Z", closesAt: "2026-12-02T00:00:00.000Z" }, stored, NOW);
    assert.deepEqual(r.problems, []);
  });
});

describe("publishScheduleProblems and unavailableBody", () => {
  it("blocks publishing once closesAt has passed", () => {
    assert.equal(publishScheduleProblems({ closesAt: T("2026-12-03T11:59:59Z") }, NOW)[0].path, "closesAt");
    assert.deepEqual(publishScheduleProblems({ closesAt: T("2026-12-04T00:00:00Z") }, NOW), []);
    assert.deepEqual(publishScheduleProblems({ closesAt: null }, NOW), []);
  });

  it("explains why registration isn't open", () => {
    const opensAt = T("2026-12-10T08:00:00Z");
    const closesAt = T("2026-12-02T00:00:00Z");
    assert.equal(unavailableBody({ status: "published", opensAt: null, closesAt: null }, NOW), null);
    assert.deepEqual(unavailableBody({ status: "published", opensAt, closesAt: null }, NOW), {
      reason: "not_open_yet",
      message: "Registration opens on 10 December 2026",
      opensAt: "2026-12-10T08:00:00.000Z",
    });
    assert.equal(unavailableBody({ status: "published", opensAt: null, closesAt }, NOW)?.reason, "ended");
    assert.equal(unavailableBody({ status: "published", opensAt: null, closesAt }, NOW)?.closedAt, "2026-12-02T00:00:00.000Z");
    assert.equal(unavailableBody({ status: "draft", opensAt: null, closesAt: null }, NOW)?.reason, "not_published");
    assert.equal(unavailableBody(null, NOW)?.reason, "not_published");
  });
});

/* ---- Endpoint tests: the real app, with the few DB calls stubbed (no MongoDB needed). ---- */

const real = {
  userFindOne: UserData.findOne,
  findOne: campFormData.findOne,
  findOneAndUpdate: campFormData.findOneAndUpdate,
  exists: campFormData.exists,
  save: campFormData.prototype.save,
  count: CampAttendeesData.countDocuments,
};
afterEach(() => {
  UserData.findOne = real.userFindOne;
  campFormData.findOne = real.findOne;
  campFormData.findOneAndUpdate = real.findOneAndUpdate;
  campFormData.exists = real.exists;
  campFormData.prototype.save = real.save;
  CampAttendeesData.countDocuments = real.count;
});

const query = (doc: unknown) => {
  const q: any = { lean: async () => doc, select: () => q, sort: () => q };
  return q;
};
const admin = () => {
  (UserData as any).findOne = () => ({ select: async () => ({ role: "ADMIN", isVerified: true }) });
  return `Bearer ${jwt.sign({ userId: "u1", name: "Ama" }, "test-secret", { algorithm: "HS512", expiresIn: "1h" })}`;
};
const future = (days: number) => new Date(Date.now() + days * 86_400_000);
const formDoc = (over: Record<string, unknown> = {}) => ({
  formId: "camp-registration",
  year: 2027,
  schema,
  status: "published",
  isActive: true,
  version: 7,
  opensAt: null,
  closesAt: null,
  ...over,
});

describe("PUT /:formId/:year/schedule", () => {
  it("saves the dates, bumps the version and returns the full form", async () => {
    const auth = admin();
    let update: any;
    (campFormData as any).findOne = () => query(formDoc());
    (campFormData as any).findOneAndUpdate = (filter: any, u: any) => {
      update = { filter, u };
      return query(formDoc({ ...u.$set, version: 8 }));
    };
    (CampAttendeesData as any).countDocuments = async () => 3;

    const closesAt = future(10).toISOString();
    const res = await request(app)
      .put("/api/v1/admin/forms/camp-registration/2027/schedule")
      .set("Authorization", auth)
      .send({ opensAt: null, closesAt, version: 7 });

    assert.equal(res.status, 200);
    assert.equal(update.filter.version, 7);
    assert.deepEqual(update.u.$inc, { version: 1 });
    assert.equal(update.u.$set.updatedBy, "Ama");
    assert.equal(res.body.data.version, 8);
    assert.equal(res.body.data.closesAt, closesAt);
    assert.equal(res.body.data.registrationState, "open");
    assert.equal(res.body.data.submissions, 3);
  });

  it("409 with currentVersion on a stale version", async () => {
    const auth = admin();
    (campFormData as any).findOne = () => query(formDoc({ version: 9, updatedBy: "Kofi" }));
    const res = await request(app)
      .put("/api/v1/admin/forms/camp-registration/2027/schedule")
      .set("Authorization", auth)
      .send({ opensAt: null, closesAt: null, version: 7 });
    assert.equal(res.status, 409);
    assert.equal(res.body.currentVersion, 9);
    assert.equal(res.body.updatedBy, "Kofi");
  });

  it("400 with paths for invalid schedules", async () => {
    const auth = admin();
    (campFormData as any).findOne = () => query(formDoc());
    const res = await request(app)
      .put("/api/v1/admin/forms/camp-registration/2027/schedule")
      .set("Authorization", auth)
      .send({ opensAt: future(5).toISOString(), closesAt: future(2).toISOString(), version: 7 });
    assert.equal(res.status, 400);
    assert.equal(res.body.errors[0].path, "closesAt");
  });

  it("requires a version", async () => {
    const res = await request(app)
      .put("/api/v1/admin/forms/camp-registration/2027/schedule")
      .set("Authorization", admin())
      .send({ opensAt: null, closesAt: null });
    assert.equal(res.status, 400);
  });
});

describe("publish with a past deadline", () => {
  it("400 on closesAt", async () => {
    const auth = admin();
    (campFormData as any).findOne = () => query(formDoc({ status: "closed", closesAt: future(-1) }));
    const res = await request(app).post("/api/v1/admin/forms/camp-registration/2027/publish").set("Authorization", auth);
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.errors, [
      { path: "closesAt", message: "The closing date has passed. Change or clear it before publishing." },
    ]);
  });
});

describe("creating a form", () => {
  it("copying last year's form starts with no dates", async () => {
    const auth = admin();
    let saved: any;
    (campFormData as any).exists = async () => null;
    (campFormData as any).findOne = () =>
      query(formDoc({ year: 2026, opensAt: future(-400), closesAt: future(-330) }));
    (campFormData as any).prototype.save = async function () {
      saved = this;
      return this;
    };
    const res = await request(app)
      .post("/api/v1/admin/forms")
      .set("Authorization", auth)
      .send({ formId: "camp-registration", year: 2027, copyFromYear: 2026 });
    assert.equal(res.status, 201);
    assert.equal(saved.opensAt, null);
    assert.equal(saved.closesAt, null);
    assert.equal(res.body.data.registrationState, "draft");
    assert.equal(res.body.data.opensAt, null);
  });
});

describe("public endpoints", () => {
  it("get-questions returns the dates while open", async () => {
    const closesAt = future(10);
    (campFormData as any).findOne = () => query(formDoc({ closesAt }));
    const res = await request(app).get("/api/camp/get-questions/2027/camp-registration");
    assert.equal(res.status, 200);
    assert.equal(res.body.data.closesAt, closesAt.toISOString());
    assert.equal(res.body.data.opensAt, null);
    assert.equal(res.body.data.formTitle, "LIC Camp 2026 Registration Form");
  });

  it("get-questions 404s with a reason when not open yet, ended or unpublished", async () => {
    const opensAt = future(5);
    (campFormData as any).findOne = () => query(formDoc({ opensAt }));
    let res = await request(app).get("/api/camp/get-questions/2027/camp-registration");
    assert.equal(res.status, 404);
    assert.equal(res.body.responseCode, "A04");
    assert.equal(res.body.reason, "not_open_yet");
    assert.equal(res.body.opensAt, opensAt.toISOString());

    (campFormData as any).findOne = () => query(formDoc({ closesAt: future(-1) }));
    res = await request(app).get("/api/camp/get-questions/2027/camp-registration");
    assert.equal(res.body.reason, "ended");
    assert.ok(res.body.closedAt);

    (campFormData as any).findOne = () => query(formDoc({ status: "draft" }));
    res = await request(app).get("/api/camp/get-questions/2027/camp-registration");
    assert.equal(res.body.reason, "not_published");

    (campFormData as any).findOne = () => query(null);
    res = await request(app).get("/api/camp/get-questions/2027/camp-registration");
    assert.equal(res.status, 404);
    assert.equal(res.body.reason, "not_published");
  });

  it("submit is rejected after closesAt, with the same body", async () => {
    const closesAt = future(-0.001); // a minute or so ago
    (campFormData as any).findOne = () => query(formDoc({ closesAt }));
    const res = await request(app)
      .post("/api/camp/submit")
      .send({ formId: "camp-registration", year: 2027, details: { firstName: "Ama" } });
    assert.equal(res.status, 404);
    assert.equal(res.body.reason, "ended");
    assert.equal(res.body.closedAt, closesAt.toISOString());
  });
});

describe("camp dates", () => {
  const current = { closesAt: null, eventStartsOn: null, eventEndsOn: null };

  it("are optional on the schedule body: omitted means unchanged, null clears", () => {
    const omitted = validateSchedule({ opensAt: null, closesAt: null }, current, NOW);
    assert.deepEqual(omitted.value, { opensAt: null, closesAt: null });
    const set = validateSchedule(
      { opensAt: null, closesAt: null, eventStartsOn: "2027-01-01", eventEndsOn: "2027-01-04" },
      current,
      NOW
    );
    assert.equal(set.value?.eventStartsOn, "2027-01-01");
    assert.equal(set.value?.eventEndsOn, "2027-01-04");
    const cleared = validateSchedule({ opensAt: null, closesAt: null, eventStartsOn: null }, current, NOW);
    assert.equal(cleared.value?.eventStartsOn, null);
  });

  it("must be real YYYY-MM-DD dates, ending on or after the start", () => {
    const paths = (b: object, cur: any = current) =>
      validateSchedule({ opensAt: null, closesAt: null, ...b }, cur, NOW).problems.map((p) => p.path);
    assert.deepEqual(paths({ eventStartsOn: "2027-02-30" }), ["eventStartsOn"]);
    assert.deepEqual(paths({ eventEndsOn: "1 Jan 2027" }), ["eventEndsOn"]);
    assert.deepEqual(paths({ eventStartsOn: "2027-01-04", eventEndsOn: "2027-01-01" }), ["eventEndsOn"]);
    assert.deepEqual(paths({ eventStartsOn: "2027-01-01", eventEndsOn: "2027-01-01" }), []); // one-day camp
    assert.deepEqual(paths({ eventEndsOn: "2026-12-31" }, { ...current, eventStartsOn: "2027-01-01" }), ["eventEndsOn"]);
  });

  it("formats nicely for emails", () => {
    const { formatCampDates } = require("../src/services/formSchedule.service");
    assert.equal(formatCampDates("2027-01-01", "2027-01-04"), "Friday 1 – Monday 4 January 2027");
    assert.equal(formatCampDates("2026-12-31", "2027-01-03"), "Thursday 31 December 2026 – Sunday 3 January 2027");
    assert.equal(formatCampDates("2027-03-30", "2027-04-02"), "Tuesday 30 March – Friday 2 April 2027");
    assert.equal(formatCampDates("2027-01-02", null), "Saturday 2 January 2027");
    assert.equal(formatCampDates(null, null), null);
  });

  it("are returned by the public form and staff endpoints", async () => {
    (campFormData as any).findOne = () => query(formDoc({ eventStartsOn: "2027-01-01", eventEndsOn: "2027-01-04" }));
    const pub = await request(app).get("/api/camp/get-questions/2027/camp-registration");
    assert.equal(pub.body.data.eventStartsOn, "2027-01-01");
    assert.equal(pub.body.data.eventEndsOn, "2027-01-04");

    const auth = admin();
    (CampAttendeesData as any).countDocuments = async () => 0;
    const staff = await request(app).get("/api/v1/admin/forms/camp-registration/2027").set("Authorization", auth);
    assert.equal(staff.body.data.eventStartsOn, "2027-01-01");
  });

  it("are saved through the schedule endpoint", async () => {
    const auth = admin();
    let set: any;
    (campFormData as any).findOne = () => query(formDoc());
    (campFormData as any).findOneAndUpdate = (_f: any, u: any) => {
      set = u.$set;
      return query(formDoc({ ...u.$set, version: 8 }));
    };
    (CampAttendeesData as any).countDocuments = async () => 0;
    const res = await request(app)
      .put("/api/v1/admin/forms/camp-registration/2027/schedule")
      .set("Authorization", auth)
      .send({ opensAt: null, closesAt: null, eventStartsOn: "2027-01-01", eventEndsOn: "2027-01-04", version: 7 });
    assert.equal(res.status, 200);
    assert.equal(set.eventStartsOn, "2027-01-01");
    assert.equal(res.body.data.eventEndsOn, "2027-01-04");
  });

  it("copying a form clears them", async () => {
    const auth = admin();
    let saved: any;
    (campFormData as any).exists = async () => null;
    (campFormData as any).findOne = () => query(formDoc({ year: 2026, eventStartsOn: "2026-01-01", eventEndsOn: "2026-01-04" }));
    (campFormData as any).prototype.save = async function () {
      saved = this;
      return this;
    };
    await request(app).post("/api/v1/admin/forms").set("Authorization", auth).send({ formId: "camp-registration", year: 2027, copyFromYear: 2026 });
    assert.equal(saved.eventStartsOn, null);
    assert.equal(saved.eventEndsOn, null);
  });
});

describe("validateSchedule minAge", () => {
  const current = { closesAt: null, eventStartsOn: null, eventEndsOn: null };
  it("accepts a whole number, clears with null and keeps it when omitted", () => {
    assert.equal(validateSchedule({ opensAt: null, closesAt: null, minAge: 11 }, current, NOW).value?.minAge, 11);
    assert.equal(validateSchedule({ opensAt: null, closesAt: null, minAge: null }, current, NOW).value?.minAge, null);
    assert.ok(!("minAge" in validateSchedule({ opensAt: null, closesAt: null }, current, NOW).value!));
  });
  it("rejects anything else", () => {
    for (const bad of [0, 11.5, 100, "11"])
      assert.equal(validateSchedule({ opensAt: null, closesAt: null, minAge: bad }, current, NOW).problems[0]?.path, "minAge");
  });
});
