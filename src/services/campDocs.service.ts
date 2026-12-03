/**
 * Printable camp documents for the exec "Generate docs" page:
 *   - health list (medical conditions and allergies) for the health coordinators
 *   - attendance tick sheets, male and female, one column per camp day
 *   - room allocation from the rooms the exec enters, following simple rules
 * Each one is plain data (for a printable web page) and can also be built as an .xlsx workbook.
 */
import * as XLSX from "xlsx";
import { CampFormSchema } from "../interfaces/camp";
import { ageOn } from "../utils/age.util";
import { AttendeeRecord, ageOf, genderOf } from "./campExport.service";

export type Gender = "Male" | "Female";

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v).trim());
const yes = (v: unknown) => str(v).toLowerCase() === "yes";
const fullName = (d: Record<string, unknown>) => `${str(d.firstName)} ${str(d.surname)}`.trim() || "(no name)";
const byName = (a: AttendeeRecord, b: AttendeeRecord) =>
  `${str(a.details.surname)} ${str(a.details.firstName)}`.localeCompare(`${str(b.details.surname)} ${str(b.details.firstName)}`, "en", {
    sensitivity: "base",
  });

/** Age on the camp's first day when it's known (that's what matters at camp), otherwise today. */
export const campAge = (details: Record<string, unknown>, eventStartsOn?: string | null, now = new Date()): number | null => {
  const at = eventStartsOn ? new Date(`${eventStartsOn}T00:00:00Z`) : now;
  return ageOn(details.dob, at) ?? ageOf(details, at);
};

export interface CampContext {
  year: number;
  form: CampFormSchema;
  eventStartsOn?: string | null;
  eventEndsOn?: string | null;
  attendees: AttendeeRecord[];
}

/* ------------------------------------------------------------------ Health list */

export const healthList = (ctx: CampContext) => {
  const people = [...ctx.attendees]
    .sort(byName)
    .filter((a) => yes(a.details.conditions) || yes(a.details.allergies))
    .map((a, i) => {
      const d = a.details;
      return {
        n: i + 1,
        name: fullName(d),
        gender: genderOf(d),
        age: campAge(d, ctx.eventStartsOn),
        phone: str(d.phoneNumber),
        condition: yes(d.conditions) ? str(d.conditionDetails) || "Yes (not specified)" : null,
        allergy: yes(d.allergies) ? str(d.allergyDetails) || "Yes (not specified)" : null,
        emergencyContact: {
          name: str(d.emergencyName),
          relation: str(d.emergencyRelation),
          phone: str(d.emergencyContact),
        },
      };
    });
  return {
    year: ctx.year,
    title: `Camp ${ctx.year}: medical conditions and allergies`,
    totals: {
      people: people.length,
      conditions: people.filter((p) => p.condition).length,
      allergies: people.filter((p) => p.allergy).length,
    },
    people,
  };
};

/* ------------------------------------------------------------------ Attendance */

export interface CampDay {
  key: string; // "2027-01-07", or "option-0" when the days come from the form
  label: string; // "Thu 7 Jan", or the form's option ("Day 1", "Friday")
  option?: string; // the availability option this day stands for, when known
}

const ALL_DAYS = /\ball\b/i;

/**
 * The camp's days: every date from eventStartsOn to eventEndsOn. Without camp dates, the "Day N"
 * options of the availability question. Without either, a single "Present" column.
 */
export const campDays = (ctx: Pick<CampContext, "form" | "eventStartsOn" | "eventEndsOn">): { days: CampDay[]; source: "event" | "availability" | "none" } => {
  if (ctx.eventStartsOn) {
    const days: CampDay[] = [];
    const end = new Date(`${ctx.eventEndsOn || ctx.eventStartsOn}T00:00:00Z`);
    for (let d = new Date(`${ctx.eventStartsOn}T00:00:00Z`); d <= end && days.length < 31; d.setUTCDate(d.getUTCDate() + 1)) {
      days.push({
        key: d.toISOString().slice(0, 10),
        label: d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }),
      });
    }
    return { days, source: "event" };
  }
  const options = (ctx.form.sections.flatMap((s) => s.fields).find((f) => f.id === "availability")?.options ?? [])
    .map((o) => o.trim())
    .filter((o) => o && !ALL_DAYS.test(o));
  if (options.length) return { days: options.map((o, i) => ({ key: `option-${i}`, label: o, option: o })), source: "availability" };
  return { days: [{ key: "present", label: "Present" }], source: "none" };
};

/**
 * Which camp days someone said they'd come, one entry per day. An answer matches a day when it is that
 * day's form option, or "Day N" for the Nth day. Anything mentioning "all", no answer, or an answer
 * that matches no day means every day (better a box to tick than a missing one).
 */
