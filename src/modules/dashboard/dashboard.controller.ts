import type { Request, Response, NextFunction } from "express";
import { getCollections } from "../../config/db.js";

const roundMoney = (val: number): number => Math.round((val || 0) * 100) / 100;

const MONTH_NAMES = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
];

const formatMonthLabel = (year: number, month: number): string => {
    const name = MONTH_NAMES[Math.max(0, Math.min(11, month - 1))] || "N/A";
    return `${name} ${year}`;
};

/**
 * 1. Buyer Dashboard Analytics (Pure MongoDB Aggregation Pipelines)
 */
export const getBuyerDashboard = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const buyerId = req.user!._id;
        const { orders, reviews } = getCollections();

        const [
            orderStatsAgg,
            downloadableAgg,
            totalReviews,
            recentPurchases,
            recentDownloads,
        ] = await Promise.all([
            orders
                .aggregate<{ totalPurchases: number; totalSpent: number }>([
                    { $match: { buyerId, paymentStatus: "paid" } },
                    {
                        $group: {
                            _id: null,
                            totalPurchases: { $sum: 1 },
                            totalSpent: { $sum: "$totalAmount" },
                        },
                    },
                ])
                .toArray(),
            orders
                .aggregate<{ downloadableCount: number }>([
                    { $match: { buyerId, paymentStatus: "paid" } },
                    { $unwind: "$items" },
                    {
                        $group: {
                            _id: null,
                            uniqueProducts: { $addToSet: "$items.productId" },
                        },
                    },
                    {
                        $project: {
                            _id: 0,
                            downloadableCount: { $size: "$uniqueProducts" },
                        },
                    },
                ])
                .toArray(),
            reviews.countDocuments({ buyerId }),
            orders
                .find({ buyerId })
                .sort({ createdAt: -1 })
                .limit(5)
                .toArray(),
            orders
                .find({ buyerId, paymentStatus: "paid", lastDownloadedAt: { $ne: null } })
                .sort({ lastDownloadedAt: -1 })
                .limit(5)
                .toArray(),
        ]);

        const orderStats = orderStatsAgg[0] || { totalPurchases: 0, totalSpent: 0 };
        const downloadableCount = downloadableAgg[0]?.downloadableCount || 0;

        res.status(200).json({
            success: true,
            data: {
                stats: {
                    totalPurchases: orderStats.totalPurchases,
                    totalSpent: roundMoney(orderStats.totalSpent),
                    downloadableCount,
                    totalReviews,
                },
                recentPurchases,
                recentDownloads,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 2. Seller Dashboard Analytics (Pure MongoDB Aggregation Pipelines)
 */
export const getSellerDashboard = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const sellerId = req.user!._id;
        const { products, orders } = getCollections();

        const [productStatsAgg, salesStatsAgg, monthlySalesAgg, bestSellingProducts] =
            await Promise.all([
                products
                    .aggregate<{
                        totalProducts: number;
                        approvedProducts: number;
                        pendingProducts: number;
                        rejectedProducts: number;
                        ratedSum: number;
                        ratedCount: number;
                    }>([
                        { $match: { sellerId } },
                        {
                            $group: {
                                _id: null,
                                totalProducts: { $sum: 1 },
                                approvedProducts: {
                                    $sum: {
                                        $cond: [{ $eq: ["$status", "approved"] }, 1, 0],
                                    },
                                },
                                pendingProducts: {
                                    $sum: {
                                        $cond: [{ $eq: ["$status", "pending"] }, 1, 0],
                                    },
                                },
                                rejectedProducts: {
                                    $sum: {
                                        $cond: [{ $eq: ["$status", "rejected"] }, 1, 0],
                                    },
                                },
                                ratedSum: {
                                    $sum: {
                                        $cond: [
                                            { $gt: ["$reviewCount", 0] },
                                            "$averageRating",
                                            0,
                                        ],
                                    },
                                },
                                ratedCount: {
                                    $sum: {
                                        $cond: [{ $gt: ["$reviewCount", 0] }, 1, 0],
                                    },
                                },
                            },
                        },
                    ])
                    .toArray(),
                orders
                    .aggregate<{
                        totalSales: number;
                        grossSales: number;
                        platformCommission: number;
                        netEarnings: number;
                    }>([
                        {
                            $match: {
                                paymentStatus: "paid",
                                "items.sellerId": sellerId,
                            },
                        },
                        { $unwind: "$items" },
                        { $match: { "items.sellerId": sellerId } },
                        {
                            $group: {
                                _id: null,
                                totalSales: { $sum: 1 },
                                grossSales: { $sum: "$items.grossAmount" },
                                platformCommission: { $sum: "$items.platformCommission" },
                                netEarnings: { $sum: "$items.sellerNetEarnings" },
                            },
                        },
                    ])
                    .toArray(),
                orders
                    .aggregate<{
                        _id: { year: number; month: number };
                        sales: number;
                        grossSales: number;
                        netEarnings: number;
                    }>([
                        {
                            $match: {
                                paymentStatus: "paid",
                                "items.sellerId": sellerId,
                            },
                        },
                        { $unwind: "$items" },
                        { $match: { "items.sellerId": sellerId } },
                        {
                            $group: {
                                _id: {
                                    year: { $year: "$createdAt" },
                                    month: { $month: "$createdAt" },
                                },
                                sales: { $sum: 1 },
                                grossSales: { $sum: "$items.grossAmount" },
                                netEarnings: { $sum: "$items.sellerNetEarnings" },
                            },
                        },
                        { $sort: { "_id.year": 1, "_id.month": 1 } },
                        { $limit: 12 },
                    ])
                    .toArray(),
                products
                    .find(
                        { sellerId, status: "approved" },
                        { projection: { privateFileKey: 0 } }
                    )
                    .sort({ totalSales: -1, averageRating: -1 })
                    .limit(5)
                    .toArray(),
            ]);

        const pStats = productStatsAgg[0] || {
            totalProducts: 0,
            approvedProducts: 0,
            pendingProducts: 0,
            rejectedProducts: 0,
            ratedSum: 0,
            ratedCount: 0,
        };
        const sStats = salesStatsAgg[0] || {
            totalSales: 0,
            grossSales: 0,
            platformCommission: 0,
            netEarnings: 0,
        };

        const avgRating =
            pStats.ratedCount > 0
                ? Math.round((pStats.ratedSum / pStats.ratedCount) * 10) / 10
                : 0;

        const monthlySalesChart = monthlySalesAgg.map((row) => ({
            month: `${row._id.year}-${String(row._id.month).padStart(2, "0")}`,
            label: formatMonthLabel(row._id.year, row._id.month),
            sales: row.sales,
            grossSales: roundMoney(row.grossSales),
            netEarnings: roundMoney(row.netEarnings),
        }));

        res.status(200).json({
            success: true,
            data: {
                stats: {
                    totalProducts: pStats.totalProducts,
                    approvedProducts: pStats.approvedProducts,
                    pendingProducts: pStats.pendingProducts,
                    rejectedProducts: pStats.rejectedProducts,
                    totalSales: sStats.totalSales,
                    grossSales: roundMoney(sStats.grossSales),
                    platformCommission: roundMoney(sStats.platformCommission),
                    netEarnings: roundMoney(sStats.netEarnings),
                    avgRating,
                },
                monthlySalesChart,
                bestSellingProducts,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 3. Admin Dashboard Analytics (Pure MongoDB Aggregation Pipelines)
 */
export const getAdminDashboard = async (
    _req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { users, products, orders } = getCollections();

        const [
            userStatsAgg,
            productStatsAgg,
            orderStatsAgg,
            monthlySalesRevenueAgg,
            userRegistrationAgg,
            categoryDistributionAgg,
        ] = await Promise.all([
            users
                .aggregate<{
                    totalUsers: number;
                    totalBuyers: number;
                    totalSellers: number;
                    totalAdmins: number;
                    pendingSellerApplications: number;
                }>([
                    {
                        $group: {
                            _id: null,
                            totalUsers: { $sum: 1 },
                            totalBuyers: {
                                $sum: { $cond: [{ $eq: ["$role", "buyer"] }, 1, 0] },
                            },
                            totalSellers: {
                                $sum: { $cond: [{ $eq: ["$role", "seller"] }, 1, 0] },
                            },
                            totalAdmins: {
                                $sum: { $cond: [{ $eq: ["$role", "admin"] }, 1, 0] },
                            },
                            pendingSellerApplications: {
                                $sum: {
                                    $cond: [
                                        { $eq: ["$sellerApplication.status", "pending"] },
                                        1,
                                        0,
                                    ],
                                },
                            },
                        },
                    },
                ])
                .toArray(),
            products
                .aggregate<{
                    totalProducts: number;
                    approvedProducts: number;
                    pendingApprovals: number;
                    rejectedProducts: number;
                }>([
                    {
                        $group: {
                            _id: null,
                            totalProducts: { $sum: 1 },
                            approvedProducts: {
                                $sum: {
                                    $cond: [{ $eq: ["$status", "approved"] }, 1, 0],
                                },
                            },
                            pendingApprovals: {
                                $sum: {
                                    $cond: [{ $eq: ["$status", "pending"] }, 1, 0],
                                },
                            },
                            rejectedProducts: {
                                $sum: {
                                    $cond: [{ $eq: ["$status", "rejected"] }, 1, 0],
                                },
                            },
                        },
                    },
                ])
                .toArray(),
            orders
                .aggregate<{
                    totalOrders: number;
                    paidOrders: number;
                    verifiedGrossRevenue: number;
                }>([
                    {
                        $group: {
                            _id: null,
                            totalOrders: { $sum: 1 },
                            paidOrders: {
                                $sum: {
                                    $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0],
                                },
                            },
                            verifiedGrossRevenue: {
                                $sum: {
                                    $cond: [
                                        { $eq: ["$paymentStatus", "paid"] },
                                        "$totalAmount",
                                        0,
                                    ],
                                },
                            },
                        },
                    },
                ])
                .toArray(),
            orders
                .aggregate<{
                    _id: { year: number; month: number };
                    orders: number;
                    revenue: number;
                }>([
                    { $match: { paymentStatus: "paid" } },
                    {
                        $group: {
                            _id: {
                                year: { $year: "$createdAt" },
                                month: { $month: "$createdAt" },
                            },
                            orders: { $sum: 1 },
                            revenue: { $sum: "$totalAmount" },
                        },
                    },
                    { $sort: { "_id.year": 1, "_id.month": 1 } },
                    { $limit: 12 },
                ])
                .toArray(),
            users
                .aggregate<{
                    _id: { year: number; month: number };
                    registrations: number;
                }>([
                    { $match: { createdAt: { $type: "date" } } },
                    {
                        $group: {
                            _id: {
                                year: { $year: "$createdAt" },
                                month: { $month: "$createdAt" },
                            },
                            registrations: { $sum: 1 },
                        },
                    },
                    { $sort: { "_id.year": 1, "_id.month": 1 } },
                    { $limit: 12 },
                ])
                .toArray(),
            products
                .aggregate<{
                    _id: string;
                    count: number;
                    totalSales: number;
                }>([
                    { $match: { status: "approved" } },
                    {
                        $group: {
                            _id: "$categoryName",
                            count: { $sum: 1 },
                            totalSales: { $sum: "$totalSales" },
                        },
                    },
                    { $sort: { count: -1 } },
                ])
                .toArray(),
        ]);

        const uStats = userStatsAgg[0] || {
            totalUsers: 0,
            totalBuyers: 0,
            totalSellers: 0,
            totalAdmins: 0,
            pendingSellerApplications: 0,
        };
        const pStats = productStatsAgg[0] || {
            totalProducts: 0,
            approvedProducts: 0,
            pendingApprovals: 0,
            rejectedProducts: 0,
        };
        const oStats = orderStatsAgg[0] || {
            totalOrders: 0,
            paidOrders: 0,
            verifiedGrossRevenue: 0,
        };

        res.status(200).json({
            success: true,
            data: {
                stats: {
                    ...uStats,
                    ...pStats,
                    totalOrders: oStats.totalOrders,
                    paidOrders: oStats.paidOrders,
                    verifiedGrossRevenue: roundMoney(oStats.verifiedGrossRevenue),
                },
                monthlySalesRevenueChart: monthlySalesRevenueAgg.map((row) => ({
                    month: `${row._id.year}-${String(row._id.month).padStart(2, "0")}`,
                    label: formatMonthLabel(row._id.year, row._id.month),
                    orders: row.orders,
                    revenue: roundMoney(row.revenue),
                })),
                userRegistrationChart: userRegistrationAgg.map((row) => ({
                    month: `${row._id.year}-${String(row._id.month).padStart(2, "0")}`,
                    label: formatMonthLabel(row._id.year, row._id.month),
                    registrations: row.registrations,
                })),
                categoryDistributionChart: categoryDistributionAgg.map((row) => ({
                    category: row._id || "Uncategorized",
                    count: row.count,
                    totalSales: row.totalSales,
                })),
            },
        });
    } catch (error) {
        next(error);
    }
};
