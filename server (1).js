const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3000;
const MAX_USERS = 100;

app.get("/", (req, res) => {
  res.json({
    name: "Ibrahim Plus Voice Server",
    status: "running",
    service: "voice signaling"
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

function clean(value, max = 40) {
  return String(value || "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, max);
}

io.on("connection", (socket) => {
  socket.on("join-room", async (data = {}) => {
    const room = clean(data.room);
    const username = clean(data.username);

    if (!room || !username) {
      return socket.emit("error-message", "اسم الغرفة والعضو مطلوبان");
    }

    if (socket.data.room) {
      return socket.emit("error-message", "أنت داخل غرفة بالفعل");
    }

    const members = await io.in(room).fetchSockets();

    if (members.length >= MAX_USERS) {
      return socket.emit("error-message", "الغرفة ممتلئة");
    }

    socket.data.room = room;
    socket.data.username = username;

    socket.join(room);

    socket.emit("room-joined", {
      room,
      id: socket.id,
      members: members.map(member => ({
        id: member.id,
        username: member.data.username
      }))
    });

    socket.to(room).emit("member-joined", {
      id: socket.id,
      username
    });
  });

  socket.on("voice-offer", data => {
    sendToRoomMember(socket, data, "voice-offer");
  });

  socket.on("voice-answer", data => {
    sendToRoomMember(socket, data, "voice-answer");
  });

  socket.on("voice-ice", data => {
    sendToRoomMember(socket, data, "voice-ice");
  });

  function sendToRoomMember(socket, data, event) {
    if (!socket.data.room || !data || !data.target || !data.payload) return;

    const target = io.sockets.sockets.get(data.target);

    if (!target || target.data.room !== socket.data.room) return;

    io.to(data.target).emit(event, {
      from: socket.id,
      payload: data.payload
    });
  }

  function leaveRoom() {
    const room = socket.data.room;
    if (!room) return;

    socket.to(room).emit("member-left", {
      id: socket.id,
      username: socket.data.username
    });

    socket.leave(room);
    socket.data.room = null;
    socket.data.username = null;
  }

  socket.on("leave-room", leaveRoom);
  socket.on("disconnect", leaveRoom);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Ibrahim Plus Voice Server running on " + PORT);
});
