// Live seat map (Socket.IO). Browsers viewing a show join the room "show:<id>"; when seats of
// that show change, this server sends the changed seats to that room.
//
// Small, targeted messages: { showId, seats: [{ id, status }] }, not the whole map. After a
// reconnect the browser reloads the full map (it may have missed messages while offline).
//
// No login needed: the seat map is public, and the message says nothing about WHO holds a seat.
const { Server } = require("socket.io");
const config = require("../config");
const logger = require("../utils/logger");

function attachSocketServer(httpServer) {
  const io = new Server(httpServer, {
    path: "/socket.io",
    cors: { origin: config.corsOrigin },
    // WebSocket only (no HTTP long-polling fallback). Polling needs sticky sessions behind a
    // load balancer (its handshake spans several requests that must hit the same server);
    // a WebSocket is ONE long-lived connection, so any server can take it (D-064).
    transports: ["websocket"],
  });

  io.on("connection", (socket) => {
    // A client watches one show at a time.
    socket.on("watch", (showId) => {
      const id = Number(showId);
      if (!Number.isInteger(id) || id <= 0) return;
      for (const room of socket.rooms) if (room.startsWith("show:")) socket.leave(room);
      socket.join(`show:${id}`);
    });
    socket.on("unwatch", () => {
      for (const room of socket.rooms) if (room.startsWith("show:")) socket.leave(room);
    });
  });

  const emitSeatChanges = (showId, seats) => io.to(`show:${showId}`).emit("seats", { showId, seats });
  logger.info("Socket.IO ready on /socket.io");
  return { io, emitSeatChanges };
}

module.exports = { attachSocketServer };
