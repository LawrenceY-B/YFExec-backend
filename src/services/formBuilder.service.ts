import Joi from "joi";
import { CampFormSchema, Field, FIELD_TYPES, FieldType, MULTI_ANSWER_TYPES, OPTION_FIELD_TYPES, Section } from "../interfaces/camp";

/** Form types the builder can create. Each has its own public submit flow. */
export const FORM_TYPES = ["camp-registration"] as const;
export type FormType = (typeof FORM_TYPES)[number];

/**
 * Fields the registration flow depends on (duplicate check, SMS, email, minors, export).
 * The builder may move or relabel them but can't remove them or change their type.
 */
export const CORE_FIELDS: Record<FormType, { id: string; type: FieldType; label: string }[]> = {
  "camp-registration": [
    { id: "firstName", type: "text", label: "First Name" },
    { id: "surname", type: "text", label: "Surname" },
    { id: "gender", type: "radio", label: "Gender" },
    { id: "dob", type: "date", label: "Date of Birth" },
    { id: "phoneNumber", type: "tel", label: "Phone Number" },
    { id: "email", type: "email", label: "Active Email Address" },
  ],
};

export const LIMITS = {
  sections: 30,
  fieldsPerSection: 60,
  options: 100,
  labelLength: 500,
  descriptionLength: 2000,
  optionLength: 200,
};

const ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,59}$/;

const fieldSchema = Joi.object({
  id: Joi.string().pattern(ID_PATTERN).allow("").messages({
    "string.pattern.base": "Field id must start with a letter and contain only letters, numbers and _",
  }),
  label: Joi.string().trim().min(1).max(LIMITS.labelLength).required(),
  type: Joi.string()
    .valid(...FIELD_TYPES)
    .required(),
  required: Joi.boolean().default(false),
  description: Joi.string().allow("").max(LIMITS.descriptionLength),
  placeholder: Joi.string().allow("").max(200),
  options: Joi.array().items(Joi.string().trim().min(1).max(LIMITS.optionLength)).max(LIMITS.options),
  exclusiveOptions: Joi.array().items(Joi.string().trim().min(1).max(LIMITS.optionLength)).max(LIMITS.options),
  link: Joi.string().allow("").uri({ scheme: ["http", "https"] }),
  showIf: Joi.object({
    fieldId: Joi.string().pattern(ID_PATTERN).required(),
    anyOf: Joi.array().items(Joi.string().trim().min(1).max(LIMITS.optionLength)).min(1).max(LIMITS.options).required(),
  }),
});

const sectionSchema = Joi.object({
  id: Joi.string().pattern(ID_PATTERN).allow(""),
  title: Joi.string().trim().min(1).max(200).required(),
  description: Joi.string().allow("").max(LIMITS.descriptionLength),
  fields: Joi.array().items(fieldSchema).max(LIMITS.fieldsPerSection).required(),
});

const formStructureSchema = Joi.object({
  formTitle: Joi.string().trim().min(1).max(200).required(),
  description: Joi.string().allow("").max(LIMITS.descriptionLength),
  prospectusUrl: Joi.string().allow("").uri({ scheme: ["http", "https"] }),
  sections: Joi.array().items(sectionSchema).min(1).max(LIMITS.sections).required(),
});

export interface StructureProblem {
  path: string;
  message: string;
}

/** Turns a label into a camelCase id, e.g. "Phone Number (WhatsApp)" -> "phoneNumberWhatsapp". */
export const idFromLabel = (label: string, fallback: string) => {
  const words = label
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9 ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  const id = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join("");
  return /^[a-zA-Z]/.test(id) ? id.slice(0, 50) : fallback;
};

