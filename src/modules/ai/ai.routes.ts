import { Router } from "express";
import {
    chatWithPixelMartAi,
    getAiProductRecommendations,
} from "./ai.controller.js";

const router: Router = Router();

router.post("/chat", chatWithPixelMartAi);
router.post("/recommendations", getAiProductRecommendations);

export default router;
