(function (root) {
  "use strict";

  const GRID_SIZE = 20;
  const MAX_LEVEL = 10;
  const BASE_TICK_MS = 135;
  const MIN_TICK_MS = 72;
  const SPEED_DECAY_RATE = 0.015;
  const MAX_TURN_QUEUE = 2;

  const OBSTACLE_SPAWN_INTERVAL_TICKS = 35;
  const OBSTACLE_LIFETIME_TICKS = 90;
  const MAX_ACTIVE_OBSTACLES = 3;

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
    LEVEL_COMPLETE: "LEVEL_COMPLETE",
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
    { x: 4, y: 4, dir: "RIGHT" },
    { x: 15, y: 15, dir: "LEFT" },
    { x: 15, y: 4, dir: "DOWN" },
    { x: 4, y: 15, dir: "UP" },
    { x: 10, y: 3, dir: "DOWN" },
    { x: 10, y: 16, dir: "UP" },
  ]);

  function getLevelConfig(level) {
    const clamped = Math.max(1, Math.min(MAX_LEVEL, level));
    const appleTarget = 5 + Math.floor(((clamped - 1) * 10) / 9);
    const durationMs = (50 + (clamped - 1) * 2) * 1000;
    return { level: clamped, appleTarget, durationMs };
  }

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

  function computeTickMs(totalApplesEaten) {
    return Math.round(
      MIN_TICK_MS + (BASE_TICK_MS - MIN_TICK_MS) * Math.exp(-SPEED_DECAY_RATE * totalApplesEaten)
    );
  }

  function cellKey(x, y) {
    return `${x},${y}`;
  }

  function isConnectedGrid(gridSize, wallSet, startCell) {
    const visited = new Set([cellKey(startCell.x, startCell.y)]);
    const queue = [startCell];
    let headIdx = 0;

    while (headIdx < queue.length) {
      const curr = queue[headIdx];
      headIdx += 1;
      for (const dir of Object.values(DIRECTIONS)) {
        const nx = curr.x + dir.dx;
        const ny = curr.y + dir.dy;
        if (nx < 0 || nx >= gridSize || ny < 0 || ny >= gridSize) {
          continue;
        }
        const k = cellKey(nx, ny);
        if (!wallSet.has(k) && !visited.has(k)) {
          visited.add(k);
          queue.push({ x: nx, y: ny });
        }
      }
    }

    const totalOpen = gridSize * gridSize - wallSet.size;
    return visited.size === totalOpen;
  }

  function buildMazeShape(sx, sy, shapeType, len, rng) {
    const pts = [];
    if (shapeType === 0) {
      // Long horizontal or vertical corridor
      const horiz = rng() < 0.5;
      for (let i = 0; i < len; i += 1) {
        pts.push({ x: horiz ? sx + i : sx, y: horiz ? sy : sy + i });
      }
    } else if (shapeType === 1) {
      // Long L-shape
      const arm1 = Math.max(2, Math.floor(len * 0.6));
      const arm2 = Math.max(2, len - arm1 + 1);
      for (let i = 0; i < arm1; i += 1) {
        pts.push({ x: sx + i, y: sy });
      }
      for (let j = 1; j < arm2; j += 1) {
        pts.push({ x: sx + arm1 - 1, y: sy + j });
      }
    } else {
      // Z-bend / stepped wall
      const half = Math.max(2, Math.floor(len / 2));
      for (let i = 0; i < half; i += 1) {
        pts.push({ x: sx + i, y: sy });
      }
      pts.push({ x: sx + half - 1, y: sy + 1 });
      for (let i = 0; i < half; i += 1) {
        pts.push({ x: sx + half - 1 + i, y: sy + 2 });
      }
    }
    return pts;
  }

  function generatePuzzleWalls(level, gridSize, snakes, rng = Math.random) {
    const protectedSet = new Set();
    for (const snake of snakes) {
      for (const seg of snake.segments) {
        for (let dy = -2; dy <= 2; dy += 1) {
          for (let dx = -2; dx <= 2; dx += 1) {
            protectedSet.add(cellKey(seg.x + dx, seg.y + dy));
          }
        }
      }
      const head = snake.segments[0];
      const vec = DIRECTIONS[snake.direction];
      for (let s = 1; s <= 4; s += 1) {
        protectedSet.add(cellKey(head.x + vec.dx * s, head.y + vec.dy * s));
      }
    }

    const wallSet = new Set();
    const walls = [];

    // 1. Change outer grid shape per level & per game with corner chamfers / edge notches
    const cornerSize = 1 + Math.floor(rng() * Math.min(3, Math.ceil(level / 3)));
    const corners = [
      { cx: 0, cy: 0, dx: 1, dy: 1 },
      { cx: gridSize - 1, cy: 0, dx: -1, dy: 1 },
      { cx: 0, cy: gridSize - 1, dx: 1, dy: -1 },
      { cx: gridSize - 1, cy: gridSize - 1, dx: -1, dy: -1 },
    ];
    for (const c of corners) {
      if (rng() < 0.75) {
        for (let y = 0; y < cornerSize; y += 1) {
          for (let x = 0; x < cornerSize - y; x += 1) {
            const wx = c.cx + c.dx * x;
            const wy = c.cy + c.dy * y;
            const k = cellKey(wx, wy);
            if (!protectedSet.has(k) && !wallSet.has(k)) {
              wallSet.add(k);
              walls.push({ x: wx, y: wy });
            }
          }
        }
      }
    }

    // 2. Add long and differently shaped internal maze puzzles
    const targetWallCells = 12 + level * 5;
    let attempts = 0;

    while (walls.length < targetWallCells && attempts < 140) {
      attempts += 1;
      const len = 4 + Math.floor(rng() * Math.min(5, 2 + Math.ceil(level / 2)));
      const shapeType = Math.floor(rng() * 3);
      const sx = 2 + Math.floor(rng() * (gridSize - 6));
      const sy = 2 + Math.floor(rng() * (gridSize - 6));

      const rawCells = buildMazeShape(sx, sy, shapeType, len, rng);
      const cells = [];
      let valid = true;

      for (const pt of rawCells) {
        if (pt.x <= 1 || pt.x >= gridSize - 2 || pt.y <= 1 || pt.y >= gridSize - 2) {
          valid = false;
          break;
        }
        const k = cellKey(pt.x, pt.y);
        if (protectedSet.has(k) || wallSet.has(k)) {
          valid = false;
          break;
        }
        cells.push({ x: pt.x, y: pt.y, key: k });
      }

      if (!valid || cells.length === 0) {
        continue;
      }

      for (const c of cells) {
        wallSet.add(c.key);
      }

      if (isConnectedGrid(gridSize, wallSet, snakes[0].segments[0])) {
        for (const c of cells) {
          walls.push({ x: c.x, y: c.y });
        }
      } else {
        for (const c of cells) {
          wallSet.delete(c.key);
        }
      }
    }

    return walls;
  }

  function getOccupiedSet(state, includeHeadBuffer = false) {
    const occupied = new Set();

    for (const wall of state.puzzleWalls) {
      occupied.add(cellKey(wall.x, wall.y));
    }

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

    if (state.portal) {
      occupied.add(cellKey(state.portal.x, state.portal.y));
    }

    return occupied;
  }

  function spawnOpenCell(state, includeHeadBuffer = false, rng = Math.random) {
    const occupied = getOccupiedSet(state, includeHeadBuffer);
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

    return emptyCells[Math.floor(rng() * emptyCells.length)];
  }

  function spawnFood(state, type = "normal", rng = Math.random) {
    const chosen = spawnOpenCell(state, false, rng);
    return chosen ? { x: chosen.x, y: chosen.y, type } : null;
  }

  function spawnPortal(state, rng = Math.random) {
    const chosen = spawnOpenCell(state, true, rng);
    if (chosen) {
      state.portal = { x: chosen.x, y: chosen.y };
    }
    return state.portal;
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
        if (x + 1 < state.gridSize && !blocked.has(cellKey(x + 1, y))) {
          candidates.push([
            { x, y },
            { x: x + 1, y },
          ]);
        }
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

  function createSnake(player, index, level = 1) {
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
      score: player.score ?? 0,
      level,
      alive: player.alive !== undefined ? player.alive : true,
    };
  }

  function setupLevel(state, level, rng = Math.random) {
    const cfg = getLevelConfig(level);
    state.level = cfg.level;
    state.levelTarget = cfg.appleTarget;
    state.levelApples = 0;
    state.levelTimeLeftMs = cfg.durationMs;
    state.timeExpired = false;
    state.portal = null;
    state.obstacles = [];
    state.foods = [];
    state.tickCount = 0;

    state.snakes = state.snakes.map((s, idx) =>
      createSnake(
        { id: s.id, name: s.name, score: s.score, alive: s.alive },
        idx,
        cfg.level
      )
    );

    state.puzzleWalls = generatePuzzleWalls(cfg.level, state.gridSize, state.snakes, rng);

    const foodTarget = Math.max(1, Math.min(3, state.snakes.filter((s) => s.alive).length));
    for (let i = 0; i < foodTarget; i += 1) {
      const f = spawnFood(state, "normal", rng);
      if (f) {
        state.foods.push(f);
      }
    }

    return state;
  }

  function createInitialState(options = {}) {
    const gridSize = options.gridSize ?? GRID_SIZE;
    const mode = options.mode ?? "SOLO";
    const rng = options.rng ?? Math.random;
    const players =
      options.players && options.players.length > 0
        ? options.players
        : [{ id: "p1", name: "Player 1" }];

    const snakes = players.map((p, idx) => createSnake(p, idx, 1));
    const state = {
      gridSize,
      mode,
      level: 1,
      maxLevel: MAX_LEVEL,
      levelTarget: 5,
      levelApples: 0,
      totalApplesEaten: 0,
      levelTimeLeftMs: 50000,
      timeExpired: false,
      snakes,
      puzzleWalls: [],
      foods: [],
      obstacles: [],
      portal: null,
      tickCount: 0,
      tickMs: BASE_TICK_MS,
      status: GAME_STATES.READY,
      winnerId: null,
      winnerName: null,
    };

    return setupLevel(state, 1, rng);
  }

  function advanceToNextLevel(state, rng = Math.random) {
    if (state.level >= MAX_LEVEL) {
      state.status = GAME_STATES.WON;
      return state;
    }
    setupLevel(state, state.level + 1, rng);
    state.status = GAME_STATES.RUNNING;
    return state;
  }

  function tickTimer(state, deltaMs) {
    if (state.status !== GAME_STATES.RUNNING) {
      return state;
    }
    state.levelTimeLeftMs = Math.max(0, state.levelTimeLeftMs - deltaMs);
    if (state.levelTimeLeftMs <= 0) {
      state.timeExpired = true;
      state.status = GAME_STATES.GAME_OVER;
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
    const blocked = new Set(state.puzzleWalls.map((w) => cellKey(w.x, w.y)));
    for (const obs of state.obstacles) {
      for (const c of obs.cells) {
        blocked.add(cellKey(c.x, c.y));
      }
    }

    for (const seg of snake.segments) {
      if (seg.x >= 0 && seg.x < state.gridSize && seg.y >= 0 && seg.y < state.gridSize) {
        const key = cellKey(seg.x, seg.y);
        if (!existingFood.has(key) && !blocked.has(key)) {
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
    state.obstacles = state.obstacles.filter((obs) => obs.expiresAtTick > state.tickCount);

    if (state.tickCount > 0 && state.tickCount % OBSTACLE_SPAWN_INTERVAL_TICKS === 0) {
      spawnTemporaryObstacle(state, rng);
    }

    const wallSet = new Set(state.puzzleWalls.map((w) => cellKey(w.x, w.y)));
    const obstacleSet = new Set();
    for (const obs of state.obstacles) {
      for (const c of obs.cells) {
        obstacleSet.add(cellKey(c.x, c.y));
      }
    }

    const livingSnakes = state.snakes.filter((s) => s.alive);
    const plannedMoves = new Map();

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

    const headCounts = new Map();
    for (const [, move] of plannedMoves) {
      const k = cellKey(move.nextX, move.nextY);
      headCounts.set(k, (headCounts.get(k) || 0) + 1);
    }

    const newlyDeadIds = new Set();
    for (const snake of livingSnakes) {
      const move = plannedMoves.get(snake.id);
      const { nextX, nextY } = move;
      const nextKey = cellKey(nextX, nextY);

      if (nextX < 0 || nextX >= state.gridSize || nextY < 0 || nextY >= state.gridSize) {
        newlyDeadIds.add(snake.id);
        continue;
      }

      if (wallSet.has(nextKey) || obstacleSet.has(nextKey)) {
        newlyDeadIds.add(snake.id);
        continue;
      }

      if ((headCounts.get(nextKey) || 0) > 1) {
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

    const eatenFoodIndices = new Set();
    let enteredPortal = false;

    for (const snake of livingSnakes) {
      if (newlyDeadIds.has(snake.id)) {
        continue;
      }
      const move = plannedMoves.get(snake.id);
      snake.segments.unshift({ x: move.nextX, y: move.nextY });

      if (state.portal && move.nextX === state.portal.x && move.nextY === state.portal.y) {
        enteredPortal = true;
      }

      if (move.willEat) {
        snake.score += 1;
        state.levelApples += 1;
        state.totalApplesEaten += 1;
        eatenFoodIndices.add(move.foodIdx);
      } else {
        snake.segments.pop();
      }
    }

    if (eatenFoodIndices.size > 0) {
      state.foods = state.foods.filter((_, idx) => !eatenFoodIndices.has(idx));
    }

    for (const snake of livingSnakes) {
      if (newlyDeadIds.has(snake.id)) {
        snake.alive = false;
        dropFoodAlongSnake(state, snake);
      }
    }

    if (enteredPortal) {
      state.status =
        state.level >= MAX_LEVEL ? GAME_STATES.WON : GAME_STATES.LEVEL_COMPLETE;
      return state;
    }

    if (!state.portal && state.levelApples >= state.levelTarget) {
      spawnPortal(state, rng);
    }

    const hasNormalFood = state.foods.some((f) => f.type === "normal");
    if (!hasNormalFood) {
      const f = spawnFood(state, "normal", rng);
      if (f) {
        state.foods.push(f);
      }
    }

    state.tickMs = computeTickMs(state.totalApplesEaten);
    resolveRoundWinner(state);
    return state;
  }

  function serializeState(state) {
    return {
      gridSize: state.gridSize,
      mode: state.mode,
      level: state.level,
      maxLevel: state.maxLevel,
      levelTarget: state.levelTarget,
      levelApples: state.levelApples,
      totalApplesEaten: state.totalApplesEaten,
      levelTimeLeftMs: state.levelTimeLeftMs,
      timeExpired: state.timeExpired,
      snakes: state.snakes.map((s) => ({
        id: s.id,
        name: s.name,
        color: s.color,
        segments: s.segments,
        direction: s.direction,
        score: s.score,
        level: s.level,
        alive: s.alive,
      })),
      puzzleWalls: state.puzzleWalls,
      foods: state.foods,
      obstacles: state.obstacles,
      portal: state.portal,
      tickCount: state.tickCount,
      tickMs: state.tickMs,
      status: state.status,
      winnerId: state.winnerId,
      winnerName: state.winnerName,
    };
  }

  function applySnapshot(targetState, snapshot) {
    Object.assign(targetState, snapshot);
    return targetState;
  }

  const SnakeEngine = Object.freeze({
    GRID_SIZE,
    MAX_LEVEL,
    BASE_TICK_MS,
    MIN_TICK_MS,
    SPEED_DECAY_RATE,
    MAX_TURN_QUEUE,
    OBSTACLE_SPAWN_INTERVAL_TICKS,
    OBSTACLE_LIFETIME_TICKS,
    MAX_ACTIVE_OBSTACLES,
    DIRECTIONS,
    GAME_STATES,
    COLOR_PALETTES,
    getLevelConfig,
    isOppositeDirection,
    computeTickMs,
    spawnFood,
    spawnPortal,
    spawnTemporaryObstacle,
    createInitialState,
    advanceToNextLevel,
    tickTimer,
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
