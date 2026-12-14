import * as XLSX from "xlsx";
import { CampFormSchema } from "../interfaces/camp";

export interface AttendeeRecord {
  details: Record<string, unknown>;
  submittedAt?: Date | string;
}

type Row = Record<string, string | number>;
type Gender = "Male" | "Female" | "Not stated";

// Columns that are noise in a spreadsheet or are shown elsewhere.
const SKIP_FIELDS = new Set(["timestamp", "declaration"]);

const text = (v: unknown): string | number => {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "number") return v;
  return String(v).trim();
};

export const genderOf = (details: Record<string, unknown> | undefined): Gender => {
  const g = String(details?.gender ?? "").trim().toLowerCase();
  if (g === "male") return "Male";
  if (g === "female") return "Female";
  return "Not stated";
};

/** Uses the submitted age; falls back to working it out from the date of birth. */
export const ageOf = (details: Record<string, unknown> | undefined, now = new Date()): number | null => {
  if (!details) return null;
  const age = Number(details.age);
  if (details.age !== undefined && details.age !== "" && Number.isFinite(age)) return age;
  const dob = new Date(String(details.dob ?? ""));
  if (isNaN(dob.getTime())) return null;
  let years = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) years--;
  return years;
};

const yes = (v: unknown) => String(v ?? "").trim().toLowerCase() === "yes";

const sortByName = (a: AttendeeRecord, b: AttendeeRecord) =>
  `${a.details.surname ?? ""} ${a.details.firstName ?? ""}`.localeCompare(
    `${b.details.surname ?? ""} ${b.details.firstName ?? ""}`,
    "en",
    { sensitivity: "base" }
  );

/** One row per attendee, columns in the order the questions appear on the form. */
const toRows = (attendees: AttendeeRecord[], form: CampFormSchema): Row[] => {
  const fields = form.sections.flatMap((s) => s.fields).filter((f) => !SKIP_FIELDS.has(f.id));
  return attendees.map((a, i) => {
    const row: Row = { "#": i + 1 };
    for (const f of fields) {
      row[f.label] = f.id === "age" ? (ageOf(a.details) ?? "") : text(a.details[f.id]);
    }
    row["Under 18"] = (ageOf(a.details) ?? 99) < 18 ? "Yes" : "No";
    row["Submitted"] = a.submittedAt ? new Date(a.submittedAt).toISOString().replace("T", " ").slice(0, 16) : "";
    return row;
  });
};

const sheetFrom = (rows: Row[], emptyMessage: string) => {
  const sheet = rows.length ? XLSX.utils.json_to_sheet(rows) : XLSX.utils.aoa_to_sheet([[emptyMessage]]);
  if (rows.length) {
    const headers = Object.keys(rows[0]);
    sheet["!cols"] = headers.map((h) => ({
      wch: Math.min(40, Math.max(h.length, ...rows.map((r) => String(r[h] ?? "").length)) + 2),
    }));
  }
  return sheet;
};

export const summarise = (attendees: AttendeeRecord[], form: CampFormSchema) => {
  const count = (pred: (d: Record<string, unknown>) => boolean) => attendees.filter((a) => pred(a.details)).length;
  const byGender = (g: Gender) => count((d) => genderOf(d) === g);
  const minors = (g?: Gender) => count((d) => (ageOf(d) ?? 99) < 18 && (!g || genderOf(d) === g));

  const availability = form.sections.flatMap((s) => s.fields).find((f) => f.id === "availability");
  const days = (availability?.options ?? []).map((option) => ({
    option,
    // 2027 onwards: "Yes" to the full-duration question means every day, with no days ticked.
    count: count((d) => yes(d.fullDuration) || (Array.isArray(d.availability) && d.availability.includes(option))),
  }));

  const supportAmounts = attendees
    .filter((a) => yes(a.details.support))
    .map((a) => Number(a.details.supportAmount))
    .filter((n) => Number.isFinite(n));

  return {
    total: attendees.length,
    male: byGender("Male"),
    female: byGender("Female"),
    notStated: byGender("Not stated"),
    minors: { total: minors(), male: minors("Male"), female: minors("Female") },
    firstTimers: count((d) => yes(d.firstTime)),
    medicalConditions: count((d) => yes(d.conditions)),
    allergies: count((d) => yes(d.allergies)),
    needSupport: count((d) => yes(d.support)),
    supportRequested: supportAmounts.reduce((a, b) => a + b, 0),
    licMembers: count((d) => String(d.homeChurch ?? "") === "LIC"),
    otherChurch: count((d) => String(d.homeChurch ?? "") === "Other"),
    joinedWhatsApp: count((d) => yes(d.whatsappGroup)),
    availability: days,
  };
};

