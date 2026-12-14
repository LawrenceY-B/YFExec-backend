import { IFormSchema, RegistrationState } from "../interfaces/camp";
import { StructureProblem } from "./formBuilder.service";

type Schedulable = Pick<IFormSchema, "status" | "opensAt" | "closesAt">;

const ms = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : null);

export const toIso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/**
 * draft: status draft · closed: status closed
 * published -> scheduled (now < opensAt) · ended (now >= closesAt) · otherwise open.
 * Boundaries: open from exactly opensAt; ended from exactly closesAt.
 */
export const registrationState = (form: Schedulable, now = new Date()): RegistrationState => {
  if (form.status === "draft") return "draft";
  if (form.status === "closed") return "closed";
  const t = now.getTime();
  const opens = ms(form.opensAt);
  const closes = ms(form.closesAt);
  if (opens !== null && t < opens) return "scheduled";
  if (closes !== null && t >= closes) return "ended";
  return "open";
};

// ISO 8601 date-time with an explicit timezone, e.g. 2026-12-20T23:59:00.000Z or 2026-12-20T23:59:00+00:00.
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const parseScheduleDate = (value: unknown, path: "opensAt" | "closesAt", problems: StructureProblem[]) => {
  if (value === null) return null;
  if (value === undefined) {
    problems.push({ path, message: `${path} is required (send null to clear it)` });
    return undefined;
  }
  if (typeof value !== "string" || !ISO_WITH_ZONE.test(value) || isNaN(new Date(value).getTime())) {
    problems.push({ path, message: `${path} must be an ISO date with a timezone, e.g. 2026-12-20T23:59:00.000Z, or null` });
    return undefined;
  }
  return new Date(value);
};

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date in YYYY-MM-DD form (rejects 2027-02-30). */
export const isCalendarDate = (value: string) => {
  const m = DAY.exec(value);
  if (!m) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

const parseEventDate = (value: unknown, path: "eventStartsOn" | "eventEndsOn", problems: StructureProblem[]) => {
  if (value === undefined || value === null) return value; // undefined: leave unchanged · null: clear
  if (typeof value !== "string" || !isCalendarDate(value)) {
    problems.push({ path, message: `${path} must be a date in YYYY-MM-DD form, or null` });
    return undefined;
  }
  return value;
};

export const MIN_AGE_LIMITS = { min: 1, max: 99 };

const parseMinAge = (value: unknown, problems: StructureProblem[]) => {
  if (value === undefined || value === null) return value;
  if (!Number.isInteger(value) || (value as number) < MIN_AGE_LIMITS.min || (value as number) > MIN_AGE_LIMITS.max) {
    problems.push({ path: "minAge", message: `Minimum age must be a whole number from ${MIN_AGE_LIMITS.min} to ${MIN_AGE_LIMITS.max}, or none` });
    return undefined;
  }
  return value as number;
};

export interface ScheduleUpdate {
  opensAt: Date | null;
  closesAt: Date | null;
  eventStartsOn?: string | null;
  eventEndsOn?: string | null;
  minAge?: number | null;
}

/**
 * Checks a schedule change. `current` is the stored schedule: a closesAt that isn't being changed may
 * already be in the past (so staff can still edit opensAt on an ended form); a new one may not.
 * eventStartsOn / eventEndsOn are optional keys: omitted means unchanged, null clears.
 */
export const validateSchedule = (
  body: { opensAt?: unknown; closesAt?: unknown; eventStartsOn?: unknown; eventEndsOn?: unknown; minAge?: unknown },
  current: Pick<IFormSchema, "closesAt" | "eventStartsOn" | "eventEndsOn">,
  now = new Date()
): { value: ScheduleUpdate; problems: [] } | { value: null; problems: StructureProblem[] } => {
  const problems: StructureProblem[] = [];
  const opensAt = parseScheduleDate(body.opensAt, "opensAt", problems);
  const closesAt = parseScheduleDate(body.closesAt, "closesAt", problems);
  const eventStartsOn = parseEventDate(body.eventStartsOn, "eventStartsOn", problems);
  const eventEndsOn = parseEventDate(body.eventEndsOn, "eventEndsOn", problems);
  const minAge = parseMinAge(body.minAge, problems);
  if (problems.length || opensAt === undefined || closesAt === undefined) return { value: null, problems };

  if (opensAt && closesAt && closesAt.getTime() <= opensAt.getTime()) {
    problems.push({ path: "closesAt", message: "The closing date must be after the opening date" });
  }
  const unchanged = ms(closesAt) === ms(current.closesAt);
  if (closesAt && !unchanged && closesAt.getTime() <= now.getTime()) {
    problems.push({ path: "closesAt", message: "The closing date can't be in the past. Use Close to stop registration now." });
  }

  // Compare the camp dates as they will be after this change. YYYY-MM-DD strings sort as dates.
  const start = eventStartsOn === undefined ? current.eventStartsOn ?? null : eventStartsOn;
  const end = eventEndsOn === undefined ? current.eventEndsOn ?? null : eventEndsOn;
  if (start && end && end < start) {
    problems.push({ path: "eventEndsOn", message: "The camp can't end before it starts" });
  }

  if (problems.length) return { value: null, problems };
  const value: ScheduleUpdate = { opensAt, closesAt };
  if (eventStartsOn !== undefined) value.eventStartsOn = eventStartsOn;
  if (eventEndsOn !== undefined) value.eventEndsOn = eventEndsOn;
  if (minAge !== undefined) value.minAge = minAge;
  return { value, problems: [] };
};

const MONTH = (d: Date) => d.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
const WEEKDAY = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

/**
 * Human camp dates for emails and messages, or null if not set.
 * "Friday 1 – Monday 4 January 2027" · "Thursday 31 December 2026 – Sunday 3 January 2027" · "Saturday 2 January 2027"
 */
export const formatCampDates = (start?: string | null, end?: string | null): string | null => {
  if (!start) return null;
  const a = new Date(`${start}T00:00:00Z`);
  const day = (d: Date) => `${WEEKDAY(d)} ${d.getUTCDate()}`;
  if (!end || end === start) return `${day(a)} ${MONTH(a)} ${a.getUTCFullYear()}`;
  const b = new Date(`${end}T00:00:00Z`);
  if (a.getUTCFullYear() !== b.getUTCFullYear())
    return `${day(a)} ${MONTH(a)} ${a.getUTCFullYear()} – ${day(b)} ${MONTH(b)} ${b.getUTCFullYear()}`;
  if (a.getUTCMonth() !== b.getUTCMonth()) return `${day(a)} ${MONTH(a)} – ${day(b)} ${MONTH(b)} ${b.getUTCFullYear()}`;
  return `${day(a)} – ${day(b)} ${MONTH(b)} ${b.getUTCFullYear()}`;
};

/** Publishing (or reopening) is blocked while the deadline has already passed. */
export const publishScheduleProblems = (form: Pick<IFormSchema, "closesAt">, now = new Date()): StructureProblem[] => {
  const closes = ms(form.closesAt);
  return closes !== null && now.getTime() >= closes
    ? [{ path: "closesAt", message: "The closing date has passed. Change or clear it before publishing." }]
    : [];
};

const friendlyDate = (d: Date | string) =>
  new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Accra" });

/**
 * The public 404 body when registration isn't open, or null when it is.
 * reason: not_open_yet (+ opensAt) · ended (+ closedAt) · not_published.
 */
export const unavailableBody = (form: Schedulable | null, now = new Date()) => {
  const state = form ? registrationState(form, now) : "draft";
  if (state === "open") return null;
  if (state === "scheduled") {
    return {
      reason: "not_open_yet" as const,
      message: `Registration opens on ${friendlyDate(form!.opensAt!)}`,
      opensAt: toIso(form!.opensAt),
    };
  }
  if (state === "ended") {
    return {
      reason: "ended" as const,
      message: `Registration closed on ${friendlyDate(form!.closesAt!)}`,
      closedAt: toIso(form!.closesAt),
    };
  }
  return { reason: "not_published" as const, message: "Registration for this year isn't open" };
};
