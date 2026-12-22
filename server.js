const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false },
  maxHttpBufferSize: 1e5
});

app.use(express.static(path.join(__dirname, "public")));

const rooms = new Map();
const MAX_ROOM_SIZE = 6;

function cleanName(value) {
  return String(value || "Convidado").replace(/[<>]/g, "").trim().slice(0, 24) || "Convidado";
}
function validRoom(value) {
  return /^[A-Z0-9]{5,8}$/.test(String(value || "").toUpperCase());
}
function members(roomId) {
  const room = rooms.get(roomId);
  if (!room) return [];
  return [...room.values()].map(p => ({ id: p.id, name: p.name }));
}

io.on("connection", socket => {
  socket.on("room:create", ({ name }, callback = () => {}) => {
    let roomId;
    do {
      roomId = crypto.randomBytes(3).toString("hex").toUpperCase();
    } while (rooms.has(roomId));
    rooms.set(roomId, new Map());
    joinRoom(socket, roomId, cleanName(name), callback);
  });

  socket.on("room:join", ({ roomId, name }, callback = () => {}) => {
    roomId = String(roomId || "").toUpperCase().trim();
    if (!validRoom(roomId) || !rooms.has(roomId)) {
      return callback({ ok: false, error: "Sala não encontrada. Confira o código." });
    }
    joinRoom(socket, roomId, cleanName(name), callback);
  });

  socket.on("signal", ({ to, data }) => {
    const roomId = socket.data.roomId;
    if (!roomId || !to || !data || !rooms.has(roomId)) return;
    const room = rooms.get(roomId);
    if (!room.has(to) || !room.has(socket.id)) return;
    socket.to(to).emit("signal", { from: socket.id, data });
  });

  socket.on("chat:message", ({ text }) => {
    const roomId = socket.data.roomId;
    if (!roomId || !rooms.has(roomId)) return;
    const message = String(text || "").trim().slice(0, 500);
    if (!message) return;
    const person = rooms.get(roomId).get(socket.id);
    io.to(roomId).emit("chat:message", {
      id: crypto.randomBytes(8).toString("hex"),
      name: person ? person.name : "Convidado",
      text: message,
      time: new Date().toISOString()
    });
  });

  socket.on("room:leave", () => leaveRoom(socket));
  socket.on("disconnect", () => leaveRoom(socket));
});

function joinRoom(socket, roomId, name, callback) {
  const room = rooms.get(roomId);
  if (!room) return callback({ ok: false, error: "Sala não encontrada." });
  if (room.size >= MAX_ROOM_SIZE) return callback({ ok: false, error: "Sala cheia (limite de 6 pessoas)." });

  const existing = members(roomId);
  room.set(socket.id, { id: socket.id, name });
  socket.join(roomId);
  socket.data.roomId = roomId;
  socket.data.name = name;

  callback({ ok: true, roomId, selfId: socket.id, peers: existing, members: members(roomId) });
  socket.to(roomId).emit("peer:joined", { id: socket.id, name });
  io.to(roomId).emit("room:members", members(roomId));
}

function leaveRoom(socket) {
  const roomId = socket.data.roomId;
  if (!roomId || !rooms.has(roomId)) return;
  const room = rooms.get(roomId);
  room.delete(socket.id);
  socket.to(roomId).emit("peer:left", { id: socket.id });
  socket.leave(roomId);
  io.to(roomId).emit("room:members", members(roomId));
  if (room.size === 0) rooms.delete(roomId);
  socket.data.roomId = null;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`ARTUR CONNECT rodando em http://localhost:${PORT}`);
});
