const User = require("../auth/user.model");
const Franchise = require("../franchise/franchise.model");
const { MODELS } = require("../loans/shared/loanStatus");
const { RESOURCE_ROUTES } = require("../loans/shared/adminStatus.service");
const { USER_ROLE } = require("../../constants/roles");
const {
  hasModuleAccess,
  hasProductAccess,
  isSuperAdmin,
  isSubAdmin,
  visibleLoanFilter,
} = require("./adminLoanAccess");
const { ENTITY_PRODUCTS, collectEntityUpdates } = require("./adminActivity.service");
const { collectPendingDecisions } = require("./adminUpdate.service");
const { buildSupervisorDashboard } = require("./supervisorDashboard.service");
const { franchiseCustomerStats } = require("./franchiseCustomer.service");

/*
==========================================
GET /api/admin/dashboard/stats

One aggregate over every loan collection + the customers collection, so the
admin dashboard needs one request instead of a 15-request fan-out.
==========================================
*/

const ROUND = 2;

const stats = async (req, res, next) => {
  try {
    /*
    Sub admin ka dashboard alag hai: loan product charts nahi, review queue aur
    supervision counts. Isliye loan-dashboard access check se pehle hi branch
    ho jaata hai — warna module-scope supervisor ko 403 milta tha.
    */
    if (isSubAdmin(req.admin)) {
      const supervisor = await buildSupervisorDashboard(req.admin);
      return res.json({ success: true, stats: supervisor });
    }

    const canViewLoanDashboard =
      isSuperAdmin(req.admin) ||
      Object.values(RESOURCE_ROUTES).some((entry) =>
        hasProductAccess(req.admin, entry.productKey)
      );
    if (!canViewLoanDashboard) {
      const canViewCustomers = hasModuleAccess(req.admin, "customers");
      const canViewFranchises = hasModuleAccess(req.admin, "franchises");
      if (!canViewCustomers && !canViewFranchises) {
        return res.status(403).json({
          success: false,
          message: "You do not have permission to access this dashboard",
        });
      }

      const dashboardMode = canViewCustomers && canViewFranchises
        ? "accounts"
        : canViewFranchises
          ? "franchises"
          : "customers";

      const [customerStats, franchiseStats] = await Promise.all([
        canViewCustomers
          ? Promise.all([
              User.countDocuments({ role: { $ne: USER_ROLE.FRANCHISE } }),
              User.countDocuments({ role: { $ne: USER_ROLE.FRANCHISE }, isActive: true }),
              User.countDocuments({ role: { $ne: USER_ROLE.FRANCHISE }, isActive: false }),
              User.countDocuments({ role: { $ne: USER_ROLE.FRANCHISE }, isVerified: true }),
              User.find({ role: { $ne: USER_ROLE.FRANCHISE } })
                .sort({ createdAt: -1 })
                .limit(8)
                /* `panNumber` / `package` / `lastLogin` feed the Recent Accounts
                   table — the frontend no longer downloads the full customer list. */
                .select("customerId name email mobile city state country panNumber package lastLogin isVerified isActive createdAt")
                .lean(),
            ]).then(([totalCustomers, activeCustomers, inactiveCustomers, verifiedCustomers, recentCustomers]) => ({
              totalCustomers,
              activeCustomers,
              inactiveCustomers,
              verifiedCustomers,
              recentCustomers,
            }))
          : Promise.resolve(null),
        canViewFranchises
          ? Promise.all([
              Franchise.countDocuments(),
              Franchise.countDocuments({ franchiseStatus: "Pending" }),
              Franchise.countDocuments({ franchiseStatus: "Approved" }),
              Franchise.countDocuments({ franchiseStatus: "Rejected" }),
              Franchise.countDocuments({
                $or: [
                  { franchiseStatus: "None" },
                  { franchiseStatus: { $exists: false } },
                  { franchiseStatus: "" },
                ],
              }),
              Franchise.countDocuments({ isActive: true }),
              Franchise.find()
                .sort({ createdAt: -1 })
                .limit(8)
                .select("franchiseId name fullName businessName contactPerson email mobile city state country panNumber package lastLogin franchiseStatus isVerified isActive createdAt")
                .lean(),
            ]).then(([
              totalFranchises,
              pendingFranchises,
              approvedFranchises,
              rejectedFranchises,
              registeredFranchises,
              activeFranchises,
              recentFranchises,
            ]) => ({
              totalFranchises,
              pendingFranchises,
              approvedFranchises,
              rejectedFranchises,
              registeredFranchises,
              activeFranchises,
              recentFranchises,
            }))
          : Promise.resolve(null),
      ]);

      return res.json({
        success: true,
        stats: {
          dashboardMode,
          ...(customerStats ?? {}),
          ...(franchiseStats ?? {}),
          generatedAt: new Date().toISOString(),
        },
      });
    }

    const canViewCustomers = hasModuleAccess(req.admin, "customers");
    const loanFilter = visibleLoanFilter(req.admin);
    const accessibleProducts = Object.entries(RESOURCE_ROUTES).filter(([, entry]) =>
      hasProductAccess(req.admin, entry.productKey)
    );
    /*
    Dashboard ka franchise stats ab isi response me aata hai — frontend alag
    `/franchise-customers/stats` call nahi karta. Super admin ko hamesha chahiye;
    assigned admin ko tabhi jab franchises module ho (yahan loan dashboard
    access ka matlab hai kam se kam ek loan product assigned hai).
    */
    const includeFranchiseStats =
      isSuperAdmin(req.admin) || hasModuleAccess(req.admin, "franchises");

    /*
    Entity activity is included only for modules assigned to this admin;
    super admins receive both feeds through hasModuleAccess().
    */
    const ENTITY_WINDOW_DAYS = 30;
    const entitySince = new Date(
      Date.now() - ENTITY_WINDOW_DAYS * 24 * 60 * 60 * 1000
    );
    const visibleEntities = ENTITY_PRODUCTS.filter((product) =>
      hasModuleAccess(req.admin, product.productKey)
    );

    /*
    Ye batches pehle ek ke baad ek chalte the (products -> recent -> updates ->
    entity feed -> pending decisions). Har batch MongoDB tak network round trip
    karta hai, isliye latency unke sum ke barabar thi. Ab sab ek hi Promise.all
    me hain: total time sabse slow batch jitna hai, unke jod ke barabar nahi.
    */
    const [
      totalCustomers,
      totalFranchises,
      products,
      recentRaw,
      updatesRaw,
      entityBatches,
      pendingDecisions,
      franchiseStatsResult,
    ] = await Promise.all([
      // Customer metrics are hidden from admins without customer-module access.
      canViewCustomers
        ? User.countDocuments({ role: { $ne: USER_ROLE.FRANCHISE } })
        : Promise.resolve(null),
      // Franchise totals are only included in the Super Admin dashboard.
      isSuperAdmin(req.admin) ? Franchise.countDocuments() : Promise.resolve(null),
      Promise.all(
        accessibleProducts.map(async ([resource, entry]) => {
          const Model = MODELS[entry.productKey];

          /*
          Total, status counts aur amounts ek hi aggregation me — pehle iske
          liye teen alag queries (countDocuments + 2 aggregates) chalti thin.
          */
          const [summary] = await Model.aggregate([
            { $match: loanFilter },
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                submitted: { $sum: { $cond: [{ $eq: ["$status", "Submitted"] }, 1, 0] } },
                pending: { $sum: { $cond: [{ $eq: ["$status", "Pending"] }, 1, 0] } },
                approved: { $sum: { $cond: [{ $eq: ["$status", "Approved"] }, 1, 0] } },
                rejected: { $sum: { $cond: [{ $eq: ["$status", "Rejected"] }, 1, 0] } },
                requestedAmount: { $sum: { $ifNull: ["$loanAmount", 0] } },
                approvedAmount: {
                  $sum: {
                    $cond: [
                      { $eq: ["$status", "Approved"] },
                      { $ifNull: ["$loanAmount", 0] },
                      0,
                    ],
                  },
                },
              },
            },
          ]);

          return {
            resource,
            label: entry.label,
            total: summary?.total ?? 0,
            Submitted: summary?.submitted ?? 0,
            Pending: summary?.pending ?? 0,
            Approved: summary?.approved ?? 0,
            Rejected: summary?.rejected ?? 0,
            requestedAmount: summary?.requestedAmount ?? 0,
            approvedAmount: summary?.approvedAmount ?? 0,
          };
        })
      ),
      // Recent applications across ALL products, newest first (top 10).
      Promise.all(
        accessibleProducts.map(async ([resource, entry]) => {
          const Model = MODELS[entry.productKey];
          const docs = await Model.find(loanFilter)
            .sort({ createdAt: -1 })
            .limit(10)
            .select("fullName mobile loanType status loanAmount createdAt adminUpdates")
            .lean();
          return docs.map((doc) => ({
            _id: doc._id,
            resource,
            product: entry.label,
            applicantName: doc.fullName || "",
            mobile: doc.mobile || "",
            loanType: doc.loanType || entry.label,
            status: doc.status || "Submitted",
            loanAmount: doc.loanAmount ?? null,
            createdAt: doc.createdAt,
            adminUpdatesCount: Array.isArray(doc.adminUpdates) ? doc.adminUpdates.length : 0,
            /* Trail newest-first hai — last update `[0]` hota hai, `[length-1]` nahi. */
            lastUpdateAt: Array.isArray(doc.adminUpdates) && doc.adminUpdates.length
              ? doc.adminUpdates[0]?.addedAt || null
              : null,
          }));
        })
      ),
      /*
      Admin activity feed — every note, status recommendation and final status
      change across the products this admin can see. The super admin sees the
      whole organisation here instead of opening each application.
      */
      Promise.all(
        accessibleProducts.map(async ([resource, entry]) => {
          const Model = MODELS[entry.productKey];
          const docs = await Model.find({
            ...loanFilter,
            "adminUpdates.0": { $exists: true },
          })
            .sort({ "adminUpdates.addedAt": -1 })
            .limit(10)
            .select("fullName applicationNo loanType status loanAmount adminUpdates")
            .lean();

          return docs.flatMap((doc) =>
            (doc.adminUpdates || []).map((update) => ({
              _id: `${doc._id}-${update._id}`,
              applicationId: doc._id,
              resource,
              product: entry.label,
              applicantName: doc.fullName || "",
              applicationNo: doc.applicationNo || null,
              loanStatus: doc.status || "Submitted",
              loanAmount: doc.loanAmount ?? null,
              text: update.text || "",
              kind: update.kind || "note",
              suggestedStatus: update.suggestedStatus || null,
              addedByName: update.addedByName || "Admin",
              addedByRole: update.addedByRole || "",
              addedAt: update.addedAt,
            }))
          );
        })
      ),
      Promise.all(
        visibleEntities.map((product) => collectEntityUpdates(product, entitySince))
      ),
      /* Super admin ko seedha dikhe: kis record ka final decision pending hai. */
      isSuperAdmin(req.admin) ? collectPendingDecisions() : Promise.resolve(null),
      /* Franchise stats fail ho to bhi dashboard load hona chahiye. */
      includeFranchiseStats
        ? franchiseCustomerStats()
            .then((value) => ({ value }))
            .catch(() => ({ error: true }))
        : Promise.resolve(null),
    ]);

    const recent = recentRaw
      .flat()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 10);

    /*
    Entity rows ko dashboard row shape me map karte hain — frontend ek hi
    `toAdminActivity` se sab rows padhta hai (`product`, `applicantName`).
    */
    const entityRows = entityBatches.flat().map((row) => ({
      _id: row.id,
      applicationId: row.entityId,
      entity: row.entity,
      entityId: row.entityId,
      resource: row.productKey,
      product: row.label,
      applicantName: row.customerName,
      applicationNo: row.applicationNo,
      loanStatus: row.loanStatus,
      loanAmount: null,
      text: row.text,
      tag: row.tag,
      kind: row.kind,
      suggestedStatus: row.suggestedStatus,
      addedByName: row.adminName,
      addedByRole: row.adminRole,
      addedAt: row.addedAt,
    }));

    const recentUpdates = [...updatesRaw.flat(), ...entityRows]
      .sort((a, b) => new Date(b.addedAt) - new Date(a.addedAt))
      .slice(0, 25);

    const totals = products.reduce(
      (acc, product) => {
        acc.totalApplications += product.total;
        acc.submitted += product.Submitted;
        acc.pending += product.Pending;
        acc.approved += product.Approved;
        acc.rejected += product.Rejected;
        acc.requestedAmount += product.requestedAmount;
        acc.approvedAmount += product.approvedAmount;
        return acc;
      },
      { totalApplications: 0, submitted: 0, pending: 0, approved: 0, rejected: 0, requestedAmount: 0, approvedAmount: 0 }
    );

    const decided = totals.approved + totals.rejected;
    const approvalRate = decided === 0 ? 0 : Number(((totals.approved / decided) * 100).toFixed(ROUND));

    res.json({
      success: true,
      stats: {
        ...(totalCustomers !== null ? { totalCustomers } : {}),
        ...(isSuperAdmin(req.admin) ? { totalFranchises } : {}),
        totalApplications: totals.totalApplications,
        submitted: totals.submitted,
        pending: totals.pending,
        approved: totals.approved,
        rejected: totals.rejected,
        requestedAmount: totals.requestedAmount,
        approvedAmount: totals.approvedAmount,
        approvalRate,
        products,
        recent,
        recentUpdates,
        ...(pendingDecisions ? { pendingDecisions } : {}),
        ...(franchiseStatsResult?.value
          ? { franchiseCustomerStats: franchiseStatsResult.value }
          : {}),
        ...(franchiseStatsResult?.error
          ? { franchiseCustomerStatsError: "Could not load franchise customer statistics." }
          : {}),
        generatedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { stats };
