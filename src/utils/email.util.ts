import { create as createHandlebars } from "express-handlebars";
import nodemailer, { Transporter } from "nodemailer";
import hbs from "nodemailer-express-handlebars";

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
export const sendEmail = async (options: EmailOptions, transporter: Transporter = gmailTransport()) => {
    // Use custom template path or default to ./src/views/
    const viewPath = options.templatePath || "./src/views/";

    // nodemailer-express-handlebars 7 can't load express-handlebars 9 itself (no default export),
    // so build the engine here and hand it over. Templates are complete pages: no layout.
    const viewEngine = createHandlebars({
        extname: ".hbs",
        partialsDir: viewPath,
        defaultLayout: false,
    });
    transporter.use("compile", hbs({ viewEngine, viewPath, extName: ".hbs" }));

    const mailOptions = {
        from: process.env.EMAIL,
        to: options.to,
        subject: options.subject,
        template: options.template,
        context: options.context,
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

// Specific email functions using the generic service
export const sendBirthdayMail = async (email: string, name: string, templatePath?: string) => {
    return await sendEmail({
        to: email,
        subject: `🎉 Happy Birthday, ${name}! 🎈 May God Bless Your Year Ahead!`,
        template: "birthday",
        context: { name },
        templatePath: templatePath || "./src/views/",
    });
};


export const sendCampRegistrationConfirmation = async (
    email: string,
    firstName: string,
    year: number,
    isMinor: boolean = false,
    prospectusUrl: string,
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
        },
        templatePath: templatePath || "./src/views/",
    });
};

export const sendOTPEmail = async (email: string, name: string, otp: string, templatePath?: string) => {
    return await sendEmail({
        to: email,
        subject: "Your OTP Verification Code",
        template: "otp",
        context: { name, otp },
        templatePath: templatePath || "./src/views/",
    });
};