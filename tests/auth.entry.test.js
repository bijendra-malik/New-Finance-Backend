jest.mock("../src/modules/auth/user.model", () => {
  const User = jest.fn(function User(data) {
    Object.assign(this, data);
    this._id = "user-id";
    this.save = jest.fn().mockResolvedValue(this);
  });
  User.findOne = jest.fn();
  return User;
});
jest.mock("../src/modules/franchise/franchise.model", () => {
  const Franchise = jest.fn(function Franchise(data) {
    Object.assign(this, data);
    this._id = "franchise-id";
    this.save = jest.fn().mockResolvedValue(this);
  });
  Franchise.findOne = jest.fn();
  return Franchise;
});
jest.mock("../src/modules/loans/shared/loanModels", () => ({
  MODELS: {
    projectLoan: { exists: jest.fn() },
    fdiLoan: { exists: jest.fn() },
  },
}));
jest.mock("../src/modules/loans/shared/loanApplicationCooldown", () => ({
  hasRecentApplication: jest.fn(),
  createApplicationCooldownError: jest.fn((application, loanType) => {
    const error = new Error(
      `You have already applied for the ${loanType}. Please wait 1 day, 2 hours before applying again.`
    );
    error.statusCode = 409;
    error.retryAfter = { days: 1, hours: 2, minutes: 0, seconds: 0, availableAt: "2026-10-23T00:00:00.000Z" };
    return error;
  }),
}));
jest.mock("../src/modules/auth/otp.model", () => ({
  findOne: jest.fn(),
  create: jest.fn().mockResolvedValue({}),
  deleteMany: jest.fn().mockResolvedValue({ deletedCount: 1 }),
}));
jest.mock("../src/modules/kyc/panVerification.service", () => ({
  assertVerificationProof: jest.fn(({ token }) => {
    if (!token) {
      const error = new Error("PAN verification is required");
      error.statusCode = 400;
      throw error;
    }
  }),
}));
jest.mock("../src/utils/sendOTP", () => ({
  sendOTP: jest.fn(async (_mobile, otp) => ({ providerSessionId: "", localOtp: String(otp) })),
  verifyOTP: jest.fn(async ({ localOtp, submittedOtp }) => String(localOtp) === submittedOtp),
}));
jest.mock("../src/utils/generateToken", () => jest.fn(() => "test-token"));
jest.mock("../src/modules/franchise/franchisePlan.service", () => ({}));
jest.mock("../src/utils/sequence", () => ({ nextCustomerId: jest.fn().mockResolvedValue("CUST000001") }));

const User = require("../src/modules/auth/user.model");
const Franchise = require("../src/modules/franchise/franchise.model");
const OTP = require("../src/modules/auth/otp.model");
const { sendOTP, verifyOTP } = require("../src/utils/sendOTP");
const generateToken = require("../src/utils/generateToken");
const { USER_ROLE } = require("../src/constants/roles");
const authController = require("../src/modules/auth/auth.controller");
const { MODELS } = require("../src/modules/loans/shared/loanModels");
const {
  hasRecentApplication,
  createApplicationCooldownError,
} = require("../src/modules/loans/shared/loanApplicationCooldown");
const { startEntry, verifyEntry, startLogin, verifyLogin } = require("../src/modules/auth/entry.service");

