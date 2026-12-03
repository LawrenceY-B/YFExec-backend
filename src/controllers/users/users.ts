/*use role-based access control (rbac) only head of Welfare and welfare members can add add new members to the database 
1. Data to be stored = [Firstname, Lastname, Email, Phonenumber, Date of Birth, Gender, Area of Residence, Bible Study Group or Care Cell Name]
2. Head of Welfare can view and edit all members in the database. Members can only edit after approval from Head of Welfare.
3. Upload an Excel file to add multiple members to the database.
4. Remove duplicate members from the database.
5. Search for members in the database
6. Send birthday wishes to members on their birthday.
7. Send email to Head of Welfare reminding them about youth members birthday.
*/

import csv from "csvtojson";
import { NextFunction, Request, Response } from "express";
import moment from "moment";
import { IYouthMember } from "../../interfaces/youthMember";
import { writeData } from "../../middlewares/redis";
import MemberData from "../../models/member.model";
import { getUpcomingBirthdays } from "../../services/birthday.service";
import { convertXLSXtoCSV, generateExcelWithStats, importData, validateYouthMember } from "../../services/user.service";

export const addMember = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { error } = validateYouthMember(req.body);
    if (error) {
      return res.status(400).json({ success: false, message: error.details[0].message });
    }
    const {
      Firstname,
      Othername,
      Lastname,
      Email,
      Phonenumber,
      DoB,
      Gender,
      Residence,
      BibleStudyCareCell,
      EmergencyContactName,
      EmergencyContact,
      EmergencyContactRelationship,
    } = req.body;
    console.log(req.body);

    const existingMember = await MemberData.findOne({
      Firstname: Firstname,
      Lastname: Lastname,
      Email: Email,
      Phonenumber: Phonenumber,
      DoB: DoB,
    });
    if (existingMember) {
      return res.status(400).json({ success: false, message: "Member already exists" });
    }
    let group = BibleStudyCareCell;

    if (!BibleStudyCareCell) {
      group = "None";
    }
    if (!EmergencyContactName || !EmergencyContact || !EmergencyContactRelationship) {
      return res.status(400).json({
        success: false,
        message: "Emergency contact details are required",
      });
    }

    const data: IYouthMember = {
      Firstname,
      Othername,
      Lastname,
      Email,
      Phonenumber,
      DoB,
      Gender,
      Residence,
      BibleStudyCareCell: group,
      EmergencyContactName,
      EmergencyContact,
      EmergencyContactRelationship,
    };
    const newMember = new MemberData(data);
    const saveMember = await newMember.save();
    if (!saveMember) {
      return res.status(400).json({
        success: false,
        message: "Couldn't save member details",
      });
    }
    return res.status(200).json({
      data: saveMember,
    });
  } catch (error) {
    next(error);
  }
};
export const editMembers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id;
    const {
      Firstname,
      Othername,
      Lastname,
      Email,
      Phonenumber,
      DoB,
      Gender,
      Residence,
      BibleStudyCareCell,
      EmergencyContactName,
      EmergencyContact,
      EmergencyContactRelationship,
    }: IYouthMember = req.body;

    const member = await MemberData.findOne({ _id: id });
    if (!member) {
      return res.status(400).json({ success: false, message: "Member not found" });
    }
    const update = {
      Firstname,
      Othername,
      Lastname,
      Email,
      Phonenumber,
      DoB,
      Gender,
      Residence,
      BibleStudyCareCell,
      EmergencyContactName,
      EmergencyContact,
      EmergencyContactRelationship,
    };

    const updatedMember = await MemberData.findOneAndUpdate({ _id: id }, update, { returnDocument: "after" });
    if (!updatedMember) {
      return res.status(400).json({ success: false, message: "Couldn't update member" });
    }
    return res.status(200).json({
      success: true,
      message: "User updated !!!",
      data: updatedMember,
    });
  } catch (error) {
    next(error);
  }
};

export const removeDuplicates = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const duplicate = await MemberData.aggregate(
      [
        // Oldest first, so the record we keep (dups[0]) is the original entry.
        { $sort: { _id: 1 } },
        {
          $group: {
            _id: {
              Firstname: "$Firstname",
              Lastname: "$Lastname",
              Email: "$Email",
              Phonenumber: "$Phonenumber",
              DoB: "$DoB",
            },
            dups: { $push: "$_id" },
            count: { $sum: 1 },
          },
        },
        {
          $match: {
            count: { $gt: 1 },
          },
        },
      ],
      { allowDiskUse: true }
    ).exec();
    if (duplicate.length > 0) {
      // Keep the first record of each group and delete only the extra copies.
      const idsToDelete = duplicate.flatMap((doc) => doc.dups.slice(1));
      const result = await MemberData.deleteMany({ _id: { $in: idsToDelete } });
      return res
        .status(200)
        .json({ success: true, message: "Duplicate removed", data: { removed: result.deletedCount } });
    }
    return res.status(200).json({ success: true, message: "No duplicate found", data: duplicate });
  } catch (error) {
    next(error);
  }
};

