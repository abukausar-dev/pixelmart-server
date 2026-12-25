import express from "express";
import type { Application, Request, Response } from "express";
import cors from "cors";
import { notFoundHandler, globalErrorHandler } from "./middlewares/error.middleware.js";
import { verifyAdmin, verifyToken } from "./middlewares/auth.middleware.js";
import { connectDB } from "./config/db.js";
import productRoutes from "./modules/product/product.routes.js";
import categoryRoutes from "./modules/category/category.routes.js";
import userRoutes from "./modules/user/user.routes.js";
import reviewRoutes from "./modules/review/review.routes.js";
import orderRoutes from "./modules/order/order.routes.js";
import paymentRoutes from "./modules/payment/payment.routes.js";
import dashboardRoutes from "./modules/dashboard/dashboard.routes.js";
import aiRoutes from "./modules/ai/ai.routes.js";

const app: Application = express();

// Normalize allowed origins to prevent trailing-slash CORS mismatches in production
const allowedOrigins = [
    "http://localhost:3000",
    process.env.CLIENT_URL,
]
    .filter((origin): origin is string => Boolean(origin))
    .map((origin) => origin.replace(/\/$/, ""));

app.use(
    cors({
        origin: (origin, callback) => {
            // Allow server-to-server tools (Postman, Stripe/SSLCommerz webhooks) with no origin
            if (!origin) return callback(null, true);

            const normalizedOrigin = origin.replace(/\/$/, "");
            if (allowedOrigins.includes(normalizedOrigin)) {
                return callback(null, true);
            }

            return callback(new Error(`CORS blocked for origin: ${origin}`));
        },
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
    })
);

// Parse JSON payloads
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// Root & Health Check endpoints (prevents Render cold-start 404/504 issues)
app.get("/", (_req: Request, res: Response) => {
    res.status(200).json({
        success: true,
        message: "PixelMart API Server is running.",
        timestamp: new Date().toISOString(),
    });
});

app.get("/api/health", (_req: Request, res: Response) => {
    res.status(200).json({
        success: true,
        status: "healthy",
        uptime: process.uptime(),
    });
});

// Ensure MongoDB connection is initialized on serverless cold starts (Vercel Functions)
app.use("/api", async (_req: Request, _res: Response, next) => {
    try {
        await connectDB();
        next();
    } catch (error) {
        next(error);
    }
});

// Protected middleware smoke-test routes
app.get("/api/auth-check", verifyToken, (req: Request, res: Response) => {
    res.status(200).json({ success: true, user: req.user });
});

app.get("/api/admin-check", verifyToken, verifyAdmin, (req: Request, res: Response) => {
    res.status(200).json({ success: true, message: "Welcome Admin", user: req.user });
});

// Modular feature routes 
app.use("/api/categories", categoryRoutes);
app.use("/api/products", productRoutes);
app.use("/api/users", userRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/ai", aiRoutes);

// 404 & Global Error Handlers (must always be registered last)
app.use(notFoundHandler);
app.use(globalErrorHandler);

export default app;