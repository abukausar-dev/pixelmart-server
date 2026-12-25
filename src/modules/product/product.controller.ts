import type { Request, Response, NextFunction } from "express";
import { ObjectId, type Sort } from "mongodb";
import { getCollections } from "../../config/db.js";
import { ApiError } from "../../middlewares/error.middleware.js";

// Escapes special regex characters to prevent ReDoS or malformed regex errors
const escapeRegex = (text: string): string =>
    text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * 1. Public Explore Products (Challenge 1 & Challenge 2)
 * Supports combined search (q), filters (category, minPrice, maxPrice, rating, fileType),
 * sorting (price_asc, price_desc, newest, best_selling), and pagination.
 */
export const getApprovedProducts = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const {
            q,
            category,
            minPrice,
            maxPrice,
            rating,
            fileType,
            sort = "newest",
            page = "1",
            limit = "8",
        } = req.query as Record<string, string | undefined>;

        const currentPage = Math.max(1, parseInt(page || "1", 10) || 1);
        const pageSize = Math.min(50, Math.max(1, parseInt(limit || "8", 10) || 8));
        const skip = (currentPage - 1) * pageSize;

        // Base filter: Public users ONLY see approved products
        const andConditions: Record<string, unknown>[] = [{ status: "approved" }];

        // Search by product title, creator, category, asset type, description, or tags
        if (q && q.trim()) {
            const safeRegex = escapeRegex(q.trim());
            andConditions.push({
                $or: [
                    { title: { $regex: safeRegex, $options: "i" } },
                    { sellerName: { $regex: safeRegex, $options: "i" } },
                    { categoryName: { $regex: safeRegex, $options: "i" } },
                    { fileType: { $regex: safeRegex, $options: "i" } },
                    { shortDescription: { $regex: safeRegex, $options: "i" } },
                    { fullDescription: { $regex: safeRegex, $options: "i" } },
                    { tags: { $elemMatch: { $regex: safeRegex, $options: "i" } } },
                ],
            });
        }

        // Filter by category (supports categoryId or categorySlug)
        if (category && category !== "all") {
            andConditions.push({
                $or: [{ categoryId: category }, { categorySlug: category }],
            });
        }

        // Filter by minimum and maximum effective price
        const minP = minPrice !== undefined && minPrice !== "" ? Number(minPrice) : null;
        const maxP = maxPrice !== undefined && maxPrice !== "" ? Number(maxPrice) : null;

        if (minP !== null && !Number.isNaN(minP)) {
            andConditions.push({
                $expr: {
                    $gte: [{ $ifNull: ["$discountPrice", "$price"] }, minP],
                },
            });
        }

        if (maxP !== null && !Number.isNaN(maxP)) {
            andConditions.push({
                $expr: {
                    $lte: [{ $ifNull: ["$discountPrice", "$price"] }, maxP],
                },
            });
        }

        // Filter by minimum rating
        if (rating && rating !== "all") {
            const minRating = Number(rating);
            if (!Number.isNaN(minRating)) {
                andConditions.push({ averageRating: { $gte: minRating } });
            }
        }

        // Filter by fileType
        if (fileType && fileType !== "all") {
            andConditions.push({ fileType: fileType.toUpperCase() });
        }

        const filterQuery = { $and: andConditions };

        // Backend Sorting
        let sortOption: Sort = { createdAt: -1 };
        switch (sort) {
            case "price_asc":
                sortOption = { effectivePrice: 1, price: 1 };
                break;
            case "price_desc":
                sortOption = { effectivePrice: -1, price: -1 };
                break;
            case "best_selling":
                sortOption = { totalSales: -1, averageRating: -1 };
                break;
            case "newest":
            default:
                sortOption = { createdAt: -1 };
                break;
        }

        const { products } = getCollections();

        const [totalCount, items] = await Promise.all([
            products.countDocuments(filterQuery),
            products
                .find(filterQuery, { projection: { privateFileKey: 0 } })
                .sort(sortOption)
                .skip(skip)
                .limit(pageSize)
                .toArray(),
        ]);

        const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

        res.status(200).json({
            success: true,
            data: items,
            meta: {
                totalCount,
                currentPage,
                totalPages,
                pageSize,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 2. Home Page Dynamic Product Sections
 * - Featured: 6 approved products using MongoDB .limit(6)
 * - Trending: Top approved products sorted by totalSales
 * - Recently Added: Latest approved products
 */
export const getHomeProductSections = async (
    _req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { products } = getCollections();
        const publicProjection = { projection: { privateFileKey: 0 } };

        const featured = await products
            .find({ status: "approved" }, publicProjection)
            .sort({ averageRating: -1, createdAt: -1 })
            .limit(6)
            .toArray();

        const featuredIds = featured.map((p) => p._id);

        let trending = await products
            .find(
                { status: "approved", _id: { $nin: featuredIds } },
                publicProjection
            )
            .sort({ totalSales: -1, averageRating: -1 })
            .limit(3)
            .toArray();

        if (trending.length === 0) {
            trending = await products
                .find({ status: "approved" }, publicProjection)
                .sort({ totalSales: -1, averageRating: -1 })
                .limit(3)
                .toArray();
        }

        const usedIds = [...featuredIds, ...trending.map((p) => p._id)];

        let recent = await products
            .find({ status: "approved", _id: { $nin: usedIds } }, publicProjection)
            .sort({ createdAt: -1 })
            .limit(3)
            .toArray();

        if (recent.length === 0) {
            recent = await products
                .find({ status: "approved" }, publicProjection)
                .sort({ createdAt: -1 })
                .limit(3)
                .toArray();
        }

        res.status(200).json({
            success: true,
            data: {
                featured,
                trending,
                recent,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 3. Public Single Product Details
 */
export const getProductById = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid product ID format.");
        }

        const { products, reviews, users } = getCollections();
        const product = await products.findOne(
            { _id: new ObjectId(id), status: "approved" },
            { projection: { privateFileKey: 0 } }
        );

        if (!product) {
            throw new ApiError(404, "Product not found or not yet approved.");
        }

        // Fetch seller verification info & verified customer reviews
        const [seller, productReviews] = await Promise.all([
            ObjectId.isValid(product.sellerId)
                ? users.findOne(
                    { _id: new ObjectId(product.sellerId) },
                    { projection: { name: 1, image: 1, bio: 1, sellerVerification: 1, sellerApplication: 1 } }
                )
                : null,
            reviews
                .find({ productId: id, isHidden: { $ne: true } })
                .sort({ createdAt: -1 })
                .toArray(),
        ]);

        res.status(200).json({
            success: true,
            data: {
                product,
                seller,
                reviews: productReviews,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 4. Seller: Submit a new digital product (Always saved with status: "pending")
 */
export const createProduct = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const seller = req.user!;
        const {
            title,
            categoryId,
            shortDescription,
            fullDescription,
            thumbnail,
            previewImages = [],
            privateFileKey,
            price,
            discountPrice,
            tags = [],
            fileType,
            fileSize,
        } = req.body;

        if (
            !title?.trim() ||
            !categoryId ||
            !shortDescription?.trim() ||
            !fullDescription?.trim() ||
            !thumbnail?.trim() ||
            !privateFileKey?.trim() ||
            price === undefined ||
            !fileType?.trim() ||
            !fileSize?.trim()
        ) {
            throw new ApiError(400, "All required product fields must be provided.");
        }

        const PERMITTED_FILE_TYPES = new Set([
            "ZIP",
            "FIG",
            "PDF",
            "TSX",
            "SVG",
            "PSD",
            "AI",
            "MP4",
            "PNG",
        ]);
        const normalizedFileType = fileType.trim().toUpperCase();
        if (!PERMITTED_FILE_TYPES.has(normalizedFileType)) {
            throw new ApiError(
                400,
                `Unsupported file type "${normalizedFileType}". Permitted formats: ${Array.from(PERMITTED_FILE_TYPES).join(", ")}.`
            );
        }

        const numericPrice = Number(price);
        if (Number.isNaN(numericPrice) || numericPrice <= 0) {
            throw new ApiError(400, "Regular price must be greater than 0.");
        }

        const numericDiscount =
            discountPrice !== undefined && discountPrice !== "" && Number(discountPrice) > 0
                ? Number(discountPrice)
                : null;

        if (numericDiscount !== null && numericDiscount >= numericPrice) {
            throw new ApiError(400, "Discount price must be lower than regular price.");
        }

        const { categories, products } = getCollections();
        const categoryDoc = ObjectId.isValid(categoryId)
            ? await categories.findOne({ _id: new ObjectId(categoryId), isActive: true })
            : null;

        if (!categoryDoc) {
            throw new ApiError(400, "Selected category is invalid or inactive.");
        }

        const newProduct = {
            sellerId: seller._id,
            sellerName: seller.name,
            categoryId: categoryDoc._id.toString(),
            categoryName: categoryDoc.name,
            categorySlug: categoryDoc.slug,
            title: title.trim(),
            shortDescription: shortDescription.trim(),
            fullDescription: fullDescription.trim(),
            thumbnail: thumbnail.trim(),
            previewImages: Array.isArray(previewImages) ? previewImages : [],
            privateFileKey: privateFileKey.trim(),
            fileType: normalizedFileType,
            fileSize: fileSize.trim(),
            price: numericPrice,
            discountPrice: numericDiscount,
            effectivePrice: numericDiscount ?? numericPrice,
            tags: Array.isArray(tags)
                ? tags.map((t: string) => t.trim().toLowerCase()).filter(Boolean)
                : [],
            status: "pending", // Sellers cannot self-approve
            rejectionReason: null,
            totalSales: 0,
            averageRating: 0,
            reviewCount: 0,
            version: "1.0.0",
            updateNotes: [],
            createdAt: new Date(),
            updatedAt: new Date(),
        };

        const result = await products.insertOne(newProduct);

        res.status(201).json({
            success: true,
            message: "Product submitted for Admin approval.",
            data: { _id: result.insertedId, ...newProduct },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 5. Seller: Get only logged-in Seller's own products
 */
export const getSellerProducts = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { products } = getCollections();
        const myProducts = await products
            .find({ sellerId: req.user!._id })
            .sort({ createdAt: -1 })
            .toArray();

        res.status(200).json({
            success: true,
            data: myProducts,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 6. Seller: Update own product (Ownership check + re-approval reset + Optional 5 update note)
 */
export const updateSellerProduct = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid product ID.");
        }

        const { products } = getCollections();
        const existing = await products.findOne({ _id: new ObjectId(id) });

        if (!existing) {
            throw new ApiError(404, "Product not found.");
        }

        // Strict ownership verification
        if (existing.sellerId !== req.user!._id) {
            throw new ApiError(403, "Forbidden: You can only modify your own products.");
        }

        const {
            title,
            shortDescription,
            fullDescription,
            thumbnail,
            previewImages,
            privateFileKey,
            price,
            discountPrice,
            tags,
            fileType,
            fileSize,
            status, // Only allow Seller to toggle "archived"
            version,
            updateNote,
        } = req.body;

        const updateFields: Record<string, unknown> = {
            updatedAt: new Date(),
        };

        if (title !== undefined) updateFields.title = title.trim();
        if (shortDescription !== undefined) updateFields.shortDescription = shortDescription.trim();
        if (fullDescription !== undefined) updateFields.fullDescription = fullDescription.trim();
        if (thumbnail !== undefined) updateFields.thumbnail = thumbnail.trim();
        if (previewImages !== undefined) updateFields.previewImages = previewImages;
        if (privateFileKey !== undefined) updateFields.privateFileKey = privateFileKey.trim();
        if (fileType !== undefined) updateFields.fileType = fileType.trim().toUpperCase();
        if (fileSize !== undefined) updateFields.fileSize = fileSize.trim();
        if (tags !== undefined) updateFields.tags = tags;

        if (price !== undefined) {
            const PERMITTED_FILE_TYPES = new Set([
            "ZIP",
            "FIG",
            "PDF",
            "TSX",
            "SVG",
            "PSD",
            "AI",
            "MP4",
            "PNG",
        ]);
        const normalizedFileType = fileType.trim().toUpperCase();
        if (!PERMITTED_FILE_TYPES.has(normalizedFileType)) {
            throw new ApiError(
                400,
                `Unsupported file type "${normalizedFileType}". Permitted formats: ${Array.from(PERMITTED_FILE_TYPES).join(", ")}.`
            );
        }

        const numericPrice = Number(price);
            const numericDiscount =
                discountPrice !== undefined && discountPrice !== "" && Number(discountPrice) > 0
                    ? Number(discountPrice)
                    : null;
            updateFields.price = numericPrice;
            updateFields.discountPrice = numericDiscount;
            updateFields.effectivePrice = numericDiscount ?? numericPrice;
        }

        // If Seller archives their own product
        if (status === "archived") {
            updateFields.status = "archived";
        } else if (title || privateFileKey || price !== undefined) {
            // Important changes return product to Pending for Admin re-approval
            updateFields.status = "pending";
            updateFields.rejectionReason = null;
        }

        const updateOps: Record<string, unknown> = { $set: updateFields };

        // Optional 5: Record meaningful product update log for Buyers
        if (updateNote && updateNote.trim()) {
            const nextVersion = version?.trim() || existing.version || "1.1.0";
            updateFields.version = nextVersion;
            updateOps.$push = {
                updateNotes: {
                    version: nextVersion,
                    note: updateNote.trim(),
                    releasedAt: new Date(),
                },
            };
        }

        await products.updateOne({ _id: new ObjectId(id) }, updateOps);

        res.status(200).json({
            success: true,
            message: "Product updated successfully.",
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 7. Seller: Delete or Archive own product
 * - Explicit `?mode=archive` archives the product directly.
 * - If the product has existing paid orders, safely archives it instead of hard-deleting
 *   so Buyer purchase history and protected downloads remain intact.
 */
export const deleteSellerProduct = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        const forceArchive =
            String(req.query.mode || "").toLowerCase() === "archive" ||
            req.body?.archive === true;

        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid product ID.");
        }

        const { products, orders } = getCollections();
        const existing = await products.findOne({ _id: new ObjectId(id) });
        if (!existing) {
            throw new ApiError(404, "Product not found.");
        }

        if (existing.sellerId !== req.user!._id) {
            throw new ApiError(403, "Forbidden: You can only delete or archive your own products.");
        }

        const hasPaidOrders = await orders.findOne(
            { "items.productId": id, paymentStatus: "paid" },
            { projection: { _id: 1 } }
        );

        if (forceArchive || hasPaidOrders) {
            await products.updateOne(
                { _id: new ObjectId(id) },
                {
                    $set: {
                        status: "archived",
                        updatedAt: new Date(),
                    },
                }
            );
            res.status(200).json({
                success: true,
                archived: true,
                message: forceArchive
                    ? "Product archived successfully."
                    : "Product has existing paid orders and was safely archived to preserve Buyer download access.",
            });
            return;
        }

        await products.deleteOne({ _id: new ObjectId(id) });
        res.status(200).json({
            success: true,
            archived: false,
            message: "Product deleted successfully.",
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 8. Admin: Paginated All Products List (2nd Paginated Route for Challenge 2)
 */
export const getAdminProducts = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const {
            status,
            q,
            page = "1",
            limit = "10",
        } = req.query as Record<string, string | undefined>;

        const currentPage = Math.max(1, parseInt(page || "1", 10) || 1);
        const pageSize = Math.min(50, Math.max(1, parseInt(limit || "10", 10) || 10));
        const skip = (currentPage - 1) * pageSize;

        const query: Record<string, unknown> = {};
        if (status && status !== "all") {
            query.status = status;
        }
        if (q && q.trim()) {
            const safeRegex = escapeRegex(q.trim());
            query.$or = [
                { title: { $regex: safeRegex, $options: "i" } },
                { sellerName: { $regex: safeRegex, $options: "i" } },
            ];
        }

        const { products } = getCollections();
        const [totalCount, items] = await Promise.all([
            products.countDocuments(query),
            products
                .find(query)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(pageSize)
                .toArray(),
        ]);

        res.status(200).json({
            success: true,
            data: items,
            meta: {
                totalCount,
                currentPage,
                totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
                pageSize,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 9. Admin: Approve, Reject (with mandatory reason), Archive, or Delete product
 */
export const moderateProduct = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        const rawAction = req.body?.action || req.body?.status;
        const action = String(rawAction || "").trim() as
            | "approved"
            | "rejected"
            | "archived"
            | "delete";
        const rejectionReason = req.body?.rejectionReason as string | undefined;

        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid product ID.");
        }

        const { products } = getCollections();
        const existing = await products.findOne({ _id: new ObjectId(id) });
        if (!existing) {
            throw new ApiError(404, "Product not found.");
        }

        if (action === "delete") {
            await products.deleteOne({ _id: new ObjectId(id) });
            res.status(200).json({ success: true, message: "Product permanently deleted." });
            return;
        }

        if (!["approved", "rejected", "archived"].includes(action)) {
            throw new ApiError(400, "Invalid moderation action.");
        }

        if (action === "rejected" && (!rejectionReason || !rejectionReason.trim())) {
            throw new ApiError(400, "A rejection reason is required when rejecting a product.");
        }

        await products.updateOne(
            { _id: new ObjectId(id) },
            {
                $set: {
                    status: action,
                    rejectionReason: action === "rejected" ? rejectionReason!.trim() : null,
                    updatedAt: new Date(),
                },
            }
        );

        res.status(200).json({
            success: true,
            message: `Product marked as ${action}.`,
        });
    } catch (error) {
        next(error);
    }
};