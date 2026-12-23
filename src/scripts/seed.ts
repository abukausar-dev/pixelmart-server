import "dotenv/config";
import { ObjectId } from "mongodb";
import { connectDB, getCollections } from "../config/db.js";

const SEED_CATEGORIES = [
    {
        name: "Website Templates",
        slug: "website-templates",
        icon: "Layout",
        coupons: [
            {
                code: "PIXEL20",
                discountType: "percent",
                discountValue: 20,
                minSpend: 25,
                maxUses: 500,
                usedCount: 12,
                expiresAt: new Date("2027-12-31T23:59:59.000Z"),
                isActive: true,
            },
        ],
    },
    {
        name: "UI Kits & Design Systems",
        slug: "ui-kits",
        icon: "Figma",
        coupons: [
            {
                code: "SAVE10",
                discountType: "fixed",
                discountValue: 10,
                minSpend: 30,
                maxUses: 300,
                usedCount: 8,
                expiresAt: new Date("2027-12-31T23:59:59.000Z"),
                isActive: true,
            },
        ],
    },
    {
        name: "Source Code Packages",
        slug: "source-code",
        icon: "Code2",
        coupons: [],
    },
    {
        name: "Graphics & Illustrations",
        slug: "graphics-illustrations",
        icon: "Palette",
        coupons: [],
    },
    {
        name: "E-Books & Guides",
        slug: "ebooks-guides",
        icon: "BookOpen",
        coupons: [],
    },
    {
        name: "Presentation Templates",
        slug: "presentations",
        icon: "Presentation",
        coupons: [],
    },
];

const SEED_USERS = [
    {
        name: "Nadia Rahman",
        email: "studio.nova@pixelmart.dev",
        image: "https://images.unsplash.com/photo-1580489944761-15a19d654956?w=256&q=80&auto=format&fit=crop",
        phone: "+8801711000101",
        bio: "Principal product designer crafting Swiss-editorial Figma design systems and SaaS UI kits.",
        role: "seller",
        status: "active",
        wishlist: [],
        sellerApplication: {
            storeName: "Nova Design Studio",
            storeSlug: "nova-design-studio",
            description: "High-craft Figma UI kits, variable-driven design systems, and clean editorial templates.",
            portfolioUrl: "https://dribbble.com",
            status: "approved",
            rejectionReason: "",
            appliedAt: new Date("2026-01-10T10:00:00.000Z"),
            reviewedAt: new Date("2026-01-11T10:00:00.000Z"),
        },
        sellerVerification: {
            isVerified: true,
            badgeStatus: "verified",
            proofUrl: "https://dribbble.com",
        },
    },
    {
        name: "Tariq Hasan",
        email: "forge.code@pixelmart.dev",
        image: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=256&q=80&auto=format&fit=crop",
        phone: "+8801711000102",
        bio: "Full-stack TypeScript engineer building production Next.js 16 boilerplates and SaaS starter kits.",
        role: "seller",
        status: "active",
        wishlist: [],
        sellerApplication: {
            storeName: "Forge Stack Labs",
            storeSlug: "forge-stack-labs",
            description: "Production-hardened Next.js, Tailwind v4, and Express source-code packages.",
            portfolioUrl: "https://github.com",
            status: "approved",
            rejectionReason: "",
            appliedAt: new Date("2026-01-14T10:00:00.000Z"),
            reviewedAt: new Date("2026-01-15T10:00:00.000Z"),
        },
        sellerVerification: {
            isVerified: true,
            badgeStatus: "verified",
            proofUrl: "https://github.com",
        },
    },
    {
        name: "Elena Morales",
        email: "atelier.grid@pixelmart.dev",
        image: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=256&q=80&auto=format&fit=crop",
        phone: "+14155550199",
        bio: "Visual illustrator and brand strategist creating modular vector packs and pitch decks.",
        role: "seller",
        status: "active",
        wishlist: [],
        sellerApplication: {
            storeName: "Atelier Grid",
            storeSlug: "atelier-grid",
            description: "Architectural vector systems, 3D editorial icons, and investor pitch deck kits.",
            portfolioUrl: "https://behance.net",
            status: "approved",
            rejectionReason: "",
            appliedAt: new Date("2026-01-20T10:00:00.000Z"),
            reviewedAt: new Date("2026-01-21T10:00:00.000Z"),
        },
        sellerVerification: {
            isVerified: false,
            badgeStatus: "none",
            proofUrl: "",
        },
    },
    {
        name: "Alex Chen",
        email: "buyer.alex@pixelmart.dev",
        image: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=256&q=80&auto=format&fit=crop",
        phone: "+14155550101",
        bio: "Indie founder shipping web apps faster with curated templates.",
        role: "buyer",
        status: "active",
        wishlist: [],
        sellerApplication: { status: "none" },
        sellerVerification: { isVerified: false, badgeStatus: "none" },
    },
    {
        name: "Sadia Karim",
        email: "buyer.sadia@pixelmart.dev",
        image: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=256&q=80&auto=format&fit=crop",
        phone: "+8801711000202",
        bio: "Frontend engineer and design systems enthusiast.",
        role: "buyer",
        status: "active",
        wishlist: [],
        sellerApplication: { status: "none" },
        sellerVerification: { isVerified: false, badgeStatus: "none" },
    },
];

