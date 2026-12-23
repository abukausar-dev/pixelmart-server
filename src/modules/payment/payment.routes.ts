import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.middleware.js";
import {
    createStripeCheckoutSession,
    getAdminPayments,
    markPaymentCancelled,
    verifyStripeSession,
} from "./payment.controller.js";

const router: Router = Router();

// Buyer checkout & verification routes
router.post("/create-checkout-session", verifyToken, createStripeCheckoutSession);
router.post("/verify-session", verifyToken, verifyStripeSession);
router.post("/mark-cancelled", verifyToken, markPaymentCancelled);

// Admin sanitized payment audit log
router.get("/admin/all", verifyToken, verifyAdmin, getAdminPayments);

export default router;
