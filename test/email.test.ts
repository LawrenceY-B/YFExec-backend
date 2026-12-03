import assert from "node:assert/strict";
import { describe, it } from "node:test";
import nodemailer from "nodemailer";
import { sendEmail } from "../src/utils/email.util";

// jsonTransport runs the full compile step (templates included) but sends nothing.
const render = async (template: string, context: Record<string, unknown>) => {
  const info: any = await sendEmail(
    { to: "someone@example.com", subject: "Test", template, context },
    nodemailer.createTransport({ jsonTransport: true })
  );
  return JSON.parse(info.message).html as string;
};

describe("email templates render", () => {
  it("otp", async () => {
    const html = await render("otp", { name: "Ama", otp: "123456" });
    assert.match(html, /123456/);
    assert.match(html, /Ama/);
  });

  it("verification email", async () => {
    const html = await render("email", { name: "Ama", token: "tok-1", userid: "user-1" });
    assert.match(html, /Ama/);
  });

  it("camp confirmation, adult and minor", async () => {
    const adult = await render("camp-confirmation", {
      firstName: "Kofi",
      year: 2027,
      isMinor: false,
      prospectusUrl: "https://example.com/p",
    });
    assert.match(adult, /Kofi/);
    assert.match(adult, /https:\/\/example.com\/p/);
    const minor = await render("camp-confirmation", { firstName: "Yaw", year: 2027, isMinor: true, prospectusUrl: "x" });
    assert.match(minor, /consent form/);
  });

  it("birthday", async () => {
    assert.match(await render("birthday", { name: "Esi Owusu" }), /Esi Owusu/);
  });

  it("birthday reminder", async () => {
    const html = await render("birthday-reminder", {
      heading: "Birthdays today",
      intro: "Reach out.",
      birthdays: [{ when: "Today", date: "Thu 3 Dec", name: "Ama Mensah", turning: 21, phone: "024", careCell: "" }],
    });
    assert.match(html, /Ama Mensah/);
  });
});