export const expectedDays = (availability: unknown, days: CampDay[]): boolean[] => {
  const all = days.map(() => true);
  const picked = (Array.isArray(availability) ? availability.map(str) : availability ? [str(availability)] : []).filter(Boolean);
  if (!picked.length || picked.some((p) => ALL_DAYS.test(p))) return all;
  const matches = (p: string, day: CampDay, i: number) =>
    (day.option && day.option.toLowerCase() === p.toLowerCase()) || new RegExp(`^day\\s*${i + 1}$`, "i").test(p);
  if (picked.some((p) => !days.some((d, i) => matches(p, d, i)))) return all;
  return days.map((d, i) => picked.some((p) => matches(p, d, i)));
};

export const attendanceSheets = (ctx: CampContext) => {
  const { days, source } = campDays(ctx);
  const list = (g: Gender | "Not stated") =>
    [...ctx.attendees]
      .filter((a) => genderOf(a.details) === g)
      .sort(byName)
      .map((a, i) => ({
        n: i + 1,
        name: fullName(a.details),
        age: campAge(a.details, ctx.eventStartsOn),
        phone: str(a.details.phoneNumber),
        // One entry per day: true = expected (leave a box to tick), false = said they won't come that day.
        expected: expectedDays(a.details.availability, days),
      }));
  const notStated = list("Not stated");
  return {
    year: ctx.year,
    title: `Camp ${ctx.year} attendance`,
    days,
    daysSource: source,
    male: list("Male"),
    female: list("Female"),
    ...(notStated.length ? { notStated } : {}),
  };
};

/* ------------------------------------------------------------------ Room allocation */

export interface RoomInput {
  name: string;
  capacity: number;
  gender: Gender;
}

/** The rules a room plan follows. More will be added once the exec confirms them. */
export interface RoomRules {
  /** Each room gets at least this many people older than `olderThanAge` (when there are enough). */
  minOlderPerRoom: number;
  olderThanAge: number;
}
export const DEFAULT_ROOM_RULES: RoomRules = { minOlderPerRoom: 1, olderThanAge: 20 };
export const ROOM_LIMITS = { maxRooms: 200, minCapacity: 1, maxCapacity: 50 };

export interface Problem {
  path: string;
  message: string;
}

/** Checks the body of a room plan request. */
export const validateRoomPlan = (body: unknown): { value: { rooms: RoomInput[]; rules: RoomRules } } | { problems: Problem[] } => {
  const problems: Problem[] = [];
  const b = (body ?? {}) as { rooms?: unknown; rules?: unknown };
  if (!Array.isArray(b.rooms) || b.rooms.length === 0) return { problems: [{ path: "rooms", message: "Add at least one room" }] };
  if (b.rooms.length > ROOM_LIMITS.maxRooms) return { problems: [{ path: "rooms", message: `At most ${ROOM_LIMITS.maxRooms} rooms` }] };

  const seen = new Set<string>();
  const rooms: RoomInput[] = b.rooms.map((r: any, i: number) => {
    const name = str(r?.name);
    const capacity = Number(r?.capacity);
    const g = str(r?.gender).toLowerCase();
    if (!name) problems.push({ path: `rooms[${i}].name`, message: "Give the room a name" });
    else if (seen.has(name.toLowerCase())) problems.push({ path: `rooms[${i}].name`, message: `"${name}" is used twice` });
    seen.add(name.toLowerCase());
    if (!Number.isInteger(capacity) || capacity < ROOM_LIMITS.minCapacity || capacity > ROOM_LIMITS.maxCapacity)
      problems.push({ path: `rooms[${i}].capacity`, message: `Capacity must be a whole number from ${ROOM_LIMITS.minCapacity} to ${ROOM_LIMITS.maxCapacity}` });
    if (g !== "male" && g !== "female") problems.push({ path: `rooms[${i}].gender`, message: 'Gender must be "Male" or "Female"' });
    return { name, capacity, gender: (g === "male" ? "Male" : "Female") as Gender };
  });

  const r = (b.rules ?? {}) as Partial<Record<keyof RoomRules, unknown>>;
  const rules: RoomRules = { ...DEFAULT_ROOM_RULES };
  for (const key of ["minOlderPerRoom", "olderThanAge"] as const) {
    if (r[key] === undefined) continue;
    const n = Number(r[key]);
    if (!Number.isInteger(n) || n < 0 || n > 100) problems.push({ path: `rules.${key}`, message: `${key} must be a whole number from 0 to 100` });
    else rules[key] = n;
  }
  return problems.length ? { problems } : { value: { rooms, rules } };
};

interface Camper {
  name: string;
  age: number | null;
  phone: string;
}

