import { NextFunction, Request, Response } from "express";
import Joi from "joi";
import { ResponseCode } from "../../global/enums/response";
import { CampFormSchema, FIELD_TYPES, IFormSchema, OPTION_FIELD_TYPES, FIELD_PROPERTIES, MULTI_ANSWER_TYPES } from "../../interfaces/camp";
import { CampAttendeesData, campFormData } from "../../models/camp.model";
import FormTemplateData from "../../models/formTemplate.model";
import {
  breakingChanges,
  CORE_FIELDS,
  FORM_TYPES,
  FormType,
  LIMITS,
  missingCoreFields,
  normaliseFormStructure,
  renderTemplate,
  StructureProblem,
  templateFromForm,
} from "../../services/formBuilder.service";
import { publishScheduleProblems, registrationState, toIso, validateSchedule } from "../../services/formSchedule.service";
import { blankCampTemplate } from "../../services/formSetup.service";

type FormParams = { formId: string; year: string };

const ok = (res: Response, status: number, message: string, data?: unknown, extra: object = {}) =>
  res.status(status).json({ success: true, responseCode: ResponseCode.SUCCESS, message, data, ...extra });

const fail = (res: Response, status: number, responseCode: ResponseCode, message: string, extra: object = {}) =>
  res.status(status).json({ success: false, responseCode, message, ...extra });

const invalidStructure = (res: Response, problems: StructureProblem[], message = "The form has problems") =>
  fail(res, 400, ResponseCode.VALIDATION_ERROR, message, { errors: problems });

const actor = (req: Request) => req.user?.name || req.user?.userId || "unknown";

const parseFormKey = (params: FormParams): { formId: FormType; year: number } | string => {
  if (!(FORM_TYPES as readonly string[]).includes(params.formId))
    return `Unknown form type "${params.formId}". Supported: ${FORM_TYPES.join(", ")}`;
  const year = Number(params.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return "Year must be between 2000 and 2100";
  return { formId: params.formId as FormType, year };
};

const submissionCount = (formId: string, year: number) => CampAttendeesData.countDocuments({ formId, year });

const present = (form: IFormSchema, submissions: number) => ({
  formId: form.formId,
  year: form.year,
  status: form.status,
  version: form.version,
  title: form.schema?.formTitle,
  submissions,
  schema: form.schema,
  createdBy: form.createdBy ?? null,
  updatedBy: form.updatedBy ?? null,
  createdAt: form.createdAt ?? null,
  updatedAt: form.updatedAt ?? null,
  publishedAt: form.publishedAt ?? null,
  opensAt: toIso(form.opensAt),
  closesAt: toIso(form.closesAt),
  eventStartsOn: form.eventStartsOn ?? null,
  eventEndsOn: form.eventEndsOn ?? null,
  minAge: form.minAge ?? null,
  registrationState: registrationState(form),
  warnings: missingCoreFields(form.formId as FormType, form.schema),
});

/* ----------------------------- builder metadata ---------------------------- */

/** Everything the builder UI needs to render its palette and enforce the rules client-side. */
export const getBuilderMeta = (_req: Request, res: Response) =>
  ok(res, 200, "Form builder settings", {
    formTypes: FORM_TYPES,
    fieldTypes: FIELD_TYPES.map((type) => ({
      type,
      hasOptions: OPTION_FIELD_TYPES.includes(type),
      allowsExclusiveOptions: MULTI_ANSWER_TYPES.includes(type),
    })),
    fieldProperties: FIELD_PROPERTIES,
    coreFields: CORE_FIELDS,
    statuses: ["draft", "published", "closed"],
    limits: LIMITS,
    idPattern: "^[a-zA-Z][a-zA-Z0-9_]{0,59}$",
    templatePlaceholders: ["{{year}}"],
  });

/** Checks a structure without saving it (for live feedback in the builder). */
export const validateStructure = (req: Request, res: Response) => {
  const formId = (req.body?.formId ?? "camp-registration") as FormType;
  if (!(FORM_TYPES as readonly string[]).includes(formId))
    return fail(res, 400, ResponseCode.VALIDATION_ERROR, `Unknown form type "${formId}"`);
  const result = normaliseFormStructure(req.body?.schema);
  if (!result.value) return invalidStructure(res, result.problems);
  return ok(res, 200, "The form structure is valid", {
    schema: result.value,
    warnings: missingCoreFields(formId, result.value),
  });
};

/* --------------------------------- templates -------------------------------- */

export const listTemplates = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const templates = await FormTemplateData.find({})
      .select("templateId name description builtIn createdBy updatedAt schema -_id")
      .sort({ builtIn: -1, name: 1 })
      .lean();
    return ok(
      res,
      200,
      "Templates",
      templates.map(({ schema, ...t }) => ({
        ...t,
        sections: schema?.sections?.length ?? 0,
        fields: schema?.sections?.reduce((n, s) => n + s.fields.length, 0) ?? 0,
      }))
    );
  } catch (error) {
    next(error);
  }
};

