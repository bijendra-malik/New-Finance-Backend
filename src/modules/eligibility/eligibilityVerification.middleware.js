const jwt = require("jsonwebtoken");

const TOKEN_ISSUER = "indexia-finance";
const TOKEN_AUDIENCE = "eligibility-calculator";

module.exports = (req, res, next) => {
  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({
      success: false,
      code: "ELIGIBILITY_VERIFICATION_REQUIRED",
      message: "Verify your mobile number before checking eligibility",
    });
  }

  try {
    const claims = jwt.verify(match[1], process.env.JWT_SECRET, {
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });
    if (
      claims.purpose !== "eligibility-verification" ||
      typeof claims.mobile !== "string" ||
      typeof claims.email !== "string"
    ) {
      throw new Error("Invalid eligibility verification token");
    }

    req.eligibilityIdentity = { mobile: claims.mobile, email: claims.email };
    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      code: "INVALID_ELIGIBILITY_VERIFICATION",
      message: "Verification expired or is invalid. Verify your mobile again.",
    });
  }
};
