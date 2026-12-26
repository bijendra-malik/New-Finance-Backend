const service = require("./panVerification.service");

exports.verify = async (req, res, next) => {
  try {
    const result = await service.verifyPan({
      name: req.body.name,
      panNumber: req.body.panNumber,
      dob: req.body.dob,
    });
    res.json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};
