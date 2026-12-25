import { MongoClient, Db, Collection } from "mongodb";
import dotenv from "dotenv";

dotenv.config();

const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME || "pixelmart";

if (!uri) {
    throw new Error("FATAL: MONGODB_URI is missing in environment variables.");
}

const client = new MongoClient(uri);
let dbInstance: Db | null = null;
let connectPromise: Promise<Db> | null = null;

export const connectDB = async (): Promise<Db> => {
    if (dbInstance) return dbInstance;
    if (connectPromise) return connectPromise;

    connectPromise = (async () => {
        await client.connect();
        const db = client.db(dbName);
        await createDatabaseIndexes(db).catch((err) => {
            console.warn("Index verification warning:", err instanceof Error ? err.message : err);
        });
        dbInstance = db;
        console.log(`Connected to MongoDB (${dbName}) & verified indexes.`);
        return db;
    })();

    try {
        return await connectPromise;
    } catch (err) {
        connectPromise = null;
        throw err;
    }
};

export const getDB = (): Db => {
    if (!dbInstance) {
        throw new Error("Database not initialized. Call connectDB() first.");
    }
    return dbInstance;
};

// Strongly typed helper for our strictly 6 core collections
export const getCollections = () => {
    const db = getDB();
    return {
        users: db.collection("users"),
        categories: db.collection("categories"),
        products: db.collection("products"),
        orders: db.collection("orders"),
        payments: db.collection("payments"),
        reviews: db.collection("reviews"),
    };
};

const createDatabaseIndexes = async (db: Db): Promise<void> => {
    // 1. Users indexes
    await db.collection("users").createIndex({ email: 1 }, { unique: true });
    await db.collection("users").createIndex({ role: 1, status: 1 });
    await db.collection("users").createIndex({ "sellerApplication.status": 1 });

    // 2. Categories indexes
    await db.collection("categories").createIndex({ slug: 1 }, { unique: true });
    await db.collection("categories").createIndex({ isActive: 1 });

    // 3. Products indexes (Full-text search + Compound filtering + Sorting)
    await db.collection("products").createIndex(
        { title: "text", shortDescription: "text", tags: "text" },
        { name: "product_text_search" }
    );
    await db.collection("products").createIndex({ status: 1, categoryId: 1, price: 1 });
    await db.collection("products").createIndex({ status: 1, totalSales: -1 });
    await db.collection("products").createIndex({ sellerId: 1, status: 1 });

    // 4. Orders indexes
    await db.collection("orders").createIndex({ orderNumber: 1 }, { unique: true });
    await db.collection("orders").createIndex({ buyerId: 1, createdAt: -1 });
    await db.collection("orders").createIndex({ "items.sellerId": 1, paymentStatus: 1 });

    // 5. Payments indexes
    await db.collection("payments").createIndex({ transactionId: 1 }, { unique: true });
    await db.collection("payments").createIndex({ orderId: 1 });
    await db.collection("payments").createIndex({ status: 1, validatedAt: -1 });

    // 6. Reviews indexes (Unique compound index prevents duplicate reviews per product)
    await db.collection("reviews").createIndex({ productId: 1, buyerId: 1 }, { unique: true });
    await db.collection("reviews").createIndex({ productId: 1, createdAt: -1 });
    await db.collection("reviews").createIndex({ sellerId: 1 });
};