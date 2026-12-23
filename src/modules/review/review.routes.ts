import { Router } from "express";
import {
    verifyAdmin,
    verifySeller,
    verifyToken,
} from "../../middlewares/auth.middleware.js";
import {
    createReview,
    deleteOwnReview,
    getAdminReviews,
    getLatestReviews,
    getMyReviews,
    getProductReviews,
    getSellerProductReviews,
    moderateReview,
    updateOwnReview,
} from "./review.controller.js";

const router: Router = Router();

// Public routes
router.get("/latest", getLatestReviews);
router.get("/product/:productId", getProductReviews);

// Seller read-only review view (static before dynamic :id)
router.get(
    "/seller/my-product-reviews",
    verifyToken,
    verifySeller,
    getSellerProductReviews
);

// Admin moderation routes (static before dynamic :id)
router.get("/admin/all", verifyToken, verifyAdmin, getAdminReviews);
router.patch("/admin/:id/moderate", verifyToken, verifyAdmin, moderateReview);

// Authenticated buyer/purchaser review CRUD
router.get("/my-reviews", verifyToken, getMyReviews);
router.post("/", verifyToken, createReview);
router.patch("/:id", verifyToken, updateOwnReview);
router.delete("/:id", verifyToken, deleteOwnReview);

export default router;
