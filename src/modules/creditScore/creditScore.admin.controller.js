const service = require("./creditScore.service");

exports.listOrders = async (req, res, next) => {
  try {
    res.json(await service.listAdminOrders(req.query));
  } catch (error) {
    next(error);
  }
};

exports.getOrder = async (req, res, next) => {
  try {
    res.json(await service.getAdminOrderDetails(req.params.orderId));
  } catch (error) {
    next(error);
  }
};

exports.deleteOrder = async (req, res, next) => {
  try {
    res.json({ success: true, ...(await service.deleteAdminOrder(req.params.orderId)) });
  } catch (error) {
    next(error);
  }
};

exports.retryReport = async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) {
      return res.status(400).json({
        success: false,
        message: "Set confirm to true to retry the paid report request.",
      });
    }

    const result = await service.retryPaidOrderReport(req.params.orderId, req.admin.id);
    res.status(202).json({
      success: true,
      ...result,
      message: "Report retry started. Poll the order status for the result.",
    });
  } catch (error) {
    next(error);
  }
};
