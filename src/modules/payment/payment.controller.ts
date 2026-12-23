import type { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { ObjectId } from "mongodb";
import { getCollections } from "../../config/db.js";
import { ApiError } from "../../middlewares/error.middleware.js";
import { calculateOrderPricing } from "../order/order.controller.js";

const STRIPE_API_BASE = "https://api.stripe.com/v1";

const escapeRegex = (text: string): string =>
    text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getStripeSecretKey = (): string => {
    const key = process.env.STRIPE_SECRET_KEY?.trim();
    if (!key) {
        throw new ApiError(
            503,
            "Stripe payment gateway is not configured on the server (missing STRIPE_SECRET_KEY)."
        );
    }
    return key;
};

const getClientBaseUrl = (): string =>
    (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/$/, "");

interface StripeSessionResponse {
    id: string;
    url?: string | null;
    status?: string;
    payment_status?: string;
    payment_intent?: string | { id: string } | null;
    amount_total?: number | null;
    currency?: string | null;
    metadata?: Record<string, string>;
    error?: { message?: string };
}

/**
 * 1. Authenticated: Initiate Backend-Verified Stripe Checkout Session
 * Recomputes authoritative cart + coupon pricing on server, creates pending order
 * & pending payment log, and returns the hosted Stripe Checkout URL.
 */
export const createStripeCheckoutSession = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const stripeKey = getStripeSecretKey();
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

        if (pricing.totalAmount < 0.5) {
            throw new ApiError(
                400,
                "Order total must be at least $0.50 to initiate Stripe Checkout."
            );
        }

        const orderNumber = `PM-${Date.now().toString(36).toUpperCase()}-${crypto
            .randomBytes(2)
            .toString("hex")
            .toUpperCase()}`;

        const now = new Date();
        const orderDoc = {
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

        const { orders, payments } = getCollections();
        const orderInsert = await orders.insertOne(orderDoc);
        const orderId = orderInsert.insertedId.toString();

        const clientUrl = getClientBaseUrl();
        const form = new URLSearchParams();
        form.append("mode", "payment");
        form.append("customer_email", buyer.email);
        form.append(
            "success_url",
            `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}&order_id=${orderId}`
        );
        form.append(
            "cancel_url",
            `${clientUrl}/payment/cancelled?order_id=${orderId}`
        );
        form.append("metadata[orderId]", orderId);
        form.append("metadata[orderNumber]", orderNumber);
        form.append("metadata[buyerId]", buyer._id);

        pricing.items.forEach((item, index) => {
            const unitAmountCents = Math.max(50, Math.round(item.grossAmount * 100));
            form.append(
                `line_items[${index}][price_data][currency]`,
                "usd"
            );
            form.append(
                `line_items[${index}][price_data][unit_amount]`,
                String(unitAmountCents)
            );
            form.append(
                `line_items[${index}][price_data][product_data][name]`,
                item.title
            );
            form.append(
                `line_items[${index}][price_data][product_data][description]`,
                `${item.fileType} Digital Asset${
                    pricing.couponCode ? ` (Coupon: ${pricing.couponCode})` : ""
                }`
            );
            if (item.thumbnail && /^https?:\/\//i.test(item.thumbnail)) {
                form.append(
                    `line_items[${index}][price_data][product_data][images][0]`,
                    item.thumbnail
                );
            }
            form.append(`line_items[${index}][quantity]`, "1");
        });

        const stripeRes = await fetch(`${STRIPE_API_BASE}/checkout/sessions`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${stripeKey}`,
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: form.toString(),
        });

        const stripeData = (await stripeRes.json()) as StripeSessionResponse;

        if (!stripeRes.ok || !stripeData.id || !stripeData.url) {
            // Rollback pending order if Stripe session failed to initialize
            await orders.updateOne(
                { _id: orderInsert.insertedId },
                {
                    $set: {
                        paymentStatus: "failed",
                        orderStatus: "cancelled",
                        updatedAt: new Date(),
                    },
                }
            );
            throw new ApiError(
                502,
                stripeData.error?.message ||
                    "Failed to initialize Stripe Checkout session."
            );
        }

        // Create sanitized payment log (NEVER stores card data or secrets)
        await payments.insertOne({
            orderId,
            orderNumber,
            buyerId: buyer._id,
            buyerEmail: buyer.email,
            gateway: "stripe",
            transactionId: stripeData.id,
            amount: pricing.totalAmount,
            currency: "USD",
            status: "pending",
            gatewayMeta: {
                checkoutSessionId: stripeData.id,
                mode: "payment",
            },
            validatedAt: null,
            createdAt: now,
            updatedAt: now,
        });

        res.status(201).json({
            success: true,
            message: "Stripe Checkout session created.",
            data: {
                checkoutUrl: stripeData.url,
                sessionId: stripeData.id,
                orderId,
                orderNumber,
                totalAmount: pricing.totalAmount,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 2. Authenticated: Verify Stripe Checkout Session Strictly on Backend
 * - Fetches authoritative session status directly from Stripe API
 * - Atomically marks order paid + increments products.totalSales + coupon usedCount ONCE
 * - Records sanitized validation metadata in payments collection
 */
export const verifyStripeSession = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const stripeKey = getStripeSecretKey();
        const buyerId = req.user!._id;
        const sessionId = String(req.body?.sessionId || "").trim();

        if (!sessionId || !sessionId.startsWith("cs_")) {
            throw new ApiError(400, "Valid Stripe Checkout session ID is required.");
        }

        const { orders, payments, products, categories } = getCollections();

        const paymentRecord = await payments.findOne({ transactionId: sessionId });
        if (!paymentRecord) {
            throw new ApiError(404, "Payment transaction record not found.");
        }

        if (paymentRecord.buyerId !== buyerId && req.user!.role !== "admin") {
            throw new ApiError(
                403,
                "Forbidden: You cannot verify another user's payment session."
            );
        }

        // Authoritative verification directly against Stripe REST API
        const stripeRes = await fetch(
            `${STRIPE_API_BASE}/checkout/sessions/${encodeURIComponent(sessionId)}`,
            {
                method: "GET",
                headers: {
                    Authorization: `Bearer ${stripeKey}`,
                },
            }
        );

        const stripeSession = (await stripeRes.json()) as StripeSessionResponse;

        if (!stripeRes.ok || !stripeSession.id) {
            throw new ApiError(
                502,
                stripeSession.error?.message || "Failed to verify session with Stripe."
            );
        }

        const now = new Date();
        const paymentIntentId =
            typeof stripeSession.payment_intent === "string"
                ? stripeSession.payment_intent
                : stripeSession.payment_intent?.id || null;

        const sanitizedMeta = {
            checkoutSessionId: stripeSession.id,
            paymentIntentId,
            stripePaymentStatus: stripeSession.payment_status || "unknown",
            stripeSessionStatus: stripeSession.status || "unknown",
            amountTotalCents: stripeSession.amount_total ?? null,
            currency: (stripeSession.currency || "usd").toUpperCase(),
        };

        const orderObjId = new ObjectId(String(paymentRecord.orderId));

        if (stripeSession.payment_status === "paid") {
            // Atomic idempotency check: only transitions & increments sales ONCE
            const updatedOrder = await orders.findOneAndUpdate(
                { _id: orderObjId, paymentStatus: { $ne: "paid" } },
                {
                    $set: {
                        paymentStatus: "paid",
                        orderStatus: "completed",
                        paidAt: now,
                        updatedAt: now,
                    },
                },
                { returnDocument: "after" }
            );

            await payments.updateOne(
                { _id: paymentRecord._id },
                {
                    $set: {
                        status: "paid",
                        gatewayMeta: sanitizedMeta,
                        validatedAt: now,
                        updatedAt: now,
                    },
                }
            );

            if (updatedOrder) {
                const purchasedItems =
                    (updatedOrder.items as Array<{ productId: string }>) || [];
                const productObjectIds = purchasedItems
                    .map((i) => i.productId)
                    .filter((id) => ObjectId.isValid(id))
                    .map((id) => new ObjectId(id));

                if (productObjectIds.length > 0) {
                    await products.updateMany(
                        { _id: { $in: productObjectIds } },
                        {
                            $inc: { totalSales: 1 },
                            $set: { updatedAt: now },
                        }
                    );
                }

                if (updatedOrder.couponCode) {
                    await categories.updateOne(
                        { "coupons.code": updatedOrder.couponCode },
                        { $inc: { "coupons.$.usedCount": 1 } }
                    );
                }
            }

            const finalOrder =
                updatedOrder || (await orders.findOne({ _id: orderObjId }));

            res.status(200).json({
                success: true,
                message: "Payment verified and digital assets unlocked.",
                data: {
                    paymentStatus: "paid",
                    transactionId: sessionId,
                    order: finalOrder,
                },
            });
            return;
        }

        // Not paid -> mark failed or expired cleanly
        const failedStatus =
            stripeSession.status === "expired" ? "cancelled" : "failed";

        await Promise.all([
            payments.updateOne(
                { _id: paymentRecord._id },
                {
                    $set: {
                        status: failedStatus,
                        gatewayMeta: sanitizedMeta,
                        validatedAt: now,
                        updatedAt: now,
                    },
                }
            ),
            orders.updateOne(
                { _id: orderObjId, paymentStatus: { $ne: "paid" } },
                {
                    $set: {
                        paymentStatus: failedStatus,
                        orderStatus: "cancelled",
                        updatedAt: now,
                    },
                }
            ),
        ]);

        res.status(200).json({
            success: false,
            message: "Payment was not completed.",
            data: {
                paymentStatus: failedStatus,
                transactionId: sessionId,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 3. Authenticated: Mark Unpaid Order as Cancelled (from /payment/cancelled)
 */
export const markPaymentCancelled = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const buyerId = req.user!._id;
        const orderId = String(req.body?.orderId || "").trim();

        if (!ObjectId.isValid(orderId)) {
            throw new ApiError(400, "Invalid order ID format.");
        }

        const { orders, payments } = getCollections();
        const existingOrder = await orders.findOne({ _id: new ObjectId(orderId) });

        if (!existingOrder) {
            throw new ApiError(404, "Order not found.");
        }

        if (existingOrder.buyerId !== buyerId) {
            throw new ApiError(403, "Forbidden: Cannot cancel another user's order.");
        }

        if (existingOrder.paymentStatus === "paid") {
            throw new ApiError(400, "Paid orders cannot be cancelled.");
        }

        const now = new Date();
        await Promise.all([
            orders.updateOne(
                { _id: new ObjectId(orderId), paymentStatus: { $ne: "paid" } },
                {
                    $set: {
                        paymentStatus: "cancelled",
                        orderStatus: "cancelled",
                        updatedAt: now,
                    },
                }
            ),
            payments.updateMany(
                { orderId, status: "pending" },
                {
                    $set: {
                        status: "cancelled",
                        updatedAt: now,
                    },
                }
            ),
        ]);

        res.status(200).json({
            success: true,
            message: "Order marked as cancelled.",
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 4. Admin: Paginated Payment Audit Logs (Sanitized Validation Details Only)
 */
export const getAdminPayments = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const {
            q,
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
                { transactionId: { $regex: safeRegex, $options: "i" } },
                { orderNumber: { $regex: safeRegex, $options: "i" } },
                { buyerEmail: { $regex: safeRegex, $options: "i" } },
            ];
        }

        if (status && status !== "all") {
            filterQuery.status = status;
        }

        const { payments } = getCollections();

        const [totalCount, items] = await Promise.all([
            payments.countDocuments(filterQuery),
            payments
                .find(filterQuery, {
                    projection: {
                        orderId: 1,
                        orderNumber: 1,
                        buyerId: 1,
                        buyerEmail: 1,
                        gateway: 1,
                        transactionId: 1,
                        amount: 1,
                        currency: 1,
                        status: 1,
                        gatewayMeta: 1,
                        validatedAt: 1,
                        createdAt: 1,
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