export const getTemplate = async (req: Request<{ templateId: string }>, res: Response, next: NextFunction) => {
  try {
    const template = await FormTemplateData.findOne({ templateId: req.params.templateId }).select("-_id -__v").lean();
    if (!template) return fail(res, 404, ResponseCode.NOT_FOUND, "Template not found");
    return ok(res, 200, "Template", template);
  } catch (error) {
    next(error);
  }
};

const templateBody = Joi.object({
  name: Joi.string().trim().min(1).max(100),
  description: Joi.string().allow("").max(500),
  schema: Joi.object(),
  fromForm: Joi.object({ formId: Joi.string().required(), year: Joi.number().integer().required() }),
}).oxor("schema", "fromForm");

/** Body: { name, description?, schema } or { name, description?, fromForm: { formId, year } }. */
export const createTemplate = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { error, value } = templateBody.validate(req.body);
    if (error) return fail(res, 400, ResponseCode.VALIDATION_ERROR, error.details[0].message);
    if (!value.name) return fail(res, 400, ResponseCode.VALIDATION_ERROR, '"name" is required');

    let schema: unknown = value.schema;
    if (value.fromForm) {
      const form = await campFormData.findOne({ formId: value.fromForm.formId, year: value.fromForm.year }).lean();
      if (!form) return fail(res, 404, ResponseCode.NOT_FOUND, "Form not found");
      schema = templateFromForm(form.schema, form.year);
    }
    if (!schema) return fail(res, 400, ResponseCode.VALIDATION_ERROR, 'Send either "schema" or "fromForm"');

    const result = normaliseFormStructure(schema);
    if (!result.value) return invalidStructure(res, result.problems);

    const template = await new FormTemplateData({
      templateId: crypto.randomUUID(),
      name: value.name,
      description: value.description ?? "",
      schema: result.value,
      builtIn: false,
      createdBy: actor(req),
      updatedBy: actor(req),
    }).save();
    const { _id, __v, ...data } = template.toObject() as any;
    return ok(res, 201, "Template created", data);
  } catch (error) {
    next(error);
  }
};

export const updateTemplate = async (req: Request<{ templateId: string }>, res: Response, next: NextFunction) => {
  try {
    const { error, value } = templateBody.validate(req.body);
    if (error) return fail(res, 400, ResponseCode.VALIDATION_ERROR, error.details[0].message);
    if (value.fromForm) return fail(res, 400, ResponseCode.VALIDATION_ERROR, '"fromForm" is only for creating templates');

    const template = await FormTemplateData.findOne({ templateId: req.params.templateId });
    if (!template) return fail(res, 404, ResponseCode.NOT_FOUND, "Template not found");
    if (template.builtIn)
      return fail(res, 403, ResponseCode.FORBIDDEN, "Built-in templates can't be changed. Create your own copy instead.");

    if (value.schema) {
      const result = normaliseFormStructure(value.schema);
      if (!result.value) return invalidStructure(res, result.problems);
      template.set("schema", result.value);
      template.markModified("schema");
    }
    if (value.name) template.name = value.name;
    if (value.description !== undefined) template.description = value.description;
    template.updatedBy = actor(req);
    await template.save();
    const { _id, __v, ...data } = template.toObject() as any;
    return ok(res, 200, "Template updated", data);
  } catch (error) {
    next(error);
  }
};

export const deleteTemplate = async (req: Request<{ templateId: string }>, res: Response, next: NextFunction) => {
  try {
    const template = await FormTemplateData.findOne({ templateId: req.params.templateId });
    if (!template) return fail(res, 404, ResponseCode.NOT_FOUND, "Template not found");
    if (template.builtIn) return fail(res, 403, ResponseCode.FORBIDDEN, "Built-in templates can't be deleted");
    await template.deleteOne();
    return ok(res, 200, "Template deleted");
  } catch (error) {
    next(error);
  }
};

