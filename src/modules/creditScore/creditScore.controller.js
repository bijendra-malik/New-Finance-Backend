const service = require("./creditScore.service");
const { buildCreditReportPdf } = require("./creditReportPdf.service");
const logger = require("../../utils/logger");

/*
==========================================
Credit score controllers (public)

GET  /api/credit-score/products
POST /api/credit-score/order
POST /api/credit-score/payu/callback
GET  /api/credit-score/status/:orderId
==========================================
*/

exports.products = async (req, res, next) => {
  try {
    res.json({ success: true, products: service.listProducts() });
  } catch (error) {
    next(error);
  }
};

exports.createOrder = async (req, res, next) => {
  try {
    const order = await service.createOrder(req.body, { ip: req.ip });
    res.status(201).json({ success: true, ...order });
  } catch (error) {
    next(error);
  }
};

/*
PayU browser ko yahan POST karke bhejta hai. User ko website ke result page
par redirect karte hain; FRONTEND_URL na ho to JSON response.
*/
exports.payuCallback = async (req, res) => {
  try {
    const { orderId, redirectUrl } = await service.handlePayuCallback(req.body ?? {});

    if (redirectUrl) return res.redirect(303, redirectUrl);

    res.json({ success: true, orderId, message: "Payment processed" });
  } catch (error) {
    const orderId = typeof req.body?.txnid === "string" ? req.body.txnid : "";
    const fallbackUrl = service.resultUrl(orderId);

    if (error.statusCode && error.statusCode < 500) {
      logger.warn(`PayU callback rejected: ${error.message}`);
    } else {
      logger.error(`PayU callback failed: ${error.message}`, error);
    }

    if (fallbackUrl) return res.redirect(303, fallbackUrl);

    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Payment callback failed",
    });
  }
};

exports.reportPdf = async (req, res, next) => {
  try {
    const order = await service.getReportOrder(req.params.orderId);
    const pdf = await buildCreditReportPdf(order);
    if (!pdf) {
      const error = new Error("Report PDF is not available for this order.");
      error.statusCode = 404;
      throw error;
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="indexia-credit-report-${order.orderId}.pdf"`
    );
    res.send(pdf);
  } catch (error) {
    next(error);
  }
};

exports.status = async (req, res, next) => {
  try {
    res.json(await service.getStatus(req.params.orderId));
  } catch (error) {
    next(error);
  }
};
