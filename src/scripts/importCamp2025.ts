/**
 * One-off import of the Camp 2025 Google Form responses (an .xlsx export) into the database:
 * creates a closed "Camp 2025" form and one registration per person.
 *
 * Usage:
 *   npx tsx src/scripts/importCamp2025.ts "<path to responses.xlsx>"          # dry run: prints a report
 *   npx tsx src/scripts/importCamp2025.ts "<path to responses.xlsx>" --write  # writes to DB_URL
 *
 * Refuses to write if Camp 2025 already has a form or registrations, so it can't import twice.
 */
import "dotenv/config";
import mongoose from "mongoose";
import * as XLSX from "xlsx";
import { CampFormSchema } from "../interfaces/camp";
import { CampAttendeesData, campFormData } from "../models/camp.model";
import { buildCampForm } from "./seedFormSchema";

const YEAR = 2025;
const FORM_ID = "camp-registration";
const START = "2025-01-02";
const END = "2025-01-05";
const CAMP_START = new Date(`${START}T00:00:00Z`);

// Spreadsheet column -> form field id.
const COLUMNS = {
  timestamp: 0, firstName: 1, surname: 2, otherNames: 3, gender: 4, age: 5, phoneNumber: 6, whatsappNumber: 7, dob: 8,
  email: 9, firstTime: 10, availability: 11, conditions: 12, conditionDetails: 13, allergies: 14, allergyDetails: 15,
  emergencyName: 16, emergencyRelation: 17, expectation: 18, emergencyContact: 19, bibleQuestion: 20, homeChurch: 21,
  occupation: 22, workplace: 23, residence: 24, cellGroupName: 25, isMember: 26, declaration: 27, comments: 28,
  support: 29, supportAmount: 30, whatsappGroup: 31,
} as const;

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v).trim());
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The 2025 form: the standard camp form with 2025's dates, all four days, and 2025's single group question. */
export const camp2025Form = (): CampFormSchema => {
  const form = buildCampForm({ year: YEAR, startDate: START, endDate: END, whatsappLink: "https://chat.whatsapp.com/H9iPMyxCDi471D2LO1", prospectusUrl: "" });
  const days = ["2nd January, 2025", "3rd January, 2025", "4th January, 2025", "5th January, 2025"];
  for (const section of form.sections) {
    section.fields = section.fields
      .filter((f) => !["bibleStudyGroupName", "careCellGroupName", "areaFellowshipName"].includes(f.id))
      .map((f) => {
        if (f.id === "availability") return { ...f, options: ["All the days", ...days] };
        if (f.id === "cellGroup")
          return { id: "cellGroupName", label: "What is the name of your Bible Study or Care Cell group?", type: "text" as const };
        return f;
      });
  }
  delete (form as { prospectusUrl?: string }).prospectusUrl;
  return form;
};

/** Local Ghana format, as people type it on the form: "0244123456". */
const phone = (v: unknown) => {
  const s = str(v).replace(/[\s\-()]/g, "");
  if (/^\d{9}$/.test(s)) return `0${s}`; // the sheet dropped the leading 0
  if (/^233\d{9}$/.test(s)) return `0${s.slice(3)}`;
  if (/^\+233\d{9}$/.test(s)) return `0${s.slice(4)}`;
  return s;
};

const yearsOld = (dob: Date) => {
  let y = CAMP_START.getUTCFullYear() - dob.getUTCFullYear();
  const m = CAMP_START.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && CAMP_START.getUTCDate() < dob.getUTCDate())) y--;
  return y;
};

/**
 * Date of birth as YYYY-MM-DD, or "" when it can't be trusted. Text like "3/2/0004" (month/day, two-digit
 * year) is repaired to 2004-03-02. A date that gives an impossible age, or one more than a year off the
 * age they typed (often the day they filled the form in), is dropped.
 */