interface SeedProductSpec {
    title: string;
    categorySlug: string;
    sellerEmail: string;
    shortDescription: string;
    fullDescription: string;
    thumbnail: string;
    previewImages: string[];
    fileType: string;
    fileSize: string;
    price: number;
    discountPrice: number | null;
    tags: string[];
    totalSales: number;
    version: string;
}

const SEED_PRODUCTS: SeedProductSpec[] = [
    {
        title: "Monolith SaaS Design System",
        categorySlug: "ui-kits",
        sellerEmail: "studio.nova@pixelmart.dev",
        shortDescription: "1,400+ Figma auto-layout components, light/dark variables, and 45 responsive SaaS screens.",
        fullDescription: "Monolith is a complete Figma design system built with nested variables, accessible color tokens, responsive auto-layout tables, analytics dashboards, and onboarding flows ready for engineering handoff.",
        thumbnail: "https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=1200&q=80&auto=format&fit=crop",
            "https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "FIG",
        fileSize: "48 MB",
        price: 79,
        discountPrice: 59,
        tags: ["figma", "saas", "ui-kit", "design-system"],
        totalSales: 184,
        version: "2.4.0",
    },
    {
        title: "Pulse Next.js 16 SaaS Starter",
        categorySlug: "source-code",
        sellerEmail: "forge.code@pixelmart.dev",
        shortDescription: "Full-stack Next.js 16 + Tailwind v4 + Stripe billing + multi-role RBAC boilerplate.",
        fullDescription: "Ship your next SaaS in days instead of months. Includes clean TypeScript architecture, BetterAuth integration, Stripe webhooks, transactional email templates, and MongoDB aggregation analytics.",
        thumbnail: "https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=1200&q=80&auto=format&fit=crop",
            "https://images.unsplash.com/photo-1517694712202-14dd9538aa97?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "ZIP",
        fileSize: "19 MB",
        price: 129,
        discountPrice: 99,
        tags: ["nextjs", "typescript", "saas", "tailwind"],
        totalSales: 246,
        version: "3.1.0",
    },
    {
        title: "Swiss Editorial Portfolio Template",
        categorySlug: "website-templates",
        sellerEmail: "studio.nova@pixelmart.dev",
        shortDescription: "Minimalist Neo-Brutalist Next.js portfolio & agency site with Framer Motion reveals.",
        fullDescription: "Designed for creative studios, staff engineers, and indie agencies. Features crisp typography scales, case-study MDX layouts, smooth viewport animations, and 100 Lighthouse performance.",
        thumbnail: "https://images.unsplash.com/photo-1507238691740-187a5b1d37b8?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1507238691740-187a5b1d37b8?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "TSX",
        fileSize: "12 MB",
        price: 49,
        discountPrice: null,
        tags: ["portfolio", "agency", "nextjs", "framer-motion"],
        totalSales: 132,
        version: "1.8.0",
    },
    {
        title: "Forma 3D & Editorial Icon Pack",
        categorySlug: "graphics-illustrations",
        sellerEmail: "atelier.grid@pixelmart.dev",
        shortDescription: "320 geometric SVG & PNG icons crafted for developer tools, fintech, and AI products.",
        fullDescription: "Pixel-aligned 24px vector icons paired with high-resolution isometric 3D renders. Exported in clean SVG, Figma component library, and transparent 2K PNG formats.",
        thumbnail: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "SVG",
        fileSize: "64 MB",
        price: 39,
        discountPrice: 29,
        tags: ["icons", "3d", "svg", "illustrations"],
        totalSales: 215,
        version: "1.5.0",
    },
    {
        title: "Series A Investor Pitch Deck Kit",
        categorySlug: "presentations",
        sellerEmail: "atelier.grid@pixelmart.dev",
        shortDescription: "80 modular Figma & Keynote slides with traction charts, GTM frameworks, and unit economics.",
        fullDescription: "Structured around winning YC and Series A narratives. Includes clean Neo-Brutalist data visualizations, financial projection tables, and customizable brand color palettes.",
        thumbnail: "https://images.unsplash.com/photo-1542744173-8e7e53415bb0?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1542744173-8e7e53415bb0?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "FIG",
        fileSize: "34 MB",
        price: 45,
        discountPrice: null,
        tags: ["pitch-deck", "startup", "slides", "presentation"],
        totalSales: 98,
        version: "2.0.0",
    },
    {
        title: "Production TypeScript Architecture Guide",
        categorySlug: "ebooks-guides",
        sellerEmail: "forge.code@pixelmart.dev",
        shortDescription: "260-page engineering handbook covering clean API design, MongoDB aggregations, and RBAC.",
        fullDescription: "Written for mid-to-senior full-stack developers. Includes real-world architectural diagrams, indexing strategies, zero-downtime migration patterns, and downloadable reference code.",
        thumbnail: "https://images.unsplash.com/photo-1532012197267-da84d127e765?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1532012197267-da84d127e765?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "PDF",
        fileSize: "28 MB",
        price: 35,
        discountPrice: 24,
        tags: ["ebook", "typescript", "architecture", "mongodb"],
        totalSales: 167,
        version: "1.3.0",
    },
    {
        title: "Ledger Fintech Dashboard UI Kit",
        categorySlug: "ui-kits",
        sellerEmail: "studio.nova@pixelmart.dev",
        shortDescription: "60+ banking, crypto, and treasury screens with tabular monospace typography and dark mode.",
        fullDescription: "Built for modern fintech teams. Includes card management, multi-currency ledgers, invoice builders, KYC onboarding flows, and mobile responsive variants.",
        thumbnail: "https://images.unsplash.com/photo-1563986768609-322da13575f3?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1563986768609-322da13575f3?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "FIG",
        fileSize: "52 MB",
        price: 69,
        discountPrice: 54,
        tags: ["fintech", "dashboard", "figma", "ui-kit"],
        totalSales: 141,
        version: "2.1.0",
    },
    {
        title: "Atlas E-Commerce Storefront Template",
        categorySlug: "website-templates",
        sellerEmail: "forge.code@pixelmart.dev",
        shortDescription: "High-conversion Next.js storefront with faceted filters, cart drawer, and instant checkout.",
        fullDescription: "A blazing-fast storefront built with Next.js App Router, Tailwind v4, and accessible Base UI primitives. Ready to connect to any headless commerce API.",
        thumbnail: "https://images.unsplash.com/photo-1472851294608-062f824d29cc?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1472851294608-062f824d29cc?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "ZIP",
        fileSize: "22 MB",
        price: 89,
        discountPrice: null,
        tags: ["ecommerce", "storefront", "nextjs", "template"],
        totalSales: 119,
        version: "1.6.0",
    },
    {
        title: "Vector AI Workflow Illustrations",
        categorySlug: "graphics-illustrations",
        sellerEmail: "atelier.grid@pixelmart.dev",
        shortDescription: "45 customizable editorial scenes illustrating AI agents, cloud pipelines, and team collaboration.",
        fullDescription: "Stand out from generic stock art with bold ink-line editorial illustrations. Every layer is cleanly named in Figma and SVG for instant brand recoloring.",
        thumbnail: "https://images.unsplash.com/photo-1633356122544-f134324a6cee?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1633356122544-f134324a6cee?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "SVG",
        fileSize: "41 MB",
        price: 49,
        discountPrice: 39,
        tags: ["illustrations", "ai", "vector", "editorial"],
        totalSales: 88,
        version: "1.2.0",
    },
    {
        title: "Express + MongoDB Micro-API Kit",
        categorySlug: "source-code",
        sellerEmail: "forge.code@pixelmart.dev",
        shortDescription: "Modular TypeScript Express 5 API starter with JWKS auth, Zod validation, and error handling.",
        fullDescription: "Skip repetitive backend scaffolding. Comes with singleton MongoDB indexing, centralized ApiError formatting, rate limiting, and deployment configs for Render and Docker.",
        thumbnail: "https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "ZIP",
        fileSize: "9 MB",
        price: 59,
        discountPrice: null,
        tags: ["express", "mongodb", "api", "backend"],
        totalSales: 154,
        version: "2.0.1",
    },
    {
        title: "Design Systems Engineering Playbook",
        categorySlug: "ebooks-guides",
        sellerEmail: "studio.nova@pixelmart.dev",
        shortDescription: "Practical guide to bridging Figma tokens with Tailwind CSS v4 and React 19 component APIs.",
        fullDescription: "Learn how to structure semantic tokens, enforce accessibility contrast, avoid CSS specificity leaks, and document living component libraries for scaling product teams.",
        thumbnail: "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "PDF",
        fileSize: "18 MB",
        price: 29,
        discountPrice: null,
        tags: ["ebook", "design-systems", "tailwind", "react"],
        totalSales: 76,
        version: "1.1.0",
    },
    {
        title: "Product Roadmap & QBR Slide System",
        categorySlug: "presentations",
        sellerEmail: "atelier.grid@pixelmart.dev",
        shortDescription: "65 crisp quarterly business review, roadmap, and OKR presentation slides.",
        fullDescription: "Built for product managers and engineering leaders. Includes timeline swimlanes, KPI scorecards, release notes layouts, and executive summary templates.",
        thumbnail: "https://images.unsplash.com/photo-1557804506-669a67965ba0?w=1200&q=80&auto=format&fit=crop",
        previewImages: [
            "https://images.unsplash.com/photo-1557804506-669a67965ba0?w=1200&q=80&auto=format&fit=crop",
        ],
        fileType: "PSD",
        fileSize: "44 MB",
        price: 39,
        discountPrice: 29,
        tags: ["qbr", "roadmap", "slides", "product-management"],
        totalSales: 64,
        version: "1.4.0",
    },
];

