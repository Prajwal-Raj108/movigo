// Live seat updates over Socket.IO (stage 4). The server pushes { showId, seats: [{ id, status }] }
// whenever seats of the show we watch change (holds, payments, releases, expiry).
//
// WebSocket only, matching the server (no long-polling, so no sticky sessions needed behind
// the load balancer). Socket.IO reconnects by itself with backoff; after every reconnect we
// reload the full map, because messages sent while we were offline are lost.
import { io } from "socket.io-client";
import { API_URL } from "./api.js";

let socket = null;
function getSocket() {
  // API_URL "" (same origin, behind Nginx) → connect to the page's own host.
  socket ??= io(API_URL || undefined, {
    path: "/socket.io",
    transports: ["websocket"],
    reconnectionDelayMax: 10000,
    randomizationFactor: 0.5, // spread reconnects so a server restart doesn't cause a stampede
  });
  return socket;
}

/**
 * Watch one show. onSeats(seats) gets each change; onResync() runs after every RE-connect.
 * Returns { stop, isLive } — call stop() when leaving the page.
 */
export function watchShow(showId, { onSeats, onResync, onStatus }) {
  const s = getSocket();
  let firstConnect = true;
  const join = () => {
    s.emit("watch", showId);
    onStatus?.(true);
    if (!firstConnect) onResync?.();
    firstConnect = false;
  };
  const onMessage = (msg) => { if (msg.showId === showId) onSeats(msg.seats); };
  const onDisconnect = () => onStatus?.(false);
  s.on("connect", join);
  s.on("seats", onMessage);
  s.on("disconnect", onDisconnect);
  if (s.connected) join();
  return {
    stop() {
      s.emit("unwatch");
      s.off("connect", join);
      s.off("seats", onMessage);
      s.off("disconnect", onDisconnect);
    },
  };
}
