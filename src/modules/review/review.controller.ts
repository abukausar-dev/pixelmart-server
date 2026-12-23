import type { Request, Response, NextFunction } from "express";
import { ObjectId } from "mongodb";
import { getCollections } from "../../config/db.js";
import { ApiError } from "../../middlewares/error.middleware.js";

const escapeRegex = (text: string): string =>
    text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Recalculates products.averageRating & products.reviewCount using MongoDB Aggregation.
 * Always excludes admin-moderated (isHidden: true) reviews.
 */
const recalculateProductRating = async (productId: string): Promise<void> => {
    if (!ObjectId.isValid(productId)) return;

    const { reviews, products } = getCollections();

    const [stats] = await reviews
        .aggregate<{ _id: string; avgRating: number; reviewCount: number }>([
            {
                $match: {
                    productId,
                    isHidden: { $ne: true },
                },
            },
            {
                $group: {
                    _id: "$productId",
                    avgRating: { $avg: "$rating" },
                    reviewCount: { $sum: 1 },
                },
            },
        ])
        .toArray();

    const averageRating = stats ? Math.round(stats.avgRating * 10) / 10 : 0;
    const reviewCount = stats ? stats.reviewCount : 0;

    await products.updateOne(
        { _id: new ObjectId(productId) },
        {
            $set: {
                averageRating,
                reviewCount,
                updatedAt: new Date(),
            },
        }
    );
};

/**
 * 1. Public: Latest Verified Customer Reviews (Home Page — 4+ dynamic reviews)
 */
