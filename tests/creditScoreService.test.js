jest.mock("../src/modules/creditScore/creditScore.model", () => ({
  CreditScoreOrder: {
    create: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
  },
}));

jest.mock("../src/modules/creditScore/payu.service", () => ({
  initiateParams: jest.fn(),
}));

const { CreditScoreOrder } = require("../src/modules/creditScore/creditScore.model");
const payu = require("../src/modules/creditScore/payu.service");
const creditScoreService = require("../src/modules/creditScore/creditScore.service");
const creditScoreController = require("../src/modules/creditScore/creditScore.controller");

const validOrderInput = {
  firstName: "Amit",
  lastName: "Grover",
  mobile: "9876543210",
  bureau: "cibil",
  consent: true,
};

describe("credit score order email", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    CreditScoreOrder.findOne.mockReset();
    CreditScoreOrder.findOneAndUpdate.mockReset();
    payu.initiateParams.mockReturnValue({
      action: "https://test.payu.in/_payment",
      params: { email: "amit@example.com" },
    });
    CreditScoreOrder.create.mockResolvedValue({});
  });

  it("requires the customer's email instead of using a company fallback", async () => {
    const previousFallback = process.env.CREDIT_SCORE_EMAIL;
    process.env.CREDIT_SCORE_EMAIL = "fallback@example.com";

    try {
      await expect(creditScoreService.createOrder(validOrderInput)).rejects.toMatchObject({
        statusCode: 400,
        message: "Enter a valid email address",
      });
      expect(payu.initiateParams).not.toHaveBeenCalled();
      expect(CreditScoreOrder.create).not.toHaveBeenCalled();
    } finally {
      if (previousFallback === undefined) delete process.env.CREDIT_SCORE_EMAIL;
      else process.env.CREDIT_SCORE_EMAIL = previousFallback;
    }
  });

  it("normalizes and uses the customer's email for PayU and the saved order", async () => {
    await creditScoreService.createOrder({
      ...validOrderInput,
      email: " Amit.Grover@Example.com ",
    });

    expect(payu.initiateParams).toHaveBeenCalledWith(
      expect.objectContaining({ email: "amit.grover@example.com" })
    );
    expect(CreditScoreOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: "amit.grover@example.com" })
    );
  });
});

describe("credit score product prices", () => {
  it("uses ₹49 as the CRIF price when no valid environment price is configured", () => {
    const previousPrice = process.env.CREDIT_SCORE_PRICE_CRIF;
    process.env.CREDIT_SCORE_PRICE_CRIF = "0";

    try {
      expect(creditScoreService.listProducts()).toContainEqual(
        expect.objectContaining({ bureau: "crif", price: 49 })
      );
    } finally {
      if (previousPrice === undefined) delete process.env.CREDIT_SCORE_PRICE_CRIF;
      else process.env.CREDIT_SCORE_PRICE_CRIF = previousPrice;
    }
  });
});

describe("credit score callback redirect", () => {
  it("builds the frontend verification page URL with the order ID", () => {
    const previousFrontendUrl = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = "https://frontend.example/";

    try {
      expect(creditScoreService.resultUrl("CS1234567890ABCDEF")).toBe(
        "https://frontend.example/know-your-score/verify?orderId=CS1234567890ABCDEF"
      );
    } finally {
      if (previousFrontendUrl === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previousFrontendUrl;
    }
  });
});

describe("PayU callback controller redirect", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("redirects successful payment callbacks to the frontend verification page", async () => {
    jest.spyOn(creditScoreService, "handlePayuCallback").mockResolvedValue({
      orderId: "CS1234567890ABCDEF",
      redirectUrl: "https://frontend.example/know-your-score/verify?orderId=CS1234567890ABCDEF",
    });
    const response = {
      redirect: jest.fn(),
      json: jest.fn(),
      status: jest.fn().mockReturnThis(),
    };

    await creditScoreController.payuCallback(
      { body: { txnid: "CS1234567890ABCDEF" } },
      response
    );

    expect(response.redirect).toHaveBeenCalledWith(
      303,
      "https://frontend.example/know-your-score/verify?orderId=CS1234567890ABCDEF"
    );
    expect(response.json).not.toHaveBeenCalled();
  });

  it("redirects failed payment callbacks to the same status page", async () => {
    jest.spyOn(creditScoreService, "handlePayuCallback").mockResolvedValue({
      orderId: "CS1234567890ABCDEF",
      redirectUrl: "https://frontend.example/know-your-score/verify?orderId=CS1234567890ABCDEF",
      processed: false,
    });
    const response = {
      redirect: jest.fn(),
      json: jest.fn(),
      status: jest.fn().mockReturnThis(),
    };

    await creditScoreController.payuCallback(
      { body: { txnid: "CS1234567890ABCDEF" } },
      response
    );

    expect(response.redirect).toHaveBeenCalledWith(
      303,
      "https://frontend.example/know-your-score/verify?orderId=CS1234567890ABCDEF"
    );
  });
});

