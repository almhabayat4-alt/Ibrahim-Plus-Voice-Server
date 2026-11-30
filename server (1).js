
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
app.use(cors({ origin: true, methods: ["GET", "POST", "OPTIONS"] }));
app.use(helmet());
app.use(express.json({ limit: "20kb" }));

const io = new Server(httpServer, {
  cors: { origin: true, methods: ["GET", "POST"] },
  maxHttpBufferSize: MAX_MEDIA_SIZE + 1024 * 1024
});

const members = new Map();

const backgrounds = [
  "gold", "purple", "blue", "rose", "green"
];

function cleanText(value, max = 2000) {
  return String(value || "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, max);
}

function validRoom(value) {
  return /^[a-zA-Z0-9_-]{1,40}$/.test(String(value || ""));
}

function safeFileName(value) {
  return String(value || "media")
    .replace(/[^\w.\-\u0600-\u06FF]/g, "_")
    .slice(0, 100);
}

function roomMembers(room) {
  return [...members.entries()]
    .filter(([id, m]) => m.room === room)
    .map(([id, m]) => ({
      id,
      name: m.name,
      privateOpen: m.privateOpen,
      background: m.background
    }));
}

function updateMembers(room) {
  io.to("chat:" + room).emit(
    "chat:members:update",
    roomMembers(room)
  );
}

app.get("/", (req, res) => {
  res.json({
    name: "Ibrahim Plus Server",
    status: "running",
    services: ["LiveKit", "Socket.IO Chat", "Private Chat"]
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", members: members.size });
});

const tokenLimiter = rateLimit({
  windowMs: 60000,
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

    const name = cleanText(req.body?.name, 30);
    const room = String(req.body?.room || "").trim().slice(0, 40);

    if (name.length < 2 || !validRoom(room)) {
      return res.status(400).json({ error: "Invalid name or room" });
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

    res.json({
      serverUrl: livekitUrl,
      participantToken: await token.toJwt(),
      room,
      identity,
      name
    });
  } catch (error) {
    console.error("Token error:", error);
    res.status(500).json({ error: "Unable to create voice token" });
  }
});

io.on("connection", socket => {
  socket.on("chat:join", (data, callback) => {
    const room = String(data?.room || "");
    const name = cleanText(data?.name, 30);

    if (!validRoom(room) || name.length < 2) {
      callback?.({ ok: false, error: "Invalid room or name" });
      return;
    }

    if (socket.chatRoom) {
      socket.leave("chat:" + socket.chatRoom);
      members.delete(socket.id);
      updateMembers(socket.chatRoom);
    }

    socket.chatRoom = room;
    socket.chatName = name;

    members.set(socket.id, {
      name,
      room,
      privateOpen: false,
      background: "gold"
    });

    socket.join("chat:" + room);

    callback?.({ ok: true, room, socketId: socket.id });

    updateMembers(room);
  });

  socket.on("chat:settings", (data, callback) => {
    const member = members.get(socket.id);

    if (!member) {
      callback?.({ ok: false, error: "Join first" });
      return;
    }

    member.privateOpen = data?.privateOpen === true;

    if (backgrounds.includes(data?.background)) {
      member.background = data.background;
    }

    updateMembers(member.room);
    callback?.({ ok: true });
  });

  socket.on("chat:message", (data, callback) => {
    const member = members.get(socket.id);

    if (!member) {
      callback?.({ ok: false, error: "Join first" });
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
      sender: member.name,
      senderId: socket.id,
      text,
      time: new Date().toISOString()
    };

    io.to("chat:" + member.room).emit("chat:new-message", message);
    callback?.({ ok: true });
  });

  socket.on("chat:media", (data, callback) => {
    const member = members.get(socket.id);

    if (!member) {
      callback?.({ ok: false, error: "Join first" });
      return;
    }

    const file = data?.file;
    const mime = String(data?.mime || "");

    if (
      !mime.startsWith("image/") &&
      !mime.startsWith("video/")
    ) {
      callback?.({ ok: false, error: "Unsupported file" });
      return;
    }

    if (!Buffer.isBuffer(file) || !file.length || file.length > MAX_MEDIA_SIZE) {
      callback?.({ ok: false, error: "File must be 15MB or less" });
      return;
    }

    const message = {
      id: randomUUID(),
      type: mime.startsWith("image/") ? "image" : "video",
      sender: member.name,
      senderId: socket.id,
      fileName: safeFileName(data?.fileName),
      mime,
      size: file.length,
      file,
      time: new Date().toISOString()
    };

    io.to("chat:" + member.room).emit("chat:new-media", message);
    callback?.({ ok: true });
  });

  // رسالة خاصة: لا تصل إلا للطرفين
  socket.on("chat:private:message", (data, callback) => {
    const sender = members.get(socket.id);
    const targetId = String(data?.targetId || "");
    const target = members.get(targetId);
    const text = cleanText(data?.text, 2000);

    if (!sender || !target || !text) {
      callback?.({ ok: false, error: "Invalid private message" });
      return;
    }

    if (sender.room !== target.room || targetId === socket.id) {
      callback?.({ ok: false, error: "Member unavailable" });
      return;
    }

    if (!target.privateOpen) {
      callback?.({
        ok: false,
        error: "هذا العضو أغلق استقبال الرسائل الخاصة"
      });
      return;
    }

    const message = {
      id: randomUUID(),
      sender: sender.name,
      senderId: socket.id,
      targetId,
      text,
      time: new Date().toISOString()
    };

    io.to(socket.id).emit("chat:private:new", message);
    io.to(targetId).emit("chat:private:new", message);

    callback?.({ ok: true });
  });

  socket.on("disconnect", () => {
    const member = members.get(socket.id);

    if (member) {
      const room = member.room;
      members.delete(socket.id);
      updateMembers(room);
    }
  });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log("Ibrahim Plus Server running on " + PORT);
});