export const getLatestReviews = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const rawLimit = parseInt(String(req.query.limit || "6"), 10);
        const limit = Math.min(20, Math.max(1, Number.isNaN(rawLimit) ? 6 : rawLimit));

        const { reviews } = getCollections();

        const items = await reviews
            .aggregate([
                { $match: { isHidden: { $ne: true } } },
                { $sort: { createdAt: -1 } },
                { $limit: limit },
                {
                    $addFields: {
                        productObjectId: {
                            $convert: {
                                input: "$productId",
                                to: "objectId",
                                onError: null,
                                onNull: null,
                            },
                        },
                    },
                },
                {
                    $lookup: {
                        from: "products",
                        localField: "productObjectId",
                        foreignField: "_id",
                        pipeline: [
                            {
                                $project: {
                                    title: 1,
                                    thumbnail: 1,
                                    categoryName: 1,
                                },
                            },
                        ],
                        as: "productInfo",
                    },
                },
                {
                    $addFields: {
                        product: { $arrayElemAt: ["$productInfo", 0] },
                    },
                },
                {
                    $project: {
                        productObjectId: 0,
                        productInfo: 0,
                        moderationReason: 0,
                    },
                },
            ])
            .toArray();

        res.status(200).json({
            success: true,
            data: items,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 2. Public: Reviews for a Single Product
 */
export const getProductReviews = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const productId = String(req.params.productId);
        if (!ObjectId.isValid(productId)) {
            throw new ApiError(400, "Invalid product ID format.");
        }

        const { reviews } = getCollections();
        const items = await reviews
            .find(
                { productId, isHidden: { $ne: true } },
                { projection: { moderationReason: 0 } }
            )
            .sort({ createdAt: -1 })
            .toArray();

        res.status(200).json({
            success: true,
            data: items,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 3. Authenticated: Get Own Authored Reviews (Buyer Dashboard -> My Reviews)
 */
export const getMyReviews = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const buyerId = req.user!._id;
        const { reviews } = getCollections();

        const items = await reviews
            .aggregate([
                { $match: { buyerId } },
                { $sort: { createdAt: -1 } },
                {
                    $addFields: {
                        productObjectId: {
                            $convert: {
                                input: "$productId",
                                to: "objectId",
                                onError: null,
                                onNull: null,
                            },
                        },
                    },
                },
                {
                    $lookup: {
                        from: "products",
                        localField: "productObjectId",
                        foreignField: "_id",
                        pipeline: [
                            {
                                $project: {
                                    title: 1,
                                    thumbnail: 1,
                                    categoryName: 1,
                                    price: 1,
                                    discountPrice: 1,
                                },
                            },
                        ],
                        as: "productInfo",
                    },
                },
                {
                    $addFields: {
                        product: { $arrayElemAt: ["$productInfo", 0] },
                    },
                },
                {
                    $project: {
                        productObjectId: 0,
                        productInfo: 0,
                    },
                },
            ])
            .toArray();

        res.status(200).json({
            success: true,
            data: items,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 4. Authenticated: Create a Verified Purchaser Review
 * Rules:
 * - Product must exist and be approved
 * - Sellers CANNOT review their own products
 * - User MUST have a paid order containing productId
 * - Strictly 1 review per purchased product (enforced in code + unique index)
 */
export const createReview = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const user = req.user!;
        const productId = String(req.body?.productId || "").trim();
        const rating = Number(req.body?.rating);
        const comment = String(req.body?.comment || "").trim();

        if (!ObjectId.isValid(productId)) {
            throw new ApiError(400, "Invalid product ID format.");
        }

        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
            throw new ApiError(400, "Rating must be an integer between 1 and 5.");
        }

        if (comment.length < 5 || comment.length > 1000) {
            throw new ApiError(
                400,
                "Review comment must be between 5 and 1000 characters."
            );
        }

        const { products, orders, reviews, users } = getCollections();

        const product = await products.findOne(
            { _id: new ObjectId(productId), status: "approved" },
            { projection: { sellerId: 1, title: 1 } }
        );

        if (!product) {
            throw new ApiError(404, "Approved product not found.");
        }

        // Guard: Sellers cannot review their own products
        if (product.sellerId === user._id) {
            throw new ApiError(403, "Sellers cannot review their own products.");
        }

        // Guard: Verified purchasers only
        const verifiedOrder = await orders.findOne(
            {
                buyerId: user._id,
                paymentStatus: "paid",
                "items.productId": productId,
            },
            { projection: { _id: 1 } }
        );

        if (!verifiedOrder) {
            throw new ApiError(
                403,
                "Only verified purchasers can submit a review for this product."
            );
        }

        // Guard: 1 review per purchased product
        const existingReview = await reviews.findOne(
            { productId, buyerId: user._id },
            { projection: { _id: 1 } }
        );

        if (existingReview) {
            throw new ApiError(
                409,
                "You have already reviewed this product. You can edit your existing review."
            );
        }

        const dbUser = await users.findOne(
            { _id: new ObjectId(user._id) },
            { projection: { name: 1, image: 1 } }
        );

        const now = new Date();
        const newReview = {
            productId,
            sellerId: product.sellerId,
            buyerId: user._id,
            buyerName: dbUser?.name || user.name,
            buyerImage: dbUser?.image || "",
            rating,
            comment,
            isHidden: false,
            moderationReason: "",
            createdAt: now,
            updatedAt: now,
        };

        const insertResult = await reviews.insertOne(newReview);
        await recalculateProductRating(productId);

        res.status(201).json({
            success: true,
            message: "Review submitted successfully.",
            data: {
                _id: insertResult.insertedId,
                ...newReview,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 5. Authenticated: Update Own Review
 */
export const updateOwnReview = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const id = String(req.params.id);

        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid review ID format.");
        }

        const { reviews } = getCollections();
        const existingReview = await reviews.findOne({ _id: new ObjectId(id) });

        if (!existingReview) {
            throw new ApiError(404, "Review not found.");
        }

        if (existingReview.buyerId !== userId) {
            throw new ApiError(403, "Forbidden: You can only edit your own reviews.");
        }

        if (existingReview.isHidden) {
            throw new ApiError(
                403,
                "This review has been removed by moderation and cannot be edited."
            );
        }

        const updateFields: Record<string, unknown> = {
            updatedAt: new Date(),
        };

        if (req.body?.rating !== undefined) {
            const rating = Number(req.body.rating);
            if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
                throw new ApiError(400, "Rating must be an integer between 1 and 5.");
            }
            updateFields.rating = rating;
        }

        if (req.body?.comment !== undefined) {
            const comment = String(req.body.comment).trim();
            if (comment.length < 5 || comment.length > 1000) {
                throw new ApiError(
                    400,
                    "Review comment must be between 5 and 1000 characters."
                );
            }
            updateFields.comment = comment;
        }

        const updatedReview = await reviews.findOneAndUpdate(
            { _id: new ObjectId(id) },
            { $set: updateFields },
            { returnDocument: "after" }
        );

        await recalculateProductRating(existingReview.productId);

        res.status(200).json({
            success: true,
            message: "Review updated successfully.",
            data: updatedReview,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 6. Authenticated: Delete Own Review
 */
export const deleteOwnReview = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const id = String(req.params.id);

        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid review ID format.");
        }

        const { reviews } = getCollections();
        const existingReview = await reviews.findOne({ _id: new ObjectId(id) });

        if (!existingReview) {
            throw new ApiError(404, "Review not found.");
        }

        if (existingReview.buyerId !== userId) {
            throw new ApiError(403, "Forbidden: You can only delete your own reviews.");
        }

        await reviews.deleteOne({ _id: new ObjectId(id) });
        await recalculateProductRating(existingReview.productId);

        res.status(200).json({
            success: true,
            message: "Review deleted successfully.",
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 7. Seller: Read-Only Reviews on Own Products (Filterable by product & rating)
 */
export const getSellerProductReviews = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const sellerId = req.user!._id;
        const {
            productId,
            rating,
            page = "1",
            limit = "10",
        } = req.query as Record<string, string | undefined>;

        const currentPage = Math.max(1, parseInt(page || "1", 10) || 1);
        const pageSize = Math.min(50, Math.max(1, parseInt(limit || "10", 10) || 10));
        const skip = (currentPage - 1) * pageSize;

        const matchQuery: Record<string, unknown> = {
            sellerId,
            isHidden: { $ne: true },
        };

        if (productId && productId !== "all") {
            if (!ObjectId.isValid(productId)) {
                throw new ApiError(400, "Invalid product ID filter.");
            }
            matchQuery.productId = productId;
        }

        if (rating && rating !== "all") {
            const parsedRating = Number(rating);
            if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
                throw new ApiError(400, "Rating filter must be between 1 and 5.");
            }
            matchQuery.rating = parsedRating;
        }

        const { reviews } = getCollections();

        const [totalCount, items] = await Promise.all([
            reviews.countDocuments(matchQuery),
            reviews
                .aggregate([
                    { $match: matchQuery },
                    { $sort: { createdAt: -1 } },
                    { $skip: skip },
                    { $limit: pageSize },
                    {
                        $addFields: {
                            productObjectId: {
                                $convert: {
                                    input: "$productId",
                                    to: "objectId",
                                    onError: null,
                                    onNull: null,
                                },
                            },
                        },
                    },
                    {
                        $lookup: {
                            from: "products",
                            localField: "productObjectId",
                            foreignField: "_id",
                            pipeline: [
                                { $project: { title: 1, thumbnail: 1 } },
                            ],
                            as: "productInfo",
                        },
                    },
                    {
                        $addFields: {
                            product: { $arrayElemAt: ["$productInfo", 0] },
                        },
                    },
                    {
                        $project: {
                            productObjectId: 0,
                            productInfo: 0,
                            moderationReason: 0,
                        },
                    },
                ])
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
 * 8. Admin: Paginated Review Management
 */
export const getAdminReviews = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const {
            q,
            rating,
            status = "all",
            page = "1",
            limit = "10",
        } = req.query as Record<string, string | undefined>;

        const currentPage = Math.max(1, parseInt(page || "1", 10) || 1);
        const pageSize = Math.min(50, Math.max(1, parseInt(limit || "10", 10) || 10));
        const skip = (currentPage - 1) * pageSize;

        const matchQuery: Record<string, unknown> = {};

        if (q && q.trim()) {
            const safeRegex = escapeRegex(q.trim());
            matchQuery.$or = [
                { buyerName: { $regex: safeRegex, $options: "i" } },
                { comment: { $regex: safeRegex, $options: "i" } },
            ];
        }

        if (rating && rating !== "all") {
            const parsedRating = Number(rating);
            if (!Number.isNaN(parsedRating)) {
                matchQuery.rating = parsedRating;
            }
        }

        if (status === "active") {
            matchQuery.isHidden = { $ne: true };
        } else if (status === "hidden") {
            matchQuery.isHidden = true;
        }

        const { reviews } = getCollections();

        const [totalCount, items] = await Promise.all([
            reviews.countDocuments(matchQuery),
            reviews
                .aggregate([
                    { $match: matchQuery },
                    { $sort: { createdAt: -1 } },
                    { $skip: skip },
                    { $limit: pageSize },
                    {
                        $addFields: {
                            productObjectId: {
                                $convert: {
                                    input: "$productId",
                                    to: "objectId",
                                    onError: null,
                                    onNull: null,
                                },
                            },
                        },
                    },
                    {
                        $lookup: {
                            from: "products",
                            localField: "productObjectId",
                            foreignField: "_id",
                            pipeline: [
                                { $project: { title: 1, thumbnail: 1 } },
                            ],
                            as: "productInfo",
                        },
                    },
                    {
                        $addFields: {
                            product: { $arrayElemAt: ["$productInfo", 0] },
                        },
                    },
                    {
                        $project: {
                            productObjectId: 0,
                            productInfo: 0,
                        },
                    },
                ])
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
 * 9. Admin: Moderate (Hide/Remove or Restore) Violating Review
 * Requires a mandatory moderationReason when hiding a review.
 */
export const moderateReview = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        const isHidden = req.body?.isHidden !== undefined ? Boolean(req.body.isHidden) : true;
        const moderationReason = String(req.body?.moderationReason || "").trim();

        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid review ID format.");
        }

        if (isHidden && moderationReason.length < 5) {
            throw new ApiError(
                400,
                "A moderation reason of at least 5 characters is required to remove a review."
            );
        }

        const { reviews } = getCollections();
        const existingReview = await reviews.findOne({ _id: new ObjectId(id) });

        if (!existingReview) {
            throw new ApiError(404, "Review not found.");
        }

        const now = new Date();
        const updatedReview = await reviews.findOneAndUpdate(
            { _id: new ObjectId(id) },
            {
                $set: {
                    isHidden,
                    moderationReason: isHidden ? moderationReason : "",
                    moderatedAt: isHidden ? now : null,
                    moderatedBy: isHidden ? req.user!._id : null,
                    updatedAt: now,
                },
            },
            { returnDocument: "after" }
        );

        await recalculateProductRating(existingReview.productId);

        res.status(200).json({
            success: true,
            message: isHidden
                ? "Review removed from public visibility with moderation reason."
                : "Review restored to public visibility.",
            data: updatedReview,
        });
    } catch (error) {
        next(error);
    }
};
