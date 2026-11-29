import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { AccessToken } from "livekit-server-sdk";

const app = express();
const PORT = process.env.PORT || 3000;

app.use(helmet());
app.use(express.json({ limit: "20kb" }));

const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",").map(x => x.trim()).filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error("Origin not allowed"));
  }
}));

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

app.post("/api/token",
  rateLimit({ windowMs: 60000, limit: 20 }),
  async (req, res) => {
    try {
      const { room, identity, name } = req.body || {};

      const apiKey = process.env.LIVEKIT_API_KEY;
      const apiSecret = process.env.LIVEKIT_API_SECRET;
      const livekitUrl = process.env.LIVEKIT_URL;
      const appKey = process.env.TOKEN_API_KEY;

      if (!apiKey || !apiSecret || !livekitUrl || !appKey) {
        return res.status(503).json({
          error: "Server configuration incomplete"
        });
      }

      if (req.get("x-api-key") !== appKey) {
        return res.status(401).json({
          error: "Unauthorized"
        });
      }

      const clean = value => String(value || "")
        .replace(/[<>]/g, "").trim().slice(0, 64);

      const roomName = clean(room);
      const userId = clean(identity);
      const displayName = clean(name);

      if (!roomName || !userId || !displayName) {
        return res.status(400).json({
          error: "Room, identity and name required"
        });
      }

      if (!/^[a-zA-Z0-9_-]+$/.test(roomName) ||
          !/^[a-zA-Z0-9_-]+$/.test(userId)) {
        return res.status(400).json({
          error: "Invalid room or identity"
        });
      }

      const token = new AccessToken(apiKey, apiSecret, {
        identity: userId,
        ttl: "10m"
      });

      token.name = displayName;

      token.addGrant({
        roomJoin: true,
        room: roomName,
        canPublish: true,
        canSubscribe: true
      });

      const jwt = await token.toJwt();

      res.json({
        serverUrl: livekitUrl,
        participantToken: jwt,
        room: roomName,
        identity: userId,
        name: displayName
      });

    } catch (error) {
      console.error(error);
      res.status(500).json({
        error: "Unable to create voice token"
      });
    }
  }
);

app.listen(PORT, "0.0.0.0", () => {
  console.log("Ibrahim Plus Voice Server running on " + PORT);
});
