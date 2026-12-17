const nodemailer = require("nodemailer");

let transporter = null;

/*
==========================================
Lazily builds the SMTP transporter. Returns null when SMTP env vars
aren't configured yet, so callers can fall back to a safe dev log
instead of crashing (mirrors utils/sendOTP.js).
==========================================
*/
const getTransporter = () => {
  if (transporter) return transporter;

  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null;
  }

  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: Number(process.env.SMTP_PORT) === 465,
    /* Fail fast: warna blocked port par mail attempt minutes tak "Sending…" atak jata hai. */
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  return transporter;
};

const sendEmail = async ({ to, subject, html, text }) => {
  try {
    const t = getTransporter();

    if (!t) {
      if (process.env.NODE_ENV !== "production") {
        console.log("====================================");
        console.log("📧 Sending Email (SMTP not configured — logging instead)...");
        console.log("To      :", to);
        console.log("Subject :", subject);
        console.log("Body    :", text || html);
        console.log("====================================");
        return { sent: true };
      }
      const reason = "SMTP is not configured. Set SMTP_HOST, SMTP_USER and SMTP_PASS.";
      console.error(
        `Email not sent to ${to}: ${reason}`
      );
      return { sent: false, error: reason };
    }

    await t.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      html,
      text,
    });

    return { sent: true };
  } catch (error) {
    const reason = error?.message || "Email send failed";
    console.error(`Email Send Error (to ${to}):`, reason);
    return { sent: false, error: reason };
  }
};

module.exports = sendEmail;
