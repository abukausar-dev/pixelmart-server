import type { Request, Response, NextFunction } from "express";
import { getCollections } from "../../config/db.js";
import { ApiError } from "../../middlewares/error.middleware.js";

interface CatalogProduct {
    _id: string;
    title: string;
    categoryName: string;
    categorySlug: string;
    shortDescription: string;
    thumbnail: string;
    sellerId: string;
    sellerName: string;
    fileType: string;
    fileSize: string;
    version: string;
    price: number;
    discountPrice?: number | null;
    effectivePrice: number;
    tags: string[];
    averageRating: number;
    reviewCount: number;
    totalSales: number;
}

interface ActiveCouponContext {
    code: string;
    discountPercent: number;
    categoryName: string;
    expiresAt?: string | null;
}

interface CreatorContext {
    id: string;
    name: string;
    storeName: string;
    isVerified: boolean;
}

interface MarketplaceContext {
    products: CatalogProduct[];
    categories: string[];
    activeCoupons: ActiveCouponContext[];
    creators: CreatorContext[];
    totalVerifiedReviews: number;
}

interface ChatMessageInput {
    role: "user" | "assistant";
    content: string;
}

interface AiChatParsed {
    reply: string;
    recommendedProductIds: string[];
}

/**
 * Loads live public marketplace context from MongoDB across approved products,
 * active categories & coupons, verified creators, and review stats.
 */
const loadMarketplaceContext = async (): Promise<MarketplaceContext> => {
    const { products, categories, users, reviews } = getCollections();
    const now = new Date();

    const [rawProducts, rawCategories, rawSellers, totalVerifiedReviews] =
        await Promise.all([
            products
                .find(
                    { status: "approved" },
                    {
                        projection: {
                            title: 1,
                            categoryName: 1,
                            categorySlug: 1,
                            shortDescription: 1,
                            thumbnail: 1,
                            sellerId: 1,
                            sellerName: 1,
                            fileType: 1,
                            fileSize: 1,
                            version: 1,
                            price: 1,
                            discountPrice: 1,
                            tags: 1,
                            averageRating: 1,
                            reviewCount: 1,
                            totalSales: 1,
                        },
                    }
                )
                .sort({ totalSales: -1, averageRating: -1 })
                .limit(60)
                .toArray(),
            categories
                .find(
                    { isActive: true },
                    { projection: { name: 1, coupons: 1 } }
                )
                .toArray(),
            users
                .find(
                    { role: "seller", status: { $ne: "blocked" } },
                    {
                        projection: {
                            name: 1,
                            sellerApplication: 1,
                            sellerVerification: 1,
                        },
                    }
                )
                .limit(30)
                .toArray(),
            reviews.countDocuments({ isHidden: { $ne: true } }),
        ]);

    const catalogProducts: CatalogProduct[] = rawProducts.map((p) => {
        const regularPrice = Number(p.price) || 0;
        const discount =
            typeof p.discountPrice === "number" && p.discountPrice > 0
                ? p.discountPrice
                : null;
        return {
            _id: p._id.toString(),
            title: String(p.title || ""),
            categoryName: String(p.categoryName || ""),
            categorySlug: String(p.categorySlug || ""),
            shortDescription: String(p.shortDescription || ""),
            thumbnail: String(p.thumbnail || ""),
            sellerId: String(p.sellerId || ""),
            sellerName: String(p.sellerName || ""),
            fileType: String(p.fileType || "ZIP"),
            fileSize: String(p.fileSize || ""),
            version: String(p.version || "1.0.0"),
            price: regularPrice,
            discountPrice: discount,
            effectivePrice: discount ?? regularPrice,
            tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
            averageRating: Number(p.averageRating) || 0,
            reviewCount: Number(p.reviewCount) || 0,
            totalSales: Number(p.totalSales) || 0,
        };
    });

    const activeCoupons: ActiveCouponContext[] = [];
    const categoryNames: string[] = [];

    for (const cat of rawCategories) {
        const catName = String(cat.name || "");
        if (catName) categoryNames.push(catName);
        if (Array.isArray(cat.coupons)) {
            for (const c of cat.coupons as Array<{
                code?: string;
                discountPercent?: number;
                isActive?: boolean;
                expiresAt?: Date | string | null;
            }>) {
                const isExpired =
                    c.expiresAt && new Date(c.expiresAt).getTime() < now.getTime();
                if (c.code && c.isActive !== false && !isExpired) {
                    activeCoupons.push({
                        code: String(c.code),
                        discountPercent: Number(c.discountPercent) || 0,
                        categoryName: catName,
                        expiresAt: c.expiresAt
                            ? (new Date(c.expiresAt).toISOString().split("T")[0] ?? null)
                            : null,
                    });
                }
            }
        }
    }

    const creators: CreatorContext[] = rawSellers.map((s) => ({
        id: s._id.toString(),
        name: String(s.name || ""),
        storeName: String(
            (s.sellerApplication as { storeName?: string } | undefined)?.storeName ||
                s.name ||
                ""
        ),
        isVerified: Boolean(
            (s.sellerVerification as { isVerified?: boolean } | undefined)?.isVerified
        ),
    }));

    return {
        products: catalogProducts,
        categories: categoryNames,
        activeCoupons,
        creators,
        totalVerifiedReviews,
    };
};

