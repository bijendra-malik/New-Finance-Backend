const router = require("express").Router();

const controller = require("./creditScore.controller");
const {
  creditScoreOrderLimiter,
  creditScoreStatusLimiter,
} = require("../../middleware/rateLimit.middleware");

/*
==========================================
Public credit score API — mounted at /api/credit-score

  GET  /products          CIBIL / CRIF + price (₹99 / ₹49, env se)
  POST /order             form → order + PayU form params
  POST /payu/callback     PayU SURL/FURL — hash verify, phir report call
  GET  /status/:orderId   frontend polling (ready par full report JSON)

Koi auth nahi (website public hai), isliye IP rate limit lagti hai.
==========================================
*/

router.get("/products", controller.products);

router.post("/order", creditScoreOrderLimiter, controller.createOrder);

/* PayU server-to-server callback — form-urlencoded body */
router.post("/payu/callback", controller.payuCallback);

router.get("/status/:orderId", creditScoreStatusLimiter, controller.status);

/* Apni PDF report (sirf ready, successful paid order). */
router.get("/report/:orderId/pdf", creditScoreStatusLimiter, controller.reportPdf);

module.exports = router;
