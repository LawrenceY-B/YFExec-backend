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

/**
 * Checks a schedule change. `current` is the stored schedule: a closesAt that isn't being changed may
 * already be in the past (so staff can still edit opensAt on an ended form); a new one may not.
 */
export const validateSchedule = (
  body: { opensAt?: unknown; closesAt?: unknown },
  current: Pick<IFormSchema, "closesAt">,
  now = new Date()
): { value: { opensAt: Date | null; closesAt: Date | null }; problems: [] } | { value: null; problems: StructureProblem[] } => {
  const problems: StructureProblem[] = [];
  const opensAt = parseScheduleDate(body.opensAt, "opensAt", problems);
  const closesAt = parseScheduleDate(body.closesAt, "closesAt", problems);
  if (problems.length || opensAt === undefined || closesAt === undefined) return { value: null, problems };

  if (opensAt && closesAt && closesAt.getTime() <= opensAt.getTime()) {
    problems.push({ path: "closesAt", message: "The closing date must be after the opening date" });
  }
  const unchanged = ms(closesAt) === ms(current.closesAt);
  if (closesAt && !unchanged && closesAt.getTime() <= now.getTime()) {
    problems.push({ path: "closesAt", message: "The closing date can't be in the past. Use Close to stop registration now." });
  }
  return problems.length ? { value: null, problems } : { value: { opensAt, closesAt }, problems: [] };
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
