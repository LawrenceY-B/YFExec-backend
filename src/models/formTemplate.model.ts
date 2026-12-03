import { Schema, model } from "mongoose";
import { IFormTemplate } from "../interfaces/camp";

const FormTemplateSchema = new Schema<IFormTemplate>(
  {
    templateId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    description: { type: String },
    schema: { type: Object, required: true },
    builtIn: { type: Boolean, default: false },
    createdBy: { type: String },
    updatedBy: { type: String },
  },
  { timestamps: true }
);

const FormTemplateData = model<IFormTemplate>("formTemplates", FormTemplateSchema);
export default FormTemplateData;
