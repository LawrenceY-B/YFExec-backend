import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CampFormSchema } from "../src/interfaces/camp";
import { buildCampForm, CAMPS } from "../src/scripts/seedFormSchema";
import {
  breakingChanges,
  idFromLabel,
  missingCoreFields,
  normaliseFormStructure,
  renderTemplate,
  templateFromForm,
  validateSubmission,
} from "../src/services/formBuilder.service";
import { blankCampTemplate, standardCampTemplate } from "../src/services/formSetup.service";

const camp2026 = buildCampForm(CAMPS[2026]);
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const normalised = (input: unknown) => {
  const r = normaliseFormStructure(input);
  if (!r.value) assert.fail(JSON.stringify(r.problems));
  return r.value;
};

describe("normaliseFormStructure", () => {
  it("accepts the existing 2026 form unchanged", () => {
    assert.deepEqual(normalised(camp2026), camp2026);
  });

  it("keeps the order sent (drag and drop) and strips unknown properties", () => {
    const form = {
      formTitle: "T",
      sections: [
        {
          title: "S",
          uiCollapsed: true, // builder-only state: dropped
          fields: [
            { id: "b", label: "B", type: "text", x: 1 },
            { id: "a", label: "A", type: "text" },
          ],
        },
      ],
    };
    const out = normalised(form);
    assert.deepEqual(out.sections[0].fields.map((f) => f.id), ["b", "a"]);
    assert.equal((out.sections[0] as any).uiCollapsed, undefined);
    assert.equal((out.sections[0].fields[0] as any).x, undefined);
  });

  it("generates ids for new sections and fields from their labels, without collisions", () => {
    const out = normalised({
      formTitle: "T",
      sections: [
        {
          title: "Health & Safety",
          fields: [
            { label: "Blood group?", type: "text" },
            { label: "Blood group?", type: "text" },
            { id: "bloodGroup3", label: "Existing", type: "text" },
            { label: "123", type: "text" },
          ],
        },
      ],
    });
    assert.equal(out.sections[0].id, "healthSafety");
    assert.deepEqual(out.sections[0].fields.map((f) => f.id), ["bloodGroup", "bloodGroup2", "bloodGroup3", "field1_4"]);
  });

  it("reports every problem with a path the UI can highlight", () => {
    const r = normaliseFormStructure({
      formTitle: "",
      sections: [
        {
          title: "S",
          fields: [
            { id: "x", label: "Pick", type: "radio", options: [] },
            { id: "x", label: "Dup", type: "text" },
            { id: "y", label: "Bad type", type: "slider" },
            { id: "z", label: "Opts", type: "select", options: ["A", "a"] },
          ],
        },
      ],
    });
    assert.equal(r.value, null);
    const paths = r.problems.map((p) => p.path);
    assert.ok(paths.includes("formTitle"));
    assert.ok(paths.includes("sections.0.fields.2.type"));
    const r2 = normaliseFormStructure({
      formTitle: "T",
      sections: [
        {
          title: "S",
          fields: [
            { id: "x", label: "Pick", type: "radio", options: [] },
            { id: "x", label: "Dup", type: "text" },
            { id: "z", label: "Opts", type: "select", options: ["A", "a"] },
          ],
        },
      ],
    });
    assert.deepEqual(
      r2.problems.map((p) => p.path),
      ["sections.0.fields.1.id", "sections.0.fields.0.options", "sections.0.fields.2.options"]
    );
  });

  it("drops options from non-option fields", () => {
    const out = normalised({ formTitle: "T", sections: [{ title: "S", fields: [{ id: "a", label: "A", type: "text", options: ["x"] }] }] });
    assert.equal(out.sections[0].fields[0].options, undefined);
  });

  it("rejects non-http links", () => {
    const r = normaliseFormStructure({
      formTitle: "T",
      sections: [{ title: "S", fields: [{ id: "a", label: "A", type: "text", link: "javascript:alert(1)" }] }],
    });
    assert.equal(r.value, null);
  });

  it("idFromLabel makes camelCase ids", () => {
    assert.equal(idFromLabel("Phone Number (WhatsApp)", "f"), "phoneNumberWhatsapp");
    assert.equal(idFromLabel("!!!", "fallback"), "fallback");
  });
});

