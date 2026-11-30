
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { AccessToken } from "livekit-server-sdk";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const app = express();
const server = createServer(app);
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || "./data";
const STORE_FILE = path.join(DATA_DIR, "chat-store.json");

app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.ALLOWED_ORIGIN?.split(",") || true }));
app.use(express.json({ limit: "20mb" }));
app.use(express.static("public"));
app.use("/api/", rateLimit({
  windowMs: 60000,
  limit: 60
}));

let db = {
  messages: [],
  preferences: {},
  blocks: {}
};

let saveQueue = Promise.resolve();

async function saveDB() {
  const data = JSON.stringify(db);

  saveQueue = saveQueue.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const temp = STORE_FILE + ".tmp";
    await fs.writeFile(temp, data);
    await fs.rename(temp, STORE_FILE);
  });

  return saveQueue;
}

async function loadDB() {
  await fs.mkdir(DATA_DIR, { recursive: true });

  try {
    db = JSON.parse(await fs.readFile(STORE_FILE, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    await saveDB();
  }

  if (!Array.isArray(db.messages)) db.messages = [];
  if (!db.preferences) db.preferences = {};
  if (!db.blocks) db.blocks = {};
}

function clean(v, max = 4000) {
  return String(v ?? "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, max);
}

function validId(v) {
  return /^[a-zA-Z0-9_-]{12,80}$/.test(String(v || ""));
}

function privateOpen(id) {
  return db.preferences[id]?.privateOpen !== false;
}

function blocked(from, to) {
  return (db.blocks[to] || []).includes(from) ||
         (db.blocks[from] || []).includes(to);
}

function ack(fn, result) {
  if (typeof fn === "function") fn(result);
}

app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "Ibrahim Plus" });
});

// LiveKit voice token endpoint
app.post("/api/token", async (req, res) => {
  try {
    if (
      process.env.TOKEN_API_KEY &&
      req.headers["x-api-key"] !== process.env.TOKEN_API_KEY
    ) {
      return res.status(401).json({ error: "غير مصرح" });
    }

    if (!process.env.LIVEKIT_API_KEY ||
        !process.env.LIVEKIT_API_SECRET) {
      return res.status(503).json({
        error: "إعدادات LiveKit غير مكتملة"
      });
    }

    const roomName = clean(req.body.roomName, 80);
    const participantName = clean(req.body.participantName, 40);

    if (!roomName || !participantName) {
      return res.status(400).json({ error: "بيانات ناقصة" });
    }

    const token = new AccessToken(
      process.env.LIVEKIT_API_KEY,
      process.env.LIVEKIT_API_SECRET,
      {
        identity: participantName + "-" + randomUUID().slice(0, 8),
        name: participantName,
        ttl: "10m"
      }
    );

    token.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true
    });

    res.json({
      token: await token.toJwt(),
      url: process.env.LIVEKIT_URL || process.env.LIVEKIT_HOST
    });

  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "خطأ في إنشاء الرمز" });
  }
});

const io = new Server(server, {
  cors: {
    origin: process.env.ALLOWED_ORIGIN?.split(",") || true,
    methods: ["GET", "POST"]
  },
  maxHttpBufferSize: 18 * 1024 * 1024
});

const online = new Map();

function members(room) {
  return [...online.values()]
    .filter(u => u.room === room)
    .map(u => ({
      userId: u.userId,
      name: u.name,
      privateOpen: privateOpen(u.userId)
    }));
}