export const cleanDob = (raw: unknown, typedAge: number | null): { dob: string; fixed: boolean } => {
  let d: Date | null = null;
  let fixed = false;
  if (raw instanceof Date && !isNaN(raw.getTime())) d = raw;
  else {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{1,4})$/.exec(str(raw));
    if (m) {
      const year = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
      d = new Date(Date.UTC(year, Number(m[1]) - 1, Number(m[2])));
      fixed = true;
    }
  }
  if (d && d.getUTCFullYear() < 100) {
    d = new Date(Date.UTC(2000 + d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    fixed = true;
  }
  if (!d) return { dob: "", fixed: false };
  const age = yearsOld(d);
  if (age < 5 || age > 90) return { dob: "", fixed: false };
  if (typedAge !== null && typedAge >= 5 && Math.abs(age - typedAge) > 1) return { dob: "", fixed: false };
  return { dob: iso(d), fixed };
};

const DAY_OPTION: Record<string, string> = { "2": "2nd January, 2025", "3": "3rd January, 2025", "4": "4th January, 2025", "5": "5th January, 2025" };
export const cleanAvailability = (raw: unknown): string[] => {
  const s = str(raw);
  if (!s || /all the days/i.test(s)) return ["All the days"];
  const days = [...s.matchAll(/(\d)(?:st|nd|rd|th)\s+January/gi)].map((m) => DAY_OPTION[m[1]]).filter(Boolean);
  return days.length ? [...new Set(days)] : ["All the days"];
};

const yesNo = (v: unknown) => {
  const s = str(v).toLowerCase();
  return s === "yes" ? "Yes" : s === "no" ? "No" : "";
};

/** Turns one spreadsheet row into registration details (only fields with a value). */
export const rowToDetails = (r: unknown[]): { details: Record<string, unknown>; submittedAt: Date | null; dobFixed: boolean } => {
  const get = (k: keyof typeof COLUMNS) => r[COLUMNS[k]];
  const typedAge = Number(str(get("age")));
  const age = str(get("age")) && Number.isFinite(typedAge) ? typedAge : null;
  const { dob, fixed } = cleanDob(get("dob"), age);
  const church = str(get("homeChurch"));
  const isLic = /^lic$/i.test(church) || /light ?house international church|^l\.?i\.?c\.?$/i.test(church);
  const member = str(get("isMember")).toLowerCase();
  const amount = Number(str(get("supportAmount")).replace(/[^\d.]/g, ""));
  const ts = get("timestamp");

  const d: Record<string, unknown> = {
    firstName: str(get("firstName")),
    surname: str(get("surname")),
    otherNames: str(get("otherNames")),
    gender: str(get("gender")),
    dob,
    age: age ?? undefined,
    phoneNumber: phone(get("phoneNumber")),
    whatsappNumber: phone(get("whatsappNumber")),
    email: str(get("email")).toLowerCase(),
    firstTime: yesNo(get("firstTime")),
    availability: cleanAvailability(get("availability")),
    conditions: yesNo(get("conditions")),
    conditionDetails: yesNo(get("conditions")) === "Yes" ? str(get("conditionDetails")) : "",
    allergies: yesNo(get("allergies")),
    allergyDetails: yesNo(get("allergies")) === "Yes" ? str(get("allergyDetails")) : "",
    emergencyName: str(get("emergencyName")),
    emergencyRelation: str(get("emergencyRelation")),
    emergencyContact: phone(get("emergencyContact")),
    expectation: str(get("expectation")),
    bibleQuestion: str(get("bibleQuestion")),
    homeChurch: church ? (isLic ? "LIC" : "Other") : "",
    otherChurch: church && !isLic ? church : "",
    occupation: str(get("occupation")),
    workplace: str(get("workplace")),
    residence: str(get("residence")),
    cellGroupName: str(get("cellGroupName")),
    isMember: member === "yes" ? "Yes" : member === "no" ? "No" : member ? "Not Sure" : "",
    declaration: str(get("declaration")) ? ["Yes, I do"] : [],
    comments: str(get("comments")),
    support: yesNo(get("support")),
    supportAmount: yesNo(get("support")) === "Yes" && amount > 0 ? amount : undefined,
    whatsappGroup: yesNo(get("whatsappGroup")),
  };
  for (const k of Object.keys(d)) {
    const v = d[k];
    if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) delete d[k];
  }
  return { details: d, submittedAt: ts instanceof Date ? ts : null, dobFixed: fixed };
};

