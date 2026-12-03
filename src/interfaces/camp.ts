export const FORM_STATUSES = ["draft", "published", "closed"] as const;
export type FormStatus = (typeof FORM_STATUSES)[number];

export interface IFormSchema {
  formId: string;
  year: number;
  schema: CampFormSchema;
  /** draft: staff only. published: public and accepting registrations. closed: public can't see or submit. */
  status: FormStatus;
  /** Kept in sync with status === "published" for older code and documents. */
  isActive: boolean;
  /** Incremented on every save; used to stop two staff overwriting each other. */
  version: number;
  createdBy?: string;
  updatedBy?: string;
  publishedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IFormTemplate {
  templateId: string;
  name: string;
  description?: string;
  /** Text may contain {{year}}, replaced with the form's year when a form is created from the template. */
  schema: CampFormSchema;
  builtIn: boolean;
  createdBy?: string;
  updatedBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}
export interface CampFormSchema {
  formTitle: string;
  description?: string;
  /** Prospectus, rules and consent form link, sent in the confirmation SMS and email. */
  prospectusUrl?: string;
  sections: Section[];
}

export interface Section {
  id: string;
  title: string;
  description?: string;
  fields: Field[];
}

export const FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "date",
  "datetime",
  "radio",
  "checkbox",
  "select",
  "multiselect",
  "email",
  "tel",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
/** Field types whose answers must come from `options`. */
export const OPTION_FIELD_TYPES: readonly FieldType[] = ["radio", "checkbox", "select", "multiselect"];


export interface Field {
  id: string;
  label: string;
  type: FieldType;
  required?: boolean;
  description?: string;
  placeholder?: string;
  options?: string[];
  link?: string;
}
export interface ICampAttendeeDetails {
  timestamp?: string;
  firstName: string;
  surname: string;
  otherNames?: string;
  gender: "Male" | "Female";
  age: number;
  phoneNumber: string;
  whatsappNumber?: string;
  dob: string;
  email: string;
  firstTime: "Yes" | "No";
  availability: string[];
  conditions: "Yes" | "No";
  conditionDetails?: string;
  allergies: "Yes" | "No";
  allergyDetails?: string;
  emergencyName: string;
  emergencyRelation: string;
  emergencyContact: string;
  expectation: string;
  bibleQuestion?: string;
  homeChurch: string;
  occupation?: string;
  workplace?: string;
  residence?: string;
  cellGroup: ("Bible Study" | "Care Cell" | "Area Fellowship")[];
  bibleStudyGroupName?: string;
  careCellGroupName?: string;
  areaFellowshipName?: string;
  isMember: "Yes" | "No";
  declaration: ["Yes"];
  comments?: string;
  support: "Yes" | "No";
  supportAmount?: number;
  whatsappGroup: "Yes" | "No";
}

export interface ICampFormPayload {
  formId: string;
  year: number;
  details: ICampAttendeeDetails;
  submittedAt?: Date;
}
