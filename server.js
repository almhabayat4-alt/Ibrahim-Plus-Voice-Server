import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { AccessToken } from "livekit-server-sdk";
import { randomUUID } from "node:crypto";

const app = express();
const PORT = process.env.PORT || 3000;

app.set("trust proxy", 1);

app.use(helmet());
app.use(express.json({ limit: "20kb" }));

// السماح لمصدر التطبيق فقط
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map(x => x.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error("Origin not allowed"));
  }
}));

// فحص السيرفر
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

// تحديد عدد طلبات إصدار الرموز
const tokenLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many requests. Try again later."
  }
});

// إصدار رمز دخول صوتي مؤقت
app.post("/api/token", tokenLimiter, async (req, res) => {
  try {
    const { room, name } = req.body || {};

    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const livekitUrl = process.env.LIVEKIT_URL;

    if (!apiKey || !apiSecret || !livekitUrl) {
      return res.status(503).json({
        error: "Server configuration incomplete"
      });
    }

    // تنظيف اسم المستخدم
    const displayName = String(name || "")
      .replace(/[<>]/g, "")
      .replace(/[\u0000-\u001F\u007F]/g, "")
      .trim()
      .slice(0, 30);

    // تنظيف اسم الغرفة
    const roomName = String(room || "")
      .trim()
      .slice(0, 40);

    if (displayName.length < 2) {
      return res.status(400).json({
        error: "Name must contain at least 2 characters"
      });
    }

    if (!/^[a-zA-Z0-9_-]+$/.test(roomName)) {
      return res.status(400).json({
        error: "Invalid room name"
      });
    }

    // إنشاء هوية عشوائية لا يستطيع المستخدم انتحالها
    const identity = randomUUID();

    const token = new AccessToken(apiKey, apiSecret, {
      identity,
      ttl: "10m"
    });

    token.name = displayName;

    token.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true
    });

    const participantToken = await token.toJwt();

    return res.json({
      serverUrl: livekitUrl,
      participantToken,
      room: roomName,
      identity,
      name: displayName
    });

  } catch (error) {
    console.error("Token error:", error.message);

    return res.status(500).json({
      error: "Unable to create voice token"
    });
  }
});

// معالجة الأخطاء
app.use((err, req, res, next) => {
  if (err.message === "Origin not allowed") {
    return res.status(403).json({
      error: "Origin not allowed"
    });
  }

  console.error(err);

  res.status(500).json({
    error: "Internal server error"
  });
});

// تشغيل السيرفر
app.listen(PORT, "0.0.0.0", () => {
  console.log("Ibrahim Plus Voice Server running on " + PORT);
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("Ibrahim Plus Voice Server running on " + PORT);
});
