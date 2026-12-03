import { NextFunction, Request, Response } from "express";
import { ResponseCode } from "../../global/enums/response";
import {
  CampContext,
  DEFAULT_ROOM_RULES,
  ROOM_LIMITS,
  allocateRooms,
  attendanceSheets,
  attendanceWorkbook,
  campDays,
  healthList,
  healthWorkbook,
  roomsWorkbook,
  validateRoomPlan,
} from "../../services/campDocs.service";
import { genderOf } from "../../services/campExport.service";
import { loadCampYear } from "./camp";

type YearReq = Request<{ year: string }>;

const context = async (req: YearReq, res: Response): Promise<CampContext | null> => {
  const loaded = await loadCampYear(req, res);
  if (!loaded) return null;
  return {
    year: loaded.year,
    form: loaded.form.schema,
    eventStartsOn: loaded.form.eventStartsOn ?? null,
    eventEndsOn: loaded.form.eventEndsOn ?? null,
    attendees: loaded.attendees,
  };
};

const wantsXlsx = (req: Request) => String(req.query.format ?? "").toLowerCase() === "xlsx";

const sendXlsx = (res: Response, filename: string, buffer: Buffer) => {
  res.setHeader("Content-Disposition", `attachment; filename=${filename}`);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  return res.send(buffer);
};

const ok = (res: Response, data: unknown) => res.status(200).json({ success: true, responseCode: ResponseCode.SUCCESS, data });

/** What the "Generate docs" page needs up front: counts, the camp days, and the room rules. */
export const getCampDocsOverview = async (req: YearReq, res: Response, next: NextFunction) => {
  try {
    const ctx = await context(req, res);
    if (!ctx) return;
    const health = healthList(ctx);
    const { days, source } = campDays(ctx);
    const count = (g: string) => ctx.attendees.filter((a) => genderOf(a.details) === g).length;
    return ok(res, {
      year: ctx.year,
      registrations: { total: ctx.attendees.length, male: count("Male"), female: count("Female"), notStated: count("Not stated") },
      health: health.totals,
      days,
      daysSource: source,
      eventStartsOn: ctx.eventStartsOn,
      eventEndsOn: ctx.eventEndsOn,
      roomRules: DEFAULT_ROOM_RULES,
      roomLimits: ROOM_LIMITS,
    });
  } catch (error) {
    next(error);
  }
};

export const getHealthList = async (req: YearReq, res: Response, next: NextFunction) => {
  try {
    const ctx = await context(req, res);
    if (!ctx) return;
    const doc = healthList(ctx);
    return wantsXlsx(req) ? sendXlsx(res, `camp_${ctx.year}_health.xlsx`, healthWorkbook(doc)) : ok(res, doc);
  } catch (error) {
    next(error);
  }
};

export const getAttendanceSheets = async (req: YearReq, res: Response, next: NextFunction) => {
  try {
    const ctx = await context(req, res);
    if (!ctx) return;
    const doc = attendanceSheets(ctx);
    return wantsXlsx(req) ? sendXlsx(res, `camp_${ctx.year}_attendance.xlsx`, attendanceWorkbook(doc)) : ok(res, doc);
  } catch (error) {
    next(error);
  }
};

/** Body: { rooms: [{ name, capacity, gender }], rules?: { minOlderPerRoom, olderThanAge } }. Nothing is saved. */
export const planRooms = async (req: YearReq, res: Response, next: NextFunction) => {
  try {
    const checked = validateRoomPlan(req.body);
    if ("problems" in checked) {
      return res.status(400).json({
        success: false,
        responseCode: ResponseCode.VALIDATION_ERROR,
        message: checked.problems[0].message,
        errors: checked.problems,
      });
    }
    const ctx = await context(req, res);
    if (!ctx) return;
    const doc = allocateRooms(ctx, checked.value.rooms, checked.value.rules);
    return wantsXlsx(req) ? sendXlsx(res, `camp_${ctx.year}_rooms.xlsx`, roomsWorkbook(doc)) : ok(res, doc);
  } catch (error) {
    next(error);
  }
};
