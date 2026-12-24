import { Router } from "express";
import {
    verifyAdmin,
    verifySeller,
    verifyToken,
} from "../../middlewares/auth.middleware.js";
import {
    getAdminDashboard,
    getBuyerDashboard,
    getSellerDashboard,
} from "./dashboard.controller.js";

const router: Router = Router();

router.get("/buyer", verifyToken, getBuyerDashboard);
router.get("/seller", verifyToken, verifySeller, getSellerDashboard);
router.get("/admin", verifyToken, verifyAdmin, getAdminDashboard);

export default router;