describe("customer auth entry for existing applications", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sendOTP.mockReset().mockImplementation(async (_mobile, otp) => ({
      providerSessionId: "",
      localOtp: String(otp),
    }));
    verifyOTP.mockReset().mockImplementation(async ({ localOtp, submittedOtp }) =>
      String(localOtp) === submittedOtp
    );
    User.findOne.mockResolvedValue(null);
    OTP.deleteMany.mockResolvedValue({ deletedCount: 1 });
    OTP.create.mockResolvedValue({});
  });

  const entryBody = {
    name: "Abhishek Sharma",
    email: "abhishek@example.com",
    mobile: "9876543210",
    dob: "1995-05-15",
    panNumber: "ABCDE1234F",
    panVerificationToken: "valid-pan-proof",
  };

  it("directs a customer with a registered mobile to login instead of creating an entry OTP", async () => {
    User.findOne.mockResolvedValue({ _id: "customer-id", mobile: "9876543210" });

    await expect(
      startEntry({ role: USER_ROLE.CUSTOMER, product: "projectLoan", body: entryBody })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "You are already registered. Please login using your registered mobile number and OTP.",
    });

    expect(User.findOne).toHaveBeenCalledWith({
      role: USER_ROLE.CUSTOMER,
      $or: [{ mobile: "9876543210" }, { email: "abhishek@example.com" }],
    });
    expect(OTP.create).not.toHaveBeenCalled();
    expect(sendOTP).not.toHaveBeenCalled();
  });

  it("directs a customer with a registered email to login by mobile OTP", async () => {
    User.findOne.mockResolvedValue({ _id: "customer-id", mobile: "9999999999" });

    await expect(
      startEntry({ role: USER_ROLE.CUSTOMER, product: "projectLoan", body: entryBody })
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("already registered") });

    expect(sendOTP).not.toHaveBeenCalled();
  });

  it("sends an entry OTP when neither mobile nor email is registered", async () => {
    const result = await startEntry({
      role: USER_ROLE.CUSTOMER,
      product: "projectLoan",
      body: entryBody,
    });

    expect(result.product).toBe("projectLoan");
    expect(hasRecentApplication).not.toHaveBeenCalled();
    expect(sendOTP).toHaveBeenCalledWith("9876543210", expect.any(String));
  });

  it("persists and verifies the provider session for an entry OTP", async () => {
    sendOTP.mockResolvedValue({ providerSessionId: "provider-session", localOtp: "" });
    verifyOTP.mockResolvedValue(true);

    await startEntry({
      role: USER_ROLE.CUSTOMER,
      product: "projectLoan",
      body: entryBody,
    });

    const pendingEntry = OTP.create.mock.calls[0][0];
    expect(pendingEntry).toMatchObject({
      otp: "",
      providerSessionId: "provider-session",
    });
    OTP.findOne.mockResolvedValue({
      ...pendingEntry,
      createdAt: new Date(),
      verifiedAt: null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn().mockResolvedValue(undefined),
    });

    await verifyEntry({
      mobile: entryBody.mobile,
      otp: "654321",
      expectedRole: USER_ROLE.CUSTOMER,
    });

    expect(verifyOTP).toHaveBeenCalledWith({
      providerSessionId: "provider-session",
      localOtp: "",
      submittedOtp: "654321",
    });
  });

  it("preserves customer city and pincode through entry and OTP verification", async () => {
    const req = {
      body: {
        ...entryBody,
        product: "home",
        continent: "Asia",
        country: "India",
        state: "Uttar Pradesh",
        city: "Bulandshahr",
        pincode: "203001",
      },
    };
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const next = jest.fn();

    await authController.entry(req, res, next);

    expect(next).not.toHaveBeenCalled();
    const pendingEntry = OTP.create.mock.calls[0][0];
    expect(pendingEntry.pendingDetails).toMatchObject({
      state: "Uttar Pradesh",
      city: "Bulandshahr",
      pincode: "203001",
    });

    const pendingOtp = {
      ...pendingEntry,
      createdAt: new Date(),
      verifiedAt: null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn().mockResolvedValue(undefined),
    };
    OTP.findOne.mockResolvedValue(pendingOtp);

    const result = await verifyEntry({
      mobile: entryBody.mobile,
      otp: pendingEntry.otp,
      expectedRole: USER_ROLE.CUSTOMER,
    });

    expect(result.user).toMatchObject({
      state: "Uttar Pradesh",
      city: "Bulandshahr",
      pincode: "203001",
    });
  });

  it("stores and returns only a masked Aadhaar number supplied at entry", async () => {
    const req = {
      body: {
        ...entryBody,
        product: "home",
        aadhaarNumber: "123456781627",
      },
    };
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const next = jest.fn();

    await authController.entry(req, res, next);

    expect(next).not.toHaveBeenCalled();

    const pendingEntry = OTP.create.mock.calls[0][0];
    expect(pendingEntry.pendingDetails).toMatchObject({
      aadhaarNumberMasked: "XXXX XXXX 1627",
      aadhaarVerified: false,
    });
    expect(pendingEntry.pendingDetails).not.toHaveProperty("aadhaarNumber");

    OTP.findOne.mockResolvedValue({
      ...pendingEntry,
      createdAt: new Date(),
      verifiedAt: null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn().mockResolvedValue(undefined),
    });

    const result = await verifyEntry({
      mobile: entryBody.mobile,
      otp: pendingEntry.otp,
      expectedRole: USER_ROLE.CUSTOMER,
    });

    expect(result.user.aadhaarNumberMasked).toBe("XXXX XXXX 1627");
    expect(result.user.aadhaarVerified).toBe(false);
  });

  it("rejects malformed Aadhaar numbers before sending an entry OTP", async () => {
    await expect(
      startEntry({
        role: USER_ROLE.CUSTOMER,
        product: "home",
        body: { ...entryBody, aadhaarNumber: "1234" },
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Enter a valid 12-digit Aadhaar number",
    });

    expect(OTP.create).not.toHaveBeenCalled();
    expect(sendOTP).not.toHaveBeenCalled();
  });

  it("does not create or send an OTP when the direct customer entry has no PAN proof", async () => {
    await expect(
      startEntry({
        role: USER_ROLE.CUSTOMER,
        product: "projectLoan",
        body: { ...entryBody, panVerificationToken: "" },
      })
    ).rejects.toMatchObject({ statusCode: 400, message: "PAN verification is required" });

    expect(OTP.create).not.toHaveBeenCalled();
    expect(sendOTP).not.toHaveBeenCalled();
  });

  it("keeps franchise location fields in the pending OTP details", async () => {
    const body = {
      name: "Amit Verma",
      email: "amit@example.com",
      mobile: "9876543210",
      dob: "1995-05-15",
      panNumber: "ABCDE1234F",
      continent: "Asia",
      country: "India",
      pincode: "110001",
      state: "Delhi",
      city: "New Delhi",
      package: "Premium",
    };

    await startEntry({ role: USER_ROLE.FRANCHISE, body });

    expect(OTP.create).toHaveBeenCalledWith(
      expect.objectContaining({
        pendingDetails: expect.objectContaining({
          continent: "Asia",
          country: "India",
          pincode: "110001",
          state: "Delhi",
          city: "New Delhi",
        }),
      })
    );
  });

  it("saves franchise location fields after OTP verification and returns them", async () => {
    OTP.findOne.mockResolvedValue({
      mobile: "9876543210",
      otp: "123456",
      role: USER_ROLE.FRANCHISE,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      pendingDetails: {
        name: "Amit Verma",
        email: "amit@example.com",
        mobile: "9876543210",
        dob: new Date("1995-05-15"),
        panNumber: "ABCDE1234F",
        continent: "Asia",
        country: "India",
        pincode: "110001",
        state: "Delhi",
        city: "New Delhi",
      },
      pendingFranchise: { package: "Premium" },
      save: jest.fn().mockResolvedValue(undefined),
    });
    Franchise.findOne.mockResolvedValue(null);

    const result = await verifyEntry({
      mobile: "9876543210",
      otp: "123456",
      expectedRole: USER_ROLE.FRANCHISE,
    });

    expect(Franchise).toHaveBeenCalledWith(
      expect.objectContaining({
        continent: "Asia",
        country: "India",
        pincode: "110001",
        state: "Delhi",
        city: "New Delhi",
      })
    );
    expect(result.user).toEqual(
      expect.objectContaining({
        continent: "Asia",
        country: "India",
        pincode: "110001",
        state: "Delhi",
        city: "New Delhi",
      })
    );
  });

  it("rejects entry mobile numbers that start with zero", async () => {
    await expect(
      startEntry({
        role: USER_ROLE.CUSTOMER,
        product: "projectLoan",
        body: { ...entryBody, mobile: "0876501234" },
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Enter a valid 10-digit mobile number",
    });
    expect(sendOTP).not.toHaveBeenCalled();
  });

});

