const router = require("express").Router();
const controller = require("./creditScore.admin.controller");

router.get("/", controller.listOrders);
router.get("/:orderId", controller.getOrder);
router.delete("/:orderId", controller.deleteOrder);
router.post("/:orderId/retry-report", controller.retryReport);

module.exports = router;
