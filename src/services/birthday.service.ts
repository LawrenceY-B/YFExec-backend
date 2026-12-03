import cron from "node-cron";
import { IYouthMember } from "../interfaces/youthMember";
import MemberData from "../models/member.model";
import { sendEmail } from "../utils/email.util";

// Ghana is UTC+0 all year, and dates of birth are stored as UTC midnight,
// so all date maths here is done in UTC.
const TIMEZONE = "Africa/Accra";
const DAY_MS = 24 * 60 * 60 * 1000;

export interface UpcomingBirthday {
  name: string;
  date: string; // e.g. "Wed 10 Dec"
  daysAway: number; // 0 = today
  turning: number;
  phone: string;
  careCell: string;
}

const startOfUtcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** The member's birthday in a given year. 29 Feb birthdays fall on 28 Feb in non-leap years. */
const birthdayInYear = (dob: Date, year: number) => {
  const month = dob.getUTCMonth();
  let day = dob.getUTCDate();
  if (month === 1 && day === 29 && !isLeapYear(year)) day = 28;
  return Date.UTC(year, month, day);
};

const formatDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Members whose birthday falls within `days` days of `from` (0 = today only),
 * soonest first. Works across the new year.
 */
export const findUpcomingBirthdays = (
  members: Pick<IYouthMember, "Firstname" | "Lastname" | "DoB" | "Phonenumber" | "BibleStudyCareCell">[],
  from: Date,
  days: number
): UpcomingBirthday[] => {
  const today = startOfUtcDay(from);
  const result: UpcomingBirthday[] = [];

  for (const m of members) {
    const dob = new Date(m.DoB);
    if (isNaN(dob.getTime())) continue;

    const year = new Date(today).getUTCFullYear();
    let next = birthdayInYear(dob, year);
    if (next < today) next = birthdayInYear(dob, year + 1);

    const daysAway = Math.round((next - today) / DAY_MS);
    if (daysAway > days) continue;

    result.push({
      name: `${m.Firstname} ${m.Lastname}`.trim(),
      date: formatDate(next),
      daysAway,
      turning: new Date(next).getUTCFullYear() - dob.getUTCFullYear(),
      phone: m.Phonenumber && m.Phonenumber !== "None" ? m.Phonenumber : "",
      careCell: m.BibleStudyCareCell && m.BibleStudyCareCell !== "None" ? m.BibleStudyCareCell : "",
    });
  }

  return result.sort((a, b) => a.daysAway - b.daysAway || a.name.localeCompare(b.name));
};

/** WELFARE_HEAD_EMAIL may hold one address or a comma-separated list. */
const welfareHeadEmails = () =>
  (process.env.WELFARE_HEAD_EMAIL ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);

export const getUpcomingBirthdays = async (days: number, from = new Date()) => {
  const members = await MemberData.find({}).select("Firstname Lastname DoB Phonenumber BibleStudyCareCell").lean();
  return findUpcomingBirthdays(members, from, days);
};

/** Emails the Head of Welfare a list of birthdays in the next `days` days. Sends nothing if there are none. */
export const sendBirthdayReminder = async (kind: "daily" | "weekly") => {
  const recipients = welfareHeadEmails();
  if (recipients.length === 0) {
    console.warn("WELFARE_HEAD_EMAIL is not set; skipping birthday reminder.");
    return;
  }

  const days = kind === "weekly" ? 7 : 0;
  const birthdays = await getUpcomingBirthdays(days);
  if (birthdays.length === 0) {
    console.log(`Birthday reminder (${kind}): no birthdays, nothing sent.`);
    return;
  }

  const subject =
    kind === "weekly"
      ? `🎂 ${birthdays.length} birthday${birthdays.length === 1 ? "" : "s"} this week`
      : `🎉 Birthday${birthdays.length === 1 ? "" : "s"} today: ${birthdays.map((b) => b.name).join(", ")}`;

  await sendEmail({
    to: recipients.join(","),
    subject,
    template: "birthday-reminder",
    context: {
      heading: kind === "weekly" ? "This week’s birthdays" : "Birthdays today",
      single: birthdays.length === 1,
      preheader: birthdays.map((b) => `${b.name} (${b.daysAway === 0 ? "today" : b.date})`).join(", "),
      intro:
        kind === "weekly"
          ? "Here's who is celebrating this week, so the welfare team can plan calls, messages or visits."
          : "A quick reminder to reach out to these members today.",
      birthdays: birthdays.map((b) => ({
        ...b,
        when: b.daysAway === 0 ? "Today" : b.daysAway === 1 ? "Tomorrow" : `In ${b.daysAway} days`,
        isToday: b.daysAway === 0,
      })),
    },
  });
  console.log(`Birthday reminder (${kind}) sent: ${birthdays.length} birthday(s).`);
};

const runSafely = (kind: "daily" | "weekly") => async () => {
  // Errors inside a cron callback aren't caught by anything outside it.
  try {
    await sendBirthdayReminder(kind);
  } catch (error) {
    console.error(`Birthday reminder (${kind}) failed:`, error);
  }
};

/**
 * - Every Monday at 07:00: the week ahead (today + 7 days).
 * - Every day at 07:00: today's birthdays (skipped on Mondays, since the weekly email already covers today).
 */
export const scheduleBirthdayReminders = () => {
  cron.schedule("0 7 * * 1", runSafely("weekly"), { timezone: TIMEZONE });
  cron.schedule("0 7 * * 0,2-6", runSafely("daily"), { timezone: TIMEZONE });
};
