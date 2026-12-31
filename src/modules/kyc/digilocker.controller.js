const service = require("./digilocker.service");

exports.initialize = async (req, res, next) => {
  try {
    const result = await service.initializeDigilocker({
      signupFlow: req.body.signup_flow,
      expiryMinutes: req.body.expiry_minutes,
      remark: req.body.remark,
    });

    res.set("Cache-Control", "no-store");
    res.status(201).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

exports.status = async (req, res, next) => {
  try {
    const result = await service.checkDigilockerStatus({
      clientId: req.query.client_id,
      remark: req.query.remark,
    });

    res.set("Cache-Control", "no-store");
    res.json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};
