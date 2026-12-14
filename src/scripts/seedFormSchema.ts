/**
 * Creates (or replaces) the camp registration form for one year.
 *
 * Usage: npm run seed:form -- 2027
 *
 * To set up a new camp, add an entry to CAMPS below. If the year already has a form, only its
 * questions, camp dates and (when set below) registration window change: its status and history stay.
 * Registrations already submitted are not touched.
 */
import dotenv from "dotenv";
import mongoose from "mongoose";
import { CampFormSchema } from "../interfaces/camp";
import { campFormData } from "../models/camp.model";

dotenv.config();

interface CampConfig {
  year: number;
  /** First and last day of camp, YYYY-MM-DD. Buses leave on the first day and return on the last. */
  startDate: string;
  endDate: string;
  whatsappLink: string;
  /** Prospectus, rules and consent form. Sent in the confirmation SMS and email. */
  prospectusUrl: string;
  /** Registration window (UTC, YYYY-MM-DD, from the start of that day). Left out: kept as it is. */
  opensOn?: string;
  closesOn?: string;
  /** Where camp is held. Only the 2027 layout shows it. */
  venue?: string;
  /** Builds this year's form. Defaults to buildCampForm (the 2026 layout). */
  build?: (c: CampConfig) => CampFormSchema;
}

export const CAMPS: Record<number, CampConfig> = {
  2026: {
    year: 2026,
    startDate: "2026-01-01",
    endDate: "2026-01-04",
    whatsappLink: "https://chat.whatsapp.com/H9iPMyxCDi471D2LO11RvT",
    prospectusUrl: "http://bit.ly/48Xgpzk",
  },
  2027: {
    year: 2027,
    startDate: "2027-01-07",
    endDate: "2027-01-10",
    whatsappLink: "https://chat.whatsapp.com/CIQ3z2zIRgpF6ApjeKWeRc",
    prospectusUrl: "https://drive.google.com/file/d/1En6fN2N6dE_a3tXECJpyE-HCKskupJlq/view?usp=sharing",
    venue: "Hephzibah Christian Centre, Peduase (Aburi)",
  },
};

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
const parseDay = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || isNaN(d.getTime())) throw new Error(`Invalid date "${iso}" (use YYYY-MM-DD)`);
  return d;
};
const month = (d: Date) => d.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
const weekday = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
/** "1st January, 2027" */
const shortDate = (d: Date) => `${ordinal(d.getUTCDate())} ${month(d)}, ${d.getUTCFullYear()}`;
/** "Friday, 1st January, 2027" */
const longDate = (d: Date) => `${weekday(d)}, ${shortDate(d)}`;