const uniqueId = (base: string, used: Set<string>) => {
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}${n}`;
  used.add(id);
  return id;
};

/**
 * Validates a form structure sent by the builder and returns a cleaned copy:
 * unknown properties removed, missing section/field ids generated, option lists only on option fields.
 * Returns problems instead when the structure is invalid.
 */
export const normaliseFormStructure = (
  input: unknown
): { value: CampFormSchema; problems: [] } | { value: null; problems: StructureProblem[] } => {
  const { error, value } = formStructureSchema.validate(input, { abortEarly: false, stripUnknown: true });
  if (error) {
    return {
      value: null,
      problems: error.details.map((d) => ({ path: d.path.join("."), message: d.message.replace(/"/g, "") })),
    };
  }

  const problems: StructureProblem[] = [];
  const sectionIds = new Set<string>();
  const fieldIds = new Set<string>();

  // Reserve ids that were supplied so generated ones never collide with them.
  const suppliedSectionIds = value.sections.map((s: Section) => s.id).filter(Boolean);
  const suppliedFieldIds = value.sections.flatMap((s: Section) => s.fields.map((f) => f.id)).filter(Boolean);
  const seenS = new Set<string>();
  const seenF = new Set<string>();
  value.sections.forEach((s: Section, si: number) => {
    if (s.id && seenS.has(s.id)) problems.push({ path: `sections.${si}.id`, message: `Duplicate section id "${s.id}"` });
    if (s.id) seenS.add(s.id);
    s.fields.forEach((f, fi) => {
      if (f.id && seenF.has(f.id))
        problems.push({ path: `sections.${si}.fields.${fi}.id`, message: `Duplicate field id "${f.id}"` });
      if (f.id) seenF.add(f.id);
    });
  });
  suppliedSectionIds.forEach((id: string) => sectionIds.add(id));
  suppliedFieldIds.forEach((id: string) => fieldIds.add(id));

  const sections: Section[] = value.sections.map((s: Section, si: number) => {
    const sectionId = s.id || uniqueId(idFromLabel(s.title, `section${si + 1}`), sectionIds);
    const fields: Field[] = s.fields.map((f, fi) => {
      const id = f.id || uniqueId(idFromLabel(f.label, `field${si + 1}_${fi + 1}`), fieldIds);
      const field: Field = { id, label: f.label, type: f.type };
      if (f.required) field.required = true;
      if (f.description) field.description = f.description;
      if (f.placeholder) field.placeholder = f.placeholder;
      if (f.link) field.link = f.link;
      if (f.showIf) field.showIf = { fieldId: f.showIf.fieldId, anyOf: [...new Set(f.showIf.anyOf)] };
      if (OPTION_FIELD_TYPES.includes(f.type)) {
        const options = f.options ?? [];
        if (options.length === 0) {
          problems.push({ path: `sections.${si}.fields.${fi}.options`, message: `"${f.label}" needs at least one option` });
        }
        const lower = options.map((o) => o.toLowerCase());
        if (new Set(lower).size !== lower.length) {
          problems.push({ path: `sections.${si}.fields.${fi}.options`, message: `"${f.label}" has duplicate options` });
        }
        field.options = options;

        // Only for questions with several answers; dropped elsewhere. Duplicates are removed; [] = none.
        const exclusive = [...new Set(f.exclusiveOptions ?? [])];
        if (MULTI_ANSWER_TYPES.includes(f.type) && exclusive.length) {
          const missing = exclusive.find((o) => !options.includes(o));
          if (missing !== undefined)
            problems.push({
              path: `sections.${si}.fields.${fi}.exclusiveOptions`,
              message: `"${missing}" isn't one of this question's options`,
            });
          field.exclusiveOptions = exclusive;
        }
      }
      return field;
    });
    const section: Section = { id: sectionId, title: s.title, fields };
    if (s.description) section.description = s.description;
    return section;
  });

  problems.push(...showIfProblems(sections));
  if (problems.length) return { value: null, problems };

  const form: CampFormSchema = { formTitle: value.formTitle, sections };
  if (value.description) form.description = value.description;
  if (value.prospectusUrl) form.prospectusUrl = value.prospectusUrl;
  return { value: form, problems: [] };
};

const allFields = (form: CampFormSchema) => form.sections.flatMap((s) => s.fields);

/** A showIf must point at an earlier choice question and only name its options. Earlier-only rules out loops. */
const showIfProblems = (sections: Section[]): StructureProblem[] => {
  const problems: StructureProblem[] = [];
  const earlier = new Map<string, Field>();
  sections.forEach((s, si) =>
    s.fields.forEach((f, fi) => {
      if (f.showIf) {
        const path = `sections.${si}.fields.${fi}.showIf`;
        const controller = earlier.get(f.showIf.fieldId);
        if (!controller)
          problems.push({ path, message: `"${f.label}" can only depend on a question that comes before it` });
        else if (!OPTION_FIELD_TYPES.includes(controller.type))
          problems.push({ path, message: `"${f.label}" can only depend on a question with options` });
        else {
          const missing = f.showIf.anyOf.find((o) => !controller.options?.includes(o));
          if (missing !== undefined)
            problems.push({ path, message: `"${missing}" isn't one of the options of "${controller.label}"` });
        }
      }
      earlier.set(f.id, f);
    })
  );
  return problems;
};

/** Whether a question is shown for these answers. A question whose controlling question is hidden is hidden too. */
export const visibleFieldIds = (form: CampFormSchema, answers: Record<string, unknown>): Set<string> => {
  const visible = new Set<string>();
  for (const f of allFields(form)) {
    if (!f.showIf) {
      visible.add(f.id);
      continue;
    }
    if (!visible.has(f.showIf.fieldId)) continue;
    const answer = answers[f.showIf.fieldId];
    const given = Array.isArray(answer) ? answer : [answer];
    if (f.showIf.anyOf.some((o) => given.includes(o))) visible.add(f.id);
  }
  return visible;
};

/** Core fields a form type needs that are missing or have the wrong type. */
export const missingCoreFields = (formType: FormType, form: CampFormSchema): StructureProblem[] => {
  const byId = new Map(allFields(form).map((f) => [f.id, f]));
  return CORE_FIELDS[formType].flatMap((core) => {
    const f = byId.get(core.id);
    if (!f) return [{ path: core.id, message: `"${core.label}" (${core.id}) is required by the registration flow` }];
    if (f.type !== core.type) return [{ path: core.id, message: `"${core.label}" must stay a ${core.type} field` }];
    return [];
  });
};