describe("verifyEntry", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    User.findOne.mockResolvedValue(null);
    OTP.deleteMany.mockResolvedValue({ deletedCount: 1 });
  });

  it("uses the OTP document mobile when pending details predate that field", async () => {
    OTP.findOne.mockResolvedValue({
      mobile: "9876543210",
      otp: "123456",
      role: USER_ROLE.CUSTOMER,
      product: "personal",
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn().mockResolvedValue(undefined),
      pendingDetails: {
        name: "Rahul Sharma",
        email: "rahul@example.com",
        dob: new Date("1995-05-15"),
        panNumber: "ABCDE1234F",
        continent: "Asia",
        country: "India",
      },
    });

    const result = await verifyEntry({
      mobile: "9876543210",
      otp: "123456",
      expectedRole: USER_ROLE.CUSTOMER,
    });

    expect(User).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Rahul Sharma",
        mobile: "9876543210",
        email: "rahul@example.com",
      })
    );
    expect(result.token).toBe("test-token");
    expect(result.nextStep).toBe("loan-apply");
    expect(result).not.toHaveProperty("credit");
    expect(OTP.deleteMany).toHaveBeenCalledWith({
      mobile: "9876543210",
      purpose: { $in: ["entry", null] },
    });
  });

  it("deletes the entry OTP after a successful verification", async () => {
    const otpData = {
      mobile: "9876543210",
      otp: "123456",
      role: USER_ROLE.CUSTOMER,
      product: "personal",
      createdAt: new Date(),
      verifiedAt: null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn().mockResolvedValue(undefined),
      pendingDetails: {
        name: "Rahul Sharma",
        email: "rahul@example.com",
        dob: new Date("1995-05-15"),
        panNumber: "ABCDE1234F",
      },
    };
    OTP.findOne.mockResolvedValue(otpData);

    const result = await verifyEntry({
      mobile: "9876543210",
      otp: "123456",
      expectedRole: USER_ROLE.CUSTOMER,
    });

    expect(result.customerId).toBe("CUST000001");
    expect(OTP.deleteMany).toHaveBeenCalledWith({
      mobile: "9876543210",
      purpose: { $in: ["entry", null] },
    });

    OTP.findOne.mockResolvedValue(null);
    await expect(
      verifyEntry({
        mobile: "9876543210",
        otp: "123456",
        expectedRole: USER_ROLE.CUSTOMER,
      })
    ).rejects.toThrow("OTP Not Found");
  });

  it("verifies the mobile without replacing an existing account email owned elsewhere", async () => {
    const account = {
      _id: "customer-account",
      name: "Rahul Sharma",
      mobile: "9876543210",
      email: "existing@example.com",
      customerId: "CUST000010",
      role: USER_ROLE.CUSTOMER,
      save: jest.fn().mockResolvedValue(undefined),
    };
    User.findOne
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce({ _id: "different-account", email: "rahul@example.com" });
    const otpData = {
      mobile: "9876543210",
      otp: "123456",
      role: USER_ROLE.CUSTOMER,
      product: "personal",
      createdAt: new Date(),
      verifiedAt: null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn().mockResolvedValue(undefined),
      pendingDetails: {
        name: "Rahul Sharma",
        email: "rahul@example.com",
        dob: new Date("1995-05-15"),
        panNumber: "ABCDE1234F",
      },
    };
    OTP.findOne.mockResolvedValue(otpData);

    const result = await verifyEntry({
      mobile: "9876543210",
      otp: "123456",
      expectedRole: USER_ROLE.CUSTOMER,
      issueToken: false,
    });

    expect(account.email).toBe("existing@example.com");
    expect(account.isVerified).toBe(true);
    expect(account.save).toHaveBeenCalled();
    expect(result.user.email).toBe("existing@example.com");
  });

  const otpDoc = (overrides = {}) => ({
    mobile: "9876543210",
    otp: "123456",
    role: USER_ROLE.CUSTOMER,
    createdAt: new Date(),
    verifiedAt: null,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    save: jest.fn().mockResolvedValue(undefined),
    pendingDetails: {
      name: "Rahul Sharma",
      email: "rahul@example.com",
      dob: new Date("1995-05-15"),
      panNumber: "ABCDE1234F",
    },
    ...overrides,
  });

  it("accepts a matching OTP", async () => {
    const otpData = otpDoc();
    OTP.findOne.mockResolvedValue(otpData);

    const result = await verifyEntry({
      mobile: "9876543210",
      otp: "123456",
      expectedRole: USER_ROLE.CUSTOMER,
    });

    expect(result.customerId).toBe("CUST000001");
    expect(User.mock.instances[0].save).toHaveBeenCalled();
    expect(otpData.save).not.toHaveBeenCalled();
    expect(OTP.deleteMany).toHaveBeenCalledWith({
      mobile: "9876543210",
      purpose: { $in: ["entry", null] },
    });
  });

  it("looks up only entry OTPs, so status/login OTPs are never mistaken for one", async () => {
    const otpData = otpDoc();
    OTP.findOne.mockResolvedValue(otpData);

    await verifyEntry({ mobile: "9876543210", otp: "123456", expectedRole: USER_ROLE.CUSTOMER });

    expect(OTP.findOne).toHaveBeenCalledWith({
      mobile: "9876543210",
      purpose: { $in: ["entry", null] },
    });
  });

  it("rejects an entry OTP after it expires", async () => {
    const otpData = otpDoc({ expiresAt: new Date(Date.now() - 60 * 1000) });
    OTP.findOne.mockResolvedValue(otpData);

    await expect(
      verifyEntry({
        mobile: "9876543210",
        otp: "123456",
        expectedRole: USER_ROLE.CUSTOMER,
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "OTP expired. Please request a new OTP.",
    });
    expect(User).not.toHaveBeenCalled();
    expect(OTP.deleteMany).toHaveBeenCalledWith({
      mobile: "9876543210",
      purpose: { $in: ["entry", null] },
    });
  });

  it("accepts an OTP inside its 10 minute window regardless of the old OTP_EXPIRE_MINUTES setting", async () => {
    const original = process.env.OTP_EXPIRE_MINUTES;
    process.env.OTP_EXPIRE_MINUTES = "1";

    try {
      OTP.findOne.mockResolvedValue(otpDoc({ createdAt: new Date(Date.now() - 60 * 60 * 1000) }));

      const result = await verifyEntry({
        mobile: "9876543210",
        otp: "123456",
        expectedRole: USER_ROLE.CUSTOMER,
      });

      expect(result.customerId).toBe("CUST000001");
    } finally {
      process.env.OTP_EXPIRE_MINUTES = original;
    }
  });

  it("mints the token with the product the customer entered for", async () => {
    const generateToken = require("../src/utils/generateToken");

    OTP.findOne.mockResolvedValue({
      mobile: "9876543210",
      otp: "123456",
      role: USER_ROLE.CUSTOMER,
      product: "home",
      createdAt: new Date(),
      verifiedAt: null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn().mockResolvedValue(undefined),
      pendingDetails: {
        name: "Rahul Sharma",
        email: "rahul@example.com",
        dob: new Date("1995-05-15"),
        panNumber: "ABCDE1234F",
      },
    });

    const result = await verifyEntry({
      mobile: "9876543210",
      otp: "123456",
      expectedRole: USER_ROLE.CUSTOMER,
    });

    expect(result.product).toBe("home");
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), { product: "home" });
  });
});

