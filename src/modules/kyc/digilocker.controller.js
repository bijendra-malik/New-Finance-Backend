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
    const authorization = String(req.get("authorization") || "");
    const sessionProof = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!sessionProof) {
      const error = new Error("DigiLocker session proof is required");
      error.statusCode = 401;
      error.code = "DIGILOCKER_SESSION_PROOF_REQUIRED";
      throw error;
    }

    const result = await service.checkDigilockerStatus({
      clientId: req.query.client_id,
      remark: req.query.remark,
      sessionProof,
    });

    res.set("Cache-Control", "no-store");
    res.json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

exports.aadhaarXml = async (req, res, next) => {
  try {
    const authorization = String(req.get("authorization") || "");
    const sessionProof = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!sessionProof) {
      const error = new Error("DigiLocker XML access proof is required");
      error.statusCode = 401;
      error.code = "DIGILOCKER_XML_PROOF_REQUIRED";
      throw error;
    }

    const result = await service.fetchAadhaarXml({
      clientId: req.query.client_id,
      sessionProof,
      remark: req.query.remark,
    });

    res.set("Cache-Control", "no-store");
    res.set("Pragma", "no-cache");
    res.json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

exports.addressMatch = async (req, res, next) => {
  try {
    const authorization = String(req.get("authorization") || "");
    const xmlAccessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!xmlAccessToken) {
      const error = new Error("DigiLocker XML access proof is required");
      error.statusCode = 401;
      error.code = "DIGILOCKER_XML_PROOF_REQUIRED";
      throw error;
    }

    const result = await service.matchAadhaarAddress({
      clientId: req.body.client_id,
      aadhaarNumber: req.body.aadhaarNumber,
      xmlAccessToken,
      remark: req.body.remark,
      address: req.body.address,
    });

    res.set("Cache-Control", "no-store");
    res.set("Pragma", "no-cache");
    res.json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};
