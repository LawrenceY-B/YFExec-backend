process.env.NODE_ENV = "test";
process.env.JWTSECRETKEY = "test-secret";

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import jwt from "jsonwebtoken";
import request from "supertest";
import * as XLSX from "xlsx";
import { app } from "../src/app";
import { CampAttendeesData, campFormData } from "../src/models/camp.model";
import UserData from "../src/models/user.model";
import { CAMPS, buildCampForm } from "../src/scripts/seedFormSchema";
import {
  CampContext,
  allocateRooms,
  attendanceSheets,
  campAge,
  campDays,
  healthList,
  validateRoomPlan,
} from "../src/services/campDocs.service";

const form = buildCampForm(CAMPS[2026]);
let n = 0;
/** A camper aged `age` on 2027-01-07 (birthday on 1 June, well clear of camp). */
const person = (gender: string, age: number | null, extra: Record<string, unknown> = {}) => ({
  details: {
    firstName: `P${++n}`,
    surname: gender === "Male" ? "Mensah" : "Owusu",
    gender,
    dob: age === null ? "" : `${2026 - age}-06-01`,
    phoneNumber: `024${String(n).padStart(7, "0")}`,
    ...extra,
  },
});
const ctx = (attendees: any[], over: Partial<CampContext> = {}): CampContext => ({
  year: 2027,
  form,
  eventStartsOn: "2027-01-07",
  eventEndsOn: "2027-01-10",
  attendees,
  ...over,
});

describe("campAge", () => {
  it("is the age on the camp's first day", () => {
    assert.equal(campAge({ dob: "2009-01-07" }, "2027-01-07"), 18);
    assert.equal(campAge({ dob: "2009-01-08" }, "2027-01-07"), 17);
    assert.equal(campAge({ age: 30 }, "2027-01-07"), 30); // no dob: typed age
  });
});

describe("health list", () => {
  it("lists only people with a condition or allergy, with emergency contacts", () => {
    const doc = healthList(ctx([
      person("Male", 19, { conditions: "Yes", conditionDetails: "Asthma", emergencyName: "Mum", emergencyContact: "0201234567" }),
      person("Female", 22, { allergies: "Yes", allergyDetails: "" }),
      person("Female", 22, { conditions: "No", allergies: "No" }),
    ]));
    assert.equal(doc.people.length, 2);
    assert.deepEqual(doc.totals, { people: 2, conditions: 1, allergies: 1 });
    const asthma = doc.people.find((p) => p.condition === "Asthma")!;
    assert.equal(asthma.emergencyContact.name, "Mum");
    assert.equal(doc.people.find((p) => p.allergy)!.allergy, "Yes (not specified)");
  });
});

describe("attendance", () => {
  it("one column per camp day from the event dates", () => {
    const { days, source } = campDays(ctx([]));
    assert.equal(source, "event");
    assert.deepEqual(days.map((d) => d.label), ["Thu 7 Jan", "Fri 8 Jan", "Sat 9 Jan", "Sun 10 Jan"]);
  });

  it("falls back to the form's day options (not \"All the days\"), then a single Present column", () => {
    const withDays = { ...form, sections: form.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.id === "availability" ? { ...f, options: ["All the days", "Day 1", "Day 2", "Day 3"] } : f)) })) };
    assert.deepEqual(campDays(ctx([], { eventStartsOn: null, form: withDays })).days.map((d) => d.label), ["Day 1", "Day 2", "Day 3"]);
    const noDays = { ...form, sections: form.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => f.id !== "availability") })) };
    assert.deepEqual(campDays(ctx([], { eventStartsOn: null, form: noDays })).days, [{ key: "present", label: "Present" }]);
  });

  it("leaves the question's exclusive options out of the day columns, even when renamed", () => {
    const daysForm = (options: string[], exclusiveOptions?: string[]) => ({
      ...form,
      sections: form.sections.map((s) => ({
        ...s,
        fields: s.fields.map((f) => (f.id === "availability" ? { ...f, options, ...(exclusiveOptions ? { exclusiveOptions } : {}) } : f)),
      })),
    });
    const labels = (f: any) => campDays(ctx([], { eventStartsOn: null, form: f })).days.map((d) => d.label);
    assert.deepEqual(labels(daysForm(["Every day", "Fri", "Sat"], ["Every day"])), ["Fri", "Sat"]);
    // Exclusive options win over the "all" text match: "All-night prayer" is a real day here.
    assert.deepEqual(labels(daysForm(["Whole camp", "All-night prayer", "Sat"], ["Whole camp"])), ["All-night prayer", "Sat"]);
    // Without exclusiveOptions, the old text match still applies.
    assert.deepEqual(labels(daysForm(["All the days", "Fri"])), ["Fri"]);
  });

  it("splits male and female, sorted by surname", () => {
    const doc = attendanceSheets(ctx([person("Female", 20), person("Male", 18, { availability: ["Day 2"] }), person("Male", 25)]));
    assert.equal(doc.male.length, 2);
    assert.equal(doc.female.length, 1);
    assert.deepEqual(Object.keys(doc.male[0]), ["n", "name", "age", "phone"]); // no pre-filled days: ticked by hand
    assert.equal(doc.notStated, undefined);
  });
});

