import { type Request, type Response, type NextFunction } from "express";

export class ApiError extends Error {
    public statusCode: number;
    public isOperational: boolean;

    constructor(statusCode: number, message: string, isOperational = true) {
        super(message);
        this.statusCode = statusCode;
        this.isOperational = isOperational;
        Error.captureStackTrace(this, this.constructor);
    }
}

// Handles unknown API endpoints cleanly instead of HTML 404
export const notFoundHandler = (
    req: Request,
    _res: Response,
    next: NextFunction
): void => {
    next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
};

// Centralized error formatter for all synchronous & async errors
export const globalErrorHandler = (
    err: any,
    _req: Request,
    res: Response,
    _next: NextFunction
): void => {
    let statusCode = err.statusCode || 500;
    let message = err.message || "Internal Server Error";

    // Handle MongoDB Duplicate Key Error (e.g., duplicate email or duplicate review)
    if (err.code === 11000) {
        statusCode = 409;
        const duplicateField = Object.keys(err.keyPattern || {})[0] || "field";
        message = `Duplicate value error: ${duplicateField} already exists.`;
    }

    // Handle invalid MongoDB ObjectId format
    if (err.name === "BSONError" || err.message?.includes("ObjectId")) {
        statusCode = 400;
        message = "Invalid resource ID format.";
    }

    res.status(statusCode).json({
        success: false,
        message,
        ...(process.env.NODE_ENV === "development" && { stack: err.stack }),
    });
};