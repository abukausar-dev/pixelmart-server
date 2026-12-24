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
    price: number;
    discountPrice?: number | null;
    effectivePrice: number;
    tags: string[];
    averageRating: number;
    reviewCount: number;
    totalSales: number;
}

interface AiRecommendationPick {
    productId: string;
    reason: string;
}

interface AiParsedResponse {
    summary: string;
    recommendations: AiRecommendationPick[];
}

/**
 * Deterministic keyword/category/budget scoring fallback when AI_API_KEY
 * is missing, rate-limited, or temporarily unavailable.
 */
const buildSmartFallback = (
    query: string,
    catalog: CatalogProduct[],
    budget?: number
): AiParsedResponse => {
    const tokens = query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 2);

    const scored = catalog.map((prod) => {
        let score = 0;
        const haystack = [
            prod.title,
            prod.categoryName,
            prod.shortDescription,
            prod.fileType,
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

        if (budget !== undefined && prod.effectivePrice <= budget) {
            score += 3;
        }

        // Tie-breaker by popularity & rating
        score += (prod.averageRating || 0) * 0.4 + Math.min(prod.totalSales || 0, 200) * 0.01;

        return { prod, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const topPicks = scored.slice(0, 3);

    return {
        summary: `Here are the top ${topPicks.length} PixelMart digital assets matched to "${query}".`,
        recommendations: topPicks.map(({ prod }) => ({
            productId: prod._id,
            reason: `Strong match in ${prod.categoryName} (${prod.fileType}, $${prod.effectivePrice.toFixed(
                2
            )}) with ${prod.totalSales} verified sales and ${
                prod.averageRating > 0 ? `${prod.averageRating.toFixed(1)}★ rating` : "curated quality"
            }.`,
        })),
    };
};

const extractJsonBlock = (rawText: string): AiParsedResponse | null => {
    try {
        const cleaned = rawText
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/i, "")
            .trim();
        const start = cleaned.indexOf("{");
        const end = cleaned.lastIndexOf("}");
        if (start === -1 || end === -1 || end <= start) return null;
        const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Partial<AiParsedResponse>;
        if (!Array.isArray(parsed.recommendations)) return null;
        return {
            summary:
                typeof parsed.summary === "string" && parsed.summary.trim()
                    ? parsed.summary.trim()
                    : "Recommended digital products based on your goal.",
            recommendations: parsed.recommendations
                .filter(
                    (item): item is AiRecommendationPick =>
                        Boolean(item) &&
                        typeof item.productId === "string" &&
                        typeof item.reason === "string"
                )
                .slice(0, 4),
        };
    } catch {
        return null;
    }
};

/**
 * Calls Gemini or OpenAI REST API using backend env variable (`AI_API_KEY` or `GEMINI_API_KEY`).
 */
const fetchAiRecommendations = async (
    query: string,
    catalog: CatalogProduct[],
    budget?: number
): Promise<AiParsedResponse | null> => {
    const apiKey = (
        process.env.AI_API_KEY ||
        process.env.GEMINI_API_KEY ||
        ""
    ).trim();

    if (!apiKey) return null;

    const compactCatalog = catalog.map((p) => ({
        id: p._id,
        title: p.title,
        category: p.categoryName,
        price: p.effectivePrice,
        fileType: p.fileType,
        rating: p.averageRating,
        sales: p.totalSales,
        tags: p.tags,
        summary: p.shortDescription,
    }));

    const prompt = [
        "You are PixelMart's Digital Asset Concierge.",
        `User request: "${query}"`,
        budget !== undefined ? `Preferred max budget: $${budget}` : "",
        "Select up to 3 real products ONLY from the JSON catalog below that best fit the user's request.",
        'Return STRICT JSON only (no markdown fences) in this exact format: {"summary":"1-2 sentence overview","recommendations":[{"productId":"exact_id","reason":"1 concise sentence explaining why this product fits"}]}',
        `Catalog: ${JSON.stringify(compactCatalog)}`,
    ]
        .filter(Boolean)
        .join("\n");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    try {
        // OpenAI-compatible key (starts with sk-)
        if (apiKey.startsWith("sk-")) {
            const res = await fetch("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    model: process.env.AI_MODEL || "gpt-4o-mini",
                    temperature: 0.3,
                    response_format: { type: "json_object" },
                    messages: [
                        {
                            role: "system",
                            content:
                                "You recommend digital marketplace products in strict JSON format.",
                        },
                        { role: "user", content: prompt },
                    ],
                }),
                signal: controller.signal,
            });

            if (!res.ok) return null;
            const data = (await res.json()) as {
                choices?: Array<{ message?: { content?: string } }>;
            };
            const text = data.choices?.[0]?.message?.content || "";
            return extractJsonBlock(text);
        }

        // Default: Google Gemini REST API
        const geminiModel = process.env.AI_MODEL || "gemini-2.5-flash";
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            geminiModel
        )}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const res = await fetch(geminiUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                    temperature: 0.3,
                    responseMimeType: "application/json",
                },
            }),
            signal: controller.signal,
        });

        if (!res.ok) return null;
        const data = (await res.json()) as {
            candidates?: Array<{
                content?: { parts?: Array<{ text?: string }> };
            }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
        return extractJsonBlock(text);
    } catch {
        return null;
    } finally {
        clearTimeout(timeout);
    }
};

