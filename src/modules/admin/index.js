const router = require("express").Router();

const adminAuth = require("../../middleware/adminAuth.middleware");
const requireSuperAdmin = require("../../middleware/requireSuperAdmin.middleware");
const { requireModuleAccess, readOnlyForSubAdmin } = require("./adminLoanAccess");

/*
========================================
Admin API Router
All admin-facing routes are namespaced under /api/admin
and kept isolated from the public/user-facing API.
========================================
*/

router.use("/auth", require("./adminAuth.routes"));

/*
Sub-admin review queue. "/" application router se PEHLE mount hota hai — warna
"/reviews" wahan 404 ho jata, aur sub admin ke paas likhne ka ek hi legitimate
surface yahi hai (isliye readOnlyForSubAdmin ise block nahi karta).
*/
router.use("/reviews", require("./adminReview.routes"));

/*
Admin team (super admin only) — naye admin logins + unka loan access.
"/" wale application router se PEHLE mount hota hai, warna "/admins"
wahan 404 ho jata.
*/
router.use("/admins", require("./adminUser.routes"));

/*
Admin activity feed (super admin only) — har loan product ke adminUpdates
ko ek jagah jodta hai: kis admin ne kis loan par kya update kiya.
"/" wale application router se pehle mount hota hai, warna "/activity"
wahin 404 ho jata.
*/
router.use("/activity", require("./adminActivity.routes"));

/*
Notifications — har signed-in admin ke liye (feed admin updates + reviews se
role-scoped derive hoti hai, read state per admin). "/" wale application router
se PEHLE mount hota hai, warna "/notifications" wahin 404 ho jata.
*/
router.use("/notifications", require("./notification.routes"));

/*
Website contact form ki enquiries (GET list, PATCH status/note, DELETE).
"/" wale application router se pehle mount hota hai, warna "/contacts" wahan
404 ho jata.
*/
router.use("/contacts", require("../contact/contact.admin.routes"));

/*
Careers — job openings aur candidate applications (permission: careers.manage).
"/" wale application router se pehle mount hota hai, warna "/careers" wahan
404 ho jata.
*/
router.use("/careers", require("../careers/career.admin.routes"));

/*
Paid credit-report recovery is restricted to super admins. Mount before the
general application router so it cannot be captured by its parameter routes.
*/
router.use(
  "/credit-score-orders",
  adminAuth,
  requireSuperAdmin,
  require("../creditScore/creditScore.admin.routes")
);

/*
Loan application routes: likhne ke guards route ke andar hain (status ->
`loans.decide`, updates -> normal admin ya `updates.review`), isliye yahan
blanket `readOnlyForSubAdmin` nahi lagta. Pehle wo laga tha, jisse sub admin ka
final decision aur reviewer remark dono 403 ho jaate the — spec ke ulta.
*/
router.use("/", adminAuth, require("./application.routes"));

/*
Location Master owns its own relational collections (continents, countries,
states, cities, pincodes) and lives in src/modules/location. It must be
mounted BEFORE "/masters" so "/masters/location" is not swallowed by the
generic master routes.
*/
router.use(
  "/masters/location",
  adminAuth,
  readOnlyForSubAdmin,
  require("../location/location.routes")
);

router.use("/masters", adminAuth, readOnlyForSubAdmin, require("./master.routes"));

router.use(
  "/customers",
  adminAuth,
  readOnlyForSubAdmin,
  requireModuleAccess("customers"),
  require("./customer.routes")
);

/*
Franchise module assign hone ka matlab hai: poora franchise handle karna.
Isliye sub admin bhi yahan approve/reject kar sakta hai — `readOnlyForSubAdmin`
sirf customers/masters jaise record modules par lagta hai.
*/
router.use("/franchises", adminAuth, requireModuleAccess("franchises"), require("./franchise.routes"));

/*
Franchise investment plans — admin yahan fee / validity / renewal edit karta
hai, aur wahi data /franchise page par public GET /api/franchise/plans se
jaata hai. "/franchises" se alag prefix hai, isliye order ka issue nahi.
*/
router.use("/franchise-plans", adminAuth, requireSuperAdmin, require("./franchisePlan.routes"));

/*
Franchise ke customers ka poora network view (read-only). Franchise module
wale admin (regular ya sub admin) ko bhi dikhta hai, warna wo franchise handle
hi nahi kar sakta.
*/
router.use("/franchise-customers", adminAuth, requireModuleAccess("franchises"), require("./franchiseCustomer.routes"));

/*
Website eligibility checks contain PII. Super admins manage assignments;
regular admins and sub admins can see only checks assigned to themselves.
*/
router.use(
  "/eligibility-checks",
  adminAuth,
  requireModuleAccess("eligibility"),
  require("./eligibilityCheck.routes")
);

module.exports = router;