const extractChatJson = (rawText: string): AiChatParsed | null => {
    try {
        const cleaned = rawText
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/i, "")
            .trim();
        const start = cleaned.indexOf("{");
        const end = cleaned.lastIndexOf("}");
        if (start === -1 || end === -1 || end <= start) return null;
        const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
            reply?: unknown;
            recommendedProductIds?: unknown;
        };
        if (typeof parsed.reply !== "string" || !parsed.reply.trim()) {
            return null;
        }
        const ids = Array.isArray(parsed.recommendedProductIds)
            ? parsed.recommendedProductIds
                  .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
                  .slice(0, 3)
            : [];
        return {
            reply: parsed.reply.trim(),
            recommendedProductIds: ids,
        };
    } catch {
        return null;
    }
};

/**
 * Smart conversational fallback if the external LLM is temporarily unreachable.
 */
const buildConversationalFallback = (
    message: string,
    ctx: MarketplaceContext,
    budget?: number
): AiChatParsed => {
    const lower = message.toLowerCase().trim();

    if (/^(hi|hey|hello|yo|hola|salam|assalamu|good\s+(morning|evening|afternoon))\b/.test(lower)) {
        return {
            reply: `Hey there! Welcome to PixelMart. We currently have ${ctx.products.length} curated digital products across ${ctx.categories.length} categories. Tell me what you're building or ask about our active coupons, creators, or pricing!`,
            recommendedProductIds: [],
        };
    }

    if (lower.includes("coupon") || lower.includes("discount") || lower.includes("promo")) {
        if (ctx.activeCoupons.length > 0) {
            const list = ctx.activeCoupons
                .map((c) => `${c.code} (${c.discountPercent}% off ${c.categoryName})`)
                .join(", ");
            return {
                reply: `Here are the currently active PixelMart coupon codes you can apply at checkout: ${list}.`,
                recommendedProductIds: [],
            };
        }
        return {
            reply: "There are no active promo coupons right now, though several products already have direct sale discounts!",
            recommendedProductIds: [],
        };
    }

    if (lower.includes("seller") || lower.includes("creator") || lower.includes("payout") || lower.includes("commission")) {
        const verifiedNames = ctx.creators
            .filter((c) => c.isVerified)
            .map((c) => c.storeName)
            .join(", ");
        return {
            reply: `PixelMart creators keep 90% of every verified sale (10% platform fee). Buyers can apply anytime via the "Become a Seller" page.${
                verifiedNames ? ` Featured verified studios include ${verifiedNames}.` : ""
            }`,
            recommendedProductIds: [],
        };
    }

    const tokens = lower.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
    const scored = ctx.products.map((prod) => {
        let score = 0;
        const haystack = [
            prod.title,
            prod.categoryName,
            prod.shortDescription,
            prod.fileType,
            prod.sellerName,
            ...(prod.tags || []),
        ]
            .join(" ")
            .toLowerCase();

        for (const token of tokens) {
            if (prod.title.toLowerCase().includes(token)) score += 5;
            if (prod.categoryName.toLowerCase().includes(token)) score += 4;
            if (prod.tags?.some((tag) => tag.toLowerCase().includes(token))) score += 4;
            if (haystack.includes(token)) score += 2;
        }
        if (budget !== undefined && prod.effectivePrice <= budget) score += 3;
        score += (prod.averageRating || 0) * 0.3 + Math.min(prod.totalSales || 0, 200) * 0.005;
        return { prod, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const topPicks = scored.slice(0, 3).map((s) => s.prod);

    return {
        reply: `Based on our live catalog of ${ctx.products.length} approved digital assets, here are the best matches for your request:`,
        recommendedProductIds: topPicks.map((p) => p._id),
    };
};

/**
 * Calls Google Gemini (`gemini-3.5-flash-lite`) or OpenAI with full live backend
 * context and multi-turn conversation history.
 */
const callLlmWithContext = async (
    message: string,
    history: ChatMessageInput[],
    ctx: MarketplaceContext,
    budget?: number
): Promise<AiChatParsed | null> => {
    const apiKey = (
        process.env.AI_API_KEY ||
        process.env.GEMINI_API_KEY ||
        ""
    ).trim();

    if (!apiKey) return null;

    const compactSnapshot = {
        platform: {
            name: "PixelMart",
            description: "Multi-vendor Digital Product Marketplace for UI kits, templates, source code, icons, presentation decks, and e-books.",
            sellerPayoutSplit: "90% Creator / 10% Platform commission",
            payments: "Stripe Checkout with backend-verified orders, instant protected downloads, and printable product-wise Pay Slips",
            reviewsPolicy: "Verified purchasers only (1 review per purchased product; sellers cannot review their own products)",
            howToSell: "Register as a Buyer and submit an application on /become-a-seller for Admin approval",
            totalApprovedProducts: ctx.products.length,
            totalVerifiedReviews: ctx.totalVerifiedReviews,
        },
        categories: ctx.categories,
        activeCoupons: ctx.activeCoupons,
        creators: ctx.creators,
        approvedProducts: ctx.products.map((p) => ({
            id: p._id,
            title: p.title,
            category: p.categoryName,
            seller: p.sellerName,
            price: p.effectivePrice,
            regularPrice: p.price,
            fileType: p.fileType,
            fileSize: p.fileSize,
            version: p.version,
            rating: p.averageRating,
            sales: p.totalSales,
            tags: p.tags,
            summary: p.shortDescription,
        })),
    };

    const systemInstruction = [
        "You are PixelMart AI, a friendly, concise, expert marketplace assistant grounded strictly in live PixelMart backend data.",
        "Use ONLY facts from the LIVE_BACKEND_DATA JSON below. Never invent products, prices, coupons, or creators.",
        "Conversation rules:",
        "1. If the user simply greets you (e.g., 'hey', 'hi', 'hello'), reply warmly and briefly ask what they are building or looking for, and return an EMPTY recommendedProductIds array [].",
        "2. If the user asks about coupons, categories, verified creators, seller payouts, Stripe checkout, or marketplace rules, answer accurately using LIVE_BACKEND_DATA. Leave recommendedProductIds [] unless specific products help.",
        "3. If the user asks for product suggestions, recommendations, comparisons, or mentions a project/stack/budget, write a helpful 2-3 sentence conversational answer AND include up to 3 exact product IDs from approvedProducts in recommendedProductIds.",
        '4. ALWAYS respond in STRICT JSON (no markdown fences) matching: {"reply": "string", "recommendedProductIds": ["exact_id_1"]}',
        `LIVE_BACKEND_DATA: ${JSON.stringify(compactSnapshot)}`,
    ].join("\n");

    const recentHistory = history.slice(-6);
    const userPrompt =
        budget !== undefined ? `${message} (Preferred max budget: $${budget})` : message;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 18000);

    try {
        if (apiKey.startsWith("sk-")) {
            const res = await fetch("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    model: process.env.AI_MODEL || "gpt-4o-mini",
                    temperature: 0.4,
                    response_format: { type: "json_object" },
                    messages: [
                        { role: "system", content: systemInstruction },
                        ...recentHistory.map((m) => ({
                            role: m.role,
                            content: m.content,
                        })),
                        { role: "user", content: userPrompt },
                    ],
                }),
                signal: controller.signal,
            });
            if (!res.ok) return null;
            const data = (await res.json()) as {
                choices?: Array<{ message?: { content?: string } }>;
            };
            return extractChatJson(data.choices?.[0]?.message?.content || "");
        }

        // Default: Google Gemini REST API (`gemini-3.5-flash-lite`)
        const geminiModel = process.env.AI_MODEL || "gemini-3.5-flash-lite";
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            geminiModel
        )}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const contents = [
            ...recentHistory.map((m) => ({
                role: m.role === "assistant" ? "model" : "user",
                parts: [{ text: m.content }],
            })),
            {
                role: "user",
                parts: [{ text: userPrompt }],
            },
        ];

        const res = await fetch(geminiUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                systemInstruction: {
                    parts: [{ text: systemInstruction }],
                },
                contents,
                generationConfig: {
                    temperature: 0.4,
                    responseMimeType: "application/json",
                },
            }),
            signal: controller.signal,
        });

        if (!res.ok) {
            return null;
        }

        const data = (await res.json()) as {
            candidates?: Array<{
                content?: { parts?: Array<{ text?: string }> };
            }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
        return extractChatJson(text);
    } catch {
        return null;
    } finally {
        clearTimeout(timeout);
    }
};

