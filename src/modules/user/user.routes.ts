import { Router } from "express";
import {
    verifyAdmin,
    verifyBuyer,
    verifySeller,
    verifyToken,
} from "../../middlewares/auth.middleware.js";
import {
    addToWishlist,
    getAdminSellerApplications,
    getAdminUserById,
    getAdminUsers,
    getFeaturedCreators,
    getMyProfile,
    getMySellerApplication,
    getMyWishlist,
    getPublicSellerProfile,
    removeFromWishlist,
    requestSellerVerification,
    reviewSellerApplication,
    reviewSellerVerification,
    submitSellerApplication,
    updateMyProfile,
    updateUserRole,
    updateUserStatus,
} from "./user.controller.js";

const router: Router = Router();

// Public routes
router.get("/featured-creators", getFeaturedCreators);
router.get("/sellers/:id", getPublicSellerProfile);

// Authenticated user profile routes
router.get("/me", verifyToken, getMyProfile);
router.patch("/me", verifyToken, updateMyProfile);

// Authenticated user wishlist routes (Opt 1 — embedded in users.wishlist[])
router.get("/wishlist", verifyToken, getMyWishlist);
router.post("/wishlist", verifyToken, addToWishlist);
router.delete("/wishlist/:productId", verifyToken, removeFromWishlist);

// Buyer -> Seller application routes
router.get("/seller-application", verifyToken, getMySellerApplication);
router.post("/seller-application", verifyToken, verifyBuyer, submitSellerApplication);

// Seller verification badge request route (Opt 4)
router.post("/seller-verification", verifyToken, verifySeller, requestSellerVerification);

// Admin user & seller management routes (static routes before dynamic :id)
router.get("/admin/all", verifyToken, verifyAdmin, getAdminUsers);
router.get(
    "/admin/seller-applications",
    verifyToken,
    verifyAdmin,
    getAdminSellerApplications
);
router.patch(
    "/admin/seller-applications/:id",
    verifyToken,
    verifyAdmin,
    reviewSellerApplication
);
router.patch(
    "/admin/seller-verification/:id",
    verifyToken,
    verifyAdmin,
    reviewSellerVerification
);
router.patch("/admin/:id/role", verifyToken, verifyAdmin, updateUserRole);
router.patch("/admin/:id/status", verifyToken, verifyAdmin, updateUserStatus);
router.get("/admin/:id", verifyToken, verifyAdmin, getAdminUserById);

export default router;