export const buildCampForm = (c: CampConfig): CampFormSchema => {
  for (const [key, value] of Object.entries(c)) {
    if (typeof value === "string" && value.startsWith("TODO")) throw new Error(`Camp ${c.year}: fill in "${key}" first`);
  }
  const start = parseDay(c.startDate);
  const end = parseDay(c.endDate);
  if (end <= start) throw new Error(`Camp ${c.year}: endDate must be after startDate`);
  // Every day campers can attend, except the last (departure) day, matching the 2026 form.
  const campDays: Date[] = [];
  for (let d = new Date(start); d < end; d = new Date(d.getTime() + 86_400_000)) campDays.push(d);

return {
    formTitle: `LIC Camp ${c.year} Registration Form`,
    description: `Please fill out this form to register for the LIC Youth Camp ${c.year}.`,
    prospectusUrl: c.prospectusUrl,
    sections: [
      {
        id: "personalInfo",
        title: "Personal Information",
        description: "For all attendees - We need this information to reach you.",
        fields: [
          { id: "timestamp", label: "Timestamp", type: "datetime" },
          { id: "firstName", label: "First Name", type: "text", required: true },
          { id: "surname", label: "Surname", type: "text", required: true },
          { id: "otherNames", label: "Other Name(s)", type: "text" },
          { id: "gender", label: "Gender", type: "radio", options: ["Male", "Female"], required: true },
          { id: "dob", label: "Date of Birth", type: "date", required: true },
          { id: "age", label: "Age", type: "number", required: true },
          { id: "phoneNumber", label: "Phone Number", type: "tel", required: true },
          { id: "whatsappNumber", label: "WhatsApp Number", type: "tel" },
          { id: "email", label: "Active Email Address", type: "email", required: true },
        ],
      },
      {
        id: "campInfo",
        title: "Camp Information",
        description: "For all attendees - We need this information to plan effectively for the camp.",
        fields: [
          {
            id: "firstTime",
            label: "Would this be your first time attending LIC camp?",
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          {
            id: "availability",
            label: "On what days will you be available to participate at Camp?",
            description:
              `Buses will be available at LIC to convey campers to the Camp site only on ${longDate(start)} and return to LIC on ${longDate(end)}.`,
            type: "multiselect",
            options: ["All the days", ...campDays.map(shortDate)],
            exclusiveOptions: ["All the days"],
            required: true,
          },
          {
            id: "conditions",
            label: "Do you have any condition(s) that require monitoring and medication?",
            description: "(E.g.; asthma, high blood pressure, diabetes, etc.)",
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          { id: "conditionDetails", label: "If yes, kindly state the condition.", type: "text" },
          {
            id: "allergies",
            label: "Any allergies?",
            description:
              "(E.g.; lactose intolerant, pineapple, gluten sensitivity, dust, reaction to chloroquine, etc.).",
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          { id: "allergyDetails", label: "If yes, kindly state allergy.", type: "text" },
        ],
      },
      {
        id: "emergencyInfo",
        title: "Emergency Contact",
        description:
          "For all attendees - In case of an emergency, we may need to reach out to someone on your behalf.",
        fields: [
          { id: "emergencyName", label: "Who should be called in case of an emergency? (Name)", type: "text", required: true },
          {
            id: "emergencyRelation",
            label: "What is their relation to you?",
            description: "E.g.; Parent, Guardian, Sibling, etc.",
            type: "text",
            required: true,
          },
          { id: "emergencyContact", label: "Contact Number", type: "tel", required: true },
        ],
      },
      {
        id: "expectations",
        title: "Expectations & Questions",
        description:
          "For all attendees - what are your expectations for camp and do you have any questions about the Bible?",
        fields: [
          { id: "expectation", label: `What is your expectation for Camp ${c.year}?`, type: "textarea" },
          { id: "bibleQuestion", label: "What question do you have about the Bible?", type: "textarea" },
        ],
      },
      {
        id: "licYFDatabase",
        title: "LIC Youth Fellowship Database Update",
        description:
          "This section is to be filled by LIC Youth Fellowship members only for the purposes of our database.",
        fields: [
          {
            id: "homeChurch",
            label: "Which church do you belong to?",
            type: "radio",
            options: ["LIC", "Other"],
            required: true,
          },
          { id: "otherChurch", label: "If 'Other', specify church name", type: "text" },
          {
            id: "occupation",
            label: "Occupation",
            description: "Eg. Student, Worker (state your role/designation) etc.",
            type: "text",
            
          },
          {
            id: "workplace",
            label: "Place of Occupation",
            description: "Eg. Company Name, School Name etc.",
            type: "text",
          },
          { id: "residence", label: "Residence", type: "text" },
          {
            id: "cellGroup",
            label: "Select the groups you belong to",
            type: "multiselect",
            options: ["Bible Study", "Care Cell", "Area Fellowship"],
          },
          { id: "bibleStudyGroupName", label: "Bible Study Group Name", type: "text" },
          { id: "careCellGroupName", label: "Care Cell Group Name", type: "text" },
          { id: "areaFellowshipName", label: "Area Fellowship Name", type: "text" },
          {
            id: "isMember",
            label: "Are you a regularized (Full) member of LIC?",
            type: "radio",
            options: ["Yes", "No", "Not Sure"],
          },
        ],
      },
      {
        id: "agreements",
        title: "Agreements & Support",
        description:
          "For all attendees - Please read and agree to the declaration and provide any additional information as required.",
        fields: [
          {
            id: "declaration",
            label:
              `I hereby declare that I will abide by the rules and regulations governing the camp and shall be willing to help in every way possible to make camp ${c.year} a success.`,
            type: "checkbox",
            options: ["Yes, I do"],
            required: true,
          },
          {
            id: "comments",
            label: "Any comments or concerns? (Eg. transportation, requisition)",
            type: "textarea",
          },
          {
            id: "support",
            label: "Do you require support in paying for camp?",
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          { id: "supportAmount", label: "If yes, how much?", type: "number" },
          {
            id: "whatsappGroup",
            label: `Have you joined the WhatsApp group for Camp ${c.year}?`,
            type: "radio",
            options: ["Yes", "No"],
            description: "Please join the WhatsApp group via this link.",
            link: c.whatsappLink,
          },
        ],
      },
    ],
  };
};

async function seed() {
  try {
    const year = Number(process.argv[2]);
    const config = CAMPS[year];
    if (!config) throw new Error(`Usage: npm run seed:form -- <year>. Configured years: ${Object.keys(CAMPS).join(", ")}`);
    const schema = (config.build ?? buildCampForm)(config);

    await mongoose.connect(`${process.env.DB_URL}`, {});
    const formId = "camp-registration";

    const window = {
      ...(config.opensOn ? { opensAt: parseDay(config.opensOn) } : {}),
      ...(config.closesOn ? { closesAt: parseDay(config.closesOn) } : {}),
    };
    const existing = await campFormData.findOne({ formId, year });
    if (existing) {
      await campFormData.updateOne(
        { _id: existing._id },
        { $set: { schema, eventStartsOn: config.startDate, eventEndsOn: config.endDate, updatedBy: "seed script", ...window }, $inc: { version: 1 } }
      );
      console.log(`✅ Camp ${year} form updated (status: ${existing.status}).`);
    } else {
      await new campFormData({ formId, year, schema, status: "published", isActive: true, version: 1, createdBy: "seed script", eventStartsOn: config.startDate, eventEndsOn: config.endDate, ...window }).save();
      console.log(`✅ Camp ${year} form created.`);
    }
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error("❌ Error seeding form schema:", err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

/**
 * The 2027 form: the exec's Google Form ("LIC Youth Camp 2027 Registration"), polished.
 * Follow-up questions use showIf, so people only see (and must answer) the ones that apply to them.
 * Gender isn't on the Google Form but the registration flow needs it (rooms, attendance).
 */
export const buildCamp2027Form = (c: CampConfig): CampFormSchema => {
  const start = parseDay(c.startDate);
  const end = parseDay(c.endDate);
  const campDays: Date[] = [];
  for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 86_400_000)) campDays.push(d);
  const dayOption = (d: Date) => `${weekday(d)} ${shortDate(d)}`;
  const range = `${weekday(start)} ${ordinal(start.getUTCDate())} to ${weekday(end)} ${shortDate(end)}`;
  const students = ["JHS Student", "SHS Student", "Tertiary Student"];

  return {
    formTitle: `LIC Youth Camp ${c.year} registration`,
    description: [
      "Theme: The Daily Devoted Disciple",
      "Key verse: Acts 6:4",
      `Date: ${range}`,
      `Venue: ${c.venue ?? "To be announced"}`,
      "",
      "The LIC Youth Retreat is a period of retreat into God's presence during which the youth of LIC seek God for a refreshing in their spiritual lives. That is how we start the year right. For better is one day in God's court, than a thousand elsewhere (Ps 84:10).",
      "",
      `Join us for LIC Youth Camp ${c.year}, a time of spiritual renewal, fellowship, prayer and growth in God’s Word. Register below to be part of this life-transforming experience as we seek to become The Daily Devoted Disciple God wants us to be.`,
    ].join("\n"),
    prospectusUrl: c.prospectusUrl,
    sections: [
      {
        id: "personalInfo",
        title: "Personal details",
        description: "Please fill as honestly as possible.",
        fields: [
          { id: "timestamp", label: "Timestamp", type: "datetime" },
          { id: "firstName", label: "First name", type: "text", required: true },
          { id: "surname", label: "Surname", type: "text", required: true },
          { id: "otherNames", label: "Other name(s)", type: "text" },
          { id: "gender", label: "Gender", type: "radio", options: ["Male", "Female"], required: true },
          { id: "dob", label: "Date of birth", type: "date", required: true },
          { id: "phoneNumber", label: "Phone number", type: "tel", required: true },
          {
            id: "whatsappSame",
            label: "Is this also your WhatsApp number?",
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          {
            id: "whatsappNumber",
            label: "WhatsApp number",
            type: "tel",
            required: true,
            showIf: { fieldId: "whatsappSame", anyOf: ["No"] },
          },
          { id: "email", label: "Email address", type: "email", required: true },
          { id: "residence", label: "Area of residence", type: "text", placeholder: "e.g. Madina", required: true },
          { id: "homeChurch", label: "Which church do you attend?", type: "radio", options: ["LIC", "Other"], required: true },
          {
            id: "otherChurch",
            label: "Name of your church",
            type: "text",
            required: true,
            showIf: { fieldId: "homeChurch", anyOf: ["Other"] },
          },
          {
            id: "ycMember",
            label: "Are you a member of the LIC Youth Fellowship?",
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          {
            id: "cellGroupName",
            label: "What is the name of your Bible Study / Care Cell?",
            type: "text",
            showIf: { fieldId: "ycMember", anyOf: ["Yes"] },
          },
          {
            id: "category",
            label: "What category describes you?",
            type: "radio",
            options: [...students, "Worker", "Other"],
            required: true,
          },
          {
            id: "school",
            label: "What school do you attend?",
            type: "text",
            required: true,
            showIf: { fieldId: "category", anyOf: students },
          },
        ],
      },
      {
        id: "campInfo",
        title: "Camp participation",
        fields: [
          {
            id: "firstTime",
            label: "Is this your first time coming for youth camp?",
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          {
            id: "fullDuration",
            label: "Will you be attending the full duration of the camp?",
            description: range,
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          {
            id: "availability",
            label: "Which days will you be available?",
            type: "checkbox",
            options: campDays.map(dayOption),
            required: true,
            showIf: { fieldId: "fullDuration", anyOf: ["No"] },
          },
          {
            id: "conditions",
            label: "Do you have any medical condition the camp organisers should take note of?",
            description: "E.g. asthma, sickle cell, diabetes, high blood pressure, epilepsy.",
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          {
            id: "conditionDetails",
            label: "Please state the condition and any medication you take",
            type: "text",
            required: true,
            showIf: { fieldId: "conditions", anyOf: ["Yes"] },
          },
          {
            id: "allergies",
            label: "Do you have any allergies?",
            description: "E.g. food (groundnuts, seafood, lactose), medicine (penicillin, chloroquine), dust.",
            type: "radio",
            options: ["Yes", "No"],
            required: true,
          },
          {
            id: "allergyDetails",
            label: "Please state the allergy",
            type: "text",
            required: true,
            showIf: { fieldId: "allergies", anyOf: ["Yes"] },
          },
          { id: "emergencyName", label: "Who should be contacted in case of emergency? (Their name)", type: "text", required: true },
          {
            id: "emergencyRelation",
            label: "Their relationship to you",
            type: "text",
            placeholder: "e.g. Father, Mother, Sister",
            required: true,
          },
          { id: "emergencyContact", label: "Their phone number", type: "tel", required: true },
        ],
      },
      {
        id: "expectations",
        title: "Camp expectations",
        fields: [
          { id: "expectation", label: `What are your expectations for Camp ${c.year}?`, type: "textarea" },
          { id: "comments", label: "Any concerns we should take note of?", type: "textarea" },
          {
            id: "declaration",
            label: `I hereby declare that I will abide by all the rules and regulations governing the camp and shall be willing to help in every way possible to make Camp ${c.year} a success, so help me God!`,
            description: "If you are under 18, a parent or guardian must also sign the consent form in the camp prospectus.",
            type: "checkbox",
            options: ["Yes I do"],
            required: true,
          },
        ],
      },
      {
        id: "tshirt",
        title: "Camp T-shirt details",
        description:
          "Please select your T-shirt size and preferred colour carefully, as these details will be used for the production of your camp T-shirt. The cost is included in the GH₵200 registration fee.",
        fields: [
          {
            id: "tshirtSize",
            label: "T-shirt size: (Please select your preferred size)",
            type: "radio",
            options: ["S (Small)", "M (Medium)", "L (Large)", "XL (Extra Large)", "XXL (2XL)", "XXXL (3XL)"],
            required: true,
          },
          { id: "tshirtColour", label: "Preferred T-shirt colour", type: "radio", options: ["Cream", "Blue", "Black"], required: true },
        ],
      },
      {
        id: "closing",
        title: `God bless you for registering for LIC Youth Camp ${c.year}`,
        description: `Link to WhatsApp Page: ${c.whatsappLink}\n\nLink to Prospectus: ${c.prospectusUrl}`,
        fields: [],
      },
    ],
  };
};
CAMPS[2027].build = buildCamp2027Form;

// Only run when called directly (lets tests import buildCampForm).
if (require.main === module) seed();
