import type {  Request, Response, NextFunction } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { getCollections } from "../config/db.js";
import { ApiError } from "./error.middleware.js";
import { type UserRole } from "../types/express.types.js";

const betterAuthUrl = (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/$/, "");

// Lazy-loaded & cached JWKS fetcher from BetterAuth's public key endpoint
const JWKS = createRemoteJWKSet(new URL(`${betterAuthUrl}/api/auth/jwks`));

/**
 * 1. verifyToken:
 * - Extracts Bearer token from Authorization header
 * - Verifies cryptographic signature & expiration via BetterAuth JWKS
 * - Loads live user record from MongoDB (never trusts client-provided role/ID)
 * - Blocks suspended users immediately
 */
export const verifyToken = async (
    req: Request,
    _res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            throw new ApiError(401, "Unauthorized: Missing or malformed Bearer token.");
        }

        const token = authHeader.split(" ")[1];
        if (!token) {
            throw new ApiError(401, "Unauthorized: Authentication token is empty.");
        }

        // Verify JWT signature and expiration
        let payload: Record<string, unknown>;
        try {
            const verified = await jwtVerify(token, JWKS);
            payload = verified.payload as Record<string, unknown>;
        } catch (jwtError: any) {
            if (jwtError?.code === "ERR_JWT_EXPIRED") {
                throw new ApiError(401, "Unauthorized: Token has expired. Please log in again.");
            }
            throw new ApiError(401, "Unauthorized: Invalid authentication token.");
        }

        const email = payload.email as string | undefined;
        if (!email) {
            throw new ApiError(401, "Unauthorized: Token payload missing user identity.");
        }

        // Fetch authoritative user record from MongoDB
        const { users } = getCollections();
        const dbUser = await users.findOne({ email: email.toLowerCase() });

        if (!dbUser) {
            throw new ApiError(401, "Unauthorized: User account does not exist.");
        }

        // Enforce Admin Block rule across all protected endpoints
        if (dbUser.status === "blocked") {
            throw new ApiError(
                403,
                "Forbidden: Your account has been blocked by an administrator."
            );
        }

        // Attach trusted identity to request object
        req.user = {
            _id: dbUser._id.toString(),
            email: dbUser.email,
            name: dbUser.name,
            role: (dbUser.role as UserRole) || "buyer",
            status: dbUser.status || "active",
        };

        next();
    } catch (error) {
        next(error);
    }
};

/**
 * 2. Generic Role Authorization Factory
 */
export const authorizeRoles = (...allowedRoles: UserRole[]) => {
    return (req: Request, _res: Response, next: NextFunction): void => {
        if (!req.user) {
            return next(new ApiError(401, "Unauthorized: Authentication required."));
        }

        if (!allowedRoles.includes(req.user.role)) {
            return next(
                new ApiError(
                    403,
                    `Forbidden: Access denied. Allowed roles: ${allowedRoles.join(", ")}.`
                )
            );
        }

        next();
    };
};

// 3. Dedicated Role Middlewares (Challenge 4 Requirement)
export const verifyAdmin = authorizeRoles("admin");
export const verifySeller = authorizeRoles("seller");
export const verifyBuyer = authorizeRoles("buyer");