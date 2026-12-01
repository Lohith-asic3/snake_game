(function (root) {
  "use strict";

  const GRID_SIZE = 28;
  const BASE_TICK_MS = 135;
  const MIN_TICK_MS = 72;
  const SPEED_STEP_MS = 2;
  const MAX_TURN_QUEUE = 2;

  const OBSTACLE_SPAWN_INTERVAL_TICKS = 35;
  const OBSTACLE_LIFETIME_TICKS = 90; // ~12 seconds at base speed
  const MAX_ACTIVE_OBSTACLES = 4;

  const DIRECTIONS = Object.freeze({
    UP: Object.freeze({ dx: 0, dy: -1 }),
    DOWN: Object.freeze({ dx: 0, dy: 1 }),
    LEFT: Object.freeze({ dx: -1, dy: 0 }),
    RIGHT: Object.freeze({ dx: 1, dy: 0 }),
  });

  const GAME_STATES = Object.freeze({
    READY: "READY",
    RUNNING: "RUNNING",
    PAUSED: "PAUSED",
    GAME_OVER: "GAME_OVER",
    WON: "WON",
  });

  const COLOR_PALETTES = Object.freeze([
    Object.freeze({ name: "Emerald", head: "#34d399", tail: "#059669", eye: "#022c22" }),
    Object.freeze({ name: "Cyan", head: "#22d3ee", tail: "#0284c7", eye: "#082f49" }),
    Object.freeze({ name: "Amber", head: "#fbbf24", tail: "#d97706", eye: "#451a03" }),
    Object.freeze({ name: "Rose", head: "#fb7185", tail: "#e11d48", eye: "#4c0519" }),
    Object.freeze({ name: "Violet", head: "#c084fc", tail: "#7c3aed", eye: "#2e1065" }),
    Object.freeze({ name: "Sky", head: "#60a5fa", tail: "#2563eb", eye: "#172554" }),
  ]);

  const SPAWN_SLOTS = Object.freeze([
    { x: 5, y: 6, dir: "RIGHT" },
    { x: 22, y: 21, dir: "LEFT" },
    { x: 22, y: 6, dir: "DOWN" },
    { x: 5, y: 21, dir: "UP" },
    { x: 14, y: 5, dir: "DOWN" },
    { x: 14, y: 22, dir: "UP" },
  ]);

  function isValidDirection(dir) {
    return Object.prototype.hasOwnProperty.call(DIRECTIONS, dir);
  }

  function isOppositeDirection(dirA, dirB) {
    if (!isValidDirection(dirA) || !isValidDirection(dirB)) {
      return false;
    }
    const a = DIRECTIONS[dirA];
    const b = DIRECTIONS[dirB];
    return a.dx + b.dx === 0 && a.dy + b.dy === 0;
  }

  function computeTickMs(maxScore) {
    return Math.max(MIN_TICK_MS, BASE_TICK_MS - maxScore * SPEED_STEP_MS);
  }

  function cellKey(x, y) {
    return `${x},${y}`;
  }

  function getOccupiedSet(state, includeHeadBuffer = false) {
    const occupied = new Set();

    for (const snake of state.snakes) {
      if (!snake.alive) {
        continue;
      }
      for (const seg of snake.segments) {
        occupied.add(cellKey(seg.x, seg.y));
      }
      if (includeHeadBuffer && snake.segments.length > 0) {
        const head = snake.segments[0];
        const vec = DIRECTIONS[snake.direction];
        for (let stepAhead = 1; stepAhead <= 3; stepAhead += 1) {
          occupied.add(cellKey(head.x + vec.dx * stepAhead, head.y + vec.dy * stepAhead));
        }
      }
    }

    for (const food of state.foods) {
      occupied.add(cellKey(food.x, food.y));
    }

    for (const obs of state.obstacles) {
      for (const cell of obs.cells) {
        occupied.add(cellKey(cell.x, cell.y));
      }
    }

    return occupied;
  }

  function spawnFood(state, type = "normal", rng = Math.random) {
    const occupied = getOccupiedSet(state, false);
    const emptyCells = [];

    for (let y = 0; y < state.gridSize; y += 1) {
      for (let x = 0; x < state.gridSize; x += 1) {
        if (!occupied.has(cellKey(x, y))) {
          emptyCells.push({ x, y });
        }
      }
    }

    if (emptyCells.length === 0) {
      return null;
    }

    const chosen = emptyCells[Math.floor(rng() * emptyCells.length)];
    return { x: chosen.x, y: chosen.y, type };
  }

  function spawnTemporaryObstacle(state, rng = Math.random) {
    if (state.obstacles.length >= MAX_ACTIVE_OBSTACLES) {
      return null;
    }

    const blocked = getOccupiedSet(state, true);
    const candidates = [];

    for (let y = 0; y < state.gridSize; y += 1) {
      for (let x = 0; x < state.gridSize; x += 1) {
        if (blocked.has(cellKey(x, y))) {
          continue;
        }
        // Horizontal 2x1
        if (x + 1 < state.gridSize && !blocked.has(cellKey(x + 1, y))) {
          candidates.push([
            { x, y },
            { x: x + 1, y },
          ]);
        }
        // Vertical 1x2
        if (y + 1 < state.gridSize && !blocked.has(cellKey(x, y + 1))) {
          candidates.push([
            { x, y },
            { x, y: y + 1 },
          ]);
        }
      }
    }

    if (candidates.length === 0) {
      return null;
    }

    const cells = candidates[Math.floor(rng() * candidates.length)];
    const obstacle = {
      id: `obs_${state.tickCount}_${Math.floor(rng() * 10000)}`,
      cells,
      createdAtTick: state.tickCount,
      expiresAtTick: state.tickCount + OBSTACLE_LIFETIME_TICKS,
    };
    state.obstacles.push(obstacle);
    return obstacle;
  }

  function createSnake(player, index) {
    const slot = SPAWN_SLOTS[index % SPAWN_SLOTS.length];
    const vec = DIRECTIONS[slot.dir];
    const palette = COLOR_PALETTES[index % COLOR_PALETTES.length];

    const segments = [
      { x: slot.x, y: slot.y },
      { x: slot.x - vec.dx, y: slot.y - vec.dy },
      { x: slot.x - vec.dx * 2, y: slot.y - vec.dy * 2 },
    ];

    return {
      id: player.id,
      name: player.name || `Player ${index + 1}`,
      color: palette,
      segments,
      direction: slot.dir,
      turnQueue: [],
      score: 0,
      alive: true,
    };
  }

  function createInitialState(options = {}) {
    const gridSize = options.gridSize ?? GRID_SIZE;
    const mode = options.mode ?? "SOLO";
    const rng = options.rng ?? Math.random;
    const players =
      options.players && options.players.length > 0
        ? options.players
        : [{ id: "p1", name: "Player 1" }];

    const snakes = players.map((p, idx) => createSnake(p, idx));
    const state = {
      gridSize,
      mode,
      snakes,
      foods: [],
      obstacles: [],
      tickCount: 0,
      tickMs: BASE_TICK_MS,
      status: GAME_STATES.READY,
      winnerId: null,
      winnerName: null,
    };

    const foodTarget = Math.max(1, Math.min(3, snakes.length));
    for (let i = 0; i < foodTarget; i += 1) {
      const f = spawnFood(state, "normal", rng);
      if (f) {
        state.foods.push(f);
      }
    }

    return state;
  }

  function getSnakeById(state, snakeId) {
    return state.snakes.find((s) => s.id === snakeId) || null;
  }

  function queueDirection(state, snakeId, dir) {
    if (!isValidDirection(dir)) {
      return false;
    }
    if (state.status !== GAME_STATES.READY && state.status !== GAME_STATES.RUNNING) {
      return false;
    }

    const snake = getSnakeById(state, snakeId);
    if (!snake || !snake.alive || snake.turnQueue.length >= MAX_TURN_QUEUE) {
      return false;
    }

    const referenceDir =
      snake.turnQueue.length > 0
        ? snake.turnQueue[snake.turnQueue.length - 1]
        : snake.direction;

    if (dir === referenceDir || isOppositeDirection(dir, referenceDir)) {
      return false;
    }

    snake.turnQueue.push(dir);
    return true;
  }

  function dropFoodAlongSnake(state, snake) {
    const existingFood = new Set(state.foods.map((f) => cellKey(f.x, f.y)));
    const obstacleCells = new Set();
    for (const obs of state.obstacles) {
      for (const c of obs.cells) {
        obstacleCells.add(cellKey(c.x, c.y));
      }
    }

    for (const seg of snake.segments) {
      if (
        seg.x >= 0 &&
        seg.x < state.gridSize &&
        seg.y >= 0 &&
        seg.y < state.gridSize
      ) {
        const key = cellKey(seg.x, seg.y);
        if (!existingFood.has(key) && !obstacleCells.has(key)) {
          state.foods.push({ x: seg.x, y: seg.y, type: "drop" });
          existingFood.add(key);
        }
      }
    }
  }

  function resolveRoundWinner(state) {
    const aliveSnakes = state.snakes.filter((s) => s.alive);
    if (state.snakes.length <= 1) {
      if (aliveSnakes.length === 0) {
        state.status = GAME_STATES.GAME_OVER;
      }
      return;
    }

    if (aliveSnakes.length === 1) {
      state.status = GAME_STATES.GAME_OVER;
      state.winnerId = aliveSnakes[0].id;
      state.winnerName = aliveSnakes[0].name;
    } else if (aliveSnakes.length === 0) {
      const sorted = [...state.snakes].sort((a, b) => b.score - a.score);
      state.status = GAME_STATES.GAME_OVER;
      state.winnerId = sorted[0]?.id ?? null;
      state.winnerName = sorted[0]?.name ?? null;
    }
  }

  function step(state, rng = Math.random) {
    if (state.status !== GAME_STATES.RUNNING) {
      return state;
    }

    state.tickCount += 1;

    // Expire temporary 2-cell obstacles
    state.obstacles = state.obstacles.filter((obs) => obs.expiresAtTick > state.tickCount);

    // Periodically spawn temporary 2-cell obstacle
    if (state.tickCount > 0 && state.tickCount % OBSTACLE_SPAWN_INTERVAL_TICKS === 0) {
      spawnTemporaryObstacle(state, rng);
    }

    const obstacleSet = new Set();
    for (const obs of state.obstacles) {
      for (const c of obs.cells) {
        obstacleSet.add(cellKey(c.x, c.y));
      }
    }

    const livingSnakes = state.snakes.filter((s) => s.alive);
    const plannedMoves = new Map();

    // 1. Compute planned next head & food consumption for each living snake
    for (const snake of livingSnakes) {
      if (snake.turnQueue.length > 0) {
        snake.direction = snake.turnQueue.shift();
      }
      const vec = DIRECTIONS[snake.direction];
      const nextX = snake.segments[0].x + vec.dx;
      const nextY = snake.segments[0].y + vec.dy;
      const foodIdx = state.foods.findIndex((f) => f.x === nextX && f.y === nextY);

      plannedMoves.set(snake.id, {
        nextX,
        nextY,
        willEat: foodIdx !== -1,
        foodIdx,
      });
    }

    // 2. Detect simultaneous head-on collisions onto the same cell
    const headCounts = new Map();
    for (const [, move] of plannedMoves) {
      const k = cellKey(move.nextX, move.nextY);
      headCounts.set(k, (headCounts.get(k) || 0) + 1);
    }

    // 3. Evaluate wall, obstacle, self, other-snake body, and head-on deaths
    const newlyDeadIds = new Set();
    for (const snake of livingSnakes) {
      const move = plannedMoves.get(snake.id);
      const { nextX, nextY } = move;

      if (
        nextX < 0 ||
        nextX >= state.gridSize ||
        nextY < 0 ||
        nextY >= state.gridSize
      ) {
        newlyDeadIds.add(snake.id);
        continue;
      }

      if (obstacleSet.has(cellKey(nextX, nextY))) {
        newlyDeadIds.add(snake.id);
        continue;
      }

      if ((headCounts.get(cellKey(nextX, nextY)) || 0) > 1) {
        newlyDeadIds.add(snake.id);
        continue;
      }

      let hitBody = false;
      for (const other of livingSnakes) {
        const otherMove = plannedMoves.get(other.id);
        const bodyToCheck = otherMove.willEat
          ? other.segments
          : other.segments.slice(0, -1);

        if (bodyToCheck.some((seg) => seg.x === nextX && seg.y === nextY)) {
          hitBody = true;
          break;
        }
      }

      if (hitBody) {
        newlyDeadIds.add(snake.id);
      }
    }

    // 4. Advance surviving snakes and handle food eating
    const eatenFoodIndices = new Set();
    for (const snake of livingSnakes) {
      if (newlyDeadIds.has(snake.id)) {
        continue;
      }
      const move = plannedMoves.get(snake.id);
      snake.segments.unshift({ x: move.nextX, y: move.nextY });
      if (move.willEat) {
        snake.score += 1;
        eatenFoodIndices.add(move.foodIdx);
      } else {
        snake.segments.pop();
      }
    }

    if (eatenFoodIndices.size > 0) {
      state.foods = state.foods.filter((_, idx) => !eatenFoodIndices.has(idx));
    }

    // 5. Mark dead snakes and drop food along their bodies
    for (const snake of livingSnakes) {
      if (newlyDeadIds.has(snake.id)) {
        snake.alive = false;
        dropFoodAlongSnake(state, snake);
      }
    }

    // Ensure at least 1 normal food pellet exists if grid has space
    const hasNormalFood = state.foods.some((f) => f.type === "normal");
    if (!hasNormalFood) {
      const f = spawnFood(state, "normal", rng);
      if (f) {
        state.foods.push(f);
      } else if (state.foods.length === 0 && state.snakes.length === 1) {
        state.status = GAME_STATES.WON;
        return state;
      }
    }

    // Update speed based on highest score
    const maxScore = state.snakes.reduce((m, s) => Math.max(m, s.score), 0);
    state.tickMs = computeTickMs(maxScore);

    resolveRoundWinner(state);
    return state;
  }

  function serializeState(state) {
    return {
      gridSize: state.gridSize,
      mode: state.mode,
      snakes: state.snakes.map((s) => ({
        id: s.id,
        name: s.name,
        color: s.color,
        segments: s.segments,
        direction: s.direction,
        score: s.score,
        alive: s.alive,
      })),
      foods: state.foods,
      obstacles: state.obstacles,
      tickCount: state.tickCount,
      tickMs: state.tickMs,
      status: state.status,
      winnerId: state.winnerId,
      winnerName: state.winnerName,
    };
  }

  function applySnapshot(targetState, snapshot) {
    targetState.gridSize = snapshot.gridSize;
    targetState.mode = snapshot.mode;
    targetState.snakes = snapshot.snakes;
    targetState.foods = snapshot.foods;
    targetState.obstacles = snapshot.obstacles;
    targetState.tickCount = snapshot.tickCount;
    targetState.tickMs = snapshot.tickMs;
    targetState.status = snapshot.status;
    targetState.winnerId = snapshot.winnerId;
    targetState.winnerName = snapshot.winnerName;
    return targetState;
  }

  const SnakeEngine = Object.freeze({
    GRID_SIZE,
    BASE_TICK_MS,
    MIN_TICK_MS,
    SPEED_STEP_MS,
    MAX_TURN_QUEUE,
    OBSTACLE_SPAWN_INTERVAL_TICKS,
    OBSTACLE_LIFETIME_TICKS,
    MAX_ACTIVE_OBSTACLES,
    DIRECTIONS,
    GAME_STATES,
    COLOR_PALETTES,
    isOppositeDirection,
    computeTickMs,
    spawnFood,
    spawnTemporaryObstacle,
    createInitialState,
    queueDirection,
    step,
    serializeState,
    applySnapshot,
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = SnakeEngine;
  } else {
    root.SnakeEngine = SnakeEngine;
  }
})(typeof window !== "undefined" ? window : globalThis);