describe("core fields", () => {
  it("the 2026 form and both built-in templates have them", () => {
    assert.deepEqual(missingCoreFields("camp-registration", camp2026), []);
    assert.deepEqual(missingCoreFields("camp-registration", standardCampTemplate()), []);
    assert.deepEqual(missingCoreFields("camp-registration", blankCampTemplate()), []);
  });

  it("reports removed or retyped core fields", () => {
    const form = clone(camp2026);
    form.sections[0].fields = form.sections[0].fields.filter((f) => f.id !== "email");
    form.sections[0].fields.find((f) => f.id === "dob")!.type = "text";
    assert.deepEqual(missingCoreFields("camp-registration", form).map((p) => p.path), ["dob", "email"]);
  });
});

describe("breakingChanges (once people have registered)", () => {
  it("allows reordering, relabelling and adding", () => {
    const after = clone(camp2026);
    after.sections.reverse();
    after.sections[0].fields[0].label = "New label";
    after.sections[0].fields.push({ id: "tshirt", label: "T-shirt size", type: "select", options: ["S", "M", "L"] });
    assert.deepEqual(breakingChanges(camp2026, after), []);
  });

  it("blocks removing a question or changing its type", () => {
    const after = clone(camp2026);
    after.sections[1].fields = after.sections[1].fields.filter((f) => f.id !== "allergies");
    after.sections[0].fields.find((f) => f.id === "age")!.type = "text";
    assert.deepEqual(breakingChanges(camp2026, after).map((p) => p.path), ["age", "allergies"]);
  });
});

describe("templates", () => {
  it("round-trips a year's form through a template", () => {
    const t = templateFromForm(camp2026, 2026);
    assert.ok(!JSON.stringify(t).includes("2026"));
    assert.ok(t.formTitle.includes("{{year}}"));
    assert.deepEqual(renderTemplate(t, 2026), camp2026);
  });

  it("the standard template has no dates or links from 2026", () => {
    const t = JSON.stringify(standardCampTemplate());
    assert.ok(!t.includes("2026"));
    assert.ok(!t.includes("chat.whatsapp.com"));
    const rendered = renderTemplate(standardCampTemplate(), 2027);
    assert.equal(rendered.formTitle, "LIC Camp 2027 Registration Form");
  });
});

describe("validateSubmission", () => {
  const good = {
    firstName: " Ama ",
    surname: "Mensah",
    gender: "Female",
    dob: "2008-04-02",
    age: "17",
    phoneNumber: "0241234567",
    email: "Ama@Example.com",
    firstTime: "Yes",
    availability: ["All the days"],
    conditions: "No",
    allergies: "No",
    emergencyName: "Akua",
    emergencyRelation: "Mother",
    emergencyContact: "0200000000",
    homeChurch: "LIC",
    declaration: ["Yes, I do"],
    support: "No",
    unknownExtra: "dropped",
  };

  it("accepts a valid registration and cleans it", () => {
    const r = validateSubmission(camp2026, good);
    if (!r.value) assert.fail(JSON.stringify(r.problems));
    assert.equal(r.value.firstName, "Ama");
    assert.equal(r.value.age, 17);
    assert.equal(r.value.email, "ama@example.com");
    assert.equal(r.value.unknownExtra, undefined);
  });

  it("reports missing required answers and bad values per field", () => {
    const r = validateSubmission(camp2026, {
      ...good,
      surname: "",
      gender: "Other",
      email: "not-an-email",
      availability: ["Some day"],
      age: "seventeen",
    });
    assert.equal(r.value, null);
    assert.deepEqual(r.problems.map((p) => p.path).sort(), ["age", "availability", "email", "gender", "surname"]);
  });

  it("accepts YYYY-MM-DD or a full timestamp for dates, and stores YYYY-MM-DD", () => {
    assert.equal(validateSubmission(camp2026, { ...good, dob: "2005-01-15" }).value?.dob, "2005-01-15");
    assert.equal(validateSubmission(camp2026, { ...good, dob: "2005-01-15T00:00:00.000Z" }).value?.dob, "2005-01-15");
    for (const bad of ["15/01/2005", "2005-02-30", "yesterday"]) {
      assert.deepEqual(validateSubmission(camp2026, { ...good, dob: bad }).problems.map((p) => p.path), ["dob"], bad);
    }
  });

  it("rejects objects where text is expected (no query injection into the duplicate check)", () => {
    const r = validateSubmission(camp2026, { ...good, firstName: { $ne: null } });
    assert.equal(r.value, null);
  });

  it("works for questions added in the builder", () => {
    const form: CampFormSchema = clone(camp2026);
    form.sections[0].fields.push({ id: "tshirt", label: "T-shirt size", type: "select", options: ["S", "M"], required: true });
    assert.deepEqual(validateSubmission(form, good).problems.map((p) => p.path), ["tshirt"]);
    const r = validateSubmission(form, { ...good, tshirt: "M" });
    assert.equal(r.value?.tshirt, "M");
  });
});