describe("room plan validation", () => {
  it("accepts a normal plan and fills in default rules", () => {
    const r = validateRoomPlan({ rooms: [{ name: "A1", capacity: 4, gender: "male" }] });
    assert.ok("value" in r);
    assert.deepEqual(r.value.rooms, [{ name: "A1", capacity: 4, gender: "Male" }]);
    assert.deepEqual(r.value.rules, { minOlderPerRoom: 1, olderThanAge: 20 });
  });

  it("reports each bad room with its path", () => {
    const r = validateRoomPlan({
      rooms: [{ name: "A1", capacity: 4, gender: "Male" }, { name: "a1", capacity: 0, gender: "dorm" }, { capacity: 3.5, gender: "Female" }],
      rules: { olderThanAge: -1 },
    });
    assert.ok("problems" in r);
    assert.deepEqual(r.problems.map((p) => p.path), ["rooms[1].name", "rooms[1].capacity", "rooms[1].gender", "rooms[2].name", "rooms[2].capacity", "rules.olderThanAge"]);
    assert.ok("problems" in validateRoomPlan({}));
  });
});

describe("room allocation", () => {
  const rooms = (g: "Male" | "Female", ...caps: number[]) => caps.map((capacity, i) => ({ name: `${g[0]}${i + 1}`, capacity, gender: g }));

  it("puts someone over 20 in every room, then fills rooms evenly", () => {
    const men = [person("Male", 25), person("Male", 22), person("Male", 21), ...[15, 16, 17, 17, 18, 19].map((a) => person("Male", a))];
    const doc = allocateRooms(ctx(men), rooms("Male", 3, 3, 3));
    for (const room of doc.rooms) {
      assert.equal(room.occupants.length, 3, room.name);
      assert.equal(room.occupants.filter((p) => p.older).length, 1, room.name);
      assert.ok(room.meetsRules);
    }
    assert.deepEqual(doc.unplaced, []);
    assert.deepEqual(doc.warnings, []);
  });

  it("exactly 20 doesn't count as over 20", () => {
    const doc = allocateRooms(ctx([person("Female", 20), person("Female", 16)]), rooms("Female", 4));
    assert.equal(doc.rooms[0].meetsRules, false);
    assert.match(doc.warnings.join(" "), /Only 0 female campers are over 20/);
  });

  it("never mixes genders, and reports shortages", () => {
    const doc = allocateRooms(
      ctx([person("Male", 30), person("Male", 17), person("Male", 16), person("Female", 24), person("Not stated", 20)]),
      [...rooms("Male", 2), ...rooms("Female", 3)]
    );
    assert.ok(doc.rooms.every((r) => r.occupants.length === 0 || r.gender === (r.name.startsWith("M") ? "Male" : "Female")));
    assert.deepEqual(doc.unplaced.map((p) => p.reason).sort(), ["Gender not given", "No bed left"]);
    assert.match(doc.warnings.join(" | "), /Male rooms have 2 beds for 3 campers: 1 more needed/);
    assert.match(doc.warnings.join(" | "), /1 campers didn't give their gender/);
    assert.equal(doc.rooms[0].occupants[0].age, 30); // the over-20 is placed before the beds run out
  });

  it("spreads several older campers across rooms rather than stacking them", () => {
    const doc = allocateRooms(ctx([person("Male", 40), person("Male", 35), person("Male", 16), person("Male", 15)]), rooms("Male", 5, 5));
    assert.deepEqual(doc.rooms.map((r) => r.occupants.filter((p) => p.older).length), [1, 1]);
  });

  it("minOlderPerRoom can be raised or turned off", () => {
    const people = [person("Male", 30), person("Male", 28), person("Male", 16), person("Male", 15)];
    assert.deepEqual(allocateRooms(ctx(people), rooms("Male", 4, 4), { minOlderPerRoom: 2, olderThanAge: 20 }).rooms.map((r) => r.meetsRules), [true, false]);
    assert.deepEqual(allocateRooms(ctx(people), rooms("Male", 4, 4), { minOlderPerRoom: 0, olderThanAge: 20 }).warnings, []);
  });
});

/* ---------- endpoints (DB stubbed) ---------- */

const real = { userFindOne: UserData.findOne, formFindOne: campFormData.findOne, find: CampAttendeesData.find };
afterEach(() => {
  UserData.findOne = real.userFindOne;
  campFormData.findOne = real.formFindOne;
  CampAttendeesData.find = real.find;
});
const staff = (role = "ADMIN") => {
  (UserData as any).findOne = () => ({ select: async () => ({ role, isVerified: true }) });
  return `Bearer ${jwt.sign({ userId: "u1" }, "test-secret", { algorithm: "HS512", expiresIn: "1h" })}`;
};
const stubYear = (attendees: any[]) => {
  (campFormData as any).findOne = () => ({ lean: async () => ({ year: 2027, formId: "camp-registration", schema: form, eventStartsOn: "2027-01-07", eventEndsOn: "2027-01-10" }) });
  (CampAttendeesData as any).find = () => ({ select: () => ({ lean: async () => attendees }) });
};
const binary = (res: any, cb: any) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};

