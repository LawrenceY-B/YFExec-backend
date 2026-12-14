import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ageOn, isMinorAtCamp, tooYoungForCamp } from "../src/utils/age.util";
import { toInternationalPhone } from "../src/utils/phone.util";

describe("toInternationalPhone", () => {
  it("turns what people type into +233 numbers", () => {
    for (const typed of ["0244123456", "024 412 3456", "024-412-3456", "+233 24 412 3456", "233244123456", "00233244123456", "244123456", " 0244123456 "])
      assert.equal(toInternationalPhone(typed), "+233244123456", typed);
  });
  it("keeps other international numbers and rejects junk", () => {
    assert.equal(toInternationalPhone("+44 7700 900123"), "+447700900123");
    for (const bad of ["", "abc", "12345", "02441234567890", null, undefined, {}]) assert.equal(toInternationalPhone(bad), null, String(bad));
  });
});

describe("isMinorAtCamp", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  it("uses the date of birth, at the camp's first day when set", () => {
    // Turns 18 on 2026-12-20: a minor today, an adult by a camp starting on 2027-01-01.
    assert.equal(isMinorAtCamp({ dob: "2008-12-20" }, null, now), true);
    assert.equal(isMinorAtCamp({ dob: "2008-12-20" }, "2027-01-01", now), false);
    assert.equal(isMinorAtCamp({ dob: "2009-01-02" }, "2027-01-01", now), true); // birthday a day after camp starts
    assert.equal(isMinorAtCamp({ dob: "2009-01-01" }, "2027-01-01", now), false); // 18 on the first day
  });
  it("trusts the date of birth over a typed age, and falls back to age without one", () => {
    assert.equal(isMinorAtCamp({ dob: "2010-05-05", age: 25 }, null, now), true);
    assert.equal(isMinorAtCamp({ age: 16 }, null, now), true);
    assert.equal(isMinorAtCamp({ age: "19" }, null, now), false);
    assert.equal(isMinorAtCamp({}, null, now), false);
  });
  it("ageOn rejects bad dates", () => {
    assert.equal(ageOn("not a date", now), null);
    assert.equal(ageOn("2030-01-01", now), null);
    assert.equal(ageOn("2000-12-03", now), 26);
  });
});

describe("tooYoungForCamp", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  it("measures age on the first day of camp", () => {
    assert.equal(tooYoungForCamp("2016-01-07", 11, "2027-01-07", now), false);
    assert.equal(tooYoungForCamp("2016-01-08", 11, "2027-01-07", now), true);
  });
  it("allows everyone when there is no minimum age", () => {
    assert.equal(tooYoungForCamp("2024-01-01", null, "2027-01-07", now), false);
  });
});
