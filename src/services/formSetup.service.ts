import { CampFormSchema } from "../interfaces/camp";
import { campFormData } from "../models/camp.model";
import FormTemplateData from "../models/formTemplate.model";
import UserData from "../models/user.model";
import { buildCampForm, CAMPS } from "../scripts/seedFormSchema";
import { CORE_FIELDS, templateFromForm } from "./formBuilder.service";

/** The 2026 camp form as a reusable template: year becomes {{year}}, dates and links are cleared. */
export const standardCampTemplate = (): CampFormSchema => {
  const { prospectusUrl: _drop, ...form } = buildCampForm(CAMPS[2026]);
  const template = templateFromForm(form, 2026);
  for (const field of template.sections.flatMap((s) => s.fields)) {
    if (field.id === "availability") {
      field.description =
        "Buses will be available at LIC to convey campers to the Camp site only on the first day and return to LIC on the last day.";
      field.options = ["All the days", "Day 1", "Day 2", "Day 3", "Day 4"];
    }
    if (field.id === "whatsappGroup") delete field.link;
  }
  return template;
};

/** Just the fields the registration flow needs; a starting point for a new design. */
export const blankCampTemplate = (): CampFormSchema => ({
  formTitle: "LIC Camp {{year}} Registration Form",
  description: "",
  sections: [
    {
      id: "personalInfo",
      title: "Personal Information",
      fields: CORE_FIELDS["camp-registration"].map((f) => ({
        id: f.id,
        label: f.label,
        type: f.type,
        required: true,
        ...(f.id === "gender" ? { options: ["Male", "Female"] } : {}),
      })),
    },
  ],
});

export const BUILT_IN_TEMPLATES = () => [
  {
    templateId: "camp-registration-standard",
    name: "Camp registration (standard)",
    description: "The full camp form used for Camp 2026. Update the camp days and WhatsApp link after creating.",
    schema: standardCampTemplate(),
  },
  {
    templateId: "camp-registration-blank",
    name: "Camp registration (blank)",
    description: "Only the required personal details. Build the rest yourself.",
    schema: blankCampTemplate(),
  },
];

/**
 * Runs once at startup, after the DB connects:
 * 0. Converts users with the removed WELFARE role to ADMIN.
 * 1. Gives forms created before the builder a status (active -> published, otherwise draft).
 * 2. Creates or refreshes the built-in templates.
 */
export const setupFormBuilder = async () => {
  // The WELFARE role was removed; anyone who had it keeps their access as ADMIN.
  const roles = await UserData.collection.updateMany({ role: "WELFARE" }, { $set: { role: "ADMIN" } });
  if (roles.modifiedCount) console.log(`Roles: moved ${roles.modifiedCount} WELFARE user(s) to ADMIN.`);

  const migrated = await campFormData.collection.updateMany({ status: { $exists: false } }, [
    {
      $set: {
        status: { $cond: [{ $eq: ["$isActive", true] }, "published", "draft"] },
        version: { $ifNull: ["$version", 1] },
      },
    },
  ]);
  if (migrated.modifiedCount) console.log(`Form builder: gave ${migrated.modifiedCount} existing form(s) a status.`);

  for (const t of BUILT_IN_TEMPLATES()) {
    await FormTemplateData.updateOne(
      { templateId: t.templateId },
      { $set: { ...t, builtIn: true } },
      { upsert: true }
    );
  }
};
