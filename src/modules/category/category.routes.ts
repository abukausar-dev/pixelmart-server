import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { ObjectId, type Document, type UpdateFilter } from "mongodb";
import { getCollections } from "../../config/db.js";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.middleware.js";
import { ApiError } from "../../middlewares/error.middleware.js";

const router: Router = Router();

const DEFAULT_CATEGORIES = [
    { name: "Website Templates", slug: "website-templates", icon: "Layout" },
    { name: "UI Kits & Design Systems", slug: "ui-kits", icon: "Figma" },
    { name: "Source Code Packages", slug: "source-code", icon: "Code2" },
    { name: "Graphics & Illustrations", slug: "graphics-illustrations", icon: "Palette" },
    { name: "E-Books & Guides", slug: "ebooks-guides", icon: "BookOpen" },
    { name: "Presentation Templates", slug: "presentations", icon: "Presentation" },
];

// Public: Get all active categories (auto-seeds defaults if collection is empty)
router.get("/", async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const { categories } = getCollections();
        const count = await categories.countDocuments();

        if (count === 0) {
            await categories.insertMany(
                DEFAULT_CATEGORIES.map((cat) => ({
                    ...cat,
                    isActive: true,
                    coupons: [],
                    createdAt: new Date(),
                }))
            );
        }

        const activeCategories = await categories
            .find({ isActive: true })
            .sort({ name: 1 })
            .toArray();

        res.status(200).json({
            success: true,
            data: activeCategories,
        });
    } catch (error) {
        next(error);
    }
});

// Admin: Create a new category
router.post(
    "/",
    verifyToken,
    verifyAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const { name, icon = "Folder" } = req.body;
            if (!name || !name.trim()) {
                throw new ApiError(400, "Category name is required.");
            }

            const slug = name
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/(^-|-$)/g, "");

            const { categories } = getCollections();
            const newCategory = {
                name: name.trim(),
                slug,
                icon,
                isActive: true,
                coupons: [],
                createdAt: new Date(),
            };

            const result = await categories.insertOne(newCategory);
            res.status(201).json({
                success: true,
                message: "Category created successfully.",
                data: { _id: result.insertedId, ...newCategory },
            });
        } catch (error) {
            next(error);
        }
    }
);

// Admin: Toggle category active status
router.patch(
    "/:id/toggle",
    verifyToken,
    verifyAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = String(req.params.id);
            if (!ObjectId.isValid(id)) {
                throw new ApiError(400, "Invalid category ID.");
            }

            const { categories } = getCollections();
            const existing = await categories.findOne({ _id: new ObjectId(id) });
            if (!existing) {
                throw new ApiError(404, "Category not found.");
            }

            await categories.updateOne(
                { _id: new ObjectId(id) },
                { $set: { isActive: !existing.isActive } }
            );

            res.status(200).json({
                success: true,
                message: `Category ${!existing.isActive ? "activated" : "deactivated"}.`,
            });
        } catch (error) {
            next(error);
        }
    }
);

// Admin: Add coupon to a category (Opt 3 — embedded inside categories.coupons[])
router.post(
    "/:id/coupons",
    verifyToken,
    verifyAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = String(req.params.id);
            if (!ObjectId.isValid(id)) {
                throw new ApiError(400, "Invalid category ID.");
            }

            const code = String(req.body?.code || "")
                .trim()
                .toUpperCase();
            const discountType =
                req.body?.discountType === "fixed" ? "fixed" : "percent";
            const discountValue = Number(req.body?.discountValue);
            const minSpend = Math.max(0, Number(req.body?.minSpend || 0));
            const maxUses = Math.max(1, Number(req.body?.maxUses || 100));
            const expiresAt = req.body?.expiresAt
                ? new Date(String(req.body.expiresAt))
                : new Date(Date.now() + 90 * 86400000);

            if (!code || code.length < 3 || code.length > 24) {
                throw new ApiError(
                    400,
                    "Coupon code must be between 3 and 24 characters."
                );
            }

            if (Number.isNaN(discountValue) || discountValue <= 0) {
                throw new ApiError(400, "Discount value must be greater than 0.");
            }

            if (discountType === "percent" && discountValue > 90) {
                throw new ApiError(400, "Percentage discount cannot exceed 90%.");
            }

            const { categories } = getCollections();
            const duplicate = await categories.findOne({ "coupons.code": code });
            if (duplicate) {
                throw new ApiError(409, `Coupon code "${code}" already exists.`);
            }

            const newCoupon = {
                code,
                discountType,
                discountValue,
                minSpend,
                maxUses,
                usedCount: 0,
                expiresAt,
                isActive: true,
            };

            const pushFilter: UpdateFilter<{ coupons: (typeof newCoupon)[] }> = {
                $push: { coupons: newCoupon },
            };

            const result = await categories.updateOne(
                { _id: new ObjectId(id) },
                pushFilter as UpdateFilter<Document>
            );

            if (result.matchedCount === 0) {
                throw new ApiError(404, "Category not found.");
            }

            res.status(201).json({
                success: true,
                message: `Coupon "${code}" added to category.`,
                data: newCoupon,
            });
        } catch (error) {
            next(error);
        }
    }
);

// Admin: Remove coupon from a category
router.delete(
    "/:id/coupons/:code",
    verifyToken,
    verifyAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const id = String(req.params.id);
            const code = String(req.params.code || "")
                .trim()
                .toUpperCase();

            if (!ObjectId.isValid(id)) {
                throw new ApiError(400, "Invalid category ID.");
            }

            const { categories } = getCollections();
            const pullFilter: UpdateFilter<{ coupons: { code: string }[] }> = {
                $pull: { coupons: { code } },
            };

            const result = await categories.updateOne(
                { _id: new ObjectId(id) },
                pullFilter as UpdateFilter<Document>
            );

            if (result.matchedCount === 0) {
                throw new ApiError(404, "Category not found.");
            }

            res.status(200).json({
                success: true,
                message: `Coupon "${code}" removed.`,
            });
        } catch (error) {
            next(error);
        }
    }
);

export default router;