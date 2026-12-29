const router = require("express").Router();
const controller = require("./creditScore.admin.controller");

router.post("/:orderId/retry-report", controller.retryReport);

module.exports = router;
