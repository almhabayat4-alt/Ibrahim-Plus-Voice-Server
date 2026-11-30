import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { AccessToken } from "livekit-server-sdk";
import { randomUUID } from "node:crypto";

const app = express();
const PORT = process.env.PORT || 3000;

app.set("trust proxy", 1);

app.use(cors({
  origin: true,
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type"]
}));

app.use(helmet());
app.use(express.json({ limit: "20kb" }));

app.get("/", (req, res) => {
  res.json({
    name: "Ibrahim Plus Voice Server",
    status: "running",
    engine: "LiveKit"
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

const tokenLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false
});

app.post("/api/token", tokenLimiter, async (req, res) => {
  try {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const livekitUrl = process.env.LIVEKIT_URL;

    if (!apiKey || !apiSecret || !livekitUrl) {
      return res.status(503).json({
        error: "Server configuration incomplete"
      });
    }

    const name = String(req.body?.name || "")
      .replace(/[<>]/g, "")
      .trim()
      .slice(0, 30);

    const room = String(req.body?.room || "")
      .trim()
      .slice(0, 40);

    if (name.length < 2) {
      return res.status(400).json({
        error: "Name must contain at least 2 characters"
      });
    }

    if (!/^[a-zA-Z0-9_-]+$/.test(room)) {
      return res.status(400).json({
        error: "Invalid room name"
      });
    }

    const identity = randomUUID();

    const token = new AccessToken(apiKey, apiSecret, {
      identity,
      ttl: "10m"
    });

    token.name = name;

    token.addGrant({
      roomJoin: true,
      room,
      canPublish: true,
      canSubscribe: true,

      // السماح للعضو بتحديث صورته وبياناته الشخصية
      canUpdateOwnMetadata: true
    });

    const participantToken = await token.toJwt();

    return res.json({
      serverUrl: livekitUrl,
      participantToken,
      room,
      identity,
      name
    });

  } catch (error) {
    console.error("Token error:", error);

    return res.status(500).json({
      error: "Unable to create voice token"
    });
  }
});

app.use((err, req, res, next) => {
  console.error(err);

  res.status(500).json({
    error: "Internal server error"
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(
    "Ibrahim Plus Voice Server running on " + PORT
  );
});+
