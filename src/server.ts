import dotenv from "dotenv";
dotenv.config();

import app from "./app.js";
import { connectDB } from "./config/db.js";

const PORT = Number(process.env.PORT) || 5000;

const startServer = async (): Promise<void> => {
    try {
        await connectDB();

        const server = app.listen(PORT, () => {
            console.log(`PixelMart Server listening on http://localhost:${PORT}`);
        });

        // Graceful shutdown for production container restarts (Render)
        const shutdown = () => {
            console.log("Shutting down server gracefully...");
            server.close(() => {
                process.exit(0);
            });
        };

        process.on("SIGINT", shutdown);
        process.on("SIGTERM", shutdown);
    } catch (error) {
        console.error("Failed to start PixelMart server:", error);
        process.exit(1);
    }
};

startServer();