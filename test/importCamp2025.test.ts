import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { camp2025Form, cleanAvailability, cleanDob, dedupe, rowToDetails } from "../src/scripts/importCamp2025";

describe("Camp 2025 import cleaning", () => {
  it("repairs two-digit-year birth dates and drops impossible ones", () => {
    assert.deepEqual(cleanDob("3/2/0004", 20), { dob: "2004-03-02", fixed: true });
    assert.deepEqual(cleanDob(new Date("1997-01-24T00:00:00Z"), 27), { dob: "1997-01-24", fixed: false });
    assert.equal(cleanDob(new Date("2024-12-14T00:00:00Z"), 39).dob, ""); // the day they filled the form in
    assert.equal(cleanDob(new Date("2000-01-01T00:00:00Z"), 15).dob, ""); // disagrees with their age
    assert.equal(cleanDob("", 20).dob, "");
  });

  it("maps the 2025 day answers to the form's options", () => {
    assert.deepEqual(cleanAvailability("All the days"), ["All the days"]);
    assert.deepEqual(cleanAvailability("2nd January, 2025, 3rd January, 2025"), ["2nd January, 2025", "3rd January, 2025"]);
    assert.deepEqual(cleanAvailability("4th January, 2025, 5th January,2025"), ["4th January, 2025", "5th January, 2025"]);
    assert.deepEqual(cleanAvailability("2nd January, 2025, All the days"), ["All the days"]);
  });

  it("converts a row, fixing phones, church and support amount", () => {
    const row: unknown[] = Array(32).fill("");
    Object.assign(row, { 1: " Ama ", 2: "Mensah", 4: "Female", 5: "17", 6: 244123456, 8: new Date("2007-05-05T00:00:00Z"),
      12: "Yes", 13: "Asthma", 14: "No", 15: "dust", 21: "Pentecost", 26: "I am not sure", 29: "Yes", 30: "GHC 50" });
    const { details } = rowToDetails(row);
    assert.equal(details.firstName, "Ama");
    assert.equal(details.phoneNumber, "0244123456");
    assert.equal(details.conditionDetails, "Asthma");
    assert.equal(details.allergyDetails, undefined); // said No, so the stray text is dropped
    assert.deepEqual([details.homeChurch, details.otherChurch], ["Other", "Pentecost"]);
    assert.equal(details.isMember, "Not Sure");
    assert.equal(details.supportAmount, 50);
  });

  it("keeps each person's latest submission", () => {
    const a = { details: { firstName: "Ama", surname: "M", dob: "2007-05-05", n: 1 }, submittedAt: new Date("2024-12-14") };
    const b = { details: { firstName: "ama", surname: "M", dob: "2007-05-05", n: 2 }, submittedAt: new Date("2024-12-20") };
    assert.deepEqual(dedupe([b, a]).map((p) => p.details.n), [2]);
  });

  it("the 2025 form has all four days and one group question", () => {
    const fields = camp2025Form().sections.flatMap((s) => s.fields);
    assert.equal(fields.find((f) => f.id === "availability")!.options!.length, 5);
    assert.ok(fields.some((f) => f.id === "cellGroupName"));
    assert.ok(!fields.some((f) => f.id === "careCellGroupName"));
  });
});
