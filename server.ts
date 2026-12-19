import express from "express";
import compression from "compression";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(compression());
  app.use(express.json({ limit: "64kb" }));

  // Simple in-memory per-IP rate limiter for AI endpoints
  const RATE_LIMIT_WINDOW_MS = 60 * 1000;
  const RATE_LIMIT_MAX_REQUESTS = 30;
  const MAX_TRACKED_IPS = 5000;
  const MAX_COMMENTARY_PROMPT_LENGTH = 2000;
  const MAX_SUMMARY_DATA_BYTES = 32000;
  const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

  const getClientIp = (req: express.Request): string => {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.length > 0) {
      return forwarded.split(",")[0].trim();
    }
    return req.ip || req.socket.remoteAddress || "unknown";
  };

  const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  };

  const aiRateLimiter: express.RequestHandler = (req, res, next) => {
    const now = Date.now();
    if (rateLimitStore.size > MAX_TRACKED_IPS) {
      for (const [key, entry] of rateLimitStore.entries()) {
        if (entry.resetAt <= now) {
          rateLimitStore.delete(key);
        }
      }
    }

    const ip = getClientIp(req);
    const existing = rateLimitStore.get(ip);
    if (!existing || existing.resetAt <= now) {
      rateLimitStore.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
      return next();
    }

    if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
      const retryAfterSeconds = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(Math.max(1, retryAfterSeconds)));
      return res.status(429).json({ error: "Too many requests. Please try again shortly." });
    }

    existing.count += 1;
    return next();
  };

  // API router
  const apiRouter = express.Router();

  // Gemini API for Commentary
  apiRouter.post("/commentary", aiRateLimiter, async (req, res) => {
    try {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({ error: "Invalid request body" });
      }
      const { prompt } = req.body;
      if (typeof prompt !== "string") {
        return res.status(400).json({ error: "prompt must be a string" });
      }
      const trimmedPrompt = prompt.trim();
      if (trimmedPrompt.length === 0 || trimmedPrompt.length > MAX_COMMENTARY_PROMPT_LENGTH) {
        return res.status(400).json({
          error: `prompt must be between 1 and ${MAX_COMMENTARY_PROMPT_LENGTH} characters`,
        });
      }

      const key = process.env.GEMINI_API_KEY;
      if (!key) {
        return res.status(500).json({ error: "Gemini API key is required" });
      }

      const ai = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });
      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: trimmedPrompt,
      });

      res.json({ commentary: response.text });
    } catch (error: any) {
      if (error?.status === 429 || error?.message?.includes("429") || error?.message?.includes("quota") || error?.status === 503 || error?.message?.includes("503") || error?.message?.includes("experiencing high demand")) {
        console.warn("AI Generation limit/demand hit. Falling back to basic commentary.");
        return res.json({ commentary: "Action packed delivery!" });
      }
      console.error("AI Generation Error:", error);
      res.status(500).json({ error: error.message || "Failed to generate commentary" });
    }
  });

  apiRouter.post("/summary", aiRateLimiter, async (req, res) => {
    try {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({ error: "Invalid request body" });
      }
      const { matchData } = req.body;
      if (!isPlainObject(matchData)) {
        return res.status(400).json({ error: "matchData must be a non-null JSON object" });
      }
      let serializedMatchData: string;
      try {
        serializedMatchData = JSON.stringify(matchData, null, 2);
      } catch {
        return res.status(400).json({ error: "matchData could not be serialized" });
      }
      if (Buffer.byteLength(serializedMatchData, "utf8") > MAX_SUMMARY_DATA_BYTES) {
        return res.status(400).json({ error: "matchData exceeds maximum allowed size" });
      }

      const key = process.env.GEMINI_API_KEY;
      if (!key) {
        return res.status(500).json({ error: "Gemini API key is required" });
      }

      const prompt = `You are an expert cricket commentator. Generate an exciting, professional post-match summary based on the following match data:\n\n${serializedMatchData}\n\nInclude highlights, key performances, and the final result. Keep it engaging.`;

      const ai = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });
      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
      });

      res.json({ summary: response.text });
    } catch (error: any) {
      if (error?.status === 429 || error?.message?.includes("429") || error?.message?.includes("quota") || error?.status === 503 || error?.message?.includes("503") || error?.message?.includes("experiencing high demand")) {
        console.warn("AI Generation limit/demand hit for summary. Returning basic summary.");
        return res.json({ summary: "Match completed. Summary generation is currently unavailable due to system limits or high demand." });
      }
      console.error("AI Generation Error:", error);
      res.status(500).json({ error: error.message || "Failed to generate summary" });
    }
  });

  app.use("/api", apiRouter);

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    const assetsPath = path.join(distPath, 'assets');
    const staticAssetPattern = /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|svg|webp|ico|avif|woff2?|ttf|eot|wasm)$/i;
    app.use(
      '/assets',
      express.static(assetsPath, {
        maxAge: '1y',
        immutable: true,
      }),
      (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.status(404).type('text/plain').send('Asset not found');
      }
    );
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (staticAssetPattern.test(req.path)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.status(404).type('text/plain').send('Asset not found');
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