/**
 * Once people have registered, existing questions can't be deleted or change type,
 * because the saved answers are keyed by field id. Reordering, relabelling and adding are fine.
 */
export const breakingChanges = (before: CampFormSchema, after: CampFormSchema): StructureProblem[] => {
  const afterById = new Map(allFields(after).map((f) => [f.id, f]));
  return allFields(before).flatMap((f) => {
    const now = afterById.get(f.id);
    if (!now) return [{ path: f.id, message: `"${f.label}" can't be removed: people have already answered it` }];
    if (now.type !== f.type)
      return [{ path: f.id, message: `"${f.label}" can't change from ${f.type} to ${now.type}: people have already answered it` }];
    return [];
  });
};

/** Replaces {{year}} in every piece of text in a template. */
export const renderTemplate = (schema: CampFormSchema, year: number): CampFormSchema =>
  JSON.parse(JSON.stringify(schema).replace(/\{\{\s*year\s*\}\}/g, String(year)));

/** The reverse of renderTemplate: turns a year's form into a reusable template. */
export const templateFromForm = (schema: CampFormSchema, year: number): CampFormSchema =>
  JSON.parse(JSON.stringify(schema).replace(new RegExp(`\\b${year}\\b`, "g"), "{{year}}"));

const EMAIL = Joi.string().email({ tlds: { allow: false } });
const PHONE = /^\+?[0-9 ()-]{7,20}$/;

/**
 * Checks a registration against the published form. Returns cleaned details
 * (only known fields; numbers as numbers) or a list of problems keyed by field id.
 */
export const validateSubmission = (
  form: CampFormSchema,
  details: Record<string, unknown>
): { value: Record<string, unknown>; problems: [] } | { value: null; problems: StructureProblem[] } => {
  const problems: StructureProblem[] = [];
  const clean: Record<string, unknown> = {};
  const visible = visibleFieldIds(form, details);

  for (const f of allFields(form)) {
    // Answers to hidden questions are dropped, and hidden questions are never required.
    if (!visible.has(f.id)) continue;
    const raw = details[f.id];
    const empty =
      raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "") || (Array.isArray(raw) && raw.length === 0);
    if (empty) {
      if (f.required && f.type !== "datetime") problems.push({ path: f.id, message: `"${f.label}" is required` });
      continue;
    }
    const fail = (message: string) => problems.push({ path: f.id, message: `"${f.label}" ${message}` });

    switch (f.type) {
      case "number": {
        const n = typeof raw === "number" ? raw : Number(String(raw).trim());
        if (!Number.isFinite(n)) fail("must be a number");
        else clean[f.id] = n;
        break;
      }
      case "date": {
        // Stored as YYYY-MM-DD so the duplicate check compares like with like.
        // A full ISO timestamp (e.g. "2005-01-15T00:00:00.000Z") is accepted and cut to its date.
        const value = typeof raw === "string" ? raw.trim() : "";
        const match = /^(\d{4}-\d{2}-\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value);
        if (!match || isNaN(new Date(`${match[1]}T00:00:00Z`).getTime()) || new Date(`${match[1]}T00:00:00Z`).toISOString().slice(0, 10) !== match[1])
          fail("must be a date (YYYY-MM-DD)");
        else clean[f.id] = match[1];
        break;
      }
      case "datetime": {
        if (typeof raw !== "string" || isNaN(new Date(raw).getTime())) fail("must be a valid date");
        else clean[f.id] = raw.trim();
        break;
      }
      case "email": {
        if (typeof raw !== "string" || EMAIL.validate(raw.trim()).error) fail("must be a valid email address");
        else clean[f.id] = raw.trim().toLowerCase();
        break;
      }
      case "tel": {
        if (typeof raw !== "string" || !PHONE.test(raw.trim())) fail("must be a valid phone number");
        else clean[f.id] = raw.trim();
        break;
      }
      case "radio":
      case "select": {
        if (typeof raw !== "string" || !f.options?.includes(raw)) fail(`must be one of: ${f.options?.join(", ")}`);
        else clean[f.id] = raw;
        break;
      }
      case "checkbox":
      case "multiselect": {
        const values = Array.isArray(raw) ? raw : [raw];
        const unique = [...new Set(values)];
        const exclusive = unique.find((v) => f.exclusiveOptions?.includes(v as string));
        if (!values.every((v) => typeof v === "string" && f.options?.includes(v)))
          fail(`must only contain: ${f.options?.join(", ")}`);
        else if (exclusive !== undefined && unique.length > 1)
          problems.push({ path: f.id, message: `"${exclusive}" can't be combined with other answers` });
        else clean[f.id] = unique;
        break;
      }
      default: {
        if (typeof raw !== "string") fail("must be text");
        else if (raw.length > 5000) fail("is too long");
        else clean[f.id] = raw.trim();
      }
    }
  }

  return problems.length ? { value: null, problems } : { value: clean, problems: [] };
};