const SEED_REVIEWS = [
    {
        productTitle: "Monolith SaaS Design System",
        buyerEmail: "buyer.alex@pixelmart.dev",
        rating: 5,
        comment: "Saved our product team at least 3 weeks of Figma setup. Every variable token and auto-layout table works cleanly out of the box.",
    },
    {
        productTitle: "Pulse Next.js 16 SaaS Starter",
        buyerEmail: "buyer.sadia@pixelmart.dev",
        rating: 5,
        comment: "Cleanest Next.js 16 + TypeScript codebase I have purchased. The RBAC middleware and Stripe webhook verification are rock solid.",
    },
    {
        productTitle: "Forma 3D & Editorial Icon Pack",
        buyerEmail: "buyer.alex@pixelmart.dev",
        rating: 5,
        comment: "Super crisp stroke weights and bold geometric shapes. Dropped them straight into our landing page and dashboard.",
    },
    {
        productTitle: "Production TypeScript Architecture Guide",
        buyerEmail: "buyer.sadia@pixelmart.dev",
        rating: 4,
        comment: "Packed with real MongoDB aggregation and security patterns instead of fluff. Worth every dollar for full-stack engineers.",
    },
    {
        productTitle: "Swiss Editorial Portfolio Template",
        buyerEmail: "buyer.alex@pixelmart.dev",
        rating: 5,
        comment: "Typography hierarchy and subtle Framer Motion transitions feel like a custom agency build. Deployed to Vercel in 10 minutes.",
    },
    {
        productTitle: "Ledger Fintech Dashboard UI Kit",
        buyerEmail: "buyer.sadia@pixelmart.dev",
        rating: 5,
        comment: "Tabular numbers, clean borders, and well-organized layers made handing this off to frontend devs effortless.",
    },
];

