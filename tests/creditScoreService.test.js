jest.mock("../src/modules/creditScore/creditScore.model", () => ({
  CreditScoreOrder: {
    create: jest.fn(),
  },
}));

jest.mock("../src/modules/creditScore/payu.service", () => ({
  initiateParams: jest.fn(),
}));

const { CreditScoreOrder } = require("../src/modules/creditScore/creditScore.model");
const payu = require("../src/modules/creditScore/payu.service");
const creditScoreService = require("../src/modules/creditScore/creditScore.service");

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