describe("exclusiveOptions", () => {
  const withExclusive = (exclusiveOptions: unknown, type = "multiselect") => {
    const form = clone(camp2026) as any;
    const f = form.sections.flatMap((s: any) => s.fields).find((x: any) => x.id === "availability");
    f.type = type;
    f.exclusiveOptions = exclusiveOptions;
    return form;
  };
  const availabilityOf = (form: CampFormSchema) => form.sections.flatMap((s) => s.fields).find((f) => f.id === "availability")!;
  const days = availabilityOf(camp2026).options!.filter((o) => o !== "All the days");

  it("is kept on save (duplicates removed, [] the same as none)", () => {
    assert.deepEqual(availabilityOf(normalised(withExclusive(["All the days", "All the days"]))).exclusiveOptions, ["All the days"]);
    assert.equal(availabilityOf(normalised(withExclusive([]))).exclusiveOptions, undefined);
    assert.equal(availabilityOf(normalised(withExclusive(["All the days"], "checkbox"))).exclusiveOptions![0], "All the days");
  });

  it("is dropped on types with a single answer", () => {
    const form = clone(camp2026) as any;
    const f = form.sections.flatMap((s: any) => s.fields).find((x: any) => x.id === "gender");
    f.exclusiveOptions = ["Male"];
    assert.equal(normalised(form).sections.flatMap((s) => s.fields).find((x) => x.id === "gender")!.exclusiveOptions, undefined);
  });

  it("must match an option exactly", () => {
    const r = normaliseFormStructure(withExclusive(["all the days"]));
    assert.equal(r.value, null);
    assert.match(r.problems[0].path, /^sections\.\d+\.fields\.\d+\.exclusiveOptions$/);
    assert.equal(r.problems[0].message, `"all the days" isn't one of this question's options`);
  });

  it("isn't a breaking change once people have registered", () => {
    assert.deepEqual(breakingChanges(camp2026, normalised(withExclusive(["All the days"]))), []);
  });

  it("survives templates and {{year}} replacement", () => {
    const form = normalised(withExclusive(["All the days"]));
    assert.deepEqual(availabilityOf(renderTemplate(templateFromForm(form, 2026), 2027)).exclusiveOptions, ["All the days"]);
  });

  const base = {
    firstName: "Ama", surname: "Mensah", gender: "Female", dob: "2008-04-02", age: "17", phoneNumber: "0241234567",
    email: "a@example.com", firstTime: "Yes", conditions: "No", allergies: "No", emergencyName: "Akua",
    emergencyRelation: "Mother", emergencyContact: "0200000000", homeChurch: "LIC", declaration: ["Yes, I do"], support: "No",
  };

  it("submission: an exclusive option can't be combined with others", () => {
    const r = validateSubmission(normalised(withExclusive(["All the days"])), { ...base, availability: ["All the days", days[0]] });
    assert.equal(r.value, null);
    assert.deepEqual(r.problems, [{ path: "availability", message: `"All the days" can't be combined with other answers` }]);
  });

  it("submission: the exclusive option alone, or several ordinary ones, are fine", () => {
    const form = normalised(withExclusive(["All the days"]));
    assert.ok(validateSubmission(form, { ...base, availability: ["All the days"] }).value);
    assert.ok(validateSubmission(form, { ...base, availability: days.slice(0, 2) }).value);
    const plain = withExclusive(undefined);
    delete availabilityOf(plain).exclusiveOptions;
    assert.ok(validateSubmission(normalised(plain), { ...base, availability: ["All the days", days[0]] }).value);
  });
});

