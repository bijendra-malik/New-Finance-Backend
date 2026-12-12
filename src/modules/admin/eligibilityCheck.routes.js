const router = require("express").Router();

const controller = require("../eligibility/eligibility.controller");
const requireSuperAdmin = require("../../middleware/requireSuperAdmin.middleware");
const { body } = require("express-validator");
const handleValidationErrors = require("../../middleware/validation.middleware");
const mongoose = require("mongoose");

/*
==========================================
Admin eligibility-checks routes — mounted at
/api/admin/eligibility-checks (admin auth parent router me lagta hai)

  GET    /        checks list (?search=&product=&eligible=yes|no&from=&to=&page=&limit=)
  GET    /stats   dashboard cards + product-wise breakdown
  GET    /assignees active Admin/SubAdmin options (super admin only)
  PATCH  /:id/assignment assign or unassign (super admin only)
  GET    /:id     ek check ka poora record (drawer)
  DELETE /:id     permanent delete

/:id wale routes /stats ke baad hain, warna "stats" ko bhi id samajh liya
jaata. List rows me hi poora hisaab aata hai, phir bhi drawer GET /:id se
fresh record leta hai taaki delete/update ke baad data purana na dikhe.
==========================================
*/

router.get("/stats", controller.stats);
router.get("/assignees", requireSuperAdmin, controller.assignees);
router.get("/", controller.list);
router.get("/:id", controller.getOne);
router.patch(
  "/:id/assignment",
  requireSuperAdmin,
  [
    body("adminId")
      .exists()
      .withMessage("adminId is required; use null to unassign")
      .custom((value) => value === null || mongoose.isValidObjectId(value))
      .withMessage("adminId must be a valid ID or null"),
    handleValidationErrors,
  ],
  controller.assign,
);
router.delete("/:id", requireSuperAdmin, controller.remove);

module.exports = router;
