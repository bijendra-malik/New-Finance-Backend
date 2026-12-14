jest.mock("../src/modules/eligibility/eligibility.model", () => ({
  EligibilityCheck: {
    find: jest.fn(),
    countDocuments: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
  },
}));
jest.mock("../src/modules/admin/admin.model", () => ({
  find: jest.fn(),
  findOne: jest.fn(),
}));

const mongoose = require("mongoose");
const { EligibilityCheck } = require("../src/modules/eligibility/eligibility.model");
const Admin = require("../src/modules/admin/admin.model");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");
const { requireModuleAccess } = require("../src/modules/admin/adminLoanAccess");

const assignedAdminId = "64a000000000000000000001";
const actorId = "64a000000000000000000002";
const checkId = "64a000000000000000000003";

const listQuery = (result = []) => {
  const query = {
    sort: jest.fn(),
    skip: jest.fn(),
    limit: jest.fn(),
    populate: jest.fn(),
    lean: jest.fn().mockResolvedValue(result),
  };
  query.sort.mockReturnValue(query);
  query.skip.mockReturnValue(query);
  query.limit.mockReturnValue(query);
  query.populate.mockReturnValue(query);
  return query;
};

const populatedCheckQuery = (result) => {
  const query = {
    populate: jest.fn(),
    lean: jest.fn().mockResolvedValue(result),
  };
  query.populate.mockReturnValue(query);
  return query;
};

describe("eligibility check assignments", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("eligibility checks module access", () => {
    const guard = requireModuleAccess("eligibility");

    it("allows a SubAdmin assigned the eligibility module", () => {
      const next = jest.fn();
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

      guard({ admin: { role: "SubAdmin", moduleAccess: ["eligibility"] } }, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("denies an admin without eligibility module access", () => {
      const next = jest.fn();
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

      guard({ admin: { role: "SubAdmin", moduleAccess: ["customers"] } }, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "You do not have permission to access this module",
      });
    });
  });

  it("scopes regular-admin lists to records assigned to that admin", async () => {
    const query = listQuery([]);
    EligibilityCheck.find.mockReturnValue(query);
    EligibilityCheck.countDocuments.mockResolvedValue(0);

    await eligibilityService.listEligibilityChecks({}, {
      id: assignedAdminId,
      role: "SubAdmin",
    });

    expect(EligibilityCheck.find).toHaveBeenCalledWith({
      assignedAdmin: new mongoose.Types.ObjectId(assignedAdminId),
    });
    expect(EligibilityCheck.countDocuments).toHaveBeenCalledWith({
      assignedAdmin: new mongoose.Types.ObjectId(assignedAdminId),
    });
  });

  it("lets a super admin list all checks without an assignment filter", async () => {
    EligibilityCheck.find.mockReturnValue(listQuery([]));
    EligibilityCheck.countDocuments.mockResolvedValue(0);

    await eligibilityService.listEligibilityChecks({}, {
      id: actorId,
      role: "SuperAdmin",
    });

    expect(EligibilityCheck.find).toHaveBeenCalledWith({});
  });

  it("assigns a check only to an active Admin or SubAdmin and records the actor", async () => {
    const check = {
      _id: checkId,
      save: jest.fn().mockResolvedValue(undefined),
    };
    EligibilityCheck.findById
      .mockResolvedValueOnce(check)
      .mockReturnValueOnce(populatedCheckQuery({
        _id: checkId,
        assignedAdmin: {
          _id: assignedAdminId,
          name: "Review Admin",
          email: "review@example.com",
          role: "SubAdmin",
        },
        assignedBy: { _id: actorId, name: "Main Admin" },
        assignedAt: new Date("2026-12-12T10:00:00.000Z"),
      }));
    const select = jest.fn().mockResolvedValue({ _id: assignedAdminId });
    Admin.findOne.mockReturnValue({ select });

    const result = await eligibilityService.assignEligibilityCheck(
      checkId,
      assignedAdminId,
      actorId,
    );

    expect(Admin.findOne).toHaveBeenCalledWith({
      _id: assignedAdminId,
      role: { $in: ["Admin", "SubAdmin"] },
      isActive: true,
    });
    expect(check.assignedAdmin).toBe(assignedAdminId);
    expect(check.assignedBy).toBe(actorId);
    expect(check.assignedAt).toBeInstanceOf(Date);
    expect(check.save).toHaveBeenCalledTimes(1);
    expect(result.assignedTo).toMatchObject({
      id: assignedAdminId,
      name: "Review Admin",
      role: "SubAdmin",
    });
  });

  it("rejects assignment to inactive, super-admin, or missing accounts", async () => {
    const check = { _id: checkId };
    EligibilityCheck.findById.mockResolvedValue(check);
    Admin.findOne.mockReturnValue({
      select: jest.fn().mockResolvedValue(null),
    });

    await expect(
      eligibilityService.assignEligibilityCheck(checkId, assignedAdminId, actorId),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Choose an active Admin or SubAdmin",
    });
  });

  it("supports unassigning a check", async () => {
    const check = {
      _id: checkId,
      assignedAdmin: assignedAdminId,
      assignedBy: actorId,
      assignedAt: new Date(),
      save: jest.fn().mockResolvedValue(undefined),
    };
    EligibilityCheck.findById
      .mockResolvedValueOnce(check)
      .mockReturnValueOnce(populatedCheckQuery({ _id: checkId }));

    const result = await eligibilityService.assignEligibilityCheck(checkId, null, actorId);

    expect(check.assignedAdmin).toBeNull();
    expect(check.assignedBy).toBeNull();
    expect(check.assignedAt).toBeNull();
    expect(result.assignedTo).toBeNull();
  });
});