describe("built-in camp form and template", () => {
  it("make \"All the days\" exclusive", () => {
    const days = (form: CampFormSchema) => form.sections.flatMap((s) => s.fields).find((f) => f.id === "availability")!;
    assert.deepEqual(days(camp2026).exclusiveOptions, ["All the days"]);
    const template = days(standardCampTemplate());
    assert.deepEqual(template.exclusiveOptions, ["All the days"]);
    assert.ok(template.options!.includes("All the days"));
    assert.deepEqual(days(normalised(renderTemplate(standardCampTemplate(), 2028))).exclusiveOptions, ["All the days"]);
  });
});

describe("showIf (follow-up questions)", () => {
  const form = (): CampFormSchema => ({
    formTitle: "Camp",
    sections: [
      {
        id: "s",
        title: "S",
        fields: [
          { id: "conditions", label: "Any condition?", type: "radio", options: ["Yes", "No"], required: true },
          { id: "details", label: "Which?", type: "text", required: true, showIf: { fieldId: "conditions", anyOf: ["Yes"] } },
          { id: "meds", label: "Medication?", type: "text", required: true, showIf: { fieldId: "details", anyOf: ["x"] } },
        ],
      },
    ],
  });
  const chained = (): CampFormSchema => {
    const f = form();
    f.sections[0].fields[2] = { id: "days", label: "Days", type: "checkbox", options: ["Fri", "Sat"] , showIf: { fieldId: "conditions", anyOf: ["Yes"] } };
    f.sections[0].fields.push({ id: "why", label: "Why Sat?", type: "text", required: true, showIf: { fieldId: "days", anyOf: ["Sat"] } });
    return f;
  };

  it("accepts a rule on an earlier choice question", () => {
    const f = chained();
    assert.deepEqual(normaliseFormStructure(f).problems, []);
    assert.deepEqual(normaliseFormStructure(f).value!.sections[0].fields[1].showIf, { fieldId: "conditions", anyOf: ["Yes"] });
  });

  it("rejects rules on a later, missing or non-choice question, or an unknown option", () => {
    const messages = (f: CampFormSchema) => normaliseFormStructure(f).problems.map((p) => p.message).join(" | ");
    assert.match(messages(form()), /question with options/); // meds depends on a text question
    const later = chained();
    later.sections[0].fields[0].showIf = { fieldId: "days", anyOf: ["Fri"] };
    assert.match(messages(later), /comes before it/);
    const badOption = chained();
    badOption.sections[0].fields[1].showIf = { fieldId: "conditions", anyOf: ["Maybe"] };
    assert.match(messages(badOption), /"Maybe" isn't one of the options/);
  });

  it("only requires a follow-up when it's shown, and drops hidden answers", () => {
    const f = chained();
    assert.deepEqual(validateSubmission(f, { conditions: "No", details: "stale" }).value, { conditions: "No" });
    assert.deepEqual(
      validateSubmission(f, { conditions: "Yes" }).problems.map((p) => p.path),
      ["details"]
    );
    // "why" depends on "days", which is hidden when conditions is No.
    assert.deepEqual(validateSubmission(f, { conditions: "No", days: ["Sat"] }).problems, []);
    assert.deepEqual(
      validateSubmission(f, { conditions: "Yes", details: "Asthma", days: ["Sat"] }).problems.map((p) => p.path),
      ["why"]
    );
  });
});
