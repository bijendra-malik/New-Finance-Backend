/*
==========================================
Credit report PDF (apna PDF, bureau ke link par nahi bhejte)

Order + saved bureau reportData se ek readable PDF banata hai:
  Personal Details · Payment Details · Report Summary ·
  Accounts Summary · Loan Accounts · Enquiries · Score History ·
  Employment Details

CRIF response ke fields fixed hain (credit_report.*). Dusre bureau ka raw
response ho to uske top-level fields readable key-value me print hote hain.
==========================================
*/

/* pdfkit ko function ke andar load karte hain — top-level require tests me
   fontkit ke ESM import ko tod deta hai. */
const COLORS = {
  brand: "#066A9C",
  text: "#1E293B",
  muted: "#64748B",
  line: "#CBD5E1",
  soft: "#F1F5F9",
};

const asText = (value) => {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
};

const asArray = (value) => {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return [value];
  return [];
};

/* credit_report.SCORES.SCORE object ya array dono ho sakta hai. */
const firstScore = (scores) => {
  const list = asArray(scores?.SCORE ?? scores);
  return list.find((item) => item && typeof item === "object") || {};
};

const sectionsFromReport = (reportData) => {
  const data = reportData?.data ?? {};
  const crif = data?.credit_report;
  if (crif && typeof crif === "object") return { bureau: "CRIF", report: crif };
  return { bureau: "", report: null };
};

/* Generic raw response → readable [label, value] pairs for unknown bureaus. */
const flattenReport = (node, prefix = "", depth = 0, out = []) => {
  if (out.length >= 120 || depth > 4) return out;
  if (node == null || node === "") return out;
  if (Array.isArray(node)) {
    node.slice(0, 20).forEach((item, index) => flattenReport(item, `${prefix} ${index + 1}`.trim(), depth + 1, out));
    return out;
  }
  if (typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "credit_report_link" || key === "credit_report") continue;
      flattenReport(value, prefix ? `${prefix} / ${key}` : key, depth + 1, out);
    }
    return out;
  }
  const text = String(node);
  if (text.length > 400) return out;
  out.push([prefix, text]);
  return out;
};

