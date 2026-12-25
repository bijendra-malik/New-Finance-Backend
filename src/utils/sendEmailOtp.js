/*
TEMP: Render free par SMTP ports (25, 465, 587) blocked hain, isliye abhi email
OTP mail nahi jati. Number OTP (`sendOTP.js`) ki tarah ye dummy delivery hai:
non-production me OTP console me log hota hai aur hamesha true return karta hai.

Mail wapas chalu karte waqt yahan real `sendEmail(...)` call karo.
*/
const sendEmailOtp = async (email, otp) => {
  try {
    if (process.env.NODE_ENV !== "production") {
      console.log("====================================");
      console.log("📧 Email delivery is off; development OTP...");
      console.log("Email  :", email);
      console.log("OTP    :", otp);
      console.log("====================================");
    }

    return true;
  } catch (error) {
    console.log("Email OTP Send Error :", error.message);
    return false;
  }
};

module.exports = sendEmailOtp;
