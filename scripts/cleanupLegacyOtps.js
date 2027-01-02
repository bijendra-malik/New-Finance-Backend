require("dotenv").config();

const mongoose = require("mongoose");
const connectDB = require("../src/config/database");
const OTP = require("../src/modules/auth/otp.model");
const EligibilityOtp = require("../src/modules/eligibility/eligibilityOtp.model");

/*
Purane OTP documents hatao jinme provider session nahi hai (2Factor se pehle
bane the). Aise docs me plain OTP (jaise 123456) pada hota hai aur production
me galat verify ho sakte hain.

Chalane ka tarika:
  npm run cleanup:legacy-otps
*/

const LEGACY_FILTER = {
  $or: [
    { providerSessionId: "" },
    { providerSessionId: { $exists: false } },
    { providerSessionId: null },
  ],
};

const run = async () => {
  await connectDB();

  const otpResult = await OTP.deleteMany(LEGACY_FILTER);
  const eligibilityResult = await EligibilityOtp.deleteMany(LEGACY_FILTER);

  console.log("=================================");
  console.log(`✅ OTP cleanup done`);
  console.log(`   OTP docs removed:            ${otpResult.deletedCount}`);
  console.log(`   EligibilityOtp docs removed: ${eligibilityResult.deletedCount}`);
  console.log("=================================");

  await mongoose.connection.close();
  process.exit(0);
};

run().catch((error) => {
  console.error("❌ Failed to clean legacy OTPs:", error.message);
  process.exit(1);
});