export const uploadExcel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ success: false, message: "No file uploaded" });
    }
    const csvData = await convertXLSXtoCSV(file);
    // // Create the directory if it doesn't exist
    // const csvDir = path.join(__dirname, '../../csv');
    // if (!fs.existsSync(csvDir)) {
    //   fs.mkdirSync(csvDir, { recursive: true });
    // }

    // // Store csv data locally
    // const csvFilePath = path.join(csvDir, 'members.csv');
    // fs.appendFile(csvFilePath, csvData, (err) => {
    //   if (err) {
    //     console.error("Error writing file:", err);
    //   } else {
    //     console.log("File written successfully");
    //   }
    // });

    const jsonArray = await csv().fromString(csvData);
    let MemberData: IYouthMember[] = [];
    for (const key in jsonArray) {
      let DoB = moment(jsonArray[key]["Date of birth"]);
      const formattedDate = DoB.isValid() ? DoB.format("YYYY-MM-DD") : jsonArray[key]["Date of birth"];
      let otherName;
      if (!jsonArray[key]["Other name(s)"]) {
        otherName = null;
      }
      let group = jsonArray[key]["What is the name of your Bible Study or Care Cell group?"];
      if (!group) {
        group = "None";
      }
      if (group === "N/A" || group === "n/a") {
        group = "None";
      }
      let residence = jsonArray[key]["Residence"];
      if (!residence) {
        residence = "None";
      }
      let email = jsonArray[key]["Active email address"];
      if (!email) {
        email = "None";
      }
      let phone = jsonArray[key]["Phone number"];
      if (!phone) {
        phone = "None";
      }

      const data: IYouthMember = {
        Firstname: jsonArray[key]["First name"],
        Othername: jsonArray[key]["Other name(s)"],
        Lastname: jsonArray[key]["Surname"],
        Email: email,
        Phonenumber: phone,
        DoB: formattedDate as string,
        Gender: jsonArray[key]["Gender"],
        Residence: residence,
        BibleStudyCareCell: group,
        EmergencyContactName: jsonArray[key]["Who should be called in case of an emergency? (Name)"],
        EmergencyContact: jsonArray[key]["Contact of the person"],
        EmergencyContactRelationship: jsonArray[key]["What is the person's relation to you?"],
      };
      MemberData.push(data);
    }
    importData(res, MemberData);

    // fs.appendFile(
    //   "src/json/Members.json", JSON.stringify(MemberData, null, 2),
    //   (err) => {
    //     if (err) {
    //       res.status(400).send("Error writing file")
    //     } else {
    //       res.status(200).send(JSON.stringify(MemberData));
    //     }
    //   }
    // )
  } catch (err) {
    next(err);
  }
};

export const getMemberByFirstName = async (req: Request<{ firstname: string }>, res: Response, next: NextFunction) => {
  try {
    const { firstname } = req.params;
    if (!firstname) {
      return res.status(400).json({ success: false, message: "No search parameter" });
    }
    const member = await MemberData.find({ Firstname: firstname });
    if (!member || member.length === 0) {
      return res.status(400).json({ success: false, message: "No member found" });
    }
    // Best-effort cache; writeData never rejects.
    void writeData(firstname, JSON.stringify(member), { EX: 300 });
    return res.status(200).json({ success: true, data: member });
  } catch (error) {
    next(error);
  }
};
export const findAllMembers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const members = await MemberData.find({}).select("-__v -_id");
    if (!members) {
      return res.status(400).json({ success: false, message: "No member found" });
    }
    return res.status(200).json({ success: true, data: members });
  } catch (error) {
    next(error);
  }
};
export const searchMembers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // GET /search?data=<text>. The body is still accepted for older clients.
    const raw = req.query.data ?? req.body?.data;
    const data = typeof raw === "string" ? raw.trim() : "";
    if (!data) {
      return res.status(400).json({ success: false, message: "No search parameter" });
    }
    if (data.length > 100) {
      return res.status(400).json({ success: false, message: "Search text is too long" });
    }
    // Escape regex metacharacters so user input is matched literally (no ReDoS / pattern injection).
    const text = new RegExp(data.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

    const memberDetail = await MemberData.find({
      $or: [{ Firstname: text }, { Lastname: text }, { Othername: text }],
    });
    return res.status(200).json({ success: true, data: memberDetail });
  } catch (error) {
    next(error);
  }
};
export const upcomingBirthdays = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const days = req.query.days === undefined ? 7 : Number(req.query.days);
    if (!Number.isInteger(days) || days < 0 || days > 366) {
      return res.status(400).json({ success: false, message: "days must be a whole number from 0 to 366" });
    }
    const birthdays = await getUpcomingBirthdays(days);
    return res.status(200).json({ success: true, data: birthdays });
  } catch (error) {
    next(error);
  }
};
export const downloadExcel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const members = await MemberData.find({}).select("-__v -_id");
    if (!members) {
      return res.status(400).json({ success: false, message: "No member found" });
    }
    const memberData: IYouthMember[] = members.map((member) => ({
      Firstname: member.Firstname,
      Othername: member.Othername,
      Lastname: member.Lastname,
      Email: member.Email,
      Phonenumber: member.Phonenumber,
      DoB: member.DoB,
      Gender: member.Gender,
      Residence: member.Residence,
      BibleStudyCareCell: member.BibleStudyCareCell,
      EmergencyContactName: member.EmergencyContactName,
      EmergencyContactRelationship: member.EmergencyContactRelationship,
      EmergencyContact: member.EmergencyContact,
    }));

    const buffer = generateExcelWithStats(memberData);
    res.setHeader("Content-Disposition", "attachment; filename=youth_members_with_stats.xlsx");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    res.send(buffer);
  } catch (error) {
    next(error);
  }
};