/**
 * Plans rooms for one gender. First every room gets its quota of older people (oldest first).
 * Everyone else then goes, oldest first,
 * to whichever room is emptiest relative to its size, so rooms fill evenly and ages mix.
 */
const planGender = (people: Camper[], rooms: RoomInput[], rules: RoomRules) => {
  const isOlder = (p: Camper) => p.age !== null && p.age > rules.olderThanAge;
  const order = [...people].sort((a, b) => (b.age ?? -1) - (a.age ?? -1) || a.name.localeCompare(b.name, "en"));
  const plan = rooms.map((room) => ({ ...room, occupants: [] as Camper[] }));
  const left = [...order];

  // Room by room, so when there aren't enough older campers, as many rooms as possible still meet the rule.
  for (const room of plan) {
    while (room.occupants.length < Math.min(rules.minOlderPerRoom, room.capacity)) {
      const i = left.findIndex(isOlder);
      if (i === -1) break;
      room.occupants.push(left.splice(i, 1)[0]);
    }
  }
  const unplaced: Camper[] = [];
  for (const person of left) {
    const open = plan.filter((r) => r.occupants.length < r.capacity);
    if (!open.length) {
      unplaced.push(person);
      continue;
    }
    open.sort((a, b) => a.occupants.length / a.capacity - b.occupants.length / b.capacity || b.capacity - a.capacity);
    open[0].occupants.push(person);
  }
  return { plan, unplaced };
};

export const allocateRooms = (ctx: CampContext, rooms: RoomInput[], rules: RoomRules = DEFAULT_ROOM_RULES) => {
  const campers = (g: Gender | "Not stated") =>
    ctx.attendees
      .filter((a) => genderOf(a.details) === g)
      .map((a) => ({ name: fullName(a.details), age: campAge(a.details, ctx.eventStartsOn), phone: str(a.details.phoneNumber) }));

  const warnings: string[] = [];
  const unplaced: (Camper & { gender: string; reason: string })[] = [];
  const outRooms: (RoomInput & { occupants: (Camper & { older: boolean })[]; free: number; meetsRules: boolean })[] = [];
  const summary: Record<Gender, { people: number; beds: number; rooms: number }> = {
    Male: { people: 0, beds: 0, rooms: 0 },
    Female: { people: 0, beds: 0, rooms: 0 },
  };

  for (const g of ["Male", "Female"] as const) {
    const people = campers(g);
    const genderRooms = rooms.filter((r) => r.gender === g);
    const beds = genderRooms.reduce((n, r) => n + r.capacity, 0);
    summary[g] = { people: people.length, beds, rooms: genderRooms.length };
    if (people.length && !genderRooms.length) warnings.push(`No ${g.toLowerCase()} rooms, so ${people.length} ${g.toLowerCase()} campers have no room.`);
    else if (people.length > beds) warnings.push(`${g} rooms have ${beds} beds for ${people.length} campers: ${people.length - beds} more needed.`);

    const older = people.filter((p) => p.age !== null && p.age > rules.olderThanAge).length;
    const needed = genderRooms.length * rules.minOlderPerRoom;
    if (rules.minOlderPerRoom > 0 && older < needed)
      warnings.push(`Only ${older} ${g.toLowerCase()} campers are over ${rules.olderThanAge}, but ${genderRooms.length} ${g.toLowerCase()} rooms need ${needed}.`);

    const { plan, unplaced: none } = planGender(people, genderRooms, rules);
    for (const room of plan) {
      const occupants = room.occupants.map((p) => ({ ...p, older: p.age !== null && p.age > rules.olderThanAge }));
      outRooms.push({
        ...room,
        occupants,
        free: room.capacity - occupants.length,
        meetsRules: occupants.length === 0 || occupants.filter((p) => p.older).length >= rules.minOlderPerRoom,
      });
    }
    unplaced.push(...none.map((p) => ({ ...p, gender: g, reason: "No bed left" })));
  }

  const notStated = campers("Not stated");
  if (notStated.length) {
    warnings.push(`${notStated.length} campers didn't give their gender, so they weren't placed.`);
    unplaced.push(...notStated.map((p) => ({ ...p, gender: "Not stated", reason: "Gender not given" })));
  }
  const unknownAge = ctx.attendees.filter((a) => genderOf(a.details) !== "Not stated" && campAge(a.details, ctx.eventStartsOn) === null).length;
  if (unknownAge) warnings.push(`${unknownAge} campers have no valid date of birth, so they're never counted as over ${rules.olderThanAge}.`);

  // Keep the rooms in the order the exec entered them.
  const position = new Map(rooms.map((r, i) => [r.name, i]));
  outRooms.sort((a, b) => position.get(a.name)! - position.get(b.name)!);

  return {
    year: ctx.year,
    title: `Camp ${ctx.year} room allocation (draft)`,
    rules,
    summary,
    rooms: outRooms,
    unplaced,
    warnings,
  };
};

