
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { AccessToken } from "livekit-server-sdk";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { Server } from "socket.io";

const app = express();
const httpServer = createServer(app);

const PORT = process.env.PORT || 3000;
const MAX_MEDIA_SIZE = 15 * 1024 * 1024;

app.set("trust proxy", 1);

app.use(cors({
  origin: true,
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type"]
}));

app.use(helmet());
app.use(express.json({ limit: "20kb" }));

// Socket.IO للدردشة والوسائط
const io = new Server(httpServer, {
  cors: {
    origin: true,
    methods: ["GET", "POST"]
  },
  maxHttpBufferSize: MAX_MEDIA_SIZE + 1024 * 1024,
  pingInterval: 25000,
  pingTimeout: 20000
});

app.get("/", (req, res) => {
  res.json({
    name: "Ibrahim Plus Server",
    status: "running",
    services: ["LiveKit", "Socket.IO Chat"]
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    chat: io.engine.clientsCount
  });
});

// إصدار مفاتيح المجلس الصوتي - حافظنا على مسارك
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

// أدوات التحقق
function cleanText(value, maxLength = 2000) {
  return String(value || "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, maxLength);
}

function validRoom(value) {
  return /^[a-zA-Z0-9_-]{1,40}$/.test(String(value || ""));
}

function safeFileName(value) {
  return String(value || "media")
    .replace(/[^\w.\-\u0600-\u06FF]/g, "_")
    .slice(0, 100);
}

// حد بسيط للرسائل والملفات لكل اتصال
function allowEvent(socket) {
  const now = Date.now();

  socket.eventTimes = (socket.eventTimes || [])
    .filter(time => now - time < 10000);

  if (socket.eventTimes.length >= 15) {
    return false;
  }

  socket.eventTimes.push(now);
  return true;
}

// نظام الدردشة
io.on("connection", socket => {
  console.log("Chat connected:", socket.id);

  socket.on("chat:join", (data, callback) => {
    const room = String(data?.room || "");
    const name = cleanText(data?.name, 30);

    if (!validRoom(room) || name.length < 2) {
      callback?.({
        ok: false,
        error: "Invalid room or name"
      });
      return;
    }

    // مغادرة غرفة الدردشة السابقة
    for (const joinedRoom of socket.rooms) {
      if (joinedRoom.startsWith("chat:")) {
        socket.leave(joinedRoom);
      }
    }

    socket.chatRoom = room;
    socket.chatName = name;

    socket.join("chat:" + room);

    callback?.({
      ok: true,
      room,
      socketId: socket.id
    });

    socket.to("chat:" + room).emit("chat:user-online", {
      id: socket.id,
      name
    });
  });

  // إرسال رسالة نصية
  socket.on("chat:message", (data, callback) => {
    if (!allowEvent(socket)) {
      callback?.({ ok: false, error: "Slow down" });
      return;
    }

    if (!socket.chatRoom || !socket.chatName) {
      callback?.({ ok: false, error: "Join a room first" });
      return;
    }

    const text = cleanText(data?.text, 2000);

    if (!text) {
      callback?.({ ok: false, error: "Empty message" });
      return;
    }

    const message = {
      id: randomUUID(),
      type: "text",
      room: socket.chatRoom,
      sender: socket.chatName,
      senderId: socket.id,
      text,
      time: new Date().toISOString()
    };

    io.to("chat:" + socket.chatRoom).emit(
      "chat:new-message",
      message
    );

    callback?.({ ok: true, id: message.id });
  });

  // إرسال صورة أو فيديو
  socket.on("chat:media", (data, callback) => {
    if (!allowEvent(socket)) {
      callback?.({ ok: false, error: "Slow down" });
      return;
    }

    if (!socket.chatRoom || !socket.chatName) {
      callback?.({ ok: false, error: "Join a room first" });
      return;
    }

    const file = data?.file;
    const mime = String(data?.mime || "");
    const fileName = safeFileName(data?.fileName);

    const allowedMime =
      mime.startsWith("image/") ||
      mime.startsWith("video/");

    if (!allowedMime) {
      callback?.({
        ok: false,
        error: "Only images and videos are allowed"
      });
      return;
    }

    if (!Buffer.isBuffer(file) || file.length === 0) {
      callback?.({ ok: false, error: "Invalid file" });
      return;
    }

    if (file.length > MAX_MEDIA_SIZE) {
      callback?.({
        ok: false,
        error: "File size must be 15MB or less"
      });
      return;
    }

    const message = {
      id: randomUUID(),
      type: mime.startsWith("image/") ? "image" : "video",
      room: socket.chatRoom,
      sender: socket.chatName,
      senderId: socket.id,
      fileName,
      mime,
      size: file.length,
      file,
      time: new Date().toISOString()
    };

    io.to("chat:" + socket.chatRoom).emit(
      "chat:new-media",
      message
    );

    callback?.({
      ok: true,
      id: message.id
    });
  });

  socket.on("disconnect", () => {
    if (socket.chatRoom) {
      socket.to("chat:" + socket.chatRoom).emit(
        "chat:user-offline",
        {
          id: socket.id,
          name: socket.chatName
        }
      );
    }

    console.log("Chat disconnected:", socket.id);
  });
});

app.use((err, req, res, next) => {
  console.error("Server error:", err);

  res.status(500).json({
    error: "Internal server error"
  });
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(
    "Ibrahim Plus Server running on port " + PORT
  );
});
