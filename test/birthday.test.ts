import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { findUpcomingBirthdays } from "../src/services/birthday.service";

const member = (Firstname: string, DoB: string, extra: Record<string, string> = {}) => ({
  Firstname,
  Lastname: "Mensah",
  DoB,
  Phonenumber: "0241234567",
  BibleStudyCareCell: "Grace Cell",
  ...extra,
});
const at = (iso: string) => new Date(`${iso}T07:00:00Z`);

describe("findUpcomingBirthdays", () => {
  it("finds today's birthdays with days=0, and only those", () => {
    const list = findUpcomingBirthdays(
      [member("Ama", "2005-12-03"), member("Kofi", "2004-12-04")],
      at("2026-12-03"),
      0
    );
    assert.deepEqual(list.map((b) => b.name), ["Ama Mensah"]);
    assert.equal(list[0].daysAway, 0);
    assert.equal(list[0].turning, 21);
  });

  it("covers the next 7 days, soonest first, and excludes past and later dates", () => {
    const list = findUpcomingBirthdays(
      [
        member("Late", "2000-12-11"), // 8 days away: excluded
        member("Edge", "2000-12-10"), // 7 days away: included
        member("Soon", "2000-12-05"),
        member("Past", "2000-12-02"), // yesterday: excluded
      ],
      at("2026-12-03"),
      7
    );
    assert.deepEqual(list.map((b) => [b.name, b.daysAway]), [
      ["Soon Mensah", 2],
      ["Edge Mensah", 7],
    ]);
  });

  it("wraps across the new year and gets the age right", () => {
    const list = findUpcomingBirthdays([member("Yaw", "2008-01-02")], at("2026-12-29"), 7);
    assert.equal(list.length, 1);
    assert.equal(list[0].daysAway, 4);
    assert.equal(list[0].turning, 19); // turns 19 on 2 Jan 2027
  });

  it("treats 29 Feb birthdays as 28 Feb in non-leap years", () => {
    const list = findUpcomingBirthdays([member("Leap", "2004-02-29")], at("2027-02-28"), 0);
    assert.equal(list.length, 1);
    assert.equal(list[0].turning, 23);
  });

  it("skips members with an invalid date of birth and blanks 'None' fields", () => {
    const list = findUpcomingBirthdays(
      [member("Bad", "not-a-date"), member("Esi", "2006-12-03", { Phonenumber: "None", BibleStudyCareCell: "None" })],
      at("2026-12-03"),
      0
    );
    assert.equal(list.length, 1);
    assert.equal(list[0].phone, "");
    assert.equal(list[0].careCell, "");
  });
});

describe("birthday-reminder template", () => {
  it("renders the list", () => {
    const Handlebars = require("handlebars");
    const html = Handlebars.compile(readFileSync("src/views/birthday-reminder.hbs", "utf8"))({
      heading: "Birthdays today",
      intro: "Reach out today.",
      single: true,
      birthdays: [{ when: "Today", isToday: true, date: "Thu 3 Dec", name: "Ama Mensah", turning: 21, phone: "0241234567", careCell: "" }],
    });
    assert.match(html, /Ama Mensah/);
    assert.match(html, /tel:0241234567/);
    assert.match(html, /turns 21/);
    assert.match(html, /1 person to celebrate/);
  });
});
