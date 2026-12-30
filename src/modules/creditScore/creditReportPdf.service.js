/*
==========================================
Credit report PDF (apna PDF, bureau ke link par nahi bhejte)

Order + saved bureau reportData se bureau jaisa readable PDF banata hai:
  header · consumer / inquiry details · score & factors · score history ·
  accounts summary · personal info variations · employment ·
  loan accounts (all fields + payment history) · enquiries ·
  payment & consent details

CIBIL aur CRIF dono ke saved raw response support hote hain. Kisi aur
bureau ka response ho to uske fields readable key-value me print hote hain.
==========================================
*/

const COLORS = {
  brand: "#0B4F82",
  brandDark: "#083A61",
  brandSoft: "#DCE9F5",
  text: "#111827",
  muted: "#5B6573",
  line: "#CBD5E1",
  zebra: "#F7FAFC",
  white: "#FFFFFF",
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

const isObject = (value) => value != null && typeof value === "object" && !Array.isArray(value);

const clean = (value) => {
  const text = asText(value);
  if (!text || ["-1", "null", "undefined", "NA", "N/A"].includes(text.toUpperCase())) return "";
  return text;
};

const money = (value) => {
  const text = clean(value);
  if (!text) return "";
  const number = Number(text.replace(/,/g, ""));
  if (!Number.isFinite(number)) return text;
  return `Rs. ${number.toLocaleString("en-IN")}`;
};

const formatDate = (value) => {
  const text = clean(value);
  if (!text) return "";
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return text;
};

const monthLabel = (value) => {
  const iso = clean(value).match(/^(\d{4})-(\d{2})/);
  if (!iso) return formatDate(value);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[Number(iso[2]) - 1] || iso[2]} ${iso[1]}`;
};

const formatDateTime = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return asText(value);
  return date.toLocaleString("en-IN");
};

/* "Aug:2026,000/XXX" → { month: "Aug 2026", value: "000/XXX" } */
const parsePaymentHistory = (raw) =>
  asText(raw)
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [head, ...rest] = item.split(",");
      const [month, year] = head.split(":");
      const value = rest.join(",").trim();
      return {
        month: month && year ? `${month} ${year}` : head,
        value,
      };
    });

/* ---------- CRIF ---------- */
const extractCrif = (reportData) => {
  const report = reportData?.data?.credit_report;
  if (!isObject(report)) return null;

  const header = report.HEADER || {};
  const request = report.REQUEST || {};
  const scores = asArray(report.SCORES?.SCORE);
  const score = scores[0] || {};
  const summary = report["ACCOUNTS-SUMMARY"] || {};
  const primary = summary["PRIMARY-ACCOUNTS-SUMMARY"] || {};
  const secondary = summary["SECONDARY-ACCOUNTS-SUMMARY"] || {};
  const derived = summary["DERIVED-ATTRIBUTES"] || {};
  const responses = asArray(report.RESPONSES?.RESPONSE);
  const inquiries = asArray(report["INQUIRY-HISTORY"]?.HISTORY);
  const employment = asArray(report["EMPLOYMENT-DETAILS"]?.["EMPLOYMENT-DETAIL"]);

  /* Any extra summary blocks (group summary, additional summary etc.). */
  const otherSummaries = [];
  for (const [key, value] of Object.entries(summary)) {
    if (["PRIMARY-ACCOUNTS-SUMMARY", "SECONDARY-ACCOUNTS-SUMMARY", "DERIVED-ATTRIBUTES"].includes(key)) continue;
    if (!isObject(value)) continue;
    const entries = Object.entries(value)
      .filter(([, item]) => !isObject(item) && !Array.isArray(item) && clean(item) !== "")
      .map(([label, item]) => [label.replace(/-/g, " "), clean(item)]);
    if (entries.length) {
      otherSummaries.push({
        title: key.replace(/-/g, " ").toLowerCase().replace(/\b[a-z]/g, (char) => char.toUpperCase()),
        entries,
      });
    }
  }

  const variations = [];
  const variationNode = report["PERSONAL-INFO-VARIATION"] || {};
  const variationLabels = {
    "NAME-VARIATIONS": "Name",
    "ADDRESS-VARIATIONS": "Address",
    "PAN-VARIATIONS": "PAN",
    "DATE-OF-BIRTH-VARIATIONS": "Date of birth",
    "PHONE-NUMBER-VARIATIONS": "Phone",
    "EMAIL-VARIATIONS": "Email",
    "UID-VARIATIONS": "UID",
    "OTHER-ID-VARIATIONS": "Other ID",
    "DRIVING-LICENSE-VARIATIONS": "Driving licence",
    "VOTER-ID-VARIATIONS": "Voter ID",
    "PASSPORT-VARIATIONS": "Passport",
    "RATION-CARD-VARIATIONS": "Ration card",
  };
  for (const [key, label] of Object.entries(variationLabels)) {
    const list = asArray(variationNode[key]?.VARIATION);
    for (const item of list) {
      const value = asText(item?.VALUE);
      if (!value) continue;
      variations.push({
        type: label,
        value,
        date: formatDate(item?.["REPORTED-DATE"]),
      });
    }
  }

  return {
    bureau: "CRIF High Mark",
    meta: [
      ["Report ID", header["REPORT-ID"]],
      ["Batch ID", header["BATCH-ID"]],
      ["Date of request", formatDate(header["DATE-OF-REQUEST"])],
      ["Date of issue", formatDate(header["DATE-OF-ISSUE"])],
      ["Report status", header.STATUS],
      ["Transaction ID", reportData?.transaction_id],
    ],
    consumer: [
      ["Name", request.NAME],
      ["Date of birth", formatDate(request.DOB)],
      ["Gender", request.GENDER],
      ["PAN", request.PAN],
      ["UID", request.UID],
      ["Phone", request["PHONE-1"]],
      ["Email", request["EMAIL-1"]],
      ["Address", request["ADDRESS-1"], true],
      ["Address 2", request["ADDRESS-2"], true],
      ["Address 3", request["ADDRESS-3"], true],
    ],
    scoreTable: {
      headers: ["Score name", "Range", "Score", "Scoring factors"],
      rows: [
        [
          clean(score["SCORE-TYPE"]) || "CRIF High Mark Score",
          "300 - 900",
          clean(score["SCORE-VALUE"]),
          asText(score["SCORE-FACTORS"]).split("|").filter(Boolean).join(", "),
        ],
      ],
    },
    scoreFactors: [],
    scoreTrend: (() => {
      const dates = asText(report.TRENDS?.DATES).split("|");
      const values = asText(report.TRENDS?.VALUES).split("|");
      const descriptions = asText(report.TRENDS?.DESCRIPTION).split("|");
      const rows = [];
      const length = Math.max(dates.length, values.length);
      for (let index = 0; index < length; index += 1) {
        const date = formatDate(dates[index]);
        const value = clean(values[index]);
        const description = clean(descriptions[index]);
        if (!date && !value && !description) continue;
        rows.push([date, value, description]);
      }
      return rows.length
        ? { title: "Score History", headers: ["Date", "Score", "Description"], rows }
        : null;
    })(),
    summaries: [
      {
        title: "Primary Account Summary",
        headers: [
          "Accounts",
          "Active",
          "Overdue",
          "Secured",
          "Unsec.",
          "Untagged",
          "Curr. bal",
          "Sanctioned",
          "Disbursed",
          "Overdue amt",
        ],
        rows: [
          [
            clean(primary["PRIMARY-NUMBER-OF-ACCOUNTS"]),
            clean(primary["PRIMARY-ACTIVE-NUMBER-OF-ACCOUNTS"]),
            clean(primary["PRIMARY-OVERDUE-NUMBER-OF-ACCOUNTS"]),
            clean(primary["PRIMARY-SECURED-NUMBER-OF-ACCOUNTS"]),
            clean(primary["PRIMARY-UNSECURED-NUMBER-OF-ACCOUNTS"]),
            clean(primary["PRIMARY-UNTAGGED-NUMBER-OF-ACCOUNTS"]),
            clean(primary["PRIMARY-CURRENT-BALANCE"]),
            clean(primary["PRIMARY-SANCTIONED-AMOUNT"]),
            clean(primary["PRIMARY-DISBURSED-AMOUNT"]),
            clean(primary["PRIMARY-OVERDUE-AMOUNT"]) || "0",
          ],
        ],
      },
      {
        title: "Secondary Account Summary",
        headers: [
          "Accounts",
          "Active",
          "Overdue",
          "Secured",
          "Unsec.",
          "Untagged",
          "Curr. bal",
          "Sanctioned",
          "Disbursed",
          "Overdue amt",
        ],
        rows: [
          [
            clean(secondary["SECONDARY-NUMBER-OF-ACCOUNTS"]),
            clean(secondary["SECONDARY-ACTIVE-NUMBER-OF-ACCOUNTS"]),
            clean(secondary["SECONDARY-OVERDUE-NUMBER-OF-ACCOUNTS"]),
            clean(secondary["SECONDARY-SECURED-NUMBER-OF-ACCOUNTS"]),
            clean(secondary["SECONDARY-UNSECURED-NUMBER-OF-ACCOUNTS"]),
            clean(secondary["SECONDARY-UNTAGGED-NUMBER-OF-ACCOUNTS"]),
            clean(secondary["SECONDARY-CURRENT-BALANCE"]),
            clean(secondary["SECONDARY-SANCTIONED-AMOUNT"]),
            clean(secondary["SECONDARY-DISBURSED-AMOUNT"]),
            clean(secondary["SECONDARY-OVERDUE-AMOUNT"]) || "0",
          ],
        ],
      },
    ],
    attributes: [
      ["Inquiries in last 6 months", derived["INQURIES-IN-LAST-SIX-MONTHS"] ?? derived["INQUIRIES-IN-LAST-SIX-MONTHS"]],
      ["Credit history", derived["LENGTH-OF-CREDIT-HISTORY-YEAR"] != null
        ? `${derived["LENGTH-OF-CREDIT-HISTORY-YEAR"] || 0} yr ${derived["LENGTH-OF-CREDIT-HISTORY-MONTH"] || 0} mo`
        : ""],
      ["Average account age", derived["AVERAGE-ACCOUNT-AGE-YEAR"] != null
        ? `${derived["AVERAGE-ACCOUNT-AGE-YEAR"] || 0} yr ${derived["AVERAGE-ACCOUNT-AGE-MONTH"] || 0} mo`
        : ""],
      ["New accounts in last 6 months", derived["NEW-ACCOUNTS-IN-LAST-SIX-MONTHS"]],
      ["New delinquent accounts in last 6 months", derived["NEW-DELINQ-ACCOUNT-IN-LAST-SIX-MONTHS"]],
    ],
    variations,
    employment: employment.map((item) => [
      clean(item?.["ACCT-TYPE"]),
      clean(item?.OCCUPATION),
      formatDate(item?.["DATE-REPORTED"]),
    ]),
    accounts: responses.map((item) => {
      const loan = item?.["LOAN-DETAILS"] || item || {};
      const securityRaw = loan["SECURITY-DETAILS"]?.["SECURITY-DETAIL"];
      const security = isObject(securityRaw)
        ? Object.entries(securityRaw)
            .map(([key, value]) => [key.replace(/-/g, " "), clean(value)])
            .filter(([, value]) => value)
        : [];
      return {
        title: clean(loan["ACCT-TYPE"]) || "Credit Account",
        subtitle: clean(loan["CREDIT-GUARANTOR"]),
        fields: [
          ["Lender", loan["CREDIT-GUARANTOR"]],
          ["Lender type", loan["CREDIT-GRANTOR-TYPE"]],
          ["Lender group", loan["CREDIT-GRANTOR-GROUP"]],
          ["Account number", loan["ACCT-NUMBER"]],
          ["Account type", loan["ACCT-TYPE"]],
          ["Status", loan["ACCOUNT-STATUS"]],
          ["Ownership", loan["OWNERSHIP-IND"]],
          ["Matched type", loan["MATCHED-TYPE"]],
          ["Linked accounts", loan["LINKED-ACCOUNTS"]],
          ["Sanctioned / high credit", loan["DISBURSED-AMT"]],
          ["Current balance", loan["CURRENT-BAL"]],
          ["Installment", loan["INSTALLMENT-AMT"]],
          ["Overdue amount", loan["OVERDUE-AMT"]],
          ["Last paid amount", loan["LAST-PAID-AMOUNT"]],
          ["Actual payment", loan["ACTUAL-PAYMENT"]],
          ["Disbursed date", formatDate(loan["DISBURSED-DT"])],
          ["Last payment date", formatDate(loan["LAST-PAYMENT-DATE"])],
          ["Closed date", formatDate(loan["CLOSED-DATE"])],
          ["Date reported", formatDate(loan["DATE-REPORTED"])],
          ["Write-off amount", loan["WRITE-OFF-AMT"]],
          ["Principal write-off", loan["PRINCIPAL-WRITE-OFF-AMT"]],
          ["Settlement amount", loan["SETTLEMENT-AMT"]],
          ["Security status", loan["SECURITY-STATUS"]],
          ["Repayment tenure", loan["REPAYMENT-TENURE"]],
          ["Original term", loan["ORIGINAL-TERM"]],
          ["Term to maturity", loan["TERM-TO-MATURITY"]],
          ["Interest rate", loan["INTEREST-RATE"]],
          ["Credit limit", loan["CREDIT-LIMIT"]],
          ["Cash limit", loan["CASH-LIMIT"]],
          ["Occupation", loan.OCCUPATION],
          ["Income amount", loan["INCOME-AMOUNT"]],
          ["Income frequency", loan["INCOME-FREQUENCY"]],
          ["Account remarks", loan["ACCOUNT-REMARKS"]],
          ["Account in dispute", loan["ACCT-IN-DISPUTE"]],
          ["Suit filed / wilful default", loan["SUIT-FILED-WILFUL-DEFAULT-STATUS"]],
          ["Written off / settled status", loan["WRITTEN-OFF-SETTLED-STATUS"]],
          ["Write-off date", formatDate(loan["WRITE-OFF-DT"])],
          ["Suit filed date", formatDate(loan["SUIT-FILED-DT"])],
        ],
        security,
        paymentHistory: parsePaymentHistory(loan["COMBINED-PAYMENT-HISTORY"]),
      };
    }),
    otherSummaries,
    enquiries: {
      headers: ["Date", "Credit grantor", "Purpose", "Amount", "Remark"],
      rows: inquiries.map((item) => [
        formatDate(item?.["INQUIRY-DATE"]),
        clean(item?.["MEMBER-NAME"]),
        clean(item?.PURPOSE),
        clean(item?.AMOUNT),
        clean(item?.REMARK),
      ]),
    },
  };
};

/* ---------- CIBIL ---------- */
const CIBIL_ACCOUNT_TYPES = {
  "01": "Auto Loan",
  "02": "Housing Loan",
  "03": "Property Loan",
  "04": "Loan Against Shares / Bonds",
  "05": "Personal Loan",
  "06": "Consumer Loan",
  "07": "Credit Card",
  "08": "Overdraft",
  "09": "Two-Wheeler Loan",
  "10": "Non-Funded Credit Facility",
  "11": "Loan Against Bank Deposits",
  "12": "Education Loan",
  "13": "Gold Loan",
  "14": "Other",
};

const CIBIL_PHONE_TYPES = {
  "00": "Mobile",
  "01": "Mobile",
  "02": "Landline",
  "03": "Office",
};

const extractCibil = (reportData) => {
  const asset = reportData?.data?.cibilData?.GetCustomerAssetsResponse?.GetCustomerAssetsSuccess?.Asset;
  const tlr = asset?.TrueLinkCreditReport;
  const borrower = tlr?.Borrower;
  if (!isObject(tlr) || !isObject(borrower)) return null;

  const nameParts = asArray(borrower.BorrowerName)[0]?.Name || {};
  const scoreList = asArray(borrower.CreditScore).filter((item) => isObject(item));
  const scoreNode = scoreList.find((item) => clean(item.riskScore)) || scoreList[0] || {};
  const factors = asArray(scoreNode.CreditScoreFactor)
    .map((item) => {
      const texts = asArray(item?.FactorText).map(asText);
      const explain = texts.find((line) => /^explain:/i.test(line)) || texts[0] || "";
      return {
        code: clean(item?.bureauCode ?? item?.Factor?.symbol),
        text: explain.replace(/^explain:\s*/i, ""),
      };
    })
    .filter((item) => item.text);

  const identifiers = asArray(borrower.IdentifierPartition?.Identifier).map((item) => {
    const id = item?.ID || {};
    const typeNames = { TaxId: "PAN", SocialId: "Social ID", CkycId: "CKYC ID", Passport: "Passport", VoterId: "Voter ID", DrivingLicense: "Driving Licence" };
    return [
      clean(typeNames[id.IdentifierName] || id.IdentifierName),
      clean(id.Id),
    ];
  });

  const phones = asArray(borrower.BorrowerTelephone).map((item) => {
    const type = item?.PhoneType;
    const symbol = asText(type?.symbol);
    return [
      clean(type?.description || CIBIL_PHONE_TYPES[symbol] || symbol),
      clean(item?.PhoneNumber?.Number),
      clean(item?.PhoneNumber?.Extension),
    ];
  });

  const emails = asArray(borrower.EmailAddress)
    .map((item) => clean(item?.Email))
    .filter(Boolean);

  const addresses = asArray(borrower.BorrowerAddress).map((item) => {
    const address = item?.CreditAddress || {};
    const street = [address.StreetAddress, address.City, address.PostalCode].map(clean).filter(Boolean).join(", ");
    const dwelling = item?.Dwelling;
    return {
      address: street,
      category: clean(dwelling?.description) || (clean(dwelling?.symbol) ? `Type ${clean(dwelling.symbol)}` : ""),
      dateReported: formatDate(item?.dateReported),
      source: clean(item?.Origin?.symbol),
    };
  });

  const employment = asArray(borrower.Employer).map((employer) => [
    clean(employer.OccupationCode?.description || employer.OccupationCode?.symbol),
    clean(employer.name),
    formatDate(employer.dateReported),
    clean(CIBIL_ACCOUNT_TYPES[clean(employer.account)] || employer.account),
  ]);

  const tradelines = asArray(tlr.TradeLinePartition).map((part) => {
    const trade = part?.Tradeline || {};
    const granted = trade.GrantedTrade || {};
    const typeSymbol = asText(part?.accountTypeSymbol || granted.AccountType?.symbol || granted.CreditType?.symbol);
    const accountType =
      clean(part?.accountTypeDescription) ||
      clean(granted.AccountType?.description) ||
      CIBIL_ACCOUNT_TYPES[typeSymbol] ||
      (typeSymbol ? `Account type ${typeSymbol}` : "Credit Account");
    const closed = Boolean(clean(trade.dateClosed)) || /closed/i.test(clean(trade.OpenClosed?.description));
    const status = clean(trade.AccountCondition?.description) || (closed ? "Closed" : "Active");
    const monthly = asArray(granted.PayStatusHistory?.MonthlyPayStatus).map((item) => ({
      month: monthLabel(item?.date),
      value: clean(item?.status),
    }));
    return {
      title: accountType,
      subtitle: clean(trade.creditorName),
      fields: [
        ["Lender", trade.creditorName],
        ["Branch", trade.branch],
        ["Account number", trade.accountNumber],
        ["Account type", accountType],
        ["Status", status],
        ["Date opened", formatDate(trade.dateOpened)],
        ["Date closed", formatDate(trade.dateClosed)],
        ["Date reported", formatDate(trade.dateReported)],
        ["Date of account status", formatDate(trade.dateAccountStatus)],
        ["High credit / sanctioned", money(trade.highBalance)],
        ["Current balance", money(trade.currentBalance)],
        ["EMI amount", money(granted.EMIAmount)],
        ["Amount past due", money(granted.amountPastDue)],
        ["Interest rate", clean(granted.interestRate) && clean(granted.interestRate) !== "-1.00" ? `${clean(granted.interestRate)}%` : ""],
        ["Credit limit", granted.CreditLimit !== "-1" ? money(granted.CreditLimit) : ""],
        ["Cash limit", granted.CashLimit !== "-1" ? money(granted.CashLimit) : ""],
        ["Actual payment", money(granted.actualPaymentAmount)],
        ["Last payment date", formatDate(granted.dateLastPayment)],
        ["Repayment tenure (months)", clean(granted.termMonths)],
        ["Payment frequency", clean(granted.PaymentFrequency?.description || granted.PaymentFrequency?.symbol)],
        ["Collateral type", clean(granted.CollateralType?.description || granted.CollateralType?.symbol)],
        ["Collateral value", granted.collateral !== "-1" ? money(granted.collateral) : ""],
        ["Written off total", trade.writtenOffAmtTotal !== "-1" ? money(trade.writtenOffAmtTotal) : ""],
        ["Written off principal", trade.writtenOffPrincipal !== "-1" ? money(trade.writtenOffPrincipal) : ""],
        ["Settlement amount", trade.settlementAmount !== "-1" ? money(trade.settlementAmount) : ""],
        ["Accounts sold to", trade.accountsSoldTo],
        ["Subscriber code", trade.subscriberCode],
      ],
      security: [],
      paymentHistory: monthly,
    };
  });

  const summary = {
    accounts: tradelines.length,
    active: tradelines.filter((item) => item.fields.find(([key]) => key === "Status")?.[1] === "Active").length,
    closed: tradelines.filter((item) => item.fields.find(([key]) => key === "Status")?.[1] === "Closed").length,
    currentBalance: asArray(tlr.TradeLinePartition).reduce((sum, part) => {
      const value = Number(asText(part?.Tradeline?.currentBalance).replace(/,/g, ""));
      return sum + (Number.isFinite(value) && value > 0 ? value : 0);
    }, 0),
    highCredit: asArray(tlr.TradeLinePartition).reduce((sum, part) => {
      const value = Number(asText(part?.Tradeline?.highBalance).replace(/,/g, ""));
      return sum + (Number.isFinite(value) && value > 0 ? value : 0);
    }, 0),
    overdue: asArray(tlr.TradeLinePartition).reduce((sum, part) => {
      const value = Number(asText(part?.Tradeline?.GrantedTrade?.amountPastDue).replace(/,/g, ""));
      return sum + (Number.isFinite(value) && value > 0 ? value : 0);
    }, 0),
  };

  const enquiries = asArray(tlr.InquiryPartition).map((item) => {
    const inquiry = item?.Inquiry || {};
    return [
      formatDate(inquiry.inquiryDate),
      clean(inquiry.subscriberName),
      clean(inquiry.amount),
      clean(inquiry.inquiryType),
    ];
  });

  const meta = [
    ["Control number", tlr.ReferenceKey],
    ["Report ID", asset.AssetId],
    ["Response key", reportData?.data?.cibilData?.GetCustomerAssetsResponse?.ResponseKey],
    ["Report date", formatDate(asset.CreationDate)],
    ["Report valid till", formatDate(asset.ExpirationDate)],
    ["Report status", asset.Status],
    ["Transaction ID", reportData?.transaction_id],
  ];

  const consumer = [
    ["Name", [nameParts.Forename, nameParts.Surname].map(clean).filter(Boolean).join(" ")],
    ["Date of birth", formatDate(borrower.Birth?.date)],
    ["Gender", borrower.Gender],
    ["Borrower key", borrower.borrowerKey],
    ["Consumer statement", borrower.CreditStatement?.statement, true],
  ];

  return {
    bureau: "CIBIL (TransUnion)",
    meta,
    consumer,
    scoreTable: {
      headers: ["Score name", "Score", "Score model", "Population rank"],
      rows: [
        [
          clean(scoreNode.scoreName) || "CIBIL Score",
          clean(scoreNode.riskScore),
          clean(scoreNode.CreditScoreModel?.symbol),
          clean(scoreNode.populationRank),
        ],
      ],
    },
    scoreFactors: factors,
    scoreTrend: null,
    summaries: [
      {
        title: "Accounts Summary",
        headers: ["Accounts", "Active", "Closed", "Current balance", "High credit", "Overdue amount"],
        rows: [
          [
            String(summary.accounts),
            String(summary.active),
            String(summary.closed),
            money(summary.currentBalance),
            money(summary.highCredit),
            money(summary.overdue),
          ],
        ],
      },
    ],
    identifiers,
    phones,
    emails,
    addresses,
    employment,
    attributes: [],
    variations: [],
    accounts: tradelines,
    otherSummaries: [],
    enquiries: {
      headers: ["Date", "Member", "Amount", "Inquiry code"],
      rows: enquiries,
    },
  };
};

/* Generic raw response → readable [label, value] pairs for unknown bureaus. */
const flattenReport = (node, prefix = "", depth = 0, out = []) => {
  if (out.length >= 160 || depth > 4) return out;
  if (node == null || node === "") return out;
  if (Array.isArray(node)) {
    node.slice(0, 25).forEach((item, index) => flattenReport(item, `${prefix} ${index + 1}`.trim(), depth + 1, out));
    return out;
  }
  if (typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (["credit_report_link", "credit_report", "htmlUrl", "OriginalData"].includes(key)) continue;
      flattenReport(value, prefix ? `${prefix} / ${key}` : key, depth + 1, out);
    }
    return out;
  }
  const text = String(node);
  if (text.length > 500) return out;
  out.push([prefix, text]);
  return out;
};

const extractReport = (reportData) => {
  if (!reportData || typeof reportData !== "object") return null;
  return extractCrif(reportData) || extractCibil(reportData) || null;
};

const buildCreditReportPdf = (order) =>
  new Promise((resolve, reject) => {
    try {
      /* pdfkit ko function ke andar load karte hain — top-level require tests me
         fontkit ke ESM import ko tod deta hai. */
      const PDFDocument = require("pdfkit");
      const doc = new PDFDocument({ size: "A4", margin: 36, bufferPages: true, info: { Title: `Credit Report - ${order.orderId}` } });
      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const left = () => doc.page.margins.left;
      const right = () => doc.page.width - doc.page.margins.right;
      const pageWidth = () => right() - left();
      const bottom = () => doc.page.height - doc.page.margins.bottom - 10;

      const ensureSpace = (height) => {
        if (doc.y + height > bottom()) {
          doc.addPage();
          return true;
        }
        return false;
      };

      const sectionBar = (title) => {
        ensureSpace(34);
        const y = doc.y + 6;
        doc.rect(left(), y, pageWidth(), 20).fill(COLORS.brand);
        doc
          .font("Helvetica-Bold")
          .fontSize(10)
          .fillColor(COLORS.white)
          .text(title, left() + 6, y + 5.5, { width: pageWidth() - 12, lineBreak: false });
        doc.y = y + 27;
      };

      const subHeading = (title) => {
        doc.font("Helvetica-Bold").fontSize(9.5);
        const height = doc.heightOfString(title, { width: pageWidth() });
        ensureSpace(height + 16);
        doc.moveDown(0.2);
        doc.fillColor(COLORS.brandDark).text(title, { width: pageWidth() });
        doc.moveDown(0.25);
      };

      const note = (text) => {
        ensureSpace(14);
        doc.font("Helvetica").fontSize(7.5).fillColor(COLORS.muted).text(text, { width: pageWidth() });
        doc.moveDown(0.2);
      };

      const keyValueGrid = (pairs, columns = 2) => {
        const cleanPairs = pairs
          .map(([label, value, wide]) => [label, asText(value), Boolean(wide)])
          .filter(([, value]) => value);
        if (!cleanPairs.length) return;
        const gap = 14;
        let index = 0;
        while (index < cleanPairs.length) {
          const first = cleanPairs[index];
          const span = first[2] ? 1 : Math.min(columns, cleanPairs.length - index);
          const row = first[2] ? [first] : cleanPairs.slice(index, index + span);
          const colWidth = first[2] ? pageWidth() : (pageWidth() - gap * (columns - 1)) / columns;
          /* Label lamba ho to wrap hota hai, isliye label height bhi measure karo. */
          const labelHeight = Math.max(
            ...row.map(([label]) =>
              doc.font("Helvetica-Bold").fontSize(7.5).heightOfString(label.toUpperCase(), { width: colWidth })
            )
          );
          const valueHeight = Math.max(
            ...row.map(([, value]) =>
              doc.font("Helvetica").fontSize(9.5).heightOfString(value, { width: colWidth })
            )
          );
          const rowHeight = labelHeight + valueHeight + 9;
          ensureSpace(rowHeight);
          const startY = doc.y;
          row.forEach(([label, value], col) => {
            const x = left() + col * (colWidth + gap);
            doc
              .font("Helvetica-Bold")
              .fontSize(7.5)
              .fillColor(COLORS.muted)
              .text(label.toUpperCase(), x, startY, { width: colWidth });
            doc
              .font("Helvetica")
              .fontSize(9.5)
              .fillColor(COLORS.text)
              .text(value, x, startY + labelHeight + 2, { width: colWidth });
          });
          doc.y = startY + rowHeight;
          index += row.length;
        }
      };

      const drawTable = (headers, rows, widths, options = {}) => {
        const fontSize = options.fontSize || 8;
        const total = widths.reduce((sum, value) => sum + value, 0);
        const cols = widths.map((value) => (value / total) * pageWidth());
        const padX = 4;
        const padY = 3.5;

        const measureRow = (cells, bold) => {
          doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(fontSize);
          return (
            Math.max(
              ...cells.map((cell, col) =>
                doc.heightOfString(asText(cell) || " ", { width: cols[col] - padX * 2 })
              )
            ) +
            padY * 2
          );
        };

        const drawRow = (cells, height, options2 = {}) => {
          const y = doc.y;
          if (options2.background) {
            doc.rect(left(), y, pageWidth(), height).fill(options2.background);
          }
          let x = left();
          cells.forEach((cell, col) => {
            doc
              .font(options2.bold ? "Helvetica-Bold" : "Helvetica")
              .fontSize(fontSize)
              .fillColor(options2.color || COLORS.text)
              .text(asText(cell) || "—", x + padX, y + padY, {
                width: cols[col] - padX * 2,
                height: height - padY * 2,
              });
            x += cols[col];
          });
          doc
            .moveTo(left(), y + height)
            .lineTo(right(), y + height)
            .lineWidth(0.4)
            .strokeColor(COLORS.line)
            .stroke();
          doc.y = y + height;
        };

        const headerHeight = measureRow(headers, true) + 1;
        ensureSpace(headerHeight + 16);
        drawRow(headers, headerHeight, { bold: true, background: COLORS.brandSoft, color: COLORS.brandDark });

        rows.forEach((row, rowIndex) => {
          const height = measureRow(row, false);
          if (ensureSpace(height)) {
            drawRow(headers, headerHeight, { bold: true, background: COLORS.brandSoft, color: COLORS.brandDark });
          }
          drawRow(row, height, { background: rowIndex % 2 ? COLORS.zebra : null });
        });
        doc.moveDown(0.5);
      };

      const report = extractReport(order.reportData);
      const bureauName = report?.bureau || (order.bureau === "crif" ? "CRIF High Mark" : order.bureau === "cibil" ? "CIBIL (TransUnion)" : "");
      const generatedAt = new Date().toLocaleString("en-IN");

      /* -------- header -------- */
      doc.font("Helvetica-Bold").fontSize(18).fillColor(COLORS.brand).text("Indexia Finance", left(), left());
      doc.font("Helvetica-Bold").fontSize(12).fillColor(COLORS.text).text("Credit Information Report", left(), doc.y + 2);
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor(COLORS.muted)
        .text(
          `Bureau: ${bureauName}   |   Order ID: ${order.orderId}   |   Generated: ${generatedAt}`,
          left(),
          doc.y + 4
        );
      doc.moveDown(0.3);
      doc.moveTo(left(), doc.y).lineTo(right(), doc.y).lineWidth(1).strokeColor(COLORS.brand).stroke();
      doc.moveDown(0.6);

      if (report) {
        /* report meta */
        sectionBar("Report Information");
        keyValueGrid(report.meta, 3);

        /* consumer details */
        sectionBar("Consumer Information");
        keyValueGrid(report.consumer, 2);

        /* identifiers */
        if (report.identifiers?.length) {
          sectionBar("Identification(s)");
          drawTable(["Identification type", "Identification number"], report.identifiers, [1, 1.4]);
        }

        /* contact */
        if (report.phones?.length) {
          sectionBar("Telephone(s)");
          drawTable(["Telephone type", "Telephone number", "Extension"], report.phones, [1, 1.4, 0.6]);
        }
        if (report.emails?.length) {
          sectionBar("Email Contact(s)");
          drawTable(["Email address"], report.emails.map((email) => [email]), [1]);
        }
        if (report.addresses?.length) {
          sectionBar("Address(es)");
          drawTable(
            ["Address", "Category", "Date reported", "Reported by"],
            report.addresses.map((item) => [item.address, item.category, item.dateReported, item.source]),
            [2.4, 0.7, 0.8, 0.9]
          );
        }

        /* score */
        sectionBar("Credit Score(s)");
        if (order.score != null) {
          doc
            .font("Helvetica-Bold")
            .fontSize(11)
            .fillColor(COLORS.brandDark)
            .text(
              `Score: ${order.score}${order.band?.label ? ` (${order.band.label})` : ""}${order.provider ? `  -  ${order.provider}` : ""}`,
              { width: pageWidth() }
            );
          doc.moveDown(0.3);
        }
        drawTable(report.scoreTable.headers, report.scoreTable.rows, report.scoreTable.headers.map((_, index) => (index === report.scoreTable.headers.length - 1 ? 1.8 : 1)));

        if (report.scoreFactors?.length) {
          subHeading("Scoring Factors");
          report.scoreFactors.forEach((factor, index) => {
            const text = `${index + 1}.${factor.code ? ` Factor ${factor.code}:` : ""} ${factor.text}`;
            doc.font("Helvetica").fontSize(8).fillColor(COLORS.text);
            const height = doc.heightOfString(text, { width: pageWidth() - 8 });
            ensureSpace(height + 6);
            doc.text(text, left() + 4, doc.y, { width: pageWidth() - 8 });
            doc.moveDown(0.35);
          });
          doc.moveDown(0.3);
        }

        if (report.scoreTrend) {
          sectionBar(report.scoreTrend.title);
          drawTable(report.scoreTrend.headers, report.scoreTrend.rows, [1, 0.8, 1.8]);
        }

        /* summaries */
        for (const summary of report.summaries || []) {
          if (!summary.rows.length) continue;
          sectionBar(summary.title);
          drawTable(summary.headers, summary.rows, summary.headers.map((_, index) => (index >= 6 ? 1.15 : 0.8)), { fontSize: 7.5 });
        }

        if (report.attributes?.some(([, value]) => asText(value))) {
          sectionBar(bureauName.startsWith("CIBIL") ? "Derived Attributes" : "Perform Attributes");
          keyValueGrid(report.attributes, 3);
        }

        for (const extra of report.otherSummaries || []) {
          sectionBar(extra.title);
          keyValueGrid(extra.entries, 3);
        }

        if (report.variations?.length) {
          sectionBar("Personal Info Variations");
          drawTable(
            ["Type", "Value", "Reported date"],
            report.variations.map((item) => [item.type, item.value, item.date]),
            [0.8, 2.6, 0.9]
          );
        }

        if (report.employment?.length && report.employment.some((row) => row.some(Boolean))) {
          sectionBar("Employment Details");
          const isCibil = bureauName.startsWith("CIBIL");
          const headers = isCibil
            ? ["Occupation", "Employer name", "Date reported", "Account type"]
            : ["Account type", "Occupation", "Date reported"];
          drawTable(headers, report.employment, headers.map(() => 1));
        }

        /* accounts */
        if (report.accounts?.length) {
          sectionBar(`Accounts (${report.accounts.length})`);
          report.accounts.forEach((account, index) => {
            ensureSpace(46);
            doc
              .font("Helvetica-Bold")
              .fontSize(9.5)
              .fillColor(COLORS.text)
              .text(`${index + 1}. ${account.title}${account.subtitle ? ` - ${account.subtitle}` : ""}`, { width: pageWidth() });
            doc.moveDown(0.3);
            keyValueGrid(account.fields, 3);
            if (account.security?.length) {
              subHeading("Security / Collateral Details");
              keyValueGrid(account.security, 3);
            }
            if (account.paymentHistory?.length) {
              subHeading("Payment History");
              const historyPairs = account.paymentHistory.map((item) => [item.month || "Month", item.value || "—"]);
              keyValueGrid(historyPairs, 4);
            }
            doc.moveDown(0.4);
          });
        }

        /* enquiries */
        if (report.enquiries?.rows?.length) {
          sectionBar(`Enquiries (${report.enquiries.rows.length})`);
          const widths = report.enquiries.headers.length === 5 ? [0.8, 1.6, 0.9, 0.7, 0.9] : [0.8, 1.5, 0.7, 0.7];
          drawTable(report.enquiries.headers, report.enquiries.rows, widths);
        }
      } else if (order.reportData) {
        sectionBar("Bureau Report Details");
        const flat = flattenReport(order.reportData);
        for (const [label, value] of flat) {
          ensureSpace(18);
          doc.font("Helvetica-Bold").fontSize(7.5).fillColor(COLORS.muted).text(label.toUpperCase());
          doc.font("Helvetica").fontSize(8.5).fillColor(COLORS.text).text(asText(value));
          doc.moveDown(0.25);
        }
      } else {
        sectionBar("Report");
        note("No bureau report data is saved for this order.");
      }

      /* -------- payment & consent -------- */
      sectionBar("Payment Details");
      keyValueGrid(
        [
          ["Amount", `Rs. ${Number(order.amount || 0).toLocaleString("en-IN")}`],
          ["PayU status", order.payuStatus || "Not received"],
          ["Payment ID", order.payuPaymentId],
          ["Payment mode", order.payuMode],
          ["Hash verified", order.payuHashVerified ? "Yes" : "No"],
          ["Paid at", formatDateTime(order.paidAt)],
          ["Checked at", formatDateTime(order.checkedAt)],
          ["Order status", order.status],
        ],
        3
      );

      sectionBar("Consent Details");
      keyValueGrid(
        [
          ["Consent given", order.consent ? "Yes" : "No"],
          ["Consent at", formatDateTime(order.consentAt)],
          ["Consent IP", order.consentIp],
          ["Consent text", order.consentText || "I authorise Indexia Finance and its credit bureau partner to fetch my credit report."],
        ],
        2
      );

      /* -------- footer -------- */
      const range = doc.bufferedPageRange();
      for (let index = range.start; index < range.start + range.count; index += 1) {
        doc.switchToPage(index);
        doc
          .font("Helvetica")
          .fontSize(7.5)
          .fillColor(COLORS.muted)
          .text(
            `Indexia Finance - Credit Report - ${order.orderId} - Page ${index + 1} of ${range.count}`,
            left(),
            doc.page.height - 24,
            { width: pageWidth(), align: "center", lineBreak: false }
          );
      }

      doc.end();
    } catch (error) {
      reject(error);
    }
  });

module.exports = { buildCreditReportPdf };