const buildCreditReportPdf = (order) =>
  new Promise((resolve, reject) => {
    try {
      const PDFDocument = require("pdfkit");
      const doc = new PDFDocument({ size: "A4", margin: 40, bufferPages: true });
      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const bottom = () => doc.page.height - doc.page.margins.bottom;

      const ensureSpace = (height) => {
        if (doc.y + height > bottom()) doc.addPage();
      };

      const sectionTitle = (title) => {
        ensureSpace(34);
        doc.moveDown(0.7);
        doc.font("Helvetica-Bold").fontSize(12).fillColor(COLORS.brand).text(title);
        doc.moveTo(doc.x, doc.y + 2).lineTo(doc.x + pageWidth, doc.y + 2).lineWidth(0.8).strokeColor(COLORS.brand).stroke();
        doc.moveDown(0.5);
      };

      const keyValue = (label, value) => {
        const text = asText(value);
        if (!text) return;
        ensureSpace(16);
        doc.font("Helvetica").fontSize(8).fillColor(COLORS.muted).text(label.toUpperCase());
        doc.font("Helvetica").fontSize(10).fillColor(COLORS.text).text(text);
        doc.moveDown(0.35);
      };

      const keyValueGrid = (pairs, columns = 2) => {
        const clean = pairs.filter(([, value]) => asText(value));
        if (!clean.length) return;
        const gap = 14;
        const colWidth = (pageWidth - gap * (columns - 1)) / columns;
        /* Har row ki height value ke wrap ke hisaab se, warna lambi value
           (address wagairah) next row par chadh jaati hai. */
        const labelHeight = doc.font("Helvetica").fontSize(8).heightOfString("X");
        for (let index = 0; index < clean.length; index += columns) {
          const row = clean.slice(index, index + columns);
          const valueHeight = Math.max(
            ...row.map(([, value]) =>
              doc.font("Helvetica").fontSize(10).heightOfString(asText(value), { width: colWidth })
            )
          );
          const rowHeight = labelHeight + valueHeight + 10;
          ensureSpace(rowHeight);
          const startY = doc.y;
          row.forEach(([label, value], col) => {
            doc
              .font("Helvetica")
              .fontSize(8)
              .fillColor(COLORS.muted)
              .text(label.toUpperCase(), doc.page.margins.left + col * (colWidth + gap), startY, {
                width: colWidth,
              });
            doc
              .font("Helvetica")
              .fontSize(10)
              .fillColor(COLORS.text)
              .text(asText(value), doc.page.margins.left + col * (colWidth + gap), startY + labelHeight + 2, {
                width: colWidth,
              });
          });
          doc.y = startY + rowHeight;
        }
      };

      /* -------- header -------- */
      doc.font("Helvetica-Bold").fontSize(18).fillColor(COLORS.brand).text("Indexia Finance");
      doc.font("Helvetica").fontSize(11).fillColor(COLORS.text).text("Credit Report");
      doc.moveDown(0.4);
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text(`Order ID: ${order.orderId}   |   Generated: ${new Date().toLocaleString("en-IN")}`);

      const { bureau, report } = sectionsFromReport(order.reportData);
      const request = report?.REQUEST || {};
      const header = report?.HEADER || {};
      const score = report ? firstScore(report.SCORES) : {};
      const summary = report?.["ACCOUNTS-SUMMARY"] || {};
      const primary = summary["PRIMARY-ACCOUNTS-SUMMARY"] || {};
      const secondary = summary["SECONDARY-ACCOUNTS-SUMMARY"] || {};
      const derived = summary["DERIVED-ATTRIBUTES"] || {};
      const responses = asArray(report?.RESPONSES?.RESPONSE);
      const inquiries = asArray(report?.["INQUIRY-HISTORY"]?.HISTORY);
      const employment = asArray(report?.["EMPLOYMENT-DETAILS"]?.["EMPLOYMENT-DETAIL"]);

      /* -------- personal details -------- */
      sectionTitle("Personal Details");
      keyValueGrid([
        ["Name", `${order.firstName} ${order.lastName}`.trim()],
        ["Mobile", request["PHONE-1"] || order.mobile],
        ["Email", request["EMAIL-1"] || order.email],
        ["Date of birth", request.DOB],
        ["PAN", request.PAN],
        ["Gender", request.GENDER],
        ["Address", request["ADDRESS-1"]],
        ["Consent", order.consent ? `Given at ${order.consentAt ? new Date(order.consentAt).toLocaleString("en-IN") : "—"}${order.consentIp ? ` (IP ${order.consentIp})` : ""}` : "Not recorded"],
      ]);

      /* -------- payment details -------- */
      sectionTitle("Payment Details");
      keyValueGrid([
        ["Amount", `Rs. ${Number(order.amount || 0).toLocaleString("en-IN")}`],
        ["PayU status", order.payuStatus || "Not received"],
        ["Payment ID", order.payuPaymentId],
        ["Mode", order.payuMode],
        ["Hash verified", order.payuHashVerified ? "Yes" : "No"],
        ["Paid at", order.paidAt ? new Date(order.paidAt).toLocaleString("en-IN") : ""],
      ]);

      /* -------- report summary -------- */
      sectionTitle("Report Summary");
      keyValueGrid([
        ["Bureau", bureau || order.bureau?.toUpperCase()],
        ["Provider", order.provider],
        ["Score", order.score != null ? `${order.score}${order.band?.label ? ` (${order.band.label})` : ""}` : ""],
        ["Score type", score["SCORE-TYPE"]],
        ["Report ID", header["REPORT-ID"]],
        ["Report status", header.STATUS],
        ["Date of request", header["DATE-OF-REQUEST"]],
        ["Date of issue", header["DATE-OF-ISSUE"]],
        ["Checked at", order.checkedAt ? new Date(order.checkedAt).toLocaleString("en-IN") : ""],
      ]);

      /* -------- accounts summary -------- */
      if (Object.keys(summary).length) {
        sectionTitle("Accounts Summary");
        keyValueGrid([
          ["Total accounts", primary["PRIMARY-NUMBER-OF-ACCOUNTS"]],
          ["Active accounts", primary["PRIMARY-ACTIVE-NUMBER-OF-ACCOUNTS"]],
          ["Overdue accounts", primary["PRIMARY-OVERDUE-NUMBER-OF-ACCOUNTS"]],
          ["Secured accounts", primary["PRIMARY-SECURED-NUMBER-OF-ACCOUNTS"]],
          ["Unsecured accounts", primary["PRIMARY-UNSECURED-NUMBER-OF-ACCOUNTS"]],
          ["Current balance", primary["PRIMARY-CURRENT-BALANCE"]],
          ["Sanctioned amount", primary["PRIMARY-SANCTIONED-AMOUNT"]],
          ["Disbursed amount", primary["PRIMARY-DISBURSED-AMOUNT"]],
          ["Overdue amount", primary["PRIMARY-OVERDUE-AMOUNT"]],
          ["Secondary accounts", secondary["SECONDARY-NUMBER-OF-ACCOUNTS"]],
          ["Credit history", derived["LENGTH-OF-CREDIT-HISTORY-YEAR"] ? `${derived["LENGTH-OF-CREDIT-HISTORY-YEAR"]} yr ${derived["LENGTH-OF-CREDIT-HISTORY-MONTH"] || 0} mo` : ""],
          ["Enquiries (6 months)", derived["INQURIES-IN-LAST-SIX-MONTHS"] ?? derived["INQUIRIES-IN-LAST-SIX-MONTHS"]],
        ]);
      }

      /* -------- loan accounts -------- */
      if (responses.length) {
        sectionTitle(`Loan Accounts (${responses.length})`);
        responses.forEach((item, index) => {
          const loan = item?.["LOAN-DETAILS"] || item || {};
          ensureSpace(70);
          doc
            .font("Helvetica-Bold")
            .fontSize(10)
            .fillColor(COLORS.text)
            .text(`${index + 1}. ${asText(loan["ACCT-TYPE"]) || "Credit Account"}${asText(loan["CREDIT-GUARANTOR"]) ? ` - ${asText(loan["CREDIT-GUARANTOR"])}` : ""}`);
          doc.moveDown(0.25);
          keyValueGrid([
            ["Account number", loan["ACCT-NUMBER"]],
            ["Lender", loan["CREDIT-GUARANTOR"]],
            ["Account type", loan["ACCT-TYPE"]],
            ["Status", loan["ACCOUNT-STATUS"]],
            ["Ownership", loan["OWNERSHIP-IND"]],
            ["Sanctioned / disbursed", loan["DISBURSED-AMT"]],
            ["Current balance", loan["CURRENT-BAL"]],
            ["Installment", loan["INSTALLMENT-AMT"]],
            ["Overdue amount", loan["OVERDUE-AMT"]],
            ["Disbursed date", loan["DISBURSED-DT"]],
            ["Last payment date", loan["LAST-PAYMENT-DATE"]],
            ["Closed date", loan["CLOSED-DATE"]],
            ["Write-off amount", loan["WRITE-OFF-AMT"]],
            ["Security", loan["SECURITY-STATUS"]],
            ["Occupation", loan.OCCUPATION],
            ["Repayment tenure", loan["REPAYMENT-TENURE"]],
          ]);
          const history = asText(loan["COMBINED-PAYMENT-HISTORY"]);
          if (history) {
            ensureSpace(30);
            doc.font("Helvetica").fontSize(8).fillColor(COLORS.muted).text("PAYMENT HISTORY");
            doc
              .font("Helvetica")
              .fontSize(8)
              .fillColor(COLORS.text)
              .text(history.split("|").filter(Boolean).join("  |  "), { width: pageWidth });
            doc.moveDown(0.4);
          }
        });
      }

      /* -------- enquiries -------- */
      if (inquiries.length) {
        sectionTitle(`Enquiries (${inquiries.length})`);
        inquiries.forEach((item) => {
          keyValueGrid([
            ["Member", item?.["MEMBER-NAME"]],
            ["Purpose", item?.PURPOSE],
            ["Amount", item?.AMOUNT],
            ["Date", item?.["INQUIRY-DATE"]],
            ["Remark", item?.REMARK],
          ]);
          doc.moveDown(0.2);
        });
      }

      /* -------- employment -------- */
      if (employment.length) {
        sectionTitle("Employment Details");
        employment.forEach((item) => {
          keyValueGrid([
            ["Account type", item?.["ACCT-TYPE"]],
            ["Occupation", item?.OCCUPATION],
            ["Date reported", item?.["DATE-REPORTED"]],
          ]);
        });
      }

      /* -------- score history -------- */
      if (report?.TRENDS?.DATES || report?.TRENDS?.VALUES) {
        sectionTitle("Score History");
        keyValue("Dates", report.TRENDS.DATES);
        keyValue("Values", report.TRENDS.VALUES);
        keyValue("Description", report.TRENDS.DESCRIPTION);
      }

      /* -------- fallback for other bureaus -------- */
      if (!report && order.reportData) {
        sectionTitle("Bureau Report Details");
        const flat = flattenReport(order.reportData);
        for (const [label, value] of flat) keyValue(label, value);
      }

      /* -------- footer -------- */
      const range = doc.bufferedPageRange();
      for (let index = range.start; index < range.start + range.count; index += 1) {
        doc.switchToPage(index);
        doc
          .font("Helvetica")
          .fontSize(8)
          .fillColor(COLORS.muted)
          .text(
            `Indexia Finance - Credit Report - ${order.orderId} - Page ${index + 1} of ${range.count}`,
            doc.page.margins.left,
            doc.page.height - 28,
            { width: pageWidth, align: "center", lineBreak: false }
          );
      }

      doc.end();
    } catch (error) {
      reject(error);
    }
  });

module.exports = { buildCreditReportPdf };
