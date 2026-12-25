const service = require("./emailOtp.service");

/*
==========================================
Public email OTP controllers — website ke liye
  POST /api/otp/email/send
  POST /api/otp/email/verify
==========================================
*/

exports.sendOtp = async (req, res, next) => {
  try {
    const result = await service.requestOtp(req.body);
    res.json({ success: true, message: "OTP sent to your email", ...result });
  } catch (error) {
    next(error);
  }
};

exports.verifyOtp = async (req, res, next) => {
  try {
    const result = await service.verifyOtp(req.body);
    res.json({ success: true, message: "Email verified", verified: true, ...result });
  } catch (error) {
    next(error);
  }
};