/* ----------------------------------- forms ---------------------------------- */

export const listForms = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const filter: Record<string, unknown> = {};
    if (typeof req.query.formId === "string") filter.formId = req.query.formId;
    const forms = await campFormData.find(filter).sort({ year: -1 }).lean();
    const counts = await CampAttendeesData.aggregate([
      { $group: { _id: { formId: "$formId", year: "$year" }, n: { $sum: 1 } } },
    ]);
    const countOf = (f: IFormSchema) =>
      counts.find((c) => c._id.formId === f.formId && c._id.year === f.year)?.n ?? 0;
    return ok(
      res,
      200,
      "Forms",
      forms.map((f) => {
        const { schema, warnings, ...summary } = present(f, countOf(f));
        return summary;
      })
    );
  } catch (error) {
    next(error);
  }
};

export const getForm = async (req: Request<FormParams>, res: Response, next: NextFunction) => {
  try {
    const key = parseFormKey(req.params);
    if (typeof key === "string") return fail(res, 400, ResponseCode.VALIDATION_ERROR, key);
    const form = await campFormData.findOne(key).lean();
    if (!form) return fail(res, 404, ResponseCode.NOT_FOUND, "Form not found");
    return ok(res, 200, "Form", present(form, await submissionCount(key.formId, key.year)));
  } catch (error) {
    next(error);
  }
};

const createBody = Joi.object({
  formId: Joi.string()
    .valid(...FORM_TYPES)
    .required(),
  year: Joi.number().integer().min(2000).max(2100).required(),
  templateId: Joi.string(),
  copyFromYear: Joi.number().integer(),
  schema: Joi.object(),
}).oxor("templateId", "copyFromYear", "schema");

/**
 * Creates a draft. Start from one of: templateId, copyFromYear (an earlier form of the same type),
 * or a full schema. With none of them, starts from the blank template.
 */
export const createForm = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { error, value } = createBody.validate(req.body);
    if (error) return fail(res, 400, ResponseCode.VALIDATION_ERROR, error.details[0].message.replace(/"/g, ""));
    const { formId, year } = value as { formId: FormType; year: number };

    if (await campFormData.exists({ formId, year }))
      return fail(res, 409, ResponseCode.CONFLICT, `A ${formId} form for ${year} already exists. Edit that one instead.`);

    let source: CampFormSchema;
    if (value.templateId) {
      const template = await FormTemplateData.findOne({ templateId: value.templateId }).lean();
      if (!template) return fail(res, 404, ResponseCode.NOT_FOUND, "Template not found");
      source = renderTemplate(template.schema, year);
    } else if (value.copyFromYear) {
      const previous = await campFormData.findOne({ formId, year: value.copyFromYear }).lean();
      if (!previous) return fail(res, 404, ResponseCode.NOT_FOUND, `No ${formId} form for ${value.copyFromYear}`);
      source = renderTemplate(templateFromForm(previous.schema, previous.year), year);
    } else if (value.schema) {
      source = value.schema;
    } else {
      source = renderTemplate(blankCampTemplate(), year);
    }

    const result = normaliseFormStructure(source);
    if (!result.value) return invalidStructure(res, result.problems);

    const form = await new campFormData({
      formId,
      year,
      schema: result.value,
      status: "draft",
      isActive: false,
      version: 1,
      // Never carried over from a template or last year's form: those dates would be in the past.
      opensAt: null,
      closesAt: null,
      eventStartsOn: null,
      eventEndsOn: null,
      createdBy: actor(req),
      updatedBy: actor(req),
    }).save();
    return ok(res, 201, "Draft form created", present(form.toObject(), 0));
  } catch (error: any) {
    if (error?.code === 11000) return fail(res, 409, ResponseCode.CONFLICT, "That form already exists");
    next(error);
  }
};

const updateBody = Joi.object({
  schema: Joi.object().required(),
  version: Joi.number().integer().min(1).required(),
});

/**
 * Saves the whole structure (the builder sends the full, re-ordered form after drag and drop).
 * `version` must match the stored version, or someone else saved in the meantime (409).
 */
