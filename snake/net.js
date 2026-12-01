(function (root) {
  "use strict";

  const PEER_PREFIX = "sq-snake-";

  function generateRoomCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i += 1) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  function normalizeRoomCode(raw) {
    return String(raw || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
  }

  function getRoomCodeFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const code = normalizeRoomCode(params.get("room"));
      return code || null;
    } catch {
      return null;
    }
  }

  function buildInviteUrl(roomCode) {
    const url = new URL(window.location.href);
    url.searchParams.set("room", normalizeRoomCode(roomCode));
    return url.toString();
  }

  function createNetClient() {
    let peer = null;
    let role = null; // "HOST" | "GUEST"
    let roomCode = null;
    let localPlayerId = null;
    let hostConn = null;
    const guestConns = new Map(); // peerId -> { conn, name }

    function cleanup() {
      guestConns.forEach(({ conn }) => {
        try {
          conn.close();
        } catch {
          // Ignore close errors.
        }
      });
      guestConns.clear();

      if (hostConn) {
        try {
          hostConn.close();
        } catch {
          // Ignore close errors.
        }
        hostConn = null;
      }

      if (peer) {
        try {
          peer.destroy();
        } catch {
          // Ignore destroy errors.
        }
        peer = null;
      }

      role = null;
      roomCode = null;
      localPlayerId = null;
    }

    function ensurePeerJs() {
      if (typeof window.Peer !== "function") {
        throw new Error(
          "PeerJS is unavailable (offline or blocked). Use Solo or Local 2P mode."
        );
      }
    }

    function createRoom(playerName, handlers = {}) {
      ensurePeerJs();
      cleanup();

      const code = generateRoomCode();
      role = "HOST";
      roomCode = code;
      localPlayerId = "host";

      return new Promise((resolve, reject) => {
        let settled = false;
        peer = new window.Peer(`${PEER_PREFIX}${code}`);

        peer.on("open", () => {
          settled = true;
          resolve({
            roomCode: code,
            inviteUrl: buildInviteUrl(code),
            localPlayerId,
          });
        });

        peer.on("connection", (conn) => {
          const guestId = conn.peer;
          guestConns.set(guestId, { conn, name: `Player ${guestConns.size + 2}` });

          conn.on("data", (msg) => {
            if (!msg || typeof msg !== "object") {
              return;
            }
            if (msg.type === "join") {
              const cleanName = String(msg.name || "").trim().slice(0, 14) || `Guest`;
              guestConns.set(guestId, { conn, name: cleanName });
              conn.send({ type: "welcome", playerId: guestId });
              if (handlers.onPlayersChanged) {
                handlers.onPlayersChanged(getHostPlayers(playerName));
              }
            } else if (msg.type === "input" && handlers.onRemoteInput) {
              handlers.onRemoteInput(guestId, msg.dir);
            }
          });

          const handleDrop = () => {
            if (guestConns.has(guestId)) {
              guestConns.delete(guestId);
              if (handlers.onPlayerLeft) {
                handlers.onPlayerLeft(guestId);
              }
              if (handlers.onPlayersChanged) {
                handlers.onPlayersChanged(getHostPlayers(playerName));
              }
            }
          };

          conn.on("close", handleDrop);
          conn.on("error", handleDrop);
        });

        peer.on("error", (err) => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(err);
          } else if (handlers.onError) {
            handlers.onError(err);
          }
        });
      });
    }

    function getHostPlayers(hostName) {
      const players = [{ id: "host", name: hostName || "Host" }];
      guestConns.forEach((entry, id) => {
        players.push({ id, name: entry.name });
      });
      return players;
    }

    function joinRoom(rawCode, playerName, handlers = {}) {
      ensurePeerJs();
      const code = normalizeRoomCode(rawCode);
      if (!code) {
        return Promise.reject(new Error("Please enter a valid room code."));
      }

      cleanup();
      role = "GUEST";
      roomCode = code;

      return new Promise((resolve, reject) => {
        let settled = false;
        peer = new window.Peer();

        peer.on("open", (myId) => {
          localPlayerId = myId;
          hostConn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });

          hostConn.on("open", () => {
            hostConn.send({ type: "join", name: playerName || "Guest" });
            settled = true;
            resolve({ roomCode: code, localPlayerId: myId });
          });

          hostConn.on("data", (msg) => {
            if (!msg || typeof msg !== "object") {
              return;
            }
            if (msg.type === "state" && handlers.onStateSnapshot) {
              handlers.onStateSnapshot(msg.snapshot);
            }
          });

          const handleDisconnect = () => {
            if (handlers.onDisconnected) {
              handlers.onDisconnected();
            }
          };

          hostConn.on("close", handleDisconnect);
          hostConn.on("error", (err) => {
            if (!settled) {
              settled = true;
              cleanup();
              reject(err);
            } else {
              handleDisconnect();
            }
          });
        });

        peer.on("error", (err) => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(err);
          } else if (handlers.onError) {
            handlers.onError(err);
          }
        });
      });
    }

    function sendInput(dir) {
      if (role === "GUEST" && hostConn && hostConn.open) {
        hostConn.send({ type: "input", dir });
      }
    }

    function broadcastState(snapshot) {
      if (role !== "HOST") {
        return;
      }
      guestConns.forEach(({ conn }) => {
        if (conn.open) {
          conn.send({ type: "state", snapshot });
        }
      });
    }

    return {
      createRoom,
      joinRoom,
      sendInput,
      broadcastState,
      getHostPlayers,
      disconnect: cleanup,
      getRole: () => role,
      getRoomCode: () => roomCode,
      getLocalPlayerId: () => localPlayerId,
    };
  }

  root.SnakeNet = Object.freeze({
    getRoomCodeFromUrl,
    buildInviteUrl,
    normalizeRoomCode,
    createNetClient,
  });
})(typeof window !== "undefined" ? window : globalThis);