describe("docs endpoints", () => {
  const campers = [person("Male", 25, { conditions: "Yes", conditionDetails: "Asthma" }), person("Male", 16), person("Female", 21)];

  it("are staff only", async () => {
    for (const path of ["/api/camp/2027/docs", "/api/camp/2027/docs/health", "/api/camp/2027/docs/attendance"]) {
      assert.equal((await request(app).get(path)).status, 401, path);
      assert.equal((await request(app).get(path).set("Authorization", staff("USER"))).status, 403, path);
    }
    assert.equal((await request(app).post("/api/camp/2027/docs/rooms").send({})).status, 401);
  });

  it("overview gives counts, days and the default room rules", async () => {
    const auth = staff();
    stubYear(campers);
    const res = await request(app).get("/api/camp/2027/docs").set("Authorization", auth);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.registrations, { total: 3, male: 2, female: 1, notStated: 0 });
    assert.equal(res.body.data.health.people, 1);
    assert.equal(res.body.data.days.length, 4);
    assert.deepEqual(res.body.data.roomRules, { minOlderPerRoom: 1, olderThanAge: 20 });
  });

  it("health and attendance download as workbooks", async () => {
    const auth = staff();
    stubYear(campers);
    const health = await request(app).get("/api/camp/2027/docs/health?format=xlsx").set("Authorization", auth).buffer(true).parse(binary);
    assert.equal(health.status, 200);
    assert.match(health.headers["content-disposition"], /camp_2027_health\.xlsx/);
    const hb = XLSX.read(health.body);
    assert.match(JSON.stringify(XLSX.utils.sheet_to_json(hb.Sheets.Health, { header: 1 })), /Asthma/);

    stubYear(campers);
    const att = await request(app).get("/api/camp/2027/docs/attendance?format=xlsx").set("Authorization", auth).buffer(true).parse(binary);
    const ab = XLSX.read(att.body);
    assert.deepEqual(ab.SheetNames, ["Male", "Female"]);
    const header = (XLSX.utils.sheet_to_json(ab.Sheets.Male, { header: 1 }) as any[][])[2];
    assert.deepEqual(header, ["#", "Name", "Age", "Phone", "Thu 7 Jan", "Fri 8 Jan", "Sat 9 Jan", "Sun 10 Jan"]);
    const firstRow = (XLSX.utils.sheet_to_json(ab.Sheets.Male, { header: 1, defval: "" }) as any[][])[3];
    assert.deepEqual(firstRow.slice(4), ["", "", "", ""]); // every day blank
  });

  it("room plan: 400 with paths for a bad body (before touching the DB)", async () => {
    const res = await request(app)
      .post("/api/camp/2027/docs/rooms")
      .set("Authorization", staff())
      .send({ rooms: [{ name: "A", capacity: 4, gender: "mixed" }] });
    assert.equal(res.status, 400);
    assert.equal(res.body.errors[0].path, "rooms[0].gender");
  });

  it("room plan: JSON draft, and the same plan as a workbook", async () => {
    const auth = staff();
    const body = { rooms: [{ name: "Boys 1", capacity: 3, gender: "Male" }, { name: "Girls 1", capacity: 4, gender: "Female" }] };
    stubYear(campers);
    const res = await request(app).post("/api/camp/2027/docs/rooms").set("Authorization", auth).send(body);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.rooms.map((r: any) => [r.name, r.occupants.length, r.meetsRules]), [["Boys 1", 2, true], ["Girls 1", 1, true]]);

    stubYear(campers);
    const x = await request(app).post("/api/camp/2027/docs/rooms?format=xlsx").set("Authorization", auth).send(body).buffer(true).parse(binary);
    const rows = XLSX.utils.sheet_to_json(XLSX.read(x.body).Sheets.Rooms, { header: 1 }) as any[][];
    assert.equal(rows[3][0], "Boys 1");
  });
});