export const updateForm = async (req: Request<FormParams>, res: Response, next: NextFunction) => {
  try {
    const key = parseFormKey(req.params);
    if (typeof key === "string") return fail(res, 400, ResponseCode.VALIDATION_ERROR, key);
    const { error, value } = updateBody.validate(req.body);
    if (error) return fail(res, 400, ResponseCode.VALIDATION_ERROR, error.details[0].message.replace(/"/g, ""));

    const form = await campFormData.findOne(key).lean();
    if (!form) return fail(res, 404, ResponseCode.NOT_FOUND, "Form not found");
    if (form.version !== value.version) {
      return fail(res, 409, ResponseCode.CONFLICT, "Someone else saved this form since you opened it. Reload to get their changes.", {
        currentVersion: form.version,
        updatedBy: form.updatedBy ?? null,
        updatedAt: form.updatedAt ?? null,
      });
    }

    const result = normaliseFormStructure(value.schema);
    if (!result.value) return invalidStructure(res, result.problems);

    // A live form must keep the fields registration depends on.
    if (form.status === "published") {
      const missing = missingCoreFields(key.formId, result.value);
      if (missing.length) return invalidStructure(res, missing, "A published form must keep its required fields");
    }
    const submissions = await submissionCount(key.formId, key.year);
    if (submissions > 0) {
      const breaking = breakingChanges(form.schema, result.value);
      if (breaking.length) return invalidStructure(res, breaking, "This change would lose answers people have already given");
    }

    // Conditional on version, so two saves racing can't both win.
    const saved = await campFormData
      .findOneAndUpdate(
        { ...key, version: value.version },
        { $set: { schema: result.value, updatedBy: actor(req) }, $inc: { version: 1 } },
        { returnDocument: "after" }
      )
      .lean();
    if (!saved) return fail(res, 409, ResponseCode.CONFLICT, "Someone else saved this form at the same time. Reload and try again.");
    return ok(res, 200, "Form saved", present(saved, submissions));
  } catch (error) {
    next(error);
  }
};

/**
 * Sets when registration opens and closes, and optionally the camp's own dates.
 * Body: { opensAt, closesAt, version, eventStartsOn?, eventEndsOn? }; null clears a date,
 * and an omitted event date is left as it is.
 * Allowed in any status, so next year's form can be scheduled while still a draft.
 */
export const scheduleForm = async (req: Request<FormParams>, res: Response, next: NextFunction) => {
  try {
    const key = parseFormKey(req.params);
    if (typeof key === "string") return fail(res, 400, ResponseCode.VALIDATION_ERROR, key);
    const body = req.body ?? {};
    if (!Number.isInteger(body.version) || body.version < 1)
      return fail(res, 400, ResponseCode.VALIDATION_ERROR, "version is required", {
        errors: [{ path: "version", message: "version is required" }],
      });

    const form = await campFormData.findOne(key).lean();
    if (!form) return fail(res, 404, ResponseCode.NOT_FOUND, "Form not found");
    if (form.version !== body.version) {
      return fail(res, 409, ResponseCode.CONFLICT, "Someone else saved this form since you opened it. Reload to get their changes.", {
        currentVersion: form.version,
        updatedBy: form.updatedBy ?? null,
        updatedAt: form.updatedAt ?? null,
      });
    }

    const checked = validateSchedule(body, form);
    if (!checked.value) return invalidStructure(res, checked.problems, checked.problems[0].message);

    const saved = await campFormData
      .findOneAndUpdate(
        { ...key, version: body.version },
        { $set: { ...checked.value, updatedBy: actor(req) }, $inc: { version: 1 } },
        { returnDocument: "after" }
      )
      .lean();
    if (!saved) return fail(res, 409, ResponseCode.CONFLICT, "Someone else saved this form at the same time. Reload and try again.");
    return ok(res, 200, "Schedule saved", present(saved, await submissionCount(key.formId, key.year)));
  } catch (error) {
    next(error);
  }
};

/** Makes the form public and open for registration. Other open forms of the same type are closed. */
export const publishForm = async (req: Request<FormParams>, res: Response, next: NextFunction) => {
  try {
    const key = parseFormKey(req.params);
    if (typeof key === "string") return fail(res, 400, ResponseCode.VALIDATION_ERROR, key);
    const form = await campFormData.findOne(key).lean();
    if (!form) return fail(res, 404, ResponseCode.NOT_FOUND, "Form not found");
    if (form.status === "published") return fail(res, 400, ResponseCode.BAD_REQUEST, "This form is already published");

    const missing = missingCoreFields(key.formId, form.schema);
    if (missing.length) return invalidStructure(res, missing, "Add the required fields before publishing");
    const pastDeadline = publishScheduleProblems(form);
    if (pastDeadline.length) return invalidStructure(res, pastDeadline, pastDeadline[0].message);

    const closed = await campFormData.updateMany(
      { formId: key.formId, year: { $ne: key.year }, status: "published" },
      { $set: { status: "closed", isActive: false, updatedBy: actor(req) }, $inc: { version: 1 } }
    );
    const saved = await campFormData
      .findOneAndUpdate(
        key,
        { $set: { status: "published", isActive: true, publishedAt: new Date(), updatedBy: actor(req) }, $inc: { version: 1 } },
        { returnDocument: "after" }
      )
      .lean();
    return ok(res, 200, "Form published", present(saved!, await submissionCount(key.formId, key.year)), {
      closedOtherForms: closed.modifiedCount,
    });
  } catch (error) {
    next(error);
  }
};

/** Stops new registrations and hides the form from the public. Can be published again later. */
export const closeForm = async (req: Request<FormParams>, res: Response, next: NextFunction) => {
  try {
    const key = parseFormKey(req.params);
    if (typeof key === "string") return fail(res, 400, ResponseCode.VALIDATION_ERROR, key);
    const saved = await campFormData
      .findOneAndUpdate(
        { ...key, status: "published" },
        { $set: { status: "closed", isActive: false, updatedBy: actor(req) }, $inc: { version: 1 } },
        { returnDocument: "after" }
      )
      .lean();
    if (!saved) {
      const exists = await campFormData.exists(key);
      return exists
        ? fail(res, 400, ResponseCode.BAD_REQUEST, "Only a published form can be closed")
        : fail(res, 404, ResponseCode.NOT_FOUND, "Form not found");
    }
    return ok(res, 200, "Form closed", present(saved, await submissionCount(key.formId, key.year)));
  } catch (error) {
    next(error);
  }
};

/** Back to draft, e.g. published by mistake. Not allowed once anyone has registered (close it instead). */
export const unpublishForm = async (req: Request<FormParams>, res: Response, next: NextFunction) => {
  try {
    const key = parseFormKey(req.params);
    if (typeof key === "string") return fail(res, 400, ResponseCode.VALIDATION_ERROR, key);
    const form = await campFormData.findOne(key).lean();
    if (!form) return fail(res, 404, ResponseCode.NOT_FOUND, "Form not found");
    if (form.status === "draft") return fail(res, 400, ResponseCode.BAD_REQUEST, "This form is already a draft");
    const submissions = await submissionCount(key.formId, key.year);
    if (submissions > 0)
      return fail(res, 409, ResponseCode.CONFLICT, `${submissions} people have registered on this form. Close it instead.`);

    const saved = await campFormData
      .findOneAndUpdate(
        key,
        { $set: { status: "draft", isActive: false, publishedAt: null, updatedBy: actor(req) }, $inc: { version: 1 } },
        { returnDocument: "after" }
      )
      .lean();
    return ok(res, 200, "Form moved back to draft", present(saved!, 0));
  } catch (error) {
    next(error);
  }
};

export const deleteForm = async (req: Request<FormParams>, res: Response, next: NextFunction) => {
  try {
    const key = parseFormKey(req.params);
    if (typeof key === "string") return fail(res, 400, ResponseCode.VALIDATION_ERROR, key);
    const form = await campFormData.findOne(key).lean();
    if (!form) return fail(res, 404, ResponseCode.NOT_FOUND, "Form not found");
    if (form.status === "published") return fail(res, 400, ResponseCode.BAD_REQUEST, "Close or unpublish the form before deleting it");
    const submissions = await submissionCount(key.formId, key.year);
    if (submissions > 0)
      return fail(res, 409, ResponseCode.CONFLICT, `${submissions} people have registered on this form, so it can't be deleted`);
    await campFormData.deleteOne(key);
    return ok(res, 200, "Form deleted");
  } catch (error) {
    next(error);
  }
};

/** Saves a year's form as a reusable template (the year becomes {{year}}). Body: { name, description? }. */
export const saveFormAsTemplate = async (req: Request<FormParams>, res: Response, next: NextFunction) => {
  const key = parseFormKey(req.params);
  if (typeof key === "string") return fail(res, 400, ResponseCode.VALIDATION_ERROR, key);
  req.body = { name: req.body?.name, description: req.body?.description, fromForm: key };
  return createTemplate(req, res, next);
};
