import { Router } from "express";
import {
    verifyAdmin,
    verifySeller,
    verifyToken,
} from "../../middlewares/auth.middleware.js";
import {
    createOrder,
    getAdminOrders,
    getCheckoutSummary,
    getMyPurchases,
    getOrderById,
    getSellerSales,
} from "./order.controller.js";

const router: Router = Router();

// Checkout calculation & order creation (Authenticated)
router.post("/checkout-summary", verifyToken, getCheckoutSummary);
router.post("/", verifyToken, createOrder);

// Buyer purchases
router.get("/my-purchases", verifyToken, getMyPurchases);

// Seller sales & 90/10 earnings ledger
router.get("/seller/my-sales", verifyToken, verifySeller, getSellerSales);

// Admin paginated order management (read-only payment status)
router.get("/admin/all", verifyToken, verifyAdmin, getAdminOrders);

// Single order details (dynamic :id last)
router.get("/:id", verifyToken, getOrderById);

export default router;
