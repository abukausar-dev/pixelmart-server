import { Router } from "express";
import {
    verifyAdmin,
    verifySeller,
    verifyToken,
} from "../../middlewares/auth.middleware.js";
import {
    createProduct,
    deleteSellerProduct,
    getAdminProducts,
    getApprovedProducts,
    getHomeProductSections,
    getProductById,
    getSellerProducts,
    moderateProduct,
    updateSellerProduct,
} from "./product.controller.js";
import { downloadPurchasedProduct } from "../order/order.controller.js";

const router: Router = Router();

// Public routes
router.get("/", getApprovedProducts);
router.get("/home-sections", getHomeProductSections);

// Seller protected routes (placed before /:id)
router.get("/seller/my-products", verifyToken, verifySeller, getSellerProducts);
router.post("/", verifyToken, verifySeller, createProduct);
router.patch("/:id", verifyToken, verifySeller, updateSellerProduct);
router.delete("/:id", verifyToken, verifySeller, deleteSellerProduct);

// Admin protected routes (placed before /:id)
router.get("/admin/all", verifyToken, verifyAdmin, getAdminProducts);
router.patch("/admin/:id/status", verifyToken, verifyAdmin, moderateProduct);

// Protected digital asset download (paid purchasers only — placed before /:id)
router.get("/:id/download", verifyToken, downloadPurchasedProduct);

// Public single product details (dynamic :id must be last)
router.get("/:id", getProductById);

export default router;