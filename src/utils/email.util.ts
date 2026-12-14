import { create as createHandlebars } from "express-handlebars";
import nodemailer, { Transporter } from "nodemailer";
import hbs from "nodemailer-express-handlebars";
import { htmlToText } from "./htmlToText.util";

interface EmailOptions {
    to: string;
    subject: string;
    template: string;
    context: Record<string, any>;
    templatePath?: string; // Optional custom template path
}

const gmailTransport = () =>
    nodemailer.createTransport({
        service: "gmail",
        auth: {
            user: `${process.env.EMAIL}`,
            pass: `${process.env.PASSWORD}`,
        },
        tls: {
            rejectUnauthorized: false,
        },
    });

/**
 * @param transporter Only for tests (e.g. nodemailer's jsonTransport, which renders without sending).
 */
export const emailLogoUrl = () => {
    const site = (process.env.FRONTEND_URL || "").trim().replace(/\/+$/, "");
    return site ? `${site}/images/logo-email.png` : null;
};

export const sendEmail = async (options: EmailOptions, transporter: Transporter = gmailTransport()) => {
    const viewPath = options.templatePath || "./src/views/";

    // nodemailer-express-handlebars 7 can't load express-handlebars 9 itself (no default export),
    // so build the engine here and hand it over. Every template is wrapped in layouts/main.hbs
    // (brand header, card, footer); templates only contain their own content.
    const viewEngine = createHandlebars({
        extname: ".hbs",
        layoutsDir: `${viewPath.replace(/\/$/, "")}/layouts`,
        defaultLayout: "main",
    });
    transporter.use("compile", hbs({ viewEngine, viewPath, extName: ".hbs" }));
    // Runs after the template step: add a plain-text copy (HTML-only mail is a spam signal).
    transporter.use("compile", (mail: any, done: (err?: Error | null) => void) => {
        if (!mail.data.text && typeof mail.data.html === "string") mail.data.text = htmlToText(mail.data.html);
        done();
    });

    const mailOptions = {
        from: { name: process.env.EMAIL_FROM_NAME || "LIC Youth Fellowship", address: `${process.env.EMAIL}` },
        to: options.to,
        subject: options.subject,
        template: options.template,
        context: { currentYear: new Date().getFullYear(), title: options.subject, logoUrl: emailLogoUrl(), ...options.context },
    };

    return new Promise((resolve, reject) => {
        transporter.sendMail(mailOptions, (error: any, info: any) => {
            if (error) {
                console.error("Email sending error:", error);
                reject(error);
            } else {
                console.info("Email sent:", info.response);
                resolve(info);
            }
        });
    });
};

export const sendBirthdayMail = async (email: string, name: string, templatePath?: string) => {
    return await sendEmail({
        to: email,
        subject: `🎉 Happy Birthday, ${name}! 🎈 May God Bless Your Year Ahead!`,
        template: "birthday",
        context: { name, preheader: "Today we celebrate you. Happy birthday from the LIC Youth family." },
        templatePath: templatePath || "./src/views/",
    });
};


export const sendCampRegistrationConfirmation = async (
    email: string,
    firstName: string,
    year: number,
    isMinor: boolean = false,
    prospectusUrl: string,
    campDates?: string | null,
    templatePath?: string
) => {
    return await sendEmail({
        to: email,
        subject: `Youth Camp ${year} - Registration Confirmation`,
        template: "camp-confirmation",
        context: {
            firstName,
            year,
            isMinor,
            prospectusUrl,
            campDates: campDates || null,
            preheader: isMinor
                ? `You're registered for Camp ${year}. One more step: a parent or guardian needs to sign the consent form.`
                : `You're registered for Camp ${year}. We'll be in touch with everything you need.`,
        },
        templatePath: templatePath || "./src/views/",
    });
};

export const sendOTPEmail = async (email: string, name: string, otp: string, templatePath?: string) => {
    return await sendEmail({
        to: email,
        subject: "Your OTP Verification Code",
        template: "otp",
        context: { name, otp, preheader: `${otp} is your sign-in code. It expires in 5 minutes.` },
        templatePath: templatePath || "./src/views/",
    });
};