const readRows = (file: string) => {
  const wb = XLSX.readFile(file, { cellDates: true });
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" }).slice(1);
  return rows.filter((r) => str(r[COLUMNS.firstName]) || str(r[COLUMNS.surname]));
};

/** One registration per person (same first name, surname and date of birth or age): the latest submission wins. */
export const dedupe = <T extends { details: Record<string, unknown>; submittedAt: Date | null }>(people: T[]) => {
  const key = (p: T) =>
    [p.details.firstName, p.details.surname, p.details.dob || `age ${p.details.age ?? ""}`].map((v) => str(v).toLowerCase()).join("|");
  const latest = new Map<string, T>();
  for (const p of people) {
    const prev = latest.get(key(p));
    if (!prev || (p.submittedAt?.getTime() ?? 0) >= (prev.submittedAt?.getTime() ?? 0)) latest.set(key(p), p);
  }
  return [...latest.values()];
};

async function main() {
  const file = process.argv[2];
  const write = process.argv.includes("--write");
  if (!file) throw new Error('Usage: npx tsx src/scripts/importCamp2025.ts "<responses.xlsx>" [--write]');

  const parsed = readRows(file).map(rowToDetails);
  const people = dedupe(parsed);
  const count = (pred: (d: Record<string, unknown>) => boolean) => people.filter((p) => pred(p.details)).length;
  console.log(`Rows with a name: ${parsed.length}; duplicates dropped: ${parsed.length - people.length}; to import: ${people.length}`);
  console.log(`Male ${count((d) => d.gender === "Male")}, Female ${count((d) => d.gender === "Female")}`);
  console.log(`Date of birth kept: ${count((d) => !!d.dob)} (repaired: ${people.filter((p) => p.dobFixed).length}); dropped (age only): ${count((d) => !d.dob)}`);
  console.log(`Medical: ${count((d) => d.conditions === "Yes")}, allergies: ${count((d) => d.allergies === "Yes")}, LIC: ${count((d) => d.homeChurch === "LIC")}, other church: ${count((d) => d.homeChurch === "Other")}`);
  console.log(`Specific days (not all): ${count((d) => !(d.availability as string[]).includes("All the days"))}`);

  if (!write) {
    console.log("\nDry run: nothing written. Add --write to import.");
    return;
  }
  await mongoose.connect(`${process.env.DB_URL}`);
  try {
    const existingForm = await campFormData.exists({ year: YEAR, formId: FORM_ID });
    const existingRegs = await CampAttendeesData.countDocuments({ year: YEAR, formId: FORM_ID });
    if (existingForm || existingRegs) throw new Error(`Camp ${YEAR} already has ${existingForm ? "a form" : ""} ${existingRegs} registrations; not importing twice.`);

    await campFormData.create({
      formId: FORM_ID, year: YEAR, schema: camp2025Form(), status: "closed", isActive: false, version: 1,
      createdBy: "Camp 2025 import", eventStartsOn: START, eventEndsOn: END, opensAt: null, closesAt: null,
    });
    await CampAttendeesData.insertMany(
      people.map((p) => ({ formId: FORM_ID, year: YEAR, details: p.details, submittedAt: p.submittedAt ?? new Date(`${START}T00:00:00Z`) }))
    );
    console.log(`\nImported: Camp ${YEAR} form (closed) and ${people.length} registrations.`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("❌", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