/**
 * Builds the organisers' workbook:
 *   Summary | Male | Female | (Gender not stated) | Medical & Allergies | Under 18 | All
 */
export const buildCampAttendeesWorkbook = (year: number, attendees: AttendeeRecord[], form: CampFormSchema): Buffer => {
  const sorted = [...attendees].sort(sortByName);
  const s = summarise(sorted, form);
  const wb = XLSX.utils.book_new();

  const summary: (string | number)[][] = [
    [`Camp ${year} registrations`, ""],
    ["Generated", new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC"],
    [],
    ["Total registered", s.total],
    ["Male", s.male],
    ["Female", s.female],
    ...(s.notStated ? [["Gender not stated", s.notStated]] : []),
    [],
    ["Under 18 (consent form needed)", s.minors.total],
    ["  Male under 18", s.minors.male],
    ["  Female under 18", s.minors.female],
    [],
    ["First-time campers", s.firstTimers],
    ["Medical condition to monitor", s.medicalConditions],
    ["Allergies", s.allergies],
    ["Need help paying", s.needSupport],
    ["  Total support requested (GH¢)", s.supportRequested],
    ["LIC members", s.licMembers],
    ["From another church", s.otherChurch],
    ["Joined WhatsApp group", s.joinedWhatsApp],
    [],
    ["Availability", "Campers"],
    ...s.availability.map((d) => [d.option, d.count]),
  ];
  const summarySheet = XLSX.utils.aoa_to_sheet(summary);
  summarySheet["!cols"] = [{ wch: 34 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, summarySheet, "Summary");

  const group = (g: Gender) => sorted.filter((a) => genderOf(a.details) === g);
  XLSX.utils.book_append_sheet(wb, sheetFrom(toRows(group("Male"), form), "No male registrations yet"), "Male");
  XLSX.utils.book_append_sheet(wb, sheetFrom(toRows(group("Female"), form), "No female registrations yet"), "Female");
  if (s.notStated) {
    XLSX.utils.book_append_sheet(wb, sheetFrom(toRows(group("Not stated"), form), ""), "Gender not stated");
  }

  // For the camp nurse / welfare team: only people with something to watch, with their emergency contact.
  const medical = sorted
    .filter((a) => yes(a.details.conditions) || yes(a.details.allergies))
    .map((a, i) => ({
      "#": i + 1,
      Name: `${text(a.details.firstName)} ${text(a.details.surname)}`.trim(),
      Gender: genderOf(a.details),
      Age: ageOf(a.details) ?? "",
      Phone: text(a.details.phoneNumber),
      Condition: yes(a.details.conditions) ? text(a.details.conditionDetails) || "Yes (not specified)" : "",
      Allergy: yes(a.details.allergies) ? text(a.details.allergyDetails) || "Yes (not specified)" : "",
      "Emergency contact": text(a.details.emergencyName),
      Relation: text(a.details.emergencyRelation),
      "Emergency number": text(a.details.emergencyContact),
    }));
  XLSX.utils.book_append_sheet(wb, sheetFrom(medical, "No medical conditions or allergies reported"), "Medical & Allergies");

  const minors = sorted.filter((a) => (ageOf(a.details) ?? 99) < 18);
  XLSX.utils.book_append_sheet(wb, sheetFrom(toRows(minors, form), "No campers under 18"), "Under 18");

  XLSX.utils.book_append_sheet(wb, sheetFrom(toRows(sorted, form), "No registrations yet"), "All");

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
};