describe("customer login (phone OTP)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sendOTP.mockReset().mockImplementation(async (_mobile, otp) => ({
      providerSessionId: "",
      localOtp: String(otp),
    }));
    verifyOTP.mockReset().mockImplementation(async ({ localOtp, submittedOtp }) =>
      String(localOtp) === submittedOtp
    );
    hasRecentApplication.mockResolvedValue(null);
    OTP.create.mockResolvedValue({});
    OTP.deleteMany.mockResolvedValue({ deletedCount: 1 });
  });

  it("rejects a mobile that has no customer account", async () => {
    User.findOne.mockResolvedValue(null);

    await expect(startLogin({ mobile: "9876543210" })).rejects.toMatchObject({ statusCode: 404 });
    expect(sendOTP).not.toHaveBeenCalled();
  });

  it("rejects login mobile numbers that start with zero", async () => {
    await expect(startLogin({ mobile: "0876501234" })).rejects.toMatchObject({
      statusCode: 400,
      message: "Enter a valid 10-digit mobile number",
    });
    expect(User.findOne).not.toHaveBeenCalled();
  });

  it("sends a login-purpose OTP without touching entry OTPs", async () => {
    User.findOne.mockResolvedValue({ _id: "u1", mobile: "9876543210", role: USER_ROLE.CUSTOMER });

    const result = await startLogin({ mobile: "9876543210" });

    expect(result.mobileMasked).toBe("98******10");
    expect(OTP.create).toHaveBeenCalledWith(
      expect.objectContaining({ mobile: "9876543210", purpose: "login" })
    );
    expect(OTP.deleteMany).toHaveBeenCalledWith({ mobile: "9876543210", purpose: "login" });
    expect(sendOTP).toHaveBeenCalled();
  });

  it("verifies login OTP for the selected product and returns an unrestricted login token", async () => {
    OTP.findOne.mockResolvedValue({
      mobile: "9876543210",
      otp: "123456",
      verifiedAt: null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn().mockResolvedValue(undefined),
    });
    User.findOne.mockResolvedValue({
      _id: "u1",
      mobile: "9876543210",
      role: USER_ROLE.CUSTOMER,
      customerId: "CUST000001",
      creditScore: 800,
      creditScoreCheckedAt: new Date("2026-10-19T10:19:50.689Z"),
      creditEligible: true,
      creditEligibilityExpiresAt: new Date("2026-10-20T10:19:50.689Z"),
      save: jest.fn().mockResolvedValue(undefined),
    });

    const result = await verifyLogin({ mobile: "9876543210", otp: "123456", product: "goldLoan" });

    expect(result.token).toBe("test-token");
    expect(result.product).toBe("goldLoan");
    expect(result.loanType).toBe("Gold Loan");
    expect(result.nextStep).toBe("loan-apply");
    expect(result).not.toHaveProperty("credit");
    expect(hasRecentApplication).toHaveBeenCalledWith(MODELS.goldLoan, "u1");
    expect(generateToken).toHaveBeenCalledWith(expect.anything(), { login: true });
    expect(OTP.deleteMany).toHaveBeenCalledWith({ mobile: "9876543210", purpose: "login" });
  });

  it("keeps login phone-OTP-only and does not capture Aadhaar", async () => {
    const account = {
      _id: "u1",
      mobile: "9876543210",
      role: USER_ROLE.CUSTOMER,
      customerId: "CUST000001",
      save: jest.fn().mockResolvedValue(undefined),
    };
    OTP.findOne.mockResolvedValue({
      mobile: "9876543210",
      otp: "123456",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn().mockResolvedValue(undefined),
    });
    User.findOne.mockResolvedValue(account);

    const result = await verifyLogin({
      mobile: "9876543210",
      otp: "123456",
      product: "projectLoan",
      aadhaarNumber: "123456781627",
    });

    expect(account.aadhaarNumberMasked).toBeUndefined();
    expect(account.aadhaarVerified).toBeUndefined();
    expect(result.user.aadhaarNumberMasked).toBe("");
    expect(result.user.aadhaarVerified).toBe(false);
    expect(account).not.toHaveProperty("aadhaarNumber");
  });

  it("rejects a wrong OTP", async () => {
    OTP.findOne.mockResolvedValue({
      mobile: "9876543210",
      otp: "123456",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      save: jest.fn(),
    });

    await expect(
      verifyLogin({ mobile: "9876543210", otp: "999999", product: "fdiLoan" })
    ).rejects.toThrow("Invalid OTP");
  });

  it("rejects login verification when the selected product has a recent application", async () => {
    OTP.findOne.mockResolvedValue({
      mobile: "9876543210",
      otp: "123456",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    User.findOne.mockResolvedValue({
      _id: "u1",
      mobile: "9876543210",
      role: USER_ROLE.CUSTOMER,
      save: jest.fn(),
    });
    hasRecentApplication.mockResolvedValue({ _id: "application-id" });

    await expect(
      verifyLogin({ mobile: "9876543210", otp: "123456", product: "fdiLoan" })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "You have already applied for the FDI Loan. Please wait 1 day, 2 hours before applying again.",
      retryAfter: { days: 1, hours: 2, minutes: 0, seconds: 0 },
    });
    expect(createApplicationCooldownError).toHaveBeenCalledWith(
      { _id: "application-id" },
      "FDI Loan"
    );
    expect(OTP.deleteMany).toHaveBeenCalledWith({ mobile: "9876543210", purpose: "login" });
    expect(generateToken).not.toHaveBeenCalled();
  });
});
