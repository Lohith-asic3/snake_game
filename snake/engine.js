(function (root) {
  "use strict";

  const GRID_SIZE = 20;
  const BASE_TICK_MS = 135;
  const MIN_TICK_MS = 70;
  const SPEED_STEP_MS = 3;
  const MAX_TURN_QUEUE = 2;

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

  function computeTickMs(score) {
    return Math.max(MIN_TICK_MS, BASE_TICK_MS - score * SPEED_STEP_MS);
  }

  function spawnFood(snake, gridSize = GRID_SIZE, rng = Math.random) {
    const occupied = new Set(snake.map((seg) => `${seg.x},${seg.y}`));
    const emptyCells = [];

    for (let y = 0; y < gridSize; y += 1) {
      for (let x = 0; x < gridSize; x += 1) {
        if (!occupied.has(`${x},${y}`)) {
          emptyCells.push({ x, y });
        }
      }
    }

    if (emptyCells.length === 0) {
      return null;
    }

    const index = Math.floor(rng() * emptyCells.length);
    return emptyCells[index];
  }

  function createInitialState(options = {}) {
    const gridSize = options.gridSize ?? GRID_SIZE;
    const wrapWalls = Boolean(options.wrapWalls);
    const rng = options.rng ?? Math.random;
    const centerY = Math.floor(gridSize / 2);
    const centerX = Math.floor(gridSize / 2);

    const snake = [
      { x: centerX, y: centerY },
      { x: centerX - 1, y: centerY },
      { x: centerX - 2, y: centerY },
    ];

    return {
      gridSize,
      wrapWalls,
      snake,
      direction: "RIGHT",
      turnQueue: [],
      food: spawnFood(snake, gridSize, rng),
      score: 0,
      tickMs: BASE_TICK_MS,
      status: GAME_STATES.READY,
    };
  }

  function queueDirection(state, dir) {
    if (!isValidDirection(dir)) {
      return false;
    }
    if (state.status !== GAME_STATES.READY && state.status !== GAME_STATES.RUNNING) {
      return false;
    }
    if (state.turnQueue.length >= MAX_TURN_QUEUE) {
      return false;
    }

    const referenceDir =
      state.turnQueue.length > 0
        ? state.turnQueue[state.turnQueue.length - 1]
        : state.direction;

    if (dir === referenceDir || isOppositeDirection(dir, referenceDir)) {
      return false;
    }

    state.turnQueue.push(dir);
    return true;
  }

  function step(state, rng = Math.random) {
    if (state.status !== GAME_STATES.RUNNING) {
      return state;
    }

    if (state.turnQueue.length > 0) {
      state.direction = state.turnQueue.shift();
    }

    const vector = DIRECTIONS[state.direction];
    let nextX = state.snake[0].x + vector.dx;
    let nextY = state.snake[0].y + vector.dy;

    if (state.wrapWalls) {
      nextX = (nextX + state.gridSize) % state.gridSize;
      nextY = (nextY + state.gridSize) % state.gridSize;
    } else if (
      nextX < 0 ||
      nextX >= state.gridSize ||
      nextY < 0 ||
      nextY >= state.gridSize
    ) {
      state.status = GAME_STATES.GAME_OVER;
      return state;
    }

    const willEat =
      state.food !== null &&
      nextX === state.food.x &&
      nextY === state.food.y;

    // Exclude the tail tip on non-growth ticks because it vacates simultaneously.
    const bodyToCheck = willEat ? state.snake : state.snake.slice(0, -1);
    const hitSelf = bodyToCheck.some((seg) => seg.x === nextX && seg.y === nextY);

    if (hitSelf) {
      state.status = GAME_STATES.GAME_OVER;
      return state;
    }

    state.snake.unshift({ x: nextX, y: nextY });

    if (willEat) {
      state.score += 1;
      state.tickMs = computeTickMs(state.score);
      state.food = spawnFood(state.snake, state.gridSize, rng);
      if (state.food === null) {
        state.status = GAME_STATES.WON;
      }
    } else {
      state.snake.pop();
    }

    return state;
  }

  const SnakeEngine = Object.freeze({
    GRID_SIZE,
    BASE_TICK_MS,
    MIN_TICK_MS,
    SPEED_STEP_MS,
    MAX_TURN_QUEUE,
    DIRECTIONS,
    GAME_STATES,
    isOppositeDirection,
    computeTickMs,
    spawnFood,
    createInitialState,
    queueDirection,
    step,
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = SnakeEngine;
  } else {
    root.SnakeEngine = SnakeEngine;
  }
})(typeof window !== "undefined" ? window : globalThis);