io.on("connection", socket => {

  // دخول العضو
  socket.on("chat:join", (data = {}, done) => {
    const userId = validId(data.userId) ? data.userId : "";
    const name = clean(data.name, 40);
    const room = clean(data.room || "general", 80);

    if (!userId || !name) {
      return ack(done, {
        ok: false,
        error: "بيانات الدخول غير صحيحة"
      });
    }

    const old = online.get(userId);

    if (old && old.socketId !== socket.id) {
      io.to(old.socketId).emit("chat:session-replaced");
      const oldSocket = io.sockets.sockets.get(old.socketId);
      if (oldSocket) oldSocket.disconnect(true);
    }

    const user = {
      userId,
      name,
      room,
      socketId: socket.id
    };

    online.set(userId, user);
    socket.data.user = user;
    socket.join(room);

    io.to(room).emit("chat:members", members(room));

    socket.emit("chat:preferences", {
      privateOpen: privateOpen(userId)
    });

    ack(done, {
      ok: true,
      user: {
        userId,
        name,
        privateOpen: privateOpen(userId)
      },
      members: members(room)
    });
  });

  // فتح وإغلاق الخاص
  socket.on("chat:privacy:set", async (data = {}, done) => {
    const user = socket.data.user;
    if (!user) return ack(done, { ok: false });

    db.preferences[user.userId] = {
      privateOpen: data.privateOpen === true
    };

    try {
      await saveDB();

      io.emit("chat:user-status", {
        userId: user.userId,
        name: user.name,
        privateOpen: privateOpen(user.userId)
      });

      ack(done, {
        ok: true,
        privateOpen: privateOpen(user.userId)
      });
    } catch {
      ack(done, { ok: false, error: "تعذر حفظ الإعداد" });
    }
  });

  // حظر عضو
  socket.on("chat:block", async (data = {}, done) => {
    const user = socket.data.user;
    const target = validId(data.targetUserId) ? data.targetUserId : "";

    if (!user || !target || target === user.userId) {
      return ack(done, { ok: false });
    }

    const list = new Set(db.blocks[user.userId] || []);
    list.add(target);
    db.blocks[user.userId] = [...list];

    try {
      await saveDB();
      ack(done, { ok: true });
    } catch {
      ack(done, { ok: false });
    }
  });

  // فك الحظر
  socket.on("chat:unblock", async (data = {}, done) => {
    const user = socket.data.user;
    const target = validId(data.targetUserId) ? data.targetUserId : "";

    if (!user || !target) return ack(done, { ok: false });

    db.blocks[user.userId] =
      (db.blocks[user.userId] || []).filter(id => id !== target);

    try {
      await saveDB();
      ack(done, { ok: true });
    } catch {
      ack(done, { ok: false });
    }
  });

  // سجل محادثة خاصة
  socket.on("chat:history", (data = {}, done) => {
    const user = socket.data.user;
    const target = validId(data.targetUserId)
      ? data.targetUserId : "";

    if (!user || !target || target === user.userId) {
      return ack(done, { ok: false });
    }

    const messages = db.messages.filter(m =>
      m.fromId === user.userId && m.toId === target ||
      m.fromId === target && m.toId === user.userId
    ).slice(-100);

    ack(done, { ok: true, messages });
  });

  // إرسال رسالة عامة أو خاصة
  socket.on("chat:message", async (data = {}, done) => {
    const user = socket.data.user;
    if (!user) return ack(done, { ok: false });

    const text = clean(data.text);
    const scope = data.scope === "private" ? "private" : "public";
    const type = ["text", "image", "video"].includes(data.type)
      ? data.type : "text";
    const media = typeof data.media === "string" ? data.media : "";

    if (type === "text" && !text) {
      return ack(done, { ok: false, error: "اكتب رسالة" });
    }

    if (type !== "text") {
      const allowed = type === "image"
        ? /^data:image\/(jpeg|jpg|png|gif|webp);base64,/i
        : /^data:video\/(mp4|webm|quicktime);base64,/i;

      if (!allowed.test(media) ||
          Math.floor(media.length * 0.75) > 15 * 1024 * 1024) {
        return ack(done, {
          ok: false,
          error: "الملف غير صالح أو أكبر من 15 ميجابايت"
        });
      }
    }

    if (scope === "private") {
      const toId = validId(data.toId) ? data.toId : "";

      if (!toId || toId === user.userId) {
        return ack(done, { ok: false, error: "اختر عضواً صحيحاً" });
      }

      if (!privateOpen(toId)) {
        return ack(done, {
          ok: false,
          error: "هذا العضو أغلق الرسائل الخاصة"
        });
      }

      if (blocked(user.userId, toId)) {
        return ack(done, {
          ok: false,
          error: "لا يمكن إرسال رسالة لهذا العضو"
        });
      }

      const message = {
        id: randomUUID(),
        type: "private",
        contentType: type,
        fromId: user.userId,
        fromName: user.name,
        toId,
        text,
        media,
        createdAt: new Date().toISOString()
      };

      db.messages.push(message);
      db.messages = db.messages.slice(-5000);

      try {
        await saveDB();
      } catch {
        return ack(done, {
          ok: false,
          error: "تعذر حفظ الرسالة"
        });
      }

      const recipient = online.get(toId);
      if (recipient) {
        io.to(recipient.socketId).emit("chat:private-message", message);
      }

      socket.emit("chat:private-message", message);
      return ack(done, { ok: true, id: message.id });
    }

    const message = {
      id: randomUUID(),
      type: "public",
      contentType: type,
      fromId: user.userId,
      fromName: user.name,
      room: user.room,
      text,
      media,
      createdAt: new Date().toISOString()
    };

    io.to(user.room).emit("chat:public-message", message);
    ack(done, { ok: true, id: message.id });
  });

  socket.on("disconnect", () => {
    const user = socket.data.user;
    if (!user) return;

    if (online.get(user.userId)?.socketId === socket.id) {
      online.delete(user.userId);
    }

    io.to(user.room).emit("chat:members", members(user.room));
  });
});

await loadDB();

server.listen(PORT, () => {
  console.log("Ibrahim Plus online on port " + PORT);
});
