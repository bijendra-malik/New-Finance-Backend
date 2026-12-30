/*
==========================================
Credit report PDF (apna PDF, bureau ke link par nahi bhejte)

Bureau (Total eKYC) response me hi report PDF ka link aata hai
(CIBIL aur CRIF dono me `data.credit_report_link`). Wo link sirf 1 hour
valid hota hai, isliye report fetch hote hi PDF download karke order me
save kar dete hain. PDF endpoint saved bytes hi bhejta hai.
==========================================
*/

const DOWNLOAD_TIMEOUT_MS = Number(process.env.CREDIT_SCORE_PDF_TIMEOUT_MS) || 20000;

/* Saved bureau response se report PDF ka link nikalo (link: 1 hour valid). */
const reportPdfLink = (reportData) => {
  const data = reportData?.data ?? {};
  const candidates = [
    data.credit_report_link,
    data.pdf_link,
    data.cibilData?.credit_report_link,
    data.cibilData?.pdf_link,
  ];
  for (const value of candidates) {
    const link = typeof value === "string" ? value.trim() : "";
    if (/^https?:\/\//i.test(link)) return link;
  }
  return "";
};

/* Link se PDF bytes download karo. PDF na mile to null. */
const downloadReportPdf = async (reportData) => {
  const link = reportPdfLink(reportData);
  if (!link) return null;

  try {
    const response = await fetch(link, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    return buffer.slice(0, 5).toString("latin1") === "%PDF-" ? buffer : null;
  } catch {
    return null;
  }
};

/* Endpoint ke liye PDF — pehle saved PDF, warna link se download attempt. */
const buildCreditReportPdf = async (order) => {
  if (Buffer.isBuffer(order?.reportPdf) && order.reportPdf.length) return order.reportPdf;
  return downloadReportPdf(order?.reportData);
};

module.exports = { buildCreditReportPdf, downloadReportPdf, reportPdfLink };
