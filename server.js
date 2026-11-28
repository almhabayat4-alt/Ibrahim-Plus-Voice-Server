const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');

const app = express();
const httpServer = createServer(app);

// إعداد Socket.IO مع السماح بالاتصال من مختلف المصادر (CORS)
const io = new Server(httpServer, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// استقبال اتصالات العملاء
io.on('connection', (socket) => {
  console.log(`مستخدم جديد متصل: ${socket.id}`);

  // الانضمام إلى غرفة صوتية محددة
  socket.on('join-room', (roomId) => {
    socket.join(roomId);
    socket.to(roomId).emit('user-connected', socket.id);
  });

  // تمرير إشارات الربط الصوتي (WebRTC) أو حزم البيانات
  socket.on('voice-signal', (data) => {
    io.to(data.to).emit('voice-signal', {
      from: socket.id,
      signal: data.signal
    });
  });

  // معالجة قطع الاتصال
  socket.on('disconnect', () => {
    console.log(`غادر المستخدم: ${socket.id}`);
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`الخادم يعمل الآن على المنفذ ${PORT}`);
});