async function runSeed() {
    await connectDB();
    const { categories, users, products, orders, reviews } = getCollections();

    console.log("1/4 Seeding categories...");
    const categoryMap = new Map<string, { _id: string; name: string; slug: string }>();
    for (const cat of SEED_CATEGORIES) {
        const existing = await categories.findOne({ slug: cat.slug });
        if (existing) {
            if (!Array.isArray(existing.coupons) || existing.coupons.length === 0) {
                if (cat.coupons.length > 0) {
                    await categories.updateOne(
                        { _id: existing._id },
                        { $set: { coupons: cat.coupons } }
                    );
                }
            }
            categoryMap.set(cat.slug, {
                _id: existing._id.toString(),
                name: existing.name,
                slug: existing.slug,
            });
        } else {
            const res = await categories.insertOne({
                ...cat,
                isActive: true,
                createdAt: new Date(),
            });
            categoryMap.set(cat.slug, {
                _id: res.insertedId.toString(),
                name: cat.name,
                slug: cat.slug,
            });
        }
    }

    console.log("2/4 Seeding demo creators & buyers...");
    const userMap = new Map<string, { _id: string; name: string; image: string; email: string }>();
    for (const u of SEED_USERS) {
        const existing = await users.findOne({ email: u.email.toLowerCase() });
        if (existing) {
            userMap.set(u.email, {
                _id: existing._id.toString(),
                name: existing.name,
                image: existing.image || "",
                email: existing.email,
            });
        } else {
            const now = new Date();
            const res = await users.insertOne({
                ...u,
                email: u.email.toLowerCase(),
                createdAt: now,
                updatedAt: now,
            });
            userMap.set(u.email, {
                _id: res.insertedId.toString(),
                name: u.name,
                image: u.image,
                email: u.email.toLowerCase(),
            });
        }
    }

    console.log("3/4 Seeding 12 approved digital products...");
    const productMap = new Map<string, { _id: string; sellerId: string; title: string; thumbnail: string; price: number }>();
    for (let i = 0; i < SEED_PRODUCTS.length; i++) {
        const spec = SEED_PRODUCTS[i];
        if (!spec) continue;
        const cat = categoryMap.get(spec.categorySlug);
        const seller = userMap.get(spec.sellerEmail);
        if (!cat || !seller) continue;

        const existing = await products.findOne({ title: spec.title });
        const effectivePrice =
            spec.discountPrice !== null && spec.discountPrice < spec.price
                ? spec.discountPrice
                : spec.price;

        if (existing) {
            productMap.set(spec.title, {
                _id: existing._id.toString(),
                sellerId: existing.sellerId,
                title: existing.title,
                thumbnail: existing.thumbnail,
                price: effectivePrice,
            });
        } else {
            const createdAt = new Date(Date.now() - (SEED_PRODUCTS.length - i) * 86400000);
            const res = await products.insertOne({
                sellerId: seller._id,
                sellerName: seller.name,
                categoryId: cat._id,
                categoryName: cat.name,
                categorySlug: cat.slug,
                title: spec.title,
                shortDescription: spec.shortDescription,
                fullDescription: spec.fullDescription,
                thumbnail: spec.thumbnail,
                previewImages: spec.previewImages,
                privateFileKey: `private/assets/${cat.slug}/${spec.title
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "-")}.zip`,
                fileType: spec.fileType,
                fileSize: spec.fileSize,
                price: spec.price,
                discountPrice: spec.discountPrice,
                effectivePrice,
                tags: spec.tags,
                status: "approved",
                rejectionReason: "",
                totalSales: spec.totalSales,
                averageRating: 4.8,
                reviewCount: 0,
                version: spec.version,
                updateNotes: [
                    {
                        version: spec.version,
                        note: "Initial curated marketplace release with full documentation.",
                        releasedAt: createdAt,
                    },
                ],
                createdAt,
                updatedAt: createdAt,
            });
            productMap.set(spec.title, {
                _id: res.insertedId.toString(),
                sellerId: seller._id,
                title: spec.title,
                thumbnail: spec.thumbnail,
                price: effectivePrice,
            });
        }
    }

    console.log("4/4 Seeding verified orders & customer reviews...");
    for (let i = 0; i < SEED_REVIEWS.length; i++) {
        const rev = SEED_REVIEWS[i];
        if (!rev) continue;
        const prod = productMap.get(rev.productTitle);
        const buyer = userMap.get(rev.buyerEmail);
        if (!prod || !buyer) continue;

        const orderNumber = `PM-SEED-${String(i + 1).padStart(4, "0")}`;
        const existingOrder = await orders.findOne({ orderNumber });
        if (!existingOrder) {
            const commission = Math.round(prod.price * 0.1 * 100) / 100;
            const net = Math.round((prod.price - commission) * 100) / 100;
            await orders.insertOne({
                orderNumber,
                buyerId: buyer._id,
                buyerEmail: buyer.email,
                items: [
                    {
                        productId: prod._id,
                        sellerId: prod.sellerId,
                        title: prod.title,
                        thumbnail: prod.thumbnail,
                        priceAtPurchase: prod.price,
                        grossAmount: prod.price,
                        platformCommission: commission,
                        sellerNetEarnings: net,
                    },
                ],
                subtotal: prod.price,
                discountAmount: 0,
                couponCode: "",
                totalAmount: prod.price,
                paymentStatus: "paid",
                orderStatus: "completed",
                createdAt: new Date(Date.now() - (i + 2) * 86400000),
            });
        }

        const existingReview = await reviews.findOne({
            productId: prod._id,
            buyerId: buyer._id,
        });
        if (!existingReview) {
            const reviewDate = new Date(Date.now() - (i + 1) * 43200000);
            await reviews.insertOne({
                productId: prod._id,
                sellerId: prod.sellerId,
                buyerId: buyer._id,
                buyerName: buyer.name,
                buyerImage: buyer.image,
                rating: rev.rating,
                comment: rev.comment,
                isHidden: false,
                moderationReason: "",
                createdAt: reviewDate,
                updatedAt: reviewDate,
            });
        }

        // Sync product rating & reviewCount via aggregation
        const [stats] = await reviews
            .aggregate<{ avgRating: number; count: number }>([
                { $match: { productId: prod._id, isHidden: { $ne: true } } },
                {
                    $group: {
                        _id: "$productId",
                        avgRating: { $avg: "$rating" },
                        count: { $sum: 1 },
                    },
                },
            ])
            .toArray();

        if (stats) {
            await products.updateOne(
                { _id: new ObjectId(prod._id) },
                {
                    $set: {
                        averageRating: Math.round(stats.avgRating * 10) / 10,
                        reviewCount: stats.count,
                    },
                }
            );
        }
    }

    console.log("Seed completed successfully!");
    process.exit(0);
}

runSeed().catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
});
