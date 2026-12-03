import { NextFunction, Request, Response } from "express";
import { ResponseCode } from "../../global/enums/response";
import { ICampAttendeeDetails, ICampFormPayload } from "../../interfaces/camp";
import { CampAttendeesData, campFormData } from "../../models/camp.model";
import { validateCampFormSubmission, validateCampYearAndType } from "../../services/camp.service";
import { sendSMS } from "../../services/auth.service";
import { isMinorAtCamp } from "../../utils/age.util";
import { toInternationalPhone } from "../../utils/phone.util";
import { validateSubmission } from "../../services/formBuilder.service";
import { formatCampDates, toIso, unavailableBody } from "../../services/formSchedule.service";
import { AttendeeRecord, buildCampAttendeesWorkbook, summarise } from "../../services/campExport.service";
import { sendCampRegistrationConfirmation } from "../../utils/email.util";


export const getFormSchema = async (req: Request<{ year: string; type: string }>, res: Response, next: NextFunction) => {
  try {
    const { year, type } = req.params;

    const { error } = validateCampYearAndType(year, type);
    if (error) {
      return res
        .status(400)
        .json({ success: false, responseCode: ResponseCode.VALIDATION_ERROR, message: error.details[0].message });
    }
    const form = await campFormData
      .findOne({ year: parseInt(year), formId: type })
      .select("schema year formId status opensAt closesAt eventStartsOn eventEndsOn -_id")
      .lean();
    // Only an open form is served; otherwise say why (not open yet, ended, or not published).
    const unavailable = unavailableBody(form);
    if (unavailable) return res.status(404).json({ success: false, responseCode: ResponseCode.NOT_FOUND, ...unavailable });

    const questions = {
      year: form!.year,
      formId: form!.formId,
      ...form!.schema,
      opensAt: toIso(form!.opensAt),
      closesAt: toIso(form!.closesAt),
      eventStartsOn: form!.eventStartsOn ?? null,
      eventEndsOn: form!.eventEndsOn ?? null,
    };
    return res.status(200).json({
      success: true,
      responseCode: ResponseCode.SUCCESS,
      message: "Form schema retrieved successfully",
      data: questions,
    });
  } catch (error) {
    next(error);
  }
};

export const submitCampForm = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { error } = validateCampFormSubmission(req.body);
    if (error) {
      return res
        .status(400)
        .json({ success: false, responseCode: ResponseCode.VALIDATION_ERROR, message: error.details[0].message });
    }
    const { year, formId } = req.body as ICampFormPayload;
    const form = await campFormData.findOne({ year, formId }).lean();
    // Judged by the server's clock when the request arrives.
    const unavailable = unavailableBody(form);
    if (unavailable) return res.status(404).json({ success: false, responseCode: ResponseCode.NOT_FOUND, ...unavailable });
    if (!form) return; // unreachable: unavailableBody(null) is never null; narrows the type

    const checked = validateSubmission(form.schema, req.body.details);
    if (!checked.value) {
      return res.status(400).json({
        success: false,
        responseCode: ResponseCode.VALIDATION_ERROR,
        message: checked.problems[0].message,
        errors: checked.problems,
      });
    }
    if (Object.keys(checked.value).length === 0) {
      return res.status(400).json({
        success: false,
        responseCode: ResponseCode.VALIDATION_ERROR,
        message: "Please answer the questions before submitting",
        errors: [],
      });
    }
    const details = checked.value as unknown as ICampAttendeeDetails;

    const existingSubmission = await CampAttendeesData.findOne({
      "details.firstName": details.firstName,
      "details.surname": details.surname,
      "details.dob": details.dob,
      year: year,
      formId: formId,
    });
    if (existingSubmission) {
      return res
        .status(409)
        .json({
          success: false,
          responseCode: ResponseCode.CONFLICT,
          message: "Duplicate submission detected. A submission with the same name and date of birth already exists.",
        });
    }

    const newSubmission = new CampAttendeesData({
      year,
      formId,
      details,
    });
    const savedSubmission = await newSubmission.save();
    if (!savedSubmission)
      return res
        .status(500)
        .json({ success: false, responseCode: ResponseCode.BAD_REQUEST, message: "Failed to save form submission" });

    const isMinor = isMinorAtCamp(details, form.eventStartsOn);
    // Set per form in the form builder. No link means no link line (no stale fallback).
    const prospectusUrl = form.schema?.prospectusUrl || "";
    const message = campConfirmationSms(details.firstName, year, isMinor, prospectusUrl);
    const phone = toInternationalPhone(details.phoneNumber);
    const sms = phone ? await sendSMS(phone, message) : { success: false as const, error: "Invalid phone number" };
    if (!sms.success) {
      console.error("Failed to send SMS to", phone ?? details.phoneNumber, "- falling back to confirmation email.");
      // The registration is already saved, so a failed email must not turn this into an error response.
      try {
        await sendCampRegistrationConfirmation(
          details.email,
          details.firstName,
          year,
          isMinor,
          prospectusUrl,
          formatCampDates(form.eventStartsOn, form.eventEndsOn)
        );
      } catch (emailError) {
        console.error("Failed to send confirmation email to", details.email, emailError);
      }
    }

    res.status(201).json({ success: true, message: "Form submitted successfully", data: savedSubmission, responseCode: ResponseCode.SUCCESS });
  } catch (error) {
    next(error);
  }
};