/**
 * POST /api/ai/recommendations
 * Public / Authenticated AI Product Recommender grounded in live approved MongoDB catalog.
 */
export const getAiProductRecommendations = async (
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const query = String(req.body?.query || "").trim();
        const rawBudget = req.body?.budget;
        const parsedBudget =
            rawBudget !== undefined && rawBudget !== "" && rawBudget !== null
                ? Number(rawBudget)
                : undefined;

        if (query.length < 2 || query.length > 300) {
            throw new ApiError(
                400,
                "Please enter a recommendation prompt between 2 and 300 characters."
            );
        }

        if (parsedBudget !== undefined && (Number.isNaN(parsedBudget) || parsedBudget < 0)) {
            throw new ApiError(400, "Budget must be a valid non-negative number.");
        }

        const { products } = getCollections();
        const dbProducts = await products
            .find(
                { status: "approved" },
                { projection: { privateFileKey: 0 } }
            )
            .sort({ totalSales: -1, averageRating: -1 })
            .limit(40)
            .toArray();

        const catalog: CatalogProduct[] = dbProducts.map((p) => {
            const effectivePrice =
                typeof p.discountPrice === "number" &&
                p.discountPrice > 0 &&
                p.discountPrice < p.price
                    ? p.discountPrice
                    : p.price;

            return {
                _id: p._id.toString(),
                title: String(p.title),
                categoryName: String(p.categoryName || ""),
                categorySlug: String(p.categorySlug || ""),
                shortDescription: String(p.shortDescription || ""),
                thumbnail: String(p.thumbnail || ""),
                sellerId: String(p.sellerId || ""),
                sellerName: String(p.sellerName || ""),
                fileType: String(p.fileType || "ZIP"),
                fileSize: String(p.fileSize || ""),
                price: Number(p.price || 0),
                discountPrice:
                    typeof p.discountPrice === "number" ? p.discountPrice : null,
                effectivePrice,
                tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
                averageRating: Number(p.averageRating || 0),
                reviewCount: Number(p.reviewCount || 0),
                totalSales: Number(p.totalSales || 0),
            };
        });

        if (catalog.length === 0) {
            res.status(200).json({
                success: true,
                source: "catalog-empty",
                summary: "No approved products are currently available to recommend.",
                data: [],
            });
            return;
        }

        const catalogMap = new Map(catalog.map((p) => [p._id, p]));

        // Try live AI model first; fall back cleanly to smart catalog matcher if unavailable
        let aiResult = await fetchAiRecommendations(query, catalog, parsedBudget);
        let source: "ai" | "smart-fallback" = "ai";

        if (!aiResult || aiResult.recommendations.length === 0) {
            aiResult = buildSmartFallback(query, catalog, parsedBudget);
            source = "smart-fallback";
        }

        // Hydrate recommendations strictly with verified real products from MongoDB
        const hydrated = aiResult.recommendations
            .map((pick) => {
                const product = catalogMap.get(pick.productId);
                if (!product) return null;
                return {
                    product,
                    reason: pick.reason,
                };
            })
            .filter((entry): entry is { product: CatalogProduct; reason: string } =>
                Boolean(entry)
            );

        // If AI hallucinated invalid IDs, guarantee valid real recommendations via fallback
        const finalItems =
            hydrated.length > 0
                ? hydrated
                : buildSmartFallback(query, catalog, parsedBudget)
                      .recommendations.map((pick) => {
                          const product = catalogMap.get(pick.productId);
                          return product ? { product, reason: pick.reason } : null;
                      })
                      .filter(
                          (
                              entry
                          ): entry is { product: CatalogProduct; reason: string } =>
                              Boolean(entry)
                      );

        res.status(200).json({
            success: true,
            source,
            summary: aiResult.summary,
            data: finalItems,
        });
    } catch (error) {
        next(error);
    }
};