/**
 * 1. Public: Multi-turn Backend-Aware AI Chatbot (`POST /api/ai/chat`)
 */
export const chatWithPixelMartAi = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const message = String(req.body?.message || req.body?.query || "").trim();
        const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
        const budgetRaw = req.body?.budget;
        const budget =
            budgetRaw !== undefined && budgetRaw !== null && budgetRaw !== ""
                ? Number(budgetRaw)
                : undefined;

        if (message.length < 1 || message.length > 600) {
            throw new ApiError(400, "Please enter a message (1 to 600 characters).");
        }

        const history: ChatMessageInput[] = rawHistory
            .filter(
                (m: unknown): m is ChatMessageInput =>
                    Boolean(m) &&
                    typeof m === "object" &&
                    ((m as ChatMessageInput).role === "user" ||
                        (m as ChatMessageInput).role === "assistant") &&
                    typeof (m as ChatMessageInput).content === "string"
            )
            .slice(-8);

        const ctx = await loadMarketplaceContext();
        const productMap = new Map(ctx.products.map((p) => [p._id, p]));

        let parsed = await callLlmWithContext(message, history, ctx, budget);
        let source: "ai" | "smart-fallback" = "ai";

        if (!parsed) {
            parsed = buildConversationalFallback(message, ctx, budget);
            source = "smart-fallback";
        }

        // Strict anti-hallucination hydration: only attach verified MongoDB products
        const recommendedProducts = parsed.recommendedProductIds
            .map((id) => productMap.get(id))
            .filter((p): p is CatalogProduct => Boolean(p))
            .slice(0, 3);

        res.status(200).json({
            success: true,
            data: {
                reply: parsed.reply,
                source,
                products: recommendedProducts,
            },
        });
    } catch (error) {
        next(error);
    }
};

