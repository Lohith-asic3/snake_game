(function () {
  "use strict";

  const Engine = window.SnakeEngine;
  if (!Engine) {
    throw new Error("SnakeEngine must be loaded before app.js");
  }

  const { GAME_STATES, BASE_TICK_MS, createInitialState, queueDirection, step } = Engine;

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const scoreEl = document.getElementById("score-value");
  const bestScoreEl = document.getElementById("best-score-value");
  const lengthEl = document.getElementById("length-value");
  const speedEl = document.getElementById("speed-value");
  const pauseBtn = document.getElementById("pause-btn");
  const restartBtn = document.getElementById("restart-btn");

  const overlayEl = document.getElementById("game-overlay");
  const overlayBadgeEl = document.getElementById("overlay-badge");
  const overlayTitleEl = document.getElementById("overlay-title");
  const overlaySubtitleEl = document.getElementById("overlay-subtitle");
  const overlayHighScoreEl = document.getElementById("overlay-highscore-badge");
  const overlayActionBtn = document.getElementById("overlay-action-btn");
  const dpadButtons = document.querySelectorAll(".dpad-btn[data-dir]");

  const LOGICAL_SIZE = 480;
  const BEST_SCORE_STORAGE_KEY = "side_quest_snake_best_score";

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

  let state = createInitialState();
  let bestScore = loadBestScore();
  let isNewBest = false;
  let lastFrameTime = 0;
  let accumulatorMs = 0;
  let lastUiKey = "";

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

  function renderBoard(nowMs) {
    const cellSize = LOGICAL_SIZE / state.gridSize;

    // Background
    ctx.fillStyle = "#0d1426";
    ctx.fillRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

    // Subtle grid lines
    ctx.strokeStyle = "rgba(148, 163, 184, 0.07)";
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

    // Food with gentle pulse
    if (state.food) {
      const cx = (state.food.x + 0.5) * cellSize;
      const cy = (state.food.y + 0.5) * cellSize;
      const pulse = 1 + 0.08 * Math.sin(nowMs * 0.006);
      const radius = cellSize * 0.34 * pulse;

      ctx.save();
      ctx.shadowColor = "rgba(251, 113, 133, 0.75)";
      ctx.shadowBlur = 14;
      ctx.fillStyle = "#fb7185";
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      // Inner highlight
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#fecdd3";
      ctx.beginPath();
      ctx.arc(cx - radius * 0.25, cy - radius * 0.25, radius * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Snake segments (tail to head)
    const len = state.snake.length;
    for (let i = len - 1; i >= 0; i -= 1) {
      const seg = state.snake[i];
      const pad = i === 0 ? 1.5 : 2.2;
      const x = seg.x * cellSize + pad;
      const y = seg.y * cellSize + pad;
      const size = cellSize - pad * 2;
      const t = len > 1 ? 1 - i / (len - 1) : 1;

      const r = Math.round(16 + t * 36);
      const g = Math.round(145 + t * 66);
      const b = Math.round(105 + t * 48);
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;

      drawRoundedRect(x, y, size, size, i === 0 ? 7 : 5);
      ctx.fill();

      if (i === 0) {
        drawSnakeEyes(seg.x * cellSize, seg.y * cellSize, cellSize, state.direction);
      }
    }
  }

  function drawSnakeEyes(cellX, cellY, cellSize, direction) {
    const eyeRadius = Math.max(2, cellSize * 0.095);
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

    ctx.fillStyle = "#052e1e";
    ctx.beginPath();
    ctx.arc(e1.x, e1.y, eyeRadius, 0, Math.PI * 2);
    ctx.arc(e2.x, e2.y, eyeRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  function syncUI() {
    const speedMultiplier = (BASE_TICK_MS / state.tickMs).toFixed(1);
    const uiKey = `${state.score}|${bestScore}|${state.snake.length}|${speedMultiplier}|${state.status}|${isNewBest}`;
    if (uiKey === lastUiKey) {
      return;
    }
    lastUiKey = uiKey;

    scoreEl.textContent = String(state.score);
    bestScoreEl.textContent = String(bestScore);
    lengthEl.textContent = String(state.snake.length);
    speedEl.textContent = `${speedMultiplier}x`;

    pauseBtn.textContent = state.status === GAME_STATES.PAUSED ? "Resume" : "Pause";
    pauseBtn.disabled =
      state.status === GAME_STATES.GAME_OVER || state.status === GAME_STATES.WON;

    if (state.status === GAME_STATES.RUNNING) {
      overlayEl.hidden = true;
      return;
    }

    overlayEl.hidden = false;
    overlayEl.dataset.state = state.status;
    overlayHighScoreEl.hidden = !isNewBest;

    if (state.status === GAME_STATES.READY) {
      overlayBadgeEl.textContent = "READY";
      overlayTitleEl.textContent = "Press Arrow Keys to Play";
      overlaySubtitleEl.textContent =
        "Steer with Arrow Keys or WASD. Collect food to grow and avoid walls or your own tail.";
      overlayActionBtn.textContent = "Start Game";
    } else if (state.status === GAME_STATES.PAUSED) {
      overlayBadgeEl.textContent = "PAUSED";
      overlayTitleEl.textContent = "Game Paused";
      overlaySubtitleEl.textContent = "Press Space, P, or Resume to continue.";
      overlayActionBtn.textContent = "Resume";
    } else if (state.status === GAME_STATES.WON) {
      overlayBadgeEl.textContent = "VICTORY";
      overlayTitleEl.textContent = `Perfect Board! Score: ${state.score}`;
      overlaySubtitleEl.textContent = "You filled every cell on the grid.";
      overlayActionBtn.textContent = "Play Again";
    } else {
      overlayBadgeEl.textContent = "GAME OVER";
      overlayTitleEl.textContent = `Final Score: ${state.score}`;
      overlaySubtitleEl.textContent = "Press R, Enter, or Play Again to start a new run.";
      overlayActionBtn.textContent = "Play Again";
    }
  }

  function startGame() {
    if (state.status === GAME_STATES.READY || state.status === GAME_STATES.PAUSED) {
      state.status = GAME_STATES.RUNNING;
      accumulatorMs = 0;
      syncUI();
    }
  }

  function togglePause() {
    if (state.status === GAME_STATES.RUNNING) {
      state.status = GAME_STATES.PAUSED;
      syncUI();
    } else if (state.status === GAME_STATES.PAUSED || state.status === GAME_STATES.READY) {
      startGame();
    }
  }

  function restartGame() {
    state = createInitialState();
    isNewBest = false;
    accumulatorMs = 0;
    syncUI();
  }

  function handleDirectionInput(dir) {
    if (state.status === GAME_STATES.READY) {
      startGame();
    }
    if (state.status === GAME_STATES.RUNNING) {
      queueDirection(state, dir);
    }
  }

  function handleKeyDown(event) {
    const key = event.key;
    const keyMap = {
      ArrowUp: "UP",
      ArrowDown: "DOWN",
      ArrowLeft: "LEFT",
      ArrowRight: "RIGHT",
      w: "UP",
      W: "UP",
      s: "DOWN",
      S: "DOWN",
      a: "LEFT",
      A: "LEFT",
      d: "RIGHT",
      D: "RIGHT",
    };

    if (Object.prototype.hasOwnProperty.call(keyMap, key)) {
      event.preventDefault();
      handleDirectionInput(keyMap[key]);
      return;
    }

    if (key === " " || key === "p" || key === "P") {
      event.preventDefault();
      togglePause();
      return;
    }

    if (key === "r" || key === "R") {
      event.preventDefault();
      restartGame();
      return;
    }

    if (
      key === "Enter" &&
      (state.status === GAME_STATES.GAME_OVER || state.status === GAME_STATES.WON)
    ) {
      event.preventDefault();
      restartGame();
    }
  }

  function gameLoop(nowMs) {
    if (!lastFrameTime) {
      lastFrameTime = nowMs;
    }
    const deltaMs = Math.min(nowMs - lastFrameTime, 250);
    lastFrameTime = nowMs;

    if (state.status === GAME_STATES.RUNNING) {
      accumulatorMs += deltaMs;
      while (accumulatorMs >= state.tickMs && state.status === GAME_STATES.RUNNING) {
        accumulatorMs -= state.tickMs;
        step(state);
        if (state.score > bestScore) {
          bestScore = state.score;
          isNewBest = true;
          saveBestScore(bestScore);
        }
      }
      syncUI();
    }

    renderBoard(nowMs);
    window.requestAnimationFrame(gameLoop);
  }

  // Event listeners
  window.addEventListener("keydown", handleKeyDown, { passive: false });
  window.addEventListener("resize", configureCanvas);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.status === GAME_STATES.RUNNING) {
      state.status = GAME_STATES.PAUSED;
      syncUI();
    }
  });

  pauseBtn.addEventListener("click", () => {
    togglePause();
    pauseBtn.blur();
  });

  restartBtn.addEventListener("click", () => {
    restartGame();
    restartBtn.blur();
  });

  overlayActionBtn.addEventListener("click", () => {
    if (state.status === GAME_STATES.GAME_OVER || state.status === GAME_STATES.WON) {
      restartGame();
    } else {
      startGame();
    }
    overlayActionBtn.blur();
  });

  dpadButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const dir = btn.dataset.dir;
      if (dir) {
        handleDirectionInput(dir);
      }
      btn.blur();
    });
  });

  // Boot
  configureCanvas();
  syncUI();
  window.requestAnimationFrame(gameLoop);
})();
