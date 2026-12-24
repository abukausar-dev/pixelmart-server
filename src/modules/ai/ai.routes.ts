import { Router } from "express";
import { getAiProductRecommendations } from "./ai.controller.js";

const router: Router = Router();

router.post("/recommendations", getAiProductRecommendations);

export default router;