/**
 * 2. Public: Backward-compatible AI Product Recommendations (`POST /api/ai/recommendations`)
 */
export const getAiProductRecommendations = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const query = String(req.body?.query || "").trim();
        const budgetRaw = req.body?.budget;
        const budget =
            budgetRaw !== undefined && budgetRaw !== null && budgetRaw !== ""
                ? Number(budgetRaw)
                : undefined;

        if (query.length < 2 || query.length > 400) {
            throw new ApiError(
                400,
                "Please enter a search prompt between 2 and 400 characters."
            );
        }

        const ctx = await loadMarketplaceContext();
        const productMap = new Map(ctx.products.map((p) => [p._id, p]));

        let parsed = await callLlmWithContext(query, [], ctx, budget);
        let source: "ai" | "smart-fallback" = "ai";

        if (!parsed) {
            parsed = buildConversationalFallback(query, ctx, budget);
            source = "smart-fallback";
        }

        const recommendations = parsed.recommendedProductIds
            .map((id) => productMap.get(id))
            .filter((p): p is CatalogProduct => Boolean(p))
            .slice(0, 3)
            .map((product) => ({
                reason: `${product.categoryName} (${product.fileType}, $${product.effectivePrice.toFixed(
                    2
                )}) — ${product.totalSales} verified sales.`,
                product,
            }));

        res.status(200).json({
            success: true,
            data: {
                query,
                summary: parsed.reply,
                source,
                recommendations,
            },
        });
    } catch (error) {
        next(error);
    }
};
