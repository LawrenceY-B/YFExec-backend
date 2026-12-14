import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as XLSX from "xlsx";
import { buildCampForm, CAMPS } from "../src/scripts/seedFormSchema";
import { missingCoreFields, normaliseFormStructure } from "../src/services/formBuilder.service";
import { buildCampAttendeesWorkbook, summarise } from "../src/services/campExport.service";

const form = buildCampForm(CAMPS[2026]);

const attendee = (firstName: string, surname: string, gender: string, age: number, extra: Record<string, unknown> = {}) => ({
  details: {
    firstName,
    surname,
    gender,
    age,
    dob: "2005-05-05",
    phoneNumber: "0241234567",
    email: `${firstName.toLowerCase()}@example.com`,
    firstTime: "No",
    availability: ["All the days"],
    conditions: "No",
    allergies: "No",
    support: "No",
    homeChurch: "LIC",
    declaration: ["Yes, I do"],
    emergencyName: "Parent",
    emergencyRelation: "Mother",
    emergencyContact: "0200000000",
    ...extra,
  },
  submittedAt: new Date("2025-12-01T10:00:00Z"),
});

const attendees = [
  attendee("Kofi", "Boateng", "Male", 19, { firstTime: "Yes" }),
  attendee("Ama", "Asante", "Female", 16, { conditions: "Yes", conditionDetails: "Asthma" }),
  attendee("Yaw", "Appiah", "Male", 15, { availability: ["1st January, 2026", "2nd January, 2026"] }),
  attendee("Esi", "Owusu", "Female", 22, { allergies: "Yes", support: "Yes", supportAmount: 200, homeChurch: "Other" }),
  attendee("Abena", "Mensah", "female", 20), // lower-case gender still counts as Female
];

const read = (buf: Buffer) => XLSX.read(buf, { type: "buffer" });
const rows = (wb: XLSX.WorkBook, name: string) => XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[name]);

describe("camp attendee export", () => {
  const wb = read(buildCampAttendeesWorkbook(2026, attendees, form));

  it("has the expected sheets, Male and Female first after the summary", () => {
    assert.deepEqual(wb.SheetNames, ["Summary", "Male", "Female", "Medical & Allergies", "Under 18", "All"]);
  });

  it("splits attendees by gender, sorted by surname", () => {
    assert.deepEqual(rows(wb, "Male").map((r) => r["Surname"]), ["Appiah", "Boateng"]);
    assert.deepEqual(rows(wb, "Female").map((r) => r["Surname"]), ["Asante", "Mensah", "Owusu"]);
  });

  it("uses the form's question labels as column headers, in form order", () => {
    const headers = Object.keys(rows(wb, "All")[0]);
    assert.deepEqual(headers.slice(0, 4), ["#", "First Name", "Surname", "Other Name(s)"]);
    assert.ok(headers.includes("Do you have any condition(s) that require monitoring and medication?"));
    assert.ok(!headers.includes("Timestamp"));
  });

  it("joins multi-select answers", () => {
    const yaw = rows(wb, "Male").find((r) => r["First Name"] === "Yaw")!;
    assert.equal(yaw["On what days will you be available to participate at Camp?"], "1st January, 2026, 2nd January, 2026");
  });

  it("lists only people with conditions or allergies on the medical sheet, with emergency contacts", () => {
    const medical = rows(wb, "Medical & Allergies");
    assert.deepEqual(medical.map((r) => r["Name"]), ["Ama Asante", "Esi Owusu"]);
    assert.equal(medical[0]["Condition"], "Asthma");
    assert.equal(medical[1]["Allergy"], "Yes (not specified)");
    assert.equal(medical[0]["Emergency number"], "0200000000");
  });

  it("lists under-18s separately", () => {
    assert.deepEqual(rows(wb, "Under 18").map((r) => r["First Name"]), ["Yaw", "Ama"]);
  });

  it("summarises the numbers organisers need", () => {
    const s = summarise(attendees, form);
    assert.equal(s.total, 5);
    assert.equal(s.male, 2);
    assert.equal(s.female, 3);
    assert.deepEqual(s.minors, { total: 2, male: 1, female: 1 });
    assert.equal(s.firstTimers, 1);
    assert.equal(s.needSupport, 1);
    assert.equal(s.supportRequested, 200);
    assert.equal(s.otherChurch, 1);
    assert.deepEqual(
      s.availability.map((d) => d.count),
      [4, 1, 1, 0] // All the days, 1st, 2nd, 3rd
    );
  });

  it("counts a full-duration camper on every day (2027 layout)", () => {
    const form2027 = CAMPS[2027].build!(CAMPS[2027]);
    const people = [
      { details: { fullDuration: "Yes", availability: [] } },
      { details: { fullDuration: "No", availability: ["Friday 8th January, 2027"] } },
    ] as unknown as Parameters<typeof summarise>[0];
    assert.deepEqual(summarise(people, form2027).availability.map((d) => d.count), [1, 2, 1, 1]);
  });

  it("still produces a workbook with no registrations", () => {
    const empty = read(buildCampAttendeesWorkbook(2027, [], form));
    assert.deepEqual(empty.SheetNames, ["Summary", "Male", "Female", "Medical & Allergies", "Under 18", "All"]);
  });
});

describe("camp form generator", () => {
  const camp2027 = {
    year: 2027,
    startDate: "2027-01-01",
    endDate: "2027-01-04",
    whatsappLink: "https://chat.whatsapp.com/example",
    prospectusUrl: "https://example.com/prospectus",
  };

  it("builds the dates, bus note and links from the config", () => {
    const f = buildCampForm(camp2027);
    const fields = f.sections.flatMap((s) => s.fields);
    const availability = fields.find((x) => x.id === "availability")!;
    assert.equal(f.formTitle, "LIC Camp 2027 Registration Form");
    assert.deepEqual(availability.options, ["All the days", "1st January, 2027", "2nd January, 2027", "3rd January, 2027"]);
    assert.match(availability.description!, /Friday, 1st January, 2027 and return to LIC on Monday, 4th January, 2027/);
    assert.equal(fields.find((x) => x.id === "whatsappGroup")!.link, camp2027.whatsappLink);
    assert.equal(f.prospectusUrl, camp2027.prospectusUrl);
    assert.ok(!JSON.stringify(f).includes("2026"));
  });

  it("refuses to build while details are still TODO", () => {
    assert.throws(() => buildCampForm({ ...camp2027, whatsappLink: "TODO: link" }), /fill in/);
  });

  it("builds the 2027 form from the Google Form layout", () => {
    const f = CAMPS[2027].build!(CAMPS[2027]);
    const fields = f.sections.flatMap((s) => s.fields);
    const byId = (id: string) => fields.find((x) => x.id === id)!;
    assert.equal(f.formTitle, "LIC Youth Camp 2027 registration");
    assert.deepEqual(f.sections.map((s) => s.title), [
      "Personal details", "Camp participation", "Camp expectations", "Camp T-shirt details",
      "God bless you for registering for LIC Youth Camp 2027",
    ]);
    assert.match(f.description!, /Date: Thursday 7th to Sunday 10th January, 2027/);
    assert.match(f.description!, /Venue: Hephzibah/);
    assert.deepEqual(byId("availability").options, [
      "Thursday 7th January, 2027", "Friday 8th January, 2027", "Saturday 9th January, 2027", "Sunday 10th January, 2027",
    ]);
    assert.deepEqual(byId("availability").showIf, { fieldId: "fullDuration", anyOf: ["No"] });
    assert.ok(!byId("age"));
    assert.equal(normaliseFormStructure(f).problems.length, 0);
    assert.deepEqual(missingCoreFields("camp-registration", f), []);
    assert.ok(!JSON.stringify(f).includes("2026"));
  });

  it("rejects bad dates", () => {
    assert.throws(() => buildCampForm({ ...camp2027, endDate: "2026-12-31" }), /endDate must be after/);
    assert.throws(() => buildCampForm({ ...camp2027, startDate: "1/1/2027" }), /Invalid date/);
  });
});
