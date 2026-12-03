import { Schema, model } from "mongoose";
import { FORM_STATUSES, ICampFormPayload, IFormSchema } from "../interfaces/camp";

const CampFormSchema = new Schema<IFormSchema>(
  {
    formId: { type: String, required: true },
    year: { type: Number, required: true },
    schema: { type: Object, required: true },
    status: { type: String, enum: FORM_STATUSES, default: "draft" },
    isActive: { type: Boolean, default: false },
    version: { type: Number, default: 1 },
    createdBy: { type: String },
    updatedBy: { type: String },
    publishedAt: { type: Date, default: null },
    opensAt: { type: Date, default: null },
    closesAt: { type: Date, default: null },
    eventStartsOn: { type: String, default: null },
    eventEndsOn: { type: String, default: null },
  },
  { timestamps: true }
);
CampFormSchema.index({ formId: 1, year: 1 }, { unique: true });

const campFormData = model<IFormSchema>("youthCampForms", CampFormSchema);

const CampAttendeesSchema = new Schema<ICampFormPayload>({
  formId: { type: String, required: true },
  year: { type: Number, required: true },
  details: { type: Object, required: true },
  submittedAt: { type: Date, default: Date.now },
}, { minimize: false }); // keep `details: {}` rather than dropping the field
CampAttendeesSchema.index({ formId: 1, year: 1 });

const CampAttendeesData = model<ICampFormPayload>("youthCampAttendees", CampAttendeesSchema);

export { CampAttendeesData, campFormData };