/* ------------------------------------------------------------------ Workbooks */

const widths = (rows: (string | number | null)[][]) =>
  (rows[0] ?? []).map((_, c) => ({ wch: Math.min(45, Math.max(4, ...rows.map((r) => String(r[c] ?? "").length)) + 2) }));

const addSheet = (wb: XLSX.WorkBook, name: string, rows: (string | number | null)[][], cols?: { wch: number }[]) => {
  const sheet = XLSX.utils.aoa_to_sheet(rows.map((r) => r.map((v) => (v === null ? "" : v))));
  sheet["!cols"] = cols ?? widths(rows.slice(2));
  XLSX.utils.book_append_sheet(wb, sheet, name.slice(0, 31));
};

const toBuffer = (wb: XLSX.WorkBook) => XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

export const healthWorkbook = (doc: ReturnType<typeof healthList>) => {
  const wb = XLSX.utils.book_new();
  const header = ["#", "Name", "Gender", "Age", "Phone", "Medical condition", "Allergy", "Emergency contact", "Relation", "Emergency number"];
  const rows = doc.people.map((p) => [
    p.n, p.name, p.gender, p.age, p.phone, p.condition, p.allergy,
    p.emergencyContact.name, p.emergencyContact.relation, p.emergencyContact.phone,
  ]);
  addSheet(wb, "Health", [
    [doc.title],
    [`${doc.totals.people} campers · ${doc.totals.conditions} with a condition · ${doc.totals.allergies} with an allergy`],
    header,
    ...(rows.length ? rows : [["No medical conditions or allergies reported"]]),
  ]);
  return toBuffer(wb);
};

export const attendanceWorkbook = (doc: ReturnType<typeof attendanceSheets>) => {
  const wb = XLSX.utils.book_new();
  const sheet = (label: string, people: typeof doc.male) => {
    const header = ["#", "Name", "Age", "Phone", ...doc.days.map((d) => d.label)];
    const rows = people.map((p) => [p.n, p.name, p.age, p.phone, ...p.expected.map((e) => (e ? "" : "—"))]);
    addSheet(wb, label, [
      [`${doc.title}: ${label.toLowerCase()} (${people.length})`],
      ["Tick each day someone is present. — means they said they wouldn't come that day."],
      header,
      ...(rows.length ? rows : [[`No ${label.toLowerCase()} campers registered`]]),
    ], [{ wch: 4 }, { wch: 30 }, { wch: 5 }, { wch: 15 }, ...doc.days.map((d) => ({ wch: Math.max(9, d.label.length + 2) }))]);
  };
  sheet("Male", doc.male);
  sheet("Female", doc.female);
  if (doc.notStated) sheet("Gender not stated", doc.notStated);
  return toBuffer(wb);
};

export const roomsWorkbook = (doc: ReturnType<typeof allocateRooms>) => {
  const wb = XLSX.utils.book_new();
  const rows: (string | number | null)[][] = [
    [doc.title],
    [`Rule: at least ${doc.rules.minOlderPerRoom} person over ${doc.rules.olderThanAge} in each room`],
    ["Room", "Gender", "Bed", "Name", "Age", "Phone", `Over ${doc.rules.olderThanAge}`],
  ];
  for (const room of doc.rooms) {
    room.occupants.forEach((p, i) =>
      rows.push([i === 0 ? room.name : "", i === 0 ? room.gender : "", `${i + 1}/${room.capacity}`, p.name, p.age, p.phone, p.older ? "Yes" : ""])
    );
    if (!room.occupants.length) rows.push([room.name, room.gender, `0/${room.capacity}`, "(empty)", null, null, null]);
    if (!room.meetsRules) rows.push(["", "", "", `⚠ No one over ${doc.rules.olderThanAge} in this room`, null, null, null]);
    rows.push([]);
  }
  addSheet(wb, "Rooms", rows, [{ wch: 18 }, { wch: 8 }, { wch: 6 }, { wch: 30 }, { wch: 5 }, { wch: 15 }, { wch: 9 }]);
  if (doc.unplaced.length || doc.warnings.length) {
    addSheet(wb, "Not placed", [
      ["Not placed and warnings"],
      [],
      ...doc.warnings.map((w) => [w]),
      [],
      ["Name", "Gender", "Age", "Phone", "Reason"],
      ...doc.unplaced.map((p) => [p.name, p.gender, p.age, p.phone, p.reason]),
    ], [{ wch: 30 }, { wch: 12 }, { wch: 5 }, { wch: 15 }, { wch: 20 }]);
  }
  return toBuffer(wb);
};