describe("a stored registration with no answers", () => {
  const broken = { submittedAt: new Date("2025-10-10T11:57:39Z") }; // no details at all
  const good = person("Female", 22, { conditions: "Yes", conditionDetails: "Asthma" });

  it("doesn't break the attendee list, export or any document", async () => {
    const auth = staff();
    const gets = [
      "/api/camp/2027/attendees",
      "/api/camp/2027/attendees/export",
      "/api/camp/2027/docs",
      "/api/camp/2027/docs/health",
      "/api/camp/2027/docs/attendance",
      "/api/camp/2027/docs/attendance?format=xlsx",
    ];
    for (const path of gets) {
      stubYear([broken, good]);
      const res = await request(app).get(path).set("Authorization", auth).buffer(true).parse(binary);
      assert.equal(res.status, 200, path);
    }
    stubYear([broken, good]);
    const rooms = await request(app)
      .post("/api/camp/2027/docs/rooms")
      .set("Authorization", auth)
      .send({ rooms: [{ name: "G1", capacity: 4, gender: "Female" }] });
    assert.equal(rooms.status, 200);
    assert.equal(rooms.body.data.unplaced[0].reason, "Gender not given");

    stubYear([broken, good]);
    const overview = await request(app).get("/api/camp/2027/docs").set("Authorization", auth);
    assert.deepEqual(overview.body.data.registrations, { total: 2, male: 0, female: 1, notStated: 1 });
  });
});

describe("POST /submit with no answers", () => {
  const stubForm = (schema: any) =>
    ((campFormData as any).findOne = () => ({ lean: async () => ({ year: 2027, formId: "camp-registration", schema, status: "published", opensAt: null, closesAt: null }) }));

  it("lists the required fields", async () => {
    stubForm(form);
    const res = await request(app).post("/api/camp/submit").send({ formId: "camp-registration", year: 2027, details: {} });
    assert.equal(res.status, 400);
    assert.ok(res.body.errors.some((e: any) => e.path === "firstName"));
  });

  it("is rejected even when the form has no required questions", async () => {
    stubForm({ formTitle: "T", sections: [{ id: "s", title: "S", fields: [{ id: "note", label: "Note", type: "text" }] }] });
    const res = await request(app)
      .post("/api/camp/submit")
      .send({ formId: "camp-registration", year: 2027, details: { note: "   ", unknown: "x" } });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, "Please answer the questions before submitting");
  });
});
