/** Whole years between a YYYY-MM-DD birth date and `on`, or null if the date isn't valid. */
export const ageOn = (dob: unknown, on: Date): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob ?? ""));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let years = on.getUTCFullYear() - y;
  const month = on.getUTCMonth() + 1;
  if (month < mo || (month === mo && on.getUTCDate() < d)) years--;
  return years >= 0 && years < 130 ? years : null;
};

/**
 * Whether a registrant is under 18 at camp: from the date of birth (every camp form has one), measured
 * at the camp's first day when set, otherwise today. Falls back to an "age" answer if the date is missing.
 */
export const tooYoungForCamp = (
  dob: unknown,
  minAge: number | null | undefined,
  eventStartsOn?: string | null,
  now = new Date()
): boolean => {
  if (!minAge) return false;
  const age = ageOn(dob, eventStartsOn ? new Date(`${eventStartsOn}T00:00:00Z`) : now);
  return age !== null && age < minAge;
};

export const isMinorAtCamp = (
  details: { dob?: unknown; age?: unknown },
  eventStartsOn?: string | null,
  now = new Date()
): boolean => {
  const at = eventStartsOn ? new Date(`${eventStartsOn}T00:00:00Z`) : now;
  const fromDob = ageOn(details.dob, at);
  if (fromDob !== null) return fromDob < 18;
  const typed = Number(details.age);
  return details.age !== undefined && details.age !== "" && Number.isFinite(typed) ? typed < 18 : false;
};
