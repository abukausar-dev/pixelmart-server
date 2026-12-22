import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { ObjectId } from "mongodb";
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

export default router;