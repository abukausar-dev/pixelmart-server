import type { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { ObjectId } from "mongodb";
import { getCollections } from "../../config/db.js";
import { ApiError } from "../../middlewares/error.middleware.js";

const escapeRegex = (text: string): string =>
    text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

interface PricedOrderItem {
    productId: string;
    sellerId: string;
    categoryId: string;
    title: string;
    thumbnail: string;
    fileType: string;
    fileSize: string;
    priceAtPurchase: number;
    grossAmount: number;
    platformCommission: number;
    sellerNetEarnings: number;
}

interface PricingResult {
    items: PricedOrderItem[];
    subtotal: number;
    discountAmount: number;
    couponCode: string;
    couponCategoryId: string | null;
    totalAmount: number;
}

/**
 * Authoritative server-side cart & coupon calculation.
 * Never trusts client-submitted prices or discount totals.
 */
export const calculateOrderPricing = async (
    rawProductIds: unknown,
    buyerId: string,
    rawCouponCode?: unknown
): Promise<PricingResult> => {
    if (!Array.isArray(rawProductIds) || rawProductIds.length === 0) {
        throw new ApiError(400, "Cart must contain at least one product.");
    }

    const uniqueIds = Array.from(
        new Set(rawProductIds.map((id) => String(id).trim()).filter(Boolean))
    );

    if (uniqueIds.length === 0 || uniqueIds.length > 20) {
        throw new ApiError(400, "Cart must contain between 1 and 20 unique products.");
    }

    for (const id of uniqueIds) {
        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, `Invalid product ID format: ${id}`);
        }
    }

    const { products, categories, orders } = getCollections();

    const objectIds = uniqueIds.map((id) => new ObjectId(id));
    const dbProducts = await products
        .find({ _id: { $in: objectIds }, status: "approved" })
        .toArray();

    if (dbProducts.length !== uniqueIds.length) {
        throw new ApiError(
            404,
            "One or more products in your cart are unavailable or not approved."
        );
    }

    // Prevent sellers from buying their own products
    for (const prod of dbProducts) {
        if (prod.sellerId === buyerId) {
            throw new ApiError(
                400,
                `You cannot purchase your own product: "${prod.title}".`
            );
        }
    }

    // Prevent duplicate purchase of an already-owned digital asset
    const existingPaidOrder = await orders.findOne(
        {
            buyerId,
            paymentStatus: "paid",
            "items.productId": { $in: uniqueIds },
        },
        { projection: { "items.productId": 1, "items.title": 1 } }
    );

    if (existingPaidOrder) {
        const ownedItem = (
            existingPaidOrder.items as Array<{ productId: string; title: string }>
        ).find((item) => uniqueIds.includes(item.productId));
        if (ownedItem) {
            throw new ApiError(
                409,
                `You already own "${ownedItem.title}". Access it anytime from My Purchases.`
            );
        }
    }

    const baseItems = dbProducts.map((prod) => {
        const effectivePrice =
            typeof prod.discountPrice === "number" &&
            prod.discountPrice > 0 &&
            prod.discountPrice < prod.price
                ? prod.discountPrice
                : prod.price;

        return {
            productId: prod._id.toString(),
            sellerId: String(prod.sellerId),
            categoryId: String(prod.categoryId),
            title: String(prod.title),
            thumbnail: String(prod.thumbnail || ""),
            fileType: String(prod.fileType || "ZIP"),
            fileSize: String(prod.fileSize || ""),
            priceAtPurchase: roundMoney(effectivePrice),
        };
    });

    const subtotal = roundMoney(
        baseItems.reduce((sum, item) => sum + item.priceAtPurchase, 0)
    );

    // Optional backend coupon validation (Opt 3 — embedded inside categories.coupons[])
    let discountAmount = 0;
    let appliedCouponCode = "";
    let couponCategoryId: string | null = null;

    const normalizedCode = String(rawCouponCode || "")
        .trim()
        .toUpperCase();

    if (normalizedCode) {
        const matchedCategory = await categories.findOne({
            isActive: true,
            "coupons.code": normalizedCode,
        });

        if (!matchedCategory) {
            throw new ApiError(400, `Coupon code "${normalizedCode}" is invalid.`);
        }

        const coupon = (
            matchedCategory.coupons as Array<{
                code: string;
                discountType: "percent" | "fixed";
                discountValue: number;
                minSpend?: number;
                maxUses?: number;
                usedCount?: number;
                expiresAt?: Date | string;
                isActive?: boolean;
            }>
        ).find((c) => c.code === normalizedCode);

        if (!coupon || !coupon.isActive) {
            throw new ApiError(400, `Coupon "${normalizedCode}" is no longer active.`);
        }

        if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
            throw new ApiError(400, `Coupon "${normalizedCode}" has expired.`);
        }

        if (
            typeof coupon.maxUses === "number" &&
            typeof coupon.usedCount === "number" &&
            coupon.usedCount >= coupon.maxUses
        ) {
            throw new ApiError(
                400,
                `Coupon "${normalizedCode}" has reached its maximum usage limit.`
            );
        }

        const categoryIdStr = matchedCategory._id.toString();
        const eligibleSubtotal = roundMoney(
            baseItems
                .filter((item) => item.categoryId === categoryIdStr)
                .reduce((sum, item) => sum + item.priceAtPurchase, 0)
        );

        if (eligibleSubtotal <= 0) {
            throw new ApiError(
                400,
                `Coupon "${normalizedCode}" only applies to products in "${matchedCategory.name}".`
            );
        }

        const minSpend = Number(coupon.minSpend || 0);
        if (subtotal < minSpend) {
            throw new ApiError(
                400,
                `Minimum order spend of $${minSpend.toFixed(
                    2
                )} is required for coupon "${normalizedCode}".`
            );
        }

        if (coupon.discountType === "percent") {
            discountAmount = roundMoney(
                (eligibleSubtotal * Number(coupon.discountValue || 0)) / 100
            );
        } else {
            discountAmount = roundMoney(
                Math.min(Number(coupon.discountValue || 0), eligibleSubtotal)
            );
        }

        discountAmount = Math.min(discountAmount, subtotal);
        appliedCouponCode = normalizedCode;
        couponCategoryId = categoryIdStr;
    }

    const totalAmount = roundMoney(Math.max(0, subtotal - discountAmount));
    const discountRatio = subtotal > 0 ? totalAmount / subtotal : 1;

    // Allocate 10% platform commission & 90% seller net earnings per item
    const items: PricedOrderItem[] = baseItems.map((item) => {
        const grossAmount = roundMoney(item.priceAtPurchase * discountRatio);
        const platformCommission = roundMoney(grossAmount * 0.1);
        const sellerNetEarnings = roundMoney(grossAmount - platformCommission);

        return {
            ...item,
            grossAmount,
            platformCommission,
            sellerNetEarnings,
        };
    });

    return {
        items,
        subtotal,
        discountAmount,
        couponCode: appliedCouponCode,
        couponCategoryId,
        totalAmount,
    };
};

/**
 * 1. Authenticated: Checkout Summary Preview (with live backend Coupon Validation)
 */
export const getCheckoutSummary = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const buyerId = req.user!._id;
        const { productIds, couponCode } = req.body as {
            productIds?: unknown;
            couponCode?: unknown;
        };

        const pricing = await calculateOrderPricing(productIds, buyerId, couponCode);

        res.status(200).json({
            success: true,
            data: {
                items: pricing.items,
                subtotal: pricing.subtotal,
                discountAmount: pricing.discountAmount,
                couponCode: pricing.couponCode,
                totalAmount: pricing.totalAmount,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 2. Authenticated: Create Pending Order (Always starts unpaid/pending until payment verified)
 */
export const createOrder = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const buyer = req.user!;
        const { productIds, couponCode } = req.body as {
            productIds?: unknown;
            couponCode?: unknown;
        };

        const pricing = await calculateOrderPricing(
            productIds,
            buyer._id,
            couponCode
        );

        const orderNumber = `PM-${Date.now().toString(36).toUpperCase()}-${crypto
            .randomBytes(2)
            .toString("hex")
            .toUpperCase()}`;

        const now = new Date();
        const newOrder = {
            orderNumber,
            buyerId: buyer._id,
            buyerEmail: buyer.email,
            items: pricing.items.map((item) => ({
                productId: item.productId,
                sellerId: item.sellerId,
                title: item.title,
                thumbnail: item.thumbnail,
                priceAtPurchase: item.priceAtPurchase,
                grossAmount: item.grossAmount,
                platformCommission: item.platformCommission,
                sellerNetEarnings: item.sellerNetEarnings,
            })),
            subtotal: pricing.subtotal,
            discountAmount: pricing.discountAmount,
            couponCode: pricing.couponCode,
            totalAmount: pricing.totalAmount,
            paymentStatus: "unpaid",
            orderStatus: "pending",
            createdAt: now,
            updatedAt: now,
        };

        const { orders } = getCollections();
        const result = await orders.insertOne(newOrder);

        res.status(201).json({
            success: true,
            message: "Order created and awaiting payment verification.",
            data: {
                _id: result.insertedId,
                ...newOrder,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 3. Authenticated Buyer: My Purchases (with latest product version & update notes)
 */
export const getMyPurchases = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const buyerId = req.user!._id;
        const { orders, products, payments } = getCollections();

        const userOrders = await orders
            .find({ buyerId })
            .sort({ createdAt: -1 })
            .toArray();

        const orderIds = userOrders.map((o) => o._id.toString());

        // Fetch sanitized payment receipts for these orders (for Buyer Payment History & Pay Slip)
        const paymentMap = new Map<
            string,
            {
                transactionId: string;
                gateway: string;
                currency: string;
                status: string;
                validatedAt: Date | null;
            }
        >();

        if (orderIds.length > 0) {
            const paymentDocs = await payments
                .find(
                    { orderId: { $in: orderIds } },
                    {
                        projection: {
                            orderId: 1,
                            transactionId: 1,
                            gateway: 1,
                            currency: 1,
                            status: 1,
                            validatedAt: 1,
                        },
                    }
                )
                .sort({ createdAt: -1 })
                .toArray();

            for (const p of paymentDocs) {
                const key = String(p.orderId);
                if (!paymentMap.has(key)) {
                    paymentMap.set(key, {
                        transactionId: String(p.transactionId || ""),
                        gateway: String(p.gateway || "stripe"),
                        currency: String(p.currency || "USD"),
                        status: String(p.status || "pending"),
                        validatedAt: p.validatedAt ? new Date(p.validatedAt) : null,
                    });
                }
            }
        }

        // Collect all referenced product IDs to enrich with latest version & updateNotes (Opt 5)
        const allProductIds = Array.from(
            new Set(
                userOrders.flatMap((o) =>
                    ((o.items as Array<{ productId: string }>) || []).map(
                        (item) => item.productId
                    )
                )
            )
        ).filter((id) => ObjectId.isValid(id));

        const productMetaMap = new Map<
            string,
            {
                version?: string;
                fileType?: string;
                fileSize?: string;
                updateNotes?: unknown[];
            }
        >();

        if (allProductIds.length > 0) {
            const productDocs = await products
                .find(
                    { _id: { $in: allProductIds.map((id) => new ObjectId(id)) } },
                    {
                        projection: {
                            version: 1,
                            fileType: 1,
                            fileSize: 1,
                            updateNotes: 1,
                        },
                    }
                )
                .toArray();

            for (const doc of productDocs) {
                productMetaMap.set(doc._id.toString(), {
                    version: doc.version,
                    fileType: doc.fileType,
                    fileSize: doc.fileSize,
                    updateNotes: doc.updateNotes || [],
                });
            }
        }

        const enrichedOrders = userOrders.map((order) => ({
            ...order,
            payment: paymentMap.get(order._id.toString()) || null,
            items: ((order.items as Array<Record<string, unknown>>) || []).map(
                (item) => {
                    const meta = productMetaMap.get(String(item.productId));
                    return {
                        ...item,
                        version: meta?.version || "1.0.0",
                        fileType: meta?.fileType || "ZIP",
                        fileSize: meta?.fileSize || "",
                        updateNotes: meta?.updateNotes || [],
                    };
                }
            ),
        }));

        res.status(200).json({
            success: true,
            data: enrichedOrders,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 4. Authenticated Seller: Sales & 90/10 Earnings Ledger (Paid Orders Only)
 */
export const getSellerSales = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const sellerId = req.user!._id;
        const { page = "1", limit = "10" } = req.query as Record<
            string,
            string | undefined
        >;

        const currentPage = Math.max(1, parseInt(page || "1", 10) || 1);
        const pageSize = Math.min(50, Math.max(1, parseInt(limit || "10", 10) || 10));
        const skip = (currentPage - 1) * pageSize;

        const { orders } = getCollections();

        const pipelineBase = [
            {
                $match: {
                    paymentStatus: "paid",
                    "items.sellerId": sellerId,
                },
            },
            { $unwind: "$items" },
            {
                $match: {
                    "items.sellerId": sellerId,
                },
            },
        ];

        const [countResult, salesItems, summaryResult] = await Promise.all([
            orders.aggregate([...pipelineBase, { $count: "total" }]).toArray(),
            orders
                .aggregate([
                    ...pipelineBase,
                    { $sort: { createdAt: -1 } },
                    { $skip: skip },
                    { $limit: pageSize },
                    {
                        $project: {
                            _id: 1,
                            orderNumber: 1,
                            buyerEmail: 1,
                            purchaseDate: "$createdAt",
                            productId: "$items.productId",
                            productTitle: "$items.title",
                            thumbnail: "$items.thumbnail",
                            quantity: { $literal: 1 },
                            grossSale: "$items.grossAmount",
                            commission: "$items.platformCommission",
                            netEarnings: "$items.sellerNetEarnings",
                        },
                    },
                ])
                .toArray(),
            orders
                .aggregate([
                    ...pipelineBase,
                    {
                        $group: {
                            _id: null,
                            totalGrossSales: { $sum: "$items.grossAmount" },
                            totalCommission: { $sum: "$items.platformCommission" },
                            totalNetEarnings: { $sum: "$items.sellerNetEarnings" },
                            totalUnitsSold: { $sum: 1 },
                        },
                    },
                ])
                .toArray(),
        ]);

        const totalCount = countResult[0]?.total || 0;
        const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
        const summary = summaryResult[0] || {
            totalGrossSales: 0,
            totalCommission: 0,
            totalNetEarnings: 0,
            totalUnitsSold: 0,
        };

        res.status(200).json({
            success: true,
            data: salesItems,
            summary: {
                totalGrossSales: roundMoney(summary.totalGrossSales),
                totalCommission: roundMoney(summary.totalCommission),
                totalNetEarnings: roundMoney(summary.totalNetEarnings),
                totalUnitsSold: summary.totalUnitsSold,
            },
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
 * 5. Admin: Paginated Order Management (Read-Only Payment Status — NEVER manual paid override)
 */
export const getAdminOrders = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const {
            q,
            paymentStatus,
            orderStatus,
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
                { orderNumber: { $regex: safeRegex, $options: "i" } },
                { buyerEmail: { $regex: safeRegex, $options: "i" } },
            ];
        }

        if (paymentStatus && paymentStatus !== "all") {
            filterQuery.paymentStatus = paymentStatus;
        }

        if (orderStatus && orderStatus !== "all") {
            filterQuery.orderStatus = orderStatus;
        }

        const { orders } = getCollections();

        const [totalCount, items] = await Promise.all([
            orders.countDocuments(filterQuery),
            orders
                .find(filterQuery)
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
 * 6. Authenticated: Get Single Order Details (Owner Buyer or Admin only)
 */
export const getOrderById = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const id = String(req.params.id);
        if (!ObjectId.isValid(id)) {
            throw new ApiError(400, "Invalid order ID format.");
        }

        const { orders } = getCollections();
        const order = await orders.findOne({ _id: new ObjectId(id) });

        if (!order) {
            throw new ApiError(404, "Order not found.");
        }

        const user = req.user!;
        if (order.buyerId !== user._id && user.role !== "admin") {
            throw new ApiError(
                403,
                "Forbidden: You do not have permission to view this order."
            );
        }

        res.status(200).json({
            success: true,
            data: order,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 7. Protected Digital Asset Download (`GET /api/products/:id/download`)
 * Strictly verifies req.user._id owns a PAID order containing productId.
 */
export const downloadPurchasedProduct = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const productId = String(req.params.id);
        const buyerId = req.user!._id;

        if (!ObjectId.isValid(productId)) {
            throw new ApiError(400, "Invalid product ID format.");
        }

        const { orders, products } = getCollections();

        const paidOrder = await orders.findOne({
            buyerId,
            paymentStatus: "paid",
            "items.productId": productId,
        });

        if (!paidOrder) {
            throw new ApiError(
                403,
                "Forbidden: Download access requires a verified paid purchase of this product."
            );
        }

        const product = await products.findOne(
            { _id: new ObjectId(productId) },
            {
                projection: {
                    title: 1,
                    privateFileKey: 1,
                    fileType: 1,
                    fileSize: 1,
                    version: 1,
                    updateNotes: 1,
                },
            }
        );

        if (!product) {
            throw new ApiError(404, "Digital product file record not found.");
        }

        // Record recent download timestamp on the order for Buyer Dashboard
        await orders.updateOne(
            { _id: paidOrder._id },
            {
                $set: {
                    lastDownloadedAt: new Date(),
                    lastDownloadedProductId: productId,
                },
            }
        );

        const safeFileName = `${String(product.title)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")}-v${product.version || "1.0.0"}.${String(
            product.fileType || "zip"
        ).toLowerCase()}`;

        const rawKey = String(product.privateFileKey || "");
        const isExternalUrl = /^https?:\/\/.+/i.test(rawKey);

        res.status(200).json({
            success: true,
            message: "Download authorized.",
            data: {
                productId,
                orderNumber: paidOrder.orderNumber,
                title: product.title,
                fileName: safeFileName,
                fileType: product.fileType,
                fileSize: product.fileSize,
                version: product.version || "1.0.0",
                downloadUrl: isExternalUrl
                    ? rawKey
                    : `https://downloads.pixelmart.dev/${rawKey}`,
                authorizedAt: new Date().toISOString(),
            },
        });
    } catch (error) {
        next(error);
    }
};