/** The registration confirmation text message. */
export const campConfirmationSms = (firstName: string, year: number, isMinor: boolean, prospectusUrl: string) => {
  const lines = [
    isMinor
      ? `Dear ${firstName}, your registration for Youth Camp ${year} has been received. As you are below 18 years, we will need a consent form signed by your parent/guardian before you can attend the camp. We will contact you with further details.`
      : `Dear ${firstName}, your registration for Youth Camp ${year} has been received. We will contact you with further details.`,
  ];
  if (prospectusUrl)
    lines.push(
      isMinor
        ? `Kindly use this link to download the prospectus, rules and regulations, and consent form: ${prospectusUrl}`
        : `Kindly use this link to download the prospectus and rules and regulations: ${prospectusUrl}`
    );
  return lines.join("\n");
};

const FORM_ID = "camp-registration";

/** Loads a year's form and its registrations, or sends the error response and returns null. */
export const loadCampYear = async (req: Request<{ year: string }>, res: Response) => {
  const year = Number(req.params.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    res.status(400).json({ success: false, responseCode: ResponseCode.VALIDATION_ERROR, message: "Invalid year" });
    return null;
  }
  const form = await campFormData.findOne({ year, formId: FORM_ID }).lean();
  if (!form) {
    res.status(404).json({ success: false, responseCode: ResponseCode.NOT_FOUND, message: `No camp form for ${year}` });
    return null;
  }
  const found = await CampAttendeesData.find({ year, formId: FORM_ID }).select("details submittedAt -_id").lean();
  // A record without answers (from before submissions were validated) must not break the whole year.
  const attendees: AttendeeRecord[] = found.map((a: any) => ({ details: a.details ?? {}, submittedAt: a.submittedAt }));
  return { year, form, attendees };
};

export const listCampAttendees = async (req: Request<{ year: string }>, res: Response, next: NextFunction) => {
  try {
    const loaded = await loadCampYear(req, res);
    if (!loaded) return;
    const { form, attendees } = loaded;
    return res.status(200).json({
      success: true,
      responseCode: ResponseCode.SUCCESS,
      data: { summary: summarise(attendees, form.schema), attendees },
    });
  } catch (error) {
    next(error);
  }
};

export const exportCampAttendees = async (req: Request<{ year: string }>, res: Response, next: NextFunction) => {
  try {
    const loaded = await loadCampYear(req, res);
    if (!loaded) return;
    const { year, form, attendees } = loaded;
    const buffer = buildCampAttendeesWorkbook(year, attendees, form.schema);
    res.setHeader("Content-Disposition", `attachment; filename=camp_${year}_attendees.xlsx`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return res.send(buffer);
  } catch (error) {
    next(error);
  }
};