describe("paid credit report retry", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    CreditScoreOrder.findOne.mockReset();
    CreditScoreOrder.findOneAndUpdate.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("allows one retry only for a verified paid order blocked by missing provider config", async () => {
    const paidFailedOrder = {
      _id: "mongo-order-id",
      orderId: "CS1234567890ABCDEF",
      status: "failed",
      payuStatus: "success",
      payuHashVerified: true,
      paidAt: new Date(),
      consent: true,
      failureReason: "REPORT_NOT_CONFIGURED",
      reportRetryAt: null,
    };
    const claimedOrder = { ...paidFailedOrder, status: "processing" };
    CreditScoreOrder.findOne.mockResolvedValue(paidFailedOrder);
    CreditScoreOrder.findOneAndUpdate.mockResolvedValue(claimedOrder);
    const setImmediateSpy = jest.spyOn(global, "setImmediate").mockImplementation(() => 0);

    await expect(
      creditScoreService.retryPaidOrderReport("CS1234567890ABCDEF", "admin-id")
    ).resolves.toEqual({ orderId: "CS1234567890ABCDEF", status: "processing" });

    expect(CreditScoreOrder.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: "mongo-order-id",
        status: "failed",
        payuStatus: "success",
        payuHashVerified: true,
        failureReason: "REPORT_NOT_CONFIGURED",
        reportRetryAt: null,
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: "processing",
          reportRetryRequestedBy: "admin-id",
        }),
      }),
      { new: true }
    );
    expect(setImmediateSpy).toHaveBeenCalledWith(expect.any(Function));
  });

  it("rejects retries for orders that failed for any reason other than missing provider config", async () => {
    CreditScoreOrder.findOne.mockResolvedValue({
      orderId: "CS1234567890ABCDEF",
      status: "failed",
      payuStatus: "success",
      payuHashVerified: true,
      paidAt: new Date(),
      consent: true,
      failureReason: "REPORT_BAD_RESPONSE",
      reportRetryAt: null,
    });

    await expect(
      creditScoreService.retryPaidOrderReport("CS1234567890ABCDEF", "admin-id")
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(CreditScoreOrder.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe("credit score status report data", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    CreditScoreOrder.findOne.mockReset();
  });

  it.each([
    ["cibil", { status: "success", data: { cibilData: { score: 761 } } }],
    ["crif", { status: "success", data: { credit_report: { SCORES: { SCORE: 744 } } } }],
  ])("returns the complete %s provider response on a ready paid order", async (bureau, reportData) => {
    const order = {
      orderId: "CS1234567890ABCDEF",
      bureau,
      status: "ready",
      amount: 99,
      payuStatus: "success",
      payuHashVerified: true,
      consent: true,
      reportData,
    };
    CreditScoreOrder.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue(order),
    });

    await expect(creditScoreService.getStatus(order.orderId)).resolves.toMatchObject({
      status: "ready",
      reportData,
    });
  });

  it.each([
    ["payment not successful", "failed", true, true],
    ["payment hash not verified", "success", false, true],
    ["consent is missing", "success", true, false],
  ])("does not expose provider data when %s", async (_reason, payuStatus, payuHashVerified, consent) => {
    CreditScoreOrder.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({
        orderId: "CS1234567890ABCDEF",
        bureau: "cibil",
        status: "ready",
        payuStatus,
        payuHashVerified,
        consent,
        reportData: { sensitive: true },
      }),
    });

    await expect(creditScoreService.getStatus("CS1234567890ABCDEF")).resolves.toMatchObject({
      status: "ready",
      reportData: null,
    });
  });

  it("does not include report data in a non-ready status", async () => {
    CreditScoreOrder.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({
        orderId: "CS1234567890ABCDEF",
        bureau: "cibil",
        status: "processing",
        payuStatus: "success",
        payuHashVerified: true,
        consent: true,
        reportData: { sensitive: true },
      }),
    });

    const result = await creditScoreService.getStatus("CS1234567890ABCDEF");
    expect(result).not.toHaveProperty("reportData");
  });

  it("tells the frontend a failed report belongs to a successful payment", async () => {
    CreditScoreOrder.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({
        orderId: "CS1234567890ABCDEF",
        bureau: "crif",
        status: "failed",
        amount: 49,
        payuStatus: "success",
        payuHashVerified: true,
        failureReason: "REPORT_REQUEST_REJECTED",
        failureMessage: "We could not fetch your credit report right now.",
      }),
    });

    await expect(creditScoreService.getStatus("CS1234567890ABCDEF")).resolves.toMatchObject({
      status: "failed",
      paymentStatus: "success",
      failureCode: "REPORT_REQUEST_REJECTED",
      message:
        "Your payment was successful, but we could not prepare the credit report. Please do not pay again. Contact support with your order ID.",
    });
  });
});
