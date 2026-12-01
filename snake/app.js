(function () {
  "use strict";

  const Engine = window.SnakeEngine;
  const Net = window.SnakeNet;
  if (!Engine || !Net) {
    throw new Error("SnakeEngine and SnakeNet must be loaded before app.js");
  }

  const {
    GAME_STATES,
    createInitialState,
    advanceToNextLevel,
    tickTimer,
    queueDirection,
    step,
    serializeState,
    applySnapshot,
  } = Engine;

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const levelEl = document.getElementById("level-value");
  const applesEl = document.getElementById("apples-value");
  const timerEl = document.getElementById("timer-value");
  const scoreEl = document.getElementById("score-value");
  const bestScoreEl = document.getElementById("best-score-value");
  const pauseBtn = document.getElementById("pause-btn");
  const restartBtn = document.getElementById("restart-btn");
  const viewToggleBtn = document.getElementById("view-toggle-btn");
  const appShellEl = document.querySelector(".app-shell");

  const modeButtons = document.querySelectorAll(".mode-btn[data-mode]");
  const onlineLobbyEl = document.getElementById("online-lobby");
  const playerNameInput = document.getElementById("player-name-input");
  const createRoomBtn = document.getElementById("create-room-btn");
  const roomCodeInput = document.getElementById("room-code-input");
  const joinRoomBtn = document.getElementById("join-room-btn");
  const copyLinkBtn = document.getElementById("copy-link-btn");
  const roomStatusText = document.getElementById("room-status-text");
  const leaderboardListEl = document.getElementById("leaderboard-list");

  const overlayEl = document.getElementById("game-overlay");
  const overlayBadgeEl = document.getElementById("overlay-badge");
  const overlayTitleEl = document.getElementById("overlay-title");
  const overlaySubtitleEl = document.getElementById("overlay-subtitle");
  const overlayHighScoreEl = document.getElementById("overlay-highscore-badge");
  const overlayActionBtn = document.getElementById("overlay-action-btn");
  const dpadButtons = document.querySelectorAll(".dpad-btn[data-dir]");

  const LOGICAL_SIZE = 560;
  const BEST_SCORE_STORAGE_KEY = "side_quest_snake_best_score";
  const SWIPE_THRESHOLD_PX = 24;
  const OBSTACLE_WARN_TICKS = 22;

  const netClient = Net.createNetClient();

  function loadBestScore() {
    try {
      const raw = window.localStorage.getItem(BEST_SCORE_STORAGE_KEY);
      const parsed = Number.parseInt(raw ?? "0", 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch {
      return 0;
    }
  }

  function saveBestScore(score) {
    try {
      window.localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(score));
    } catch {
      // Ignore storage errors in restricted browser contexts.
    }
  }

  function hexToRgb(hex) {
    const clean = hex.replace("#", "");
    const num = Number.parseInt(clean, 16);
    return {
      r: (num >> 16) & 255,
      g: (num >> 8) & 255,
      b: num & 255,
    };
  }

  function interpolateHex(hexA, hexB, t) {
    const a = hexToRgb(hexA);
    const b = hexToRgb(hexB);
    const r = Math.round(a.r + (b.r - a.r) * t);
    const g = Math.round(a.g + (b.g - a.g) * t);
    const bl = Math.round(a.b + (b.b - a.b) * t);
    return `rgb(${r}, ${g}, ${bl})`;
  }

  let currentMode = "SOLO"; // "SOLO" | "LOCAL_2P" | "ONLINE"
  let onlinePlayers = [{ id: "host", name: "Host" }];
  let localPlayerId = "p1";
  let state = createInitialState({ mode: "SOLO", players: [{ id: "p1", name: "You" }] });
  let bestScore = loadBestScore();
  let isNewBest = false;
  let lastFrameTime = 0;
  let accumulatorMs = 0;
  let lastUiKey = "";
  let touchStart = null;

  function configureCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = LOGICAL_SIZE * dpr;
    canvas.height = LOGICAL_SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawRoundedRect(x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  function drawSnakeEyes(cellX, cellY, cellSize, direction, eyeColor) {
    const eyeRadius = Math.max(1.8, cellSize * 0.095);
    let e1 = { x: cellX + cellSize * 0.68, y: cellY + cellSize * 0.32 };
    let e2 = { x: cellX + cellSize * 0.68, y: cellY + cellSize * 0.68 };

    if (direction === "LEFT") {
      e1 = { x: cellX + cellSize * 0.32, y: cellY + cellSize * 0.32 };
      e2 = { x: cellX + cellSize * 0.32, y: cellY + cellSize * 0.68 };
    } else if (direction === "UP") {
      e1 = { x: cellX + cellSize * 0.32, y: cellY + cellSize * 0.32 };
      e2 = { x: cellX + cellSize * 0.68, y: cellY + cellSize * 0.32 };
    } else if (direction === "DOWN") {
      e1 = { x: cellX + cellSize * 0.32, y: cellY + cellSize * 0.68 };
      e2 = { x: cellX + cellSize * 0.68, y: cellY + cellSize * 0.68 };
    }

    ctx.fillStyle = eyeColor || "#052e1e";
    ctx.beginPath();
    ctx.arc(e1.x, e1.y, eyeRadius, 0, Math.PI * 2);
    ctx.arc(e2.x, e2.y, eyeRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  function renderObstacles(cellSize, nowMs) {
    for (const obs of state.obstacles) {
      const remaining = obs.expiresAtTick - state.tickCount;
      if (remaining <= OBSTACLE_WARN_TICKS && Math.floor(nowMs / 160) % 2 === 0) {
        continue;
      }

      const xs = obs.cells.map((c) => c.x);
      const ys = obs.cells.map((c) => c.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);

      const pad = 2;
      const x = minX * cellSize + pad;
      const y = minY * cellSize + pad;
      const w = (maxX - minX + 1) * cellSize - pad * 2;
      const h = (maxY - minY + 1) * cellSize - pad * 2;

      ctx.save();
      ctx.fillStyle = "#475569";
      ctx.strokeStyle = "#f97316";
      ctx.lineWidth = 2;
      drawRoundedRect(x, y, w, h, 6);
      ctx.fill();
      ctx.stroke();

      // Hazard diagonal stripe accent
      ctx.strokeStyle = "rgba(249, 115, 22, 0.55)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 5, y + h - 5);
      ctx.lineTo(x + w - 5, y + 5);
      ctx.stroke();
      ctx.restore();
    }
  }

  function renderFoods(cellSize, nowMs) {
    const pulse = 1 + 0.08 * Math.sin(nowMs * 0.006);
    for (const food of state.foods) {
      const cx = (food.x + 0.5) * cellSize;
      const cy = (food.y + 0.5) * cellSize;
      const isDrop = food.type === "drop";
      const radius = cellSize * (isDrop ? 0.3 : 0.35) * pulse;

      ctx.save();
      ctx.shadowColor = isDrop
        ? "rgba(251, 191, 36, 0.8)"
        : "rgba(251, 113, 133, 0.75)";
      ctx.shadowBlur = isDrop ? 10 : 14;
      ctx.fillStyle = isDrop ? "#fbbf24" : "#fb7185";
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.fillStyle = isDrop ? "#fef3c7" : "#fecdd3";
      ctx.beginPath();
      ctx.arc(cx - radius * 0.25, cy - radius * 0.25, radius * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function renderSnakes(cellSize) {
    for (const snake of state.snakes) {
      if (!snake.alive) {
        continue;
      }
      const len = snake.segments.length;
      for (let i = len - 1; i >= 0; i -= 1) {
        const seg = snake.segments[i];
        const cx = (seg.x + 0.5) * cellSize;
        const cy = (seg.y + 0.5) * cellSize;
        const t = len > 1 ? i / (len - 1) : 0;
        const radius =
          i === 0
            ? cellSize * 0.46
            : cellSize * (0.42 - 0.16 * t);

        ctx.fillStyle = interpolateHex(snake.color.head, snake.color.tail, t);
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();

        if (i === 0) {
          drawSnakeEyes(seg.x * cellSize, seg.y * cellSize, cellSize, snake.direction, snake.color.eye);
          if (state.snakes.length > 1) {
            ctx.fillStyle = "rgba(241, 245, 249, 0.88)";
            ctx.font = "600 10px 'Segoe UI', sans-serif";
            ctx.textAlign = "center";
            ctx.fillText(
              snake.name,
              cx,
              Math.max(10, seg.y * cellSize - 3)
            );
          }
        }
      }
    }
  }

  function renderPuzzleWalls(cellSize) {
    if (!state.puzzleWalls || state.puzzleWalls.length === 0) {
      return;
    }
    ctx.save();
    for (const wall of state.puzzleWalls) {
      const pad = 1;
      const x = wall.x * cellSize + pad;
      const y = wall.y * cellSize + pad;
      const size = cellSize - pad * 2;
      ctx.fillStyle = "#1e293b";
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 1.5;
      drawRoundedRect(x, y, size, size, 4);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function renderPortal(cellSize, nowMs) {
    if (!state.portal) {
      return;
    }
    const cx = (state.portal.x + 0.5) * cellSize;
    const cy = (state.portal.y + 0.5) * cellSize;
    const pulse = 1 + 0.14 * Math.sin(nowMs * 0.008);
    const outerR = cellSize * 0.44 * pulse;

    ctx.save();
    ctx.shadowColor = "rgba(34, 211, 238, 0.9)";
    ctx.shadowBlur = 18;
    ctx.strokeStyle = "#22d3ee";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "#a855f7";
    ctx.beginPath();
    ctx.arc(cx, cy, outerR * 0.52, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function renderBoard(nowMs) {
    const cellSize = LOGICAL_SIZE / state.gridSize;

    ctx.fillStyle = "#0d1426";
    ctx.fillRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

    ctx.strokeStyle = "rgba(148, 163, 184, 0.065)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < state.gridSize; i += 1) {
      const pos = Math.round(i * cellSize) + 0.5;
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, LOGICAL_SIZE);
      ctx.moveTo(0, pos);
      ctx.lineTo(LOGICAL_SIZE, pos);
    }
    ctx.stroke();

    renderPuzzleWalls(cellSize);
    renderObstacles(cellSize, nowMs);
    renderPortal(cellSize, nowMs);
    renderFoods(cellSize, nowMs);
    renderSnakes(cellSize);
  }

  function renderLeaderboard() {
    leaderboardListEl.innerHTML = "";
    const sorted = [...state.snakes].sort((a, b) => {
      if (a.alive !== b.alive) {
        return a.alive ? -1 : 1;
      }
      return b.score - a.score;
    });

    for (const snake of sorted) {
      const li = document.createElement("li");
      li.className = `leaderboard-item${snake.alive ? "" : " is-dead"}`;

      const left = document.createElement("span");
      left.className = "leaderboard-player";

      const dot = document.createElement("span");
      dot.className = "player-dot";
      dot.style.backgroundColor = snake.color.head;

      const nameSpan = document.createElement("span");
      nameSpan.className = "player-name";
      nameSpan.textContent = snake.name;

      left.append(dot, nameSpan);

      const scoreSpan = document.createElement("span");
      scoreSpan.className = "player-score";
      scoreSpan.textContent = String(snake.score);

      li.append(left, scoreSpan);
      leaderboardListEl.appendChild(li);
    }
  }

  function getTrackedSnake() {
    return (
      state.snakes.find((s) => s.id === localPlayerId) ||
      state.snakes[0] || { score: 0, segments: [] }
    );
  }

  function formatTimer(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function syncUI() {
    const tracked = getTrackedSnake();
    const timeText = formatTimer(state.levelTimeLeftMs);
    const lbKey = state.snakes
      .map((s) => `${s.id}:${s.level}:${s.score}:${s.alive ? 1 : 0}`)
      .join(",");
    const uiKey = `${state.level}|${state.levelApples}|${state.levelTarget}|${timeText}|${tracked.score}|${bestScore}|${state.status}|${isNewBest}|${currentMode}|${Boolean(state.portal)}|${lbKey}`;
    if (uiKey === lastUiKey) {
      return;
    }
    lastUiKey = uiKey;

    levelEl.textContent = `${state.level}/${state.maxLevel}`;
    applesEl.textContent = state.portal
      ? "PORTAL!"
      : `${state.levelApples}/${state.levelTarget}`;
    timerEl.textContent = timeText;
    scoreEl.textContent = String(tracked.score);
    bestScoreEl.textContent = String(bestScore);
    renderLeaderboard();

    const isGuest = currentMode === "ONLINE" && netClient.getRole() === "GUEST";
    pauseBtn.textContent = state.status === GAME_STATES.PAUSED ? "Resume" : "Pause";
    pauseBtn.disabled =
      isGuest ||
      state.status === GAME_STATES.LEVEL_COMPLETE ||
      state.status === GAME_STATES.GAME_OVER ||
      state.status === GAME_STATES.WON;
    restartBtn.disabled = isGuest;

    if (state.status === GAME_STATES.RUNNING) {
      overlayEl.hidden = true;
      return;
    }

    overlayEl.hidden = false;
    overlayEl.dataset.state = state.status;
    overlayHighScoreEl.hidden = !isNewBest;

    if (state.status === GAME_STATES.READY) {
      overlayBadgeEl.textContent = `LEVEL ${state.level}`;
      overlayTitleEl.textContent =
        currentMode === "LOCAL_2P"
          ? "P1: Arrows | P2: WASD"
          : "Press Arrow Keys or Swipe";
      overlaySubtitleEl.textContent = `Eat ${state.levelTarget} apples in ${formatTimer(state.levelTimeLeftMs)}, then enter the Portal!`;
      overlayActionBtn.textContent = isGuest ? "Waiting for Host..." : "Start Level";
      overlayActionBtn.disabled = isGuest;
    } else if (state.status === GAME_STATES.LEVEL_COMPLETE) {
      const isFinalNext = state.level === 9;
      overlayBadgeEl.textContent = isFinalNext
        ? "FINAL LEVEL NEXT"
        : `LEVEL ${state.level} CLEARED`;
      overlayTitleEl.textContent = isFinalNext
        ? "Final Level Reached!"
        : "Portal Reached!";
      overlaySubtitleEl.textContent = isFinalNext
        ? "You have reached Level 10 — the final and hardest puzzle!"
        : `Get ready for Level ${state.level + 1} — a harder puzzle awaits.`;
      overlayActionBtn.textContent = isGuest
        ? "Waiting for Host..."
        : isFinalNext
          ? "Enter Final Level (10)"
          : `Start Level ${state.level + 1}`;
      overlayActionBtn.disabled = isGuest;
    } else if (state.status === GAME_STATES.PAUSED) {
      overlayBadgeEl.textContent = "PAUSED";
      overlayTitleEl.textContent = "Game Paused";
      overlaySubtitleEl.textContent = "Press Space, P, or Resume to continue.";
      overlayActionBtn.textContent = "Resume";
      overlayActionBtn.disabled = isGuest;
    } else if (state.status === GAME_STATES.WON) {
      overlayBadgeEl.textContent = "CAMPAIGN VICTORY";
      overlayTitleEl.textContent = `All 10 Levels Cleared! Score: ${tracked.score}`;
      overlaySubtitleEl.textContent = "You conquered every puzzle arena.";
      overlayActionBtn.textContent = "Play Again";
      overlayActionBtn.disabled = isGuest;
    } else {
      overlayBadgeEl.textContent = state.timeExpired ? "TIME UP" : "GAME OVER";
      overlayTitleEl.textContent = state.winnerName
        ? `Winner: ${state.winnerName}`
        : `Final Score: ${tracked.score}`;
      overlaySubtitleEl.textContent = isGuest
        ? "Waiting for host to restart..."
        : "Press R, Enter, or Play Again to start a new run.";
      overlayActionBtn.textContent = isGuest ? "Waiting for Host..." : "Play Again";
      overlayActionBtn.disabled = isGuest;
    }
  }

  function buildPlayersForMode() {
    const myName = (playerNameInput.value || "").trim().slice(0, 14) || "Player 1";
    if (currentMode === "LOCAL_2P") {
      localPlayerId = "p1";
      return [
        { id: "p1", name: "P1 (Arrows)" },
        { id: "p2", name: "P2 (WASD)" },
      ];
    }
    if (currentMode === "ONLINE") {
      if (netClient.getRole() === "HOST") {
        localPlayerId = "host";
        return netClient.getHostPlayers(myName);
      }
      return onlinePlayers;
    }
    localPlayerId = "p1";
    return [{ id: "p1", name: myName }];
  }

  function resetMatch(autoRun = false) {
    state = createInitialState({
      mode: currentMode,
      players: buildPlayersForMode(),
    });
    if (autoRun) {
      state.status = GAME_STATES.RUNNING;
    }
    isNewBest = false;
    accumulatorMs = 0;
    lastUiKey = "";
    syncUI();
    if (currentMode === "ONLINE" && netClient.getRole() === "HOST") {
      netClient.broadcastState(serializeState(state));
    }
  }

  function startGame() {
    if (currentMode === "ONLINE" && netClient.getRole() === "GUEST") {
      return;
    }
    if (state.status === GAME_STATES.READY || state.status === GAME_STATES.PAUSED) {
      state.status = GAME_STATES.RUNNING;
      accumulatorMs = 0;
      syncUI();
      if (currentMode === "ONLINE" && netClient.getRole() === "HOST") {
        netClient.broadcastState(serializeState(state));
      }
    }
  }

  function togglePause() {
    if (currentMode === "ONLINE" && netClient.getRole() === "GUEST") {
      return;
    }
    if (state.status === GAME_STATES.RUNNING) {
      state.status = GAME_STATES.PAUSED;
      syncUI();
      if (currentMode === "ONLINE" && netClient.getRole() === "HOST") {
        netClient.broadcastState(serializeState(state));
      }
    } else if (state.status === GAME_STATES.PAUSED || state.status === GAME_STATES.READY) {
      startGame();
    }
  }

  function handleDirectionInput(dir, targetPlayerId = localPlayerId) {
    if (currentMode === "ONLINE" && netClient.getRole() === "GUEST") {
      netClient.sendInput(dir);
      return;
    }
    if (state.status === GAME_STATES.READY) {
      startGame();
    }
    if (state.status === GAME_STATES.RUNNING) {
      queueDirection(state, targetPlayerId, dir);
    }
  }

  function switchMode(mode) {
    currentMode = mode;
    modeButtons.forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.mode === mode);
    });
    onlineLobbyEl.hidden = mode !== "ONLINE";

    if (mode !== "ONLINE") {
      netClient.disconnect();
      copyLinkBtn.hidden = true;
    }
    resetMatch(false);
  }

  function handleKeyDown(event) {
    if (document.activeElement && document.activeElement.tagName === "INPUT") {
      return;
    }

    const key = event.key;
    const arrowMap = {
      ArrowUp: "UP",
      ArrowDown: "DOWN",
      ArrowLeft: "LEFT",
      ArrowRight: "RIGHT",
    };
    const wasdMap = {
      w: "UP",
      W: "UP",
      s: "DOWN",
      S: "DOWN",
      a: "LEFT",
      A: "LEFT",
      d: "D_CHECK",
    };

    if (Object.prototype.hasOwnProperty.call(arrowMap, key)) {
      event.preventDefault();
      handleDirectionInput(arrowMap[key], localPlayerId);
      return;
    }

    if (key === "d" || key === "D") {
      event.preventDefault();
      handleDirectionInput(
        "RIGHT",
        currentMode === "LOCAL_2P" ? "p2" : localPlayerId
      );
      return;
    }

    if (Object.prototype.hasOwnProperty.call(wasdMap, key) && wasdMap[key] !== "D_CHECK") {
      event.preventDefault();
      handleDirectionInput(
        wasdMap[key],
        currentMode === "LOCAL_2P" ? "p2" : localPlayerId
      );
      return;
    }

    if (key === " " || key === "p" || key === "P") {
      event.preventDefault();
      togglePause();
      return;
    }

    if (key === "r" || key === "R") {
      event.preventDefault();
      if (!(currentMode === "ONLINE" && netClient.getRole() === "GUEST")) {
        resetMatch(false);
      }
      return;
    }

    if (
      key === "Enter" &&
      (state.status === GAME_STATES.GAME_OVER || state.status === GAME_STATES.WON)
    ) {
      event.preventDefault();
      if (!(currentMode === "ONLINE" && netClient.getRole() === "GUEST")) {
        resetMatch(false);
      }
    }
  }

  // Mobile Touch Swipe on Canvas
  canvas.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length === 1) {
        touchStart = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
        };
      }
    },
    { passive: true }
  );

  canvas.addEventListener(
    "touchmove",
    (e) => {
      if (!touchStart || e.touches.length !== 1) {
        return;
      }
      const dx = e.touches[0].clientX - touchStart.x;
      const dy = e.touches[0].clientY - touchStart.y;
      if (Math.abs(dx) < SWIPE_THRESHOLD_PX && Math.abs(dy) < SWIPE_THRESHOLD_PX) {
        return;
      }
      e.preventDefault();
      if (Math.abs(dx) > Math.abs(dy)) {
        handleDirectionInput(dx > 0 ? "RIGHT" : "LEFT", localPlayerId);
      } else {
        handleDirectionInput(dy > 0 ? "DOWN" : "UP", localPlayerId);
      }
      touchStart = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
      };
    },
    { passive: false }
  );

  canvas.addEventListener("touchend", () => {
    touchStart = null;
  });

  // Online Room Buttons
  createRoomBtn.addEventListener("click", async () => {
    const myName = (playerNameInput.value || "").trim().slice(0, 14) || "Host";
    roomStatusText.textContent = "Creating room...";
    try {
      const info = await netClient.createRoom(myName, {
        onPlayersChanged: (players) => {
          onlinePlayers = players;
          roomStatusText.textContent = `Room ${info.roomCode} — ${players.length} player(s) connected`;
          if (state.status === GAME_STATES.READY) {
            resetMatch(false);
          }
        },
        onRemoteInput: (guestId, dir) => {
          if (state.status === GAME_STATES.RUNNING) {
            queueDirection(state, guestId, dir);
          }
        },
        onPlayerLeft: (guestId) => {
          const snake = state.snakes.find((s) => s.id === guestId);
          if (snake) {
            snake.alive = false;
          }
        },
      });
      localPlayerId = info.localPlayerId;
      roomCodeInput.value = info.roomCode;
      copyLinkBtn.hidden = false;
      copyLinkBtn.dataset.inviteUrl = info.inviteUrl;
      roomStatusText.textContent = `Room ${info.roomCode} ready! Share code or link with friends.`;
      resetMatch(false);
    } catch (err) {
      roomStatusText.textContent = err.message || "Could not create room.";
    }
  });

  joinRoomBtn.addEventListener("click", async () => {
    const code = roomCodeInput.value;
    const myName = (playerNameInput.value || "").trim().slice(0, 14) || "Guest";
    roomStatusText.textContent = "Joining room...";
    try {
      const info = await netClient.joinRoom(code, myName, {
        onStateSnapshot: (snapshot) => {
          applySnapshot(state, snapshot);
          syncUI();
        },
        onDisconnected: () => {
          roomStatusText.textContent = "Disconnected from host.";
        },
      });
      localPlayerId = info.localPlayerId;
      copyLinkBtn.hidden = true;
      roomStatusText.textContent = `Joined room ${info.roomCode}. Host controls match start.`;
      syncUI();
    } catch (err) {
      roomStatusText.textContent = err.message || "Could not join room.";
    }
  });

  copyLinkBtn.addEventListener("click", async () => {
    const url = copyLinkBtn.dataset.inviteUrl;
    if (!url) {
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      roomStatusText.textContent = "Invite link copied to clipboard!";
    } catch {
      roomStatusText.textContent = `Share link: ${url}`;
    }
  });

  // Mode & HUD Listeners
  modeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      switchMode(btn.dataset.mode);
      btn.blur();
    });
  });

  if (viewToggleBtn && appShellEl) {
    viewToggleBtn.addEventListener("click", () => {
      const nextView =
        appShellEl.dataset.view === "PORTRAIT" ? "LANDSCAPE" : "PORTRAIT";
      appShellEl.dataset.view = nextView;
      viewToggleBtn.textContent =
        nextView === "PORTRAIT" ? "View: Mobile" : "View: Window";
      viewToggleBtn.blur();
    });
  }

  pauseBtn.addEventListener("click", () => {
    togglePause();
    pauseBtn.blur();
  });

  restartBtn.addEventListener("click", () => {
    if (!(currentMode === "ONLINE" && netClient.getRole() === "GUEST")) {
      resetMatch(false);
    }
    restartBtn.blur();
  });

  overlayActionBtn.addEventListener("click", () => {
    if (state.status === GAME_STATES.LEVEL_COMPLETE) {
      advanceToNextLevel(state);
      accumulatorMs = 0;
      syncUI();
      if (currentMode === "ONLINE" && netClient.getRole() === "HOST") {
        netClient.broadcastState(serializeState(state));
      }
    } else if (state.status === GAME_STATES.GAME_OVER || state.status === GAME_STATES.WON) {
      resetMatch(false);
    } else {
      startGame();
    }
    overlayActionBtn.blur();
  });

  dpadButtons.forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const dir = btn.dataset.dir;
      if (dir) {
        handleDirectionInput(dir, localPlayerId);
      }
      btn.blur();
    });
  });

  window.addEventListener("keydown", handleKeyDown, { passive: false });
  window.addEventListener("resize", configureCanvas);
  document.addEventListener("visibilitychange", () => {
    if (
      document.hidden &&
      currentMode !== "ONLINE" &&
      state.status === GAME_STATES.RUNNING
    ) {
      state.status = GAME_STATES.PAUSED;
      syncUI();
    }
  });

  function gameLoop(nowMs) {
    if (!lastFrameTime) {
      lastFrameTime = nowMs;
    }
    const deltaMs = Math.min(nowMs - lastFrameTime, 250);
    lastFrameTime = nowMs;

    const isGuest = currentMode === "ONLINE" && netClient.getRole() === "GUEST";
    if (!isGuest && state.status === GAME_STATES.RUNNING) {
      tickTimer(state, deltaMs);
      accumulatorMs += deltaMs;
      let stepped = false;
      while (accumulatorMs >= state.tickMs && state.status === GAME_STATES.RUNNING) {
        accumulatorMs -= state.tickMs;
        step(state);
        stepped = true;
        const tracked = getTrackedSnake();
        if (tracked.score > bestScore) {
          bestScore = tracked.score;
          isNewBest = true;
          saveBestScore(bestScore);
        }
      }
      if ((stepped || state.status !== GAME_STATES.RUNNING) && currentMode === "ONLINE" && netClient.getRole() === "HOST") {
        netClient.broadcastState(serializeState(state));
      }
      syncUI();
    }

    renderBoard(nowMs);
    window.requestAnimationFrame(gameLoop);
  }

  // Boot
  configureCanvas();
  const urlRoom = Net.getRoomCodeFromUrl();
  if (urlRoom) {
    switchMode("ONLINE");
    roomCodeInput.value = urlRoom;
    roomStatusText.textContent = `Room ${urlRoom} pre-filled. Enter your name and tap Join.`;
  } else {
    syncUI();
  }
  window.requestAnimationFrame(gameLoop);
})();
