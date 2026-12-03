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
  it("exec approval request and approved", async () => {
    const req = await render("exec-approval-request", {
      person: { name: "Kofi Boateng", email: "kofi@example.com" },
      usersUrl: "https://lic-youth.vercel.app/admin/users",
    });
    assert.match(req, /Kofi Boateng wants in/);
    assert.match(req, /kofi@example.com/);
    assert.match(req, /href="https:\/\/lic-youth.vercel.app\/admin\/users"/);
    const ok = await render("exec-approved", { name: "Kofi", signInUrl: "https://lic-youth.vercel.app/admin/sign-in" });
    assert.match(ok, /You’re in, Kofi/);
    assert.match(ok, /admin\/sign-in/);
    const noLink = await render("exec-approved", { name: "Kofi", signInUrl: null });
    assert.ok(!noLink.includes(">Sign in"));
  });

  it("otp", async () => {
    const html = await render("otp", { name: "Ama", otp: "123456" });
    assert.match(html, /123456/);
    assert.match(html, /Ama/);
  });

  it("verification email links to the real verify route", async () => {
    const { verificationUrl } = require("../src/services/auth.service");
    const url = verificationUrl("tok 1", "user-1");
    assert.match(url, /\/api\/v1\/admin\/auth\/verify\?token=tok\+1&userid=user-1$/);
    const html = await render("email", { name: "Ama", verifyUrl: url });
    assert.match(html, /Welcome, Ama/);
    // Handlebars entity-encodes & and = in attributes; browsers decode them back.
    const decoded = html.replace(/&amp;/g, "&").replace(/&#x3D;/g, "=");
    assert.ok(decoded.includes(`href="${url}"`));
  });

  it("every email gets the shared layout and preview text", async () => {
    const html = await render("otp", { name: "Ama", otp: "123456", preheader: "123456 is your sign-in code" });
    assert.match(html, /LIC Youth Fellowship/);
    assert.match(html, /123456 is your sign-in code/);
    assert.match(html, /#ed5f18/);
  });

  it("escapes names (no HTML injection from registrations)", async () => {
    const html = await render("birthday", { name: "<script>x</script>" });
    assert.ok(!html.includes("<script>x</script>"));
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
    assert.ok(!adult.includes("Camp dates"));
    const dated = await render("camp-confirmation", {
      firstName: "Kofi",
      year: 2027,
      isMinor: false,
      prospectusUrl: "x",
      campDates: "Friday 1 – Monday 4 January 2027",
    });
    assert.match(dated, /Camp dates/);
    assert.match(dated, /Friday 1 – Monday 4 January 2027/);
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
      single: true,
      birthdays: [{ when: "Today", isToday: true, date: "Thu 3 Dec", name: "Ama Mensah", turning: 21, phone: "024", careCell: "" }],
    });
    assert.match(html, /Ama Mensah/);
    assert.match(html, /1 person to celebrate/);
  });
});
