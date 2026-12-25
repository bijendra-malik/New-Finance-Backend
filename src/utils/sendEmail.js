const nodemailer = require("nodemailer");
const dns = require("node:dns").promises;
const net = require("node:net");

let transporter = null;

const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 5000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/*
Render jaise hosts par IPv6 outbound nahi hota, aur Nodemailer IPv6 address
choose kar leta hai (ENETUNREACH). Isliye SMTP host ko IPv4 me resolve karke
connect karte hain; TLS SNI/cert check ke liye asli hostname `servername` me
rakhte hain.
*/
const resolveIpv4 = async (host) => {
  if (net.isIP(host) === 4) return host;
  const { address } = await dns.lookup(host, { family: 4 });
  return address;
};

/*
Lazily builds the SMTP transporter. Returns null when SMTP env vars
aren't configured yet, so callers can fall back to a safe dev log
instead of crashing (mirrors utils/sendOTP.js).
*/
const getTransporter = async () => {
  if (transporter) return transporter;

  const host = process.env.SMTP_HOST;
  if (!host || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null;
  }

  const ipv4 = await resolveIpv4(host);
  const port = Number(process.env.SMTP_PORT) || 465;

  transporter = nodemailer.createTransport({
    pool: true,
    host: ipv4,
    port,
    secure: port === 465,
    servername: host,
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

/* Sender: SMTP_FROM agar set ho, warna "Indexia Finance" <SMTP_USER>. */
const senderAddress = () =>
  process.env.SMTP_FROM || `"Indexia Finance" <${process.env.SMTP_USER}>`;

const deliver = async (mail) => {
  const t = await getTransporter();

  if (!t) {
    if (process.env.NODE_ENV !== "production") {
      console.log("====================================");
      console.log("📧 Sending Email (SMTP not configured — logging instead)...");
      console.log("To      :", mail.to);
      console.log("Subject :", mail.subject);
      console.log("Body    :", mail.text || mail.html);
      console.log("====================================");
      return { sent: true };
    }
    const reason = "SMTP is not configured. Set SMTP_HOST, SMTP_USER and SMTP_PASS.";
    console.error(`Email not sent to ${mail.to}: ${reason}`);
    return { sent: false, error: reason };
  }

  let lastError = "Email send failed";

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    try {
      await t.sendMail({ from: senderAddress(), ...mail });
      return { sent: true };
    } catch (error) {
      lastError = error?.message || "Email send failed";
      if (attempt < MAX_ATTEMPTS - 1) {
        await sleep(RETRY_BASE_DELAY_MS * 2 ** attempt);
      }
    }
  }

  console.error(
    `Email Send Error (to ${mail.to}) after ${MAX_ATTEMPTS} attempts:`,
    lastError,
  );
  return { sent: false, error: lastError };
};

/*
In-process background queue. API request mail ka wait nahi karti; mails ek
ke baad ek jati hain (order same, SMTP par load nahi) aur fail hone par 3
baar retry hoti hain (5s, 10s backoff). Redis/VPS par shift hone par isi
jagah BullMQ lagaya ja sakta hai.
*/
let chain = Promise.resolve();

const sendEmail = (mail) => {
  const job = chain
    .then(() => deliver(mail))
    .catch((error) => {
      const reason = error?.message || "Email send failed";
      console.error(`Email Send Error (to ${mail.to}):`, reason);
      return { sent: false, error: reason };
    });
  /* chain kabhi reject nahi hoti, isliye queue kabhi rukti nahi. */
  chain = job.then(() => undefined);
  return job;
};

module.exports = sendEmail;
