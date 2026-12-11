const jwt = require("jsonwebtoken");
const { resolveProduct } = require("./eligibility.input");

const TOKEN_ISSUER = "indexia-finance";
const TOKEN_AUDIENCE = "eligibility-calculator";

module.exports = (routeProductKey) => (req, res, next) => {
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
      typeof claims.email !== "string" ||
      typeof claims.productKey !== "string"
    ) {
      throw new Error("Invalid eligibility verification token");
    }

    const requestedProduct = resolveProduct(
      routeProductKey || req.body.product || req.body.productCode || req.body.loanProduct,
    );
    if (!requestedProduct || requestedProduct.key !== claims.productKey) {
      return res.status(403).json({
        success: false,
        code: "ELIGIBILITY_PRODUCT_MISMATCH",
        message: "Verify your mobile for this loan product before checking eligibility",
      });
    }

    req.eligibilityIdentity = {
      mobile: claims.mobile,
      email: claims.email,
      productKey: claims.productKey,
    };
    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      code: "INVALID_ELIGIBILITY_VERIFICATION",
      message: "Verification expired or is invalid. Verify your mobile again.",
    });
  }
};
