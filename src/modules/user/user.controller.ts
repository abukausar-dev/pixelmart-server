import type { Request, Response, NextFunction } from "express";
import { ObjectId, type Document, type UpdateFilter } from "mongodb";
import { getCollections } from "../../config/db.js";
import { ApiError } from "../../middlewares/error.middleware.js";
import type { UserRole, UserStatus } from "../../types/express.types.js";

const escapeRegex = (text: string): string =>
    text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const slugify = (text: string): string =>
    text
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

const VALID_ROLES: UserRole[] = ["buyer", "seller", "admin"];
const VALID_STATUSES: UserStatus[] = ["active", "blocked"];

/**
 * 1. Public: Featured Creators (Home Page)
 * Returns active sellers with their published approved product count and total sales.
 */
export const getFeaturedCreators = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const rawLimit = parseInt(String(req.query.limit || "6"), 10);
        const limit = Math.min(12, Math.max(1, Number.isNaN(rawLimit) ? 6 : rawLimit));

        const { users } = getCollections();

        const creators = await users
            .aggregate([
                {
                    $match: {
                        role: "seller",
                        status: "active",
                    },
                },
                {
                    $addFields: {
                        sellerIdStr: { $toString: "$_id" },
                    },
                },
                {
                    $lookup: {
                        from: "products",
                        let: { sid: "$sellerIdStr" },
                        pipeline: [
                            {
                                $match: {
                                    $expr: {
                                        $and: [
                                            { $eq: ["$sellerId", "$$sid"] },
                                            { $eq: ["$status", "approved"] },
                                        ],
                                    },
                                },
                            },
                            {
                                $project: {
                                    totalSales: 1,
                                    averageRating: 1,
                                },
                            },
                        ],
                        as: "approvedProducts",
                    },
                },
                {
                    $project: {
                        _id: 1,
                        name: 1,
                        image: 1,
                        bio: 1,
                        storeName: "$sellerApplication.storeName",
                        storeSlug: "$sellerApplication.storeSlug",
                        isVerified: {
                            $ifNull: ["$sellerVerification.isVerified", false],
                        },
                        publishedProductCount: { $size: "$approvedProducts" },
                        totalSales: { $sum: "$approvedProducts.totalSales" },
                        createdAt: 1,
                    },
                },
                {
                    $match: {
                        publishedProductCount: { $gte: 1 },
                    },
                },
                {
                    $sort: {
                        isVerified: -1,
                        publishedProductCount: -1,
                        totalSales: -1,
                        createdAt: -1,
                    },
                },
                { $limit: limit },
            ])
            .toArray();

        res.status(200).json({
            success: true,
            data: creators,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 2. Public: Seller Profile + Approved Listings
 */
export const getPublicSellerProfile = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid seller ID format.");
        }

        const { users, products } = getCollections();

        const seller = await users.findOne(
            { _id: new ObjectId(id), role: "seller", status: "active" },
            {
                projection: {
                    name: 1,
                    image: 1,
                    bio: 1,
                    "sellerApplication.storeName": 1,
                    "sellerApplication.storeSlug": 1,
                    "sellerApplication.description": 1,
                    "sellerApplication.portfolioUrl": 1,
                    sellerVerification: 1,
                    createdAt: 1,
                },
            }
        );

        if (!seller) {
            throw new ApiError(404, "Seller profile not found.");
        }

        const approvedProducts = await products
            .find(
                { sellerId: id, status: "approved" },
                { projection: { privateFileKey: 0 } }
            )
            .sort({ totalSales: -1, createdAt: -1 })
            .toArray();

        res.status(200).json({
            success: true,
            data: {
                seller,
                products: approvedProducts,
                publishedProductCount: approvedProducts.length,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 3. Authenticated: Get Own Profile
 */
export const getMyProfile = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const { users } = getCollections();

        const user = await users.findOne(
            { _id: new ObjectId(userId) },
            {
                projection: {
                    name: 1,
                    email: 1,
                    image: 1,
                    phone: 1,
                    bio: 1,
                    role: 1,
                    status: 1,
                    wishlist: 1,
                    sellerApplication: 1,
                    sellerVerification: 1,
                    createdAt: 1,
                    updatedAt: 1,
                },
            }
        );

        if (!user) {
            throw new ApiError(404, "User profile not found.");
        }

        res.status(200).json({
            success: true,
            data: user,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 4. Authenticated: Update Own Profile
 * Strictly allows editing name, image, phone, and bio ONLY.
 * Never allows self-modifying role, status, or email.
 */
export const updateMyProfile = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const { name, image, phone, bio } = req.body as {
            name?: unknown;
            image?: unknown;
            phone?: unknown;
            bio?: unknown;
        };

        const updateFields: Record<string, unknown> = {
            updatedAt: new Date(),
        };

        if (name !== undefined) {
            const trimmedName = String(name).trim();
            if (trimmedName.length < 2 || trimmedName.length > 80) {
                throw new ApiError(400, "Name must be between 2 and 80 characters.");
            }
            updateFields.name = trimmedName;
        }

        if (image !== undefined) {
            updateFields.image = String(image).trim();
        }

        if (phone !== undefined) {
            const trimmedPhone = String(phone).trim();
            if (trimmedPhone.length > 30) {
                throw new ApiError(400, "Phone number cannot exceed 30 characters.");
            }
            updateFields.phone = trimmedPhone;
        }

        if (bio !== undefined) {
            const trimmedBio = String(bio).trim();
            if (trimmedBio.length > 500) {
                throw new ApiError(400, "Bio cannot exceed 500 characters.");
            }
            updateFields.bio = trimmedBio;
        }

        const { users } = getCollections();

        const updatedUser = await users.findOneAndUpdate(
            { _id: new ObjectId(userId) },
            { $set: updateFields },
            {
                returnDocument: "after",
                projection: {
                    name: 1,
                    email: 1,
                    image: 1,
                    phone: 1,
                    bio: 1,
                    role: 1,
                    status: 1,
                    wishlist: 1,
                    sellerApplication: 1,
                    sellerVerification: 1,
                    createdAt: 1,
                    updatedAt: 1,
                },
            }
        );

        if (!updatedUser) {
            throw new ApiError(404, "User profile not found.");
        }

        res.status(200).json({
            success: true,
            message: "Profile updated successfully.",
            data: updatedUser,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 5. Authenticated: Wishlist (Opt 1 — Embedded inside users.wishlist[])
 */
export const getMyWishlist = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const { users, products } = getCollections();

        const user = await users.findOne(
            { _id: new ObjectId(userId) },
            { projection: { wishlist: 1 } }
        );

        const wishlistIds: string[] = Array.isArray(user?.wishlist)
            ? user.wishlist.filter((id): id is string => typeof id === "string" && ObjectId.isValid(id))
            : [];

        if (wishlistIds.length === 0) {
            res.status(200).json({
                success: true,
                data: [],
                wishlistIds: [],
            });
            return;
        }

        const objectIds = wishlistIds.map((id) => new ObjectId(id));
        const items = await products
            .find(
                { _id: { $in: objectIds }, status: "approved" },
                { projection: { privateFileKey: 0 } }
            )
            .toArray();

        res.status(200).json({
            success: true,
            data: items,
            wishlistIds,
        });
    } catch (error) {
        next(error);
    }
};

export const addToWishlist = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const productId = String(req.body?.productId || "").trim();

        if (!ObjectId.isValid(productId)) {
            throw new ApiError(400, "Invalid product ID format.");
        }

        const { users, products } = getCollections();

        const product = await products.findOne(
            { _id: new ObjectId(productId), status: "approved" },
            { projection: { _id: 1 } }
        );

        if (!product) {
            throw new ApiError(404, "Approved product not found.");
        }

        // $addToSet guarantees zero duplicate product IDs in users.wishlist
        const updated = await users.findOneAndUpdate(
            { _id: new ObjectId(userId) },
            {
                $addToSet: { wishlist: productId },
                $set: { updatedAt: new Date() },
            },
            {
                returnDocument: "after",
                projection: { wishlist: 1 },
            }
        );

        res.status(200).json({
            success: true,
            message: "Product added to wishlist.",
            data: updated?.wishlist || [],
        });
    } catch (error) {
        next(error);
    }
};

export const removeFromWishlist = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const productId = String(req.params.productId || "").trim();

        if (!ObjectId.isValid(productId)) {
            throw new ApiError(400, "Invalid product ID format.");
        }

        const { users } = getCollections();

        const pullFilter: UpdateFilter<{ wishlist: string[]; updatedAt: Date }> = {
            $pull: { wishlist: productId },
            $set: { updatedAt: new Date() },
        };

        const updated = await users.findOneAndUpdate(
            { _id: new ObjectId(userId) },
            pullFilter as UpdateFilter<Document>,
            {
                returnDocument: "after",
                projection: { wishlist: 1 },
            }
        );

        res.status(200).json({
            success: true,
            message: "Product removed from wishlist.",
            data: updated?.wishlist || [],
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 6. Buyer -> Become a Seller Application
 */
export const getMySellerApplication = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const { users } = getCollections();

        const user = await users.findOne(
            { _id: new ObjectId(userId) },
            { projection: { role: 1, sellerApplication: 1, sellerVerification: 1 } }
        );

        if (!user) {
            throw new ApiError(404, "User not found.");
        }

        res.status(200).json({
            success: true,
            data: {
                role: user.role,
                sellerApplication: user.sellerApplication || { status: "none" },
                sellerVerification: user.sellerVerification || {
                    isVerified: false,
                    badgeStatus: "none",
                },
            },
        });
    } catch (error) {
        next(error);
    }
};

export const submitSellerApplication = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const { storeName, description, portfolioUrl = "" } = req.body as {
            storeName?: string;
            description?: string;
            portfolioUrl?: string;
        };

        const trimmedStoreName = String(storeName || "").trim();
        const trimmedDescription = String(description || "").trim();
        const trimmedPortfolio = String(portfolioUrl || "").trim();

        if (trimmedStoreName.length < 2 || trimmedStoreName.length > 80) {
            throw new ApiError(400, "Store name must be between 2 and 80 characters.");
        }

        if (trimmedDescription.length < 15 || trimmedDescription.length > 1000) {
            throw new ApiError(
                400,
                "Store description must be between 15 and 1000 characters."
            );
        }

        const { users } = getCollections();
        const existingUser = await users.findOne(
            { _id: new ObjectId(userId) },
            { projection: { role: 1, sellerApplication: 1 } }
        );

        if (!existingUser) {
            throw new ApiError(404, "User not found.");
        }

        if (existingUser.sellerApplication?.status === "pending") {
            throw new ApiError(
                409,
                "You already have a pending seller application under review."
            );
        }

        const storeSlug = `${slugify(trimmedStoreName)}-${userId.slice(-6)}`;
        const now = new Date();

        const sellerApplication = {
            storeName: trimmedStoreName,
            storeSlug,
            description: trimmedDescription,
            portfolioUrl: trimmedPortfolio,
            status: "pending",
            rejectionReason: "",
            appliedAt: now,
            reviewedAt: null,
        };

        await users.updateOne(
            { _id: new ObjectId(userId) },
            {
                $set: {
                    sellerApplication,
                    updatedAt: now,
                },
            }
        );

        res.status(201).json({
            success: true,
            message: "Seller application submitted and is now pending admin review.",
            data: sellerApplication,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 7. Seller: Request Verified Creator Badge (Opt 4)
 */
export const requestSellerVerification = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const userId = req.user!._id;
        const proofUrl = String(req.body?.proofUrl || "").trim();

        if (!proofUrl || !/^https?:\/\/.+/i.test(proofUrl)) {
            throw new ApiError(
                400,
                "A valid http(s) portfolio or verification proof URL is required."
            );
        }

        const { users } = getCollections();
        const existingUser = await users.findOne(
            { _id: new ObjectId(userId) },
            { projection: { sellerVerification: 1 } }
        );

        if (existingUser?.sellerVerification?.isVerified) {
            throw new ApiError(409, "Your seller account is already verified.");
        }

        if (existingUser?.sellerVerification?.badgeStatus === "pending") {
            throw new ApiError(
                409,
                "Your seller verification request is already pending review."
            );
        }

        const now = new Date();
        const sellerVerification = {
            isVerified: false,
            badgeStatus: "pending",
            proofUrl,
            requestedAt: now,
            reviewedAt: null,
        };

        await users.updateOne(
            { _id: new ObjectId(userId) },
            {
                $set: {
                    sellerVerification,
                    updatedAt: now,
                },
            }
        );

        res.status(200).json({
            success: true,
            message: "Seller verification request submitted for admin review.",
            data: sellerVerification,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 8. Admin: Paginated User Management (Challenge 2)
 */
export const getAdminUsers = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const {
            q,
            role,
            status,
            page = "1",
            limit = "10",
        } = req.query as Record<string, string | undefined>;

        const currentPage = Math.max(1, parseInt(page || "1", 10) || 1);
        const pageSize = Math.min(50, Math.max(1, parseInt(limit || "10", 10) || 10));
        const skip = (currentPage - 1) * pageSize;

        const filterQuery: Record<string, unknown> = {};

        if (q && q.trim()) {
            const safeRegex = escapeRegex(q.trim());
            filterQuery.$or = [
                { name: { $regex: safeRegex, $options: "i" } },
                { email: { $regex: safeRegex, $options: "i" } },
            ];
        }

        if (role && role !== "all" && VALID_ROLES.includes(role as UserRole)) {
            filterQuery.role = role;
        }

        if (status && status !== "all" && VALID_STATUSES.includes(status as UserStatus)) {
            filterQuery.status = status;
        }

        const { users } = getCollections();

        const [totalCount, items] = await Promise.all([
            users.countDocuments(filterQuery),
            users
                .find(filterQuery, {
                    projection: {
                        name: 1,
                        email: 1,
                        image: 1,
                        phone: 1,
                        bio: 1,
                        role: 1,
                        status: 1,
                        sellerApplication: 1,
                        sellerVerification: 1,
                        createdAt: 1,
                        updatedAt: 1,
                    },
                })
                .sort({ createdAt: -1 })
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
 * 9. Admin: Get Single User Details
 */
export const getAdminUserById = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid user ID format.");
        }

        const { users } = getCollections();
        const user = await users.findOne(
            { _id: new ObjectId(id) },
            {
                projection: {
                    name: 1,
                    email: 1,
                    image: 1,
                    phone: 1,
                    bio: 1,
                    role: 1,
                    status: 1,
                    wishlist: 1,
                    sellerApplication: 1,
                    sellerVerification: 1,
                    createdAt: 1,
                    updatedAt: 1,
                },
            }
        );

        if (!user) {
            throw new ApiError(404, "User not found.");
        }

        res.status(200).json({
            success: true,
            data: user,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 10. Admin: Change User Role (With Sole Active Admin Protection)
 */
export const updateUserRole = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        const newRole = String(req.body?.role || "").trim() as UserRole;

        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid user ID format.");
        }

        if (!VALID_ROLES.includes(newRole)) {
            throw new ApiError(400, "Invalid role. Allowed roles: buyer, seller, admin.");
        }

        const { users } = getCollections();
        const targetUser = await users.findOne({ _id: new ObjectId(id) });

        if (!targetUser) {
            throw new ApiError(404, "User not found.");
        }

        // Guard: Never demote the sole active Admin
        if (targetUser.role === "admin" && targetUser.status === "active" && newRole !== "admin") {
            const activeAdminCount = await users.countDocuments({
                role: "admin",
                status: "active",
            });
            if (activeAdminCount <= 1) {
                throw new ApiError(
                    400,
                    "Action denied: Cannot demote the sole active administrator."
                );
            }
        }

        const updatedUser = await users.findOneAndUpdate(
            { _id: new ObjectId(id) },
            {
                $set: {
                    role: newRole,
                    updatedAt: new Date(),
                },
            },
            {
                returnDocument: "after",
                projection: {
                    name: 1,
                    email: 1,
                    role: 1,
                    status: 1,
                    updatedAt: 1,
                },
            }
        );

        res.status(200).json({
            success: true,
            message: `User role updated to ${newRole}.`,
            data: updatedUser,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 11. Admin: Block / Unblock User (With Sole Active Admin Protection)
 */
export const updateUserStatus = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        const newStatus = String(req.body?.status || "").trim() as UserStatus;

        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid user ID format.");
        }

        if (!VALID_STATUSES.includes(newStatus)) {
            throw new ApiError(400, "Invalid status. Allowed values: active, blocked.");
        }

        const { users } = getCollections();
        const targetUser = await users.findOne({ _id: new ObjectId(id) });

        if (!targetUser) {
            throw new ApiError(404, "User not found.");
        }

        // Guard: Never block the sole active Admin
        if (targetUser.role === "admin" && targetUser.status === "active" && newStatus === "blocked") {
            const activeAdminCount = await users.countDocuments({
                role: "admin",
                status: "active",
            });
            if (activeAdminCount <= 1) {
                throw new ApiError(
                    400,
                    "Action denied: Cannot block the sole active administrator."
                );
            }
        }

        const updatedUser = await users.findOneAndUpdate(
            { _id: new ObjectId(id) },
            {
                $set: {
                    status: newStatus,
                    updatedAt: new Date(),
                },
            },
            {
                returnDocument: "after",
                projection: {
                    name: 1,
                    email: 1,
                    role: 1,
                    status: 1,
                    updatedAt: 1,
                },
            }
        );

        res.status(200).json({
            success: true,
            message:
                newStatus === "blocked"
                    ? "User has been blocked and all authenticated access is revoked."
                    : "User account has been unblocked.",
            data: updatedUser,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 12. Admin: List Seller Applications
 */
export const getAdminSellerApplications = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const {
            status = "pending",
            page = "1",
            limit = "10",
        } = req.query as Record<string, string | undefined>;

        const currentPage = Math.max(1, parseInt(page || "1", 10) || 1);
        const pageSize = Math.min(50, Math.max(1, parseInt(limit || "10", 10) || 10));
        const skip = (currentPage - 1) * pageSize;

        const filterQuery: Record<string, unknown> =
            status === "all"
                ? {
                      $or: [
                          {
                              "sellerApplication.status": {
                                  $in: ["pending", "approved", "rejected"],
                              },
                          },
                          {
                              "sellerVerification.badgeStatus": {
                                  $in: ["pending", "verified", "rejected"],
                              },
                          },
                      ],
                  }
                : status === "pending"
                  ? {
                        $or: [
                            { "sellerApplication.status": "pending" },
                            { "sellerVerification.badgeStatus": "pending" },
                        ],
                    }
                  : { "sellerApplication.status": status };

        const { users } = getCollections();

        const [totalCount, items] = await Promise.all([
            users.countDocuments(filterQuery),
            users
                .find(filterQuery, {
                    projection: {
                        name: 1,
                        email: 1,
                        image: 1,
                        role: 1,
                        status: 1,
                        sellerApplication: 1,
                        sellerVerification: 1,
                        createdAt: 1,
                    },
                })
                .sort({ "sellerApplication.appliedAt": -1, createdAt: -1 })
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
 * 13. Admin: Approve or Reject Seller Application
 * Approval atomically promotes user.role to "seller".
 */
export const reviewSellerApplication = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        const decision = String(req.body?.status || "").trim();
        const rejectionReason = String(req.body?.rejectionReason || "").trim();

        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid user ID format.");
        }

        if (decision !== "approved" && decision !== "rejected") {
            throw new ApiError(400, "Decision status must be 'approved' or 'rejected'.");
        }

        if (decision === "rejected" && rejectionReason.length < 5) {
            throw new ApiError(
                400,
                "A rejection reason of at least 5 characters is required."
            );
        }

        const { users } = getCollections();
        const targetUser = await users.findOne({ _id: new ObjectId(id) });

        if (!targetUser) {
            throw new ApiError(404, "User not found.");
        }

        if (targetUser.sellerApplication?.status !== "pending") {
            throw new ApiError(400, "This user does not have a pending seller application.");
        }

        const now = new Date();
        const updateDoc: Record<string, unknown> = {
            "sellerApplication.status": decision,
            "sellerApplication.rejectionReason": decision === "rejected" ? rejectionReason : "",
            "sellerApplication.reviewedAt": now,
            updatedAt: now,
        };

        // Atomically promote buyer to seller on approval
        if (decision === "approved") {
            updateDoc.role = "seller";
        }

        const updatedUser = await users.findOneAndUpdate(
            { _id: new ObjectId(id) },
            { $set: updateDoc },
            {
                returnDocument: "after",
                projection: {
                    name: 1,
                    email: 1,
                    role: 1,
                    sellerApplication: 1,
                },
            }
        );

        res.status(200).json({
            success: true,
            message:
                decision === "approved"
                    ? "Seller application approved and user role updated to seller."
                    : "Seller application rejected with feedback.",
            data: updatedUser,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 14. Admin: Approve or Reject Seller Verification Badge (Opt 4)
 */
export const reviewSellerVerification = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        const decision = String(req.body?.status || "").trim();

        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid seller ID format.");
        }

        if (decision !== "verified" && decision !== "rejected") {
            throw new ApiError(400, "Verification status must be 'verified' or 'rejected'.");
        }

        const { users } = getCollections();
        const targetUser = await users.findOne({ _id: new ObjectId(id) });

        if (!targetUser || targetUser.role !== "seller") {
            throw new ApiError(404, "Seller not found.");
        }

        const now = new Date();
        const updatedUser = await users.findOneAndUpdate(
            { _id: new ObjectId(id) },
            {
                $set: {
                    "sellerVerification.isVerified": decision === "verified",
                    "sellerVerification.badgeStatus": decision,
                    "sellerVerification.reviewedAt": now,
                    updatedAt: now,
                },
            },
            {
                returnDocument: "after",
                projection: {
                    name: 1,
                    email: 1,
                    role: 1,
                    sellerVerification: 1,
                },
            }
        );

        res.status(200).json({
            success: true,
            message:
                decision === "verified"
                    ? "Seller verified badge granted."
                    : "Seller verification request rejected.",
            data: updatedUser,
        });
    } catch (error) {
        next(error);
    }
};
