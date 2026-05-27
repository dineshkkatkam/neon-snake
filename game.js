/**
 * NEON SNAKE - Retro Arcade JavaScript Logic
 * Implements HTML5 Canvas rendering, Particle physics,
 * Web Audio synthesizer sound effects, difficulty/speed handling,
 * multi-theming, local storage scoring, and a power-up subsystem.
 */

// --- CONFIGURATION & GLOBALS ---
const CANVAS_SIZE = 600;
const TILE_COUNT = 30; // 30x30 grid
const TILE_SIZE = CANVAS_SIZE / TILE_COUNT; // 20px per tile

// Game Speed mappings (in milliseconds per tick)
let gameSpeed = 100; // default (medium)
let gameLoopInterval = null;
let lastTickTime = 0;

// Game State
let snake = [];
let direction = { x: 1, y: 0 }; // moving right initially
let nextDirection = { x: 1, y: 0 };
let directionQueue = []; // to prevent double-press self-collision

let foods = []; // array of active food items
let score = 0;
let highScore = 0;
let isPlaying = false;
let isPaused = false;
let isGameOver = false;

// Statistics
let foodEatenCount = 0;
let gameStartTime = 0;
let gamePlayTime = 0; // total active game time in seconds
let playTimeTimer = null;

// Power-up durations & states (in milliseconds)
const POWERUP_DURATIONS = {
  speed: 8000,
  shield: 12000
};
let powerups = {
  speed: { active: false, timeLeft: 0, intervalId: null },
  shield: { active: false, timeLeft: 0, intervalId: null }
};

// Particles (for food eating explosion)
let particles = [];

// DOM Elements
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

const currentScoreEl = document.getElementById('current-score');
const highScoreEl = document.getElementById('high-score');
const finalScoreEl = document.getElementById('final-score');
const statFoodEl = document.getElementById('stat-food');
const statTimeEl = document.getElementById('stat-time');

// Modals
const modalStart = document.getElementById('modal-start');
const modalPaused = document.getElementById('modal-paused');
const modalGameOver = document.getElementById('modal-gameover');

// Controls & Buttons
const btnStart = document.getElementById('btn-start');
const btnResume = document.getElementById('btn-resume');
const btnRestart = document.getElementById('btn-restart');
const soundToggleBtn = document.getElementById('sound-toggle');

// Difficulty Toggles
const diffEasyBtn = document.getElementById('diff-easy');
const diffMediumBtn = document.getElementById('diff-medium');
const diffHardBtn = document.getElementById('diff-hard');

// Sidebar/Status elements
const statusSpeedEl = document.getElementById('status-speed');
const statusShieldEl = document.getElementById('status-shield');

// --- SOUND EFFECTS SYNTHESIZER (WEB AUDIO API) ---
let audioCtx = null;
let isMuted = false;

function initAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
}

/**
 * Play a synthesizer note with custom envelope
 */
function playNote(freq, type, duration, volume = 0.1, delay = 0) {
  if (isMuted) return;
  initAudio();
  if (!audioCtx) return;

  setTimeout(() => {
    try {
      const osc = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();

      osc.type = type; // 'sine', 'square', 'sawtooth', 'triangle'
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);

      gainNode.gain.setValueAtTime(volume, audioCtx.currentTime);
      // Exponential decay envelope
      gainNode.gain.exponentialRampToValueAtTime(0.00001, audioCtx.currentTime + duration);

      osc.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch (e) {
      console.warn("Audio playback failed: ", e);
    }
  }, delay * 1000);
}

function playClickSound() {
  playNote(400, 'sine', 0.05, 0.08);
}

function playEatSound() {
  const baseFreq = 260; // Middle C-ish
  const multiplier = powerups.speed.active ? 1.5 : 1.0;
  // Dynamic Arpeggio
  playNote(baseFreq * multiplier, 'triangle', 0.15, 0.15, 0);
  playNote(baseFreq * 1.25 * multiplier, 'triangle', 0.15, 0.15, 0.06);
  playNote(baseFreq * 1.5 * multiplier, 'triangle', 0.2, 0.15, 0.12);
}

function playPowerupSound() {
  const baseFreq = 300;
  // Sci-fi slide up frequency sweep
  if (isMuted) return;
  initAudio();
  if (!audioCtx) return;

  try {
    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(baseFreq, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 3, audioCtx.currentTime + 0.35);

    gainNode.gain.setValueAtTime(0.12, audioCtx.currentTime);
    gainNode.gain.linearRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);

    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.35);
  } catch(e) {}
}

function playShieldPopSound() {
  // High metallic crystal sound for shield protection pop
  playNote(987.77, 'sine', 0.25, 0.2, 0);
  playNote(1318.51, 'sine', 0.35, 0.15, 0.08);
}

function playGameOverSound() {
  // Melancholy descending bass sliding tone + noise
  const baseFreq = 180;
  if (isMuted) return;
  initAudio();
  if (!audioCtx) return;

  try {
    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(baseFreq, audioCtx.currentTime);
    osc.frequency.linearRampToValueAtTime(60, audioCtx.currentTime + 0.8);

    gainNode.gain.setValueAtTime(0.2, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.8);

    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.8);
  } catch(e) {}
}

// --- INITIALIZE & THEME SYSTEM ---
function initGame() {
  // Load High Score from localStorage
  const savedScore = localStorage.getItem('neon_snake_high_score');
  if (savedScore) {
    highScore = parseInt(savedScore, 10);
    highScoreEl.textContent = formatScore(highScore);
  }

  // Setup Theme Switcher
  const dots = document.querySelectorAll('.theme-dot');
  dots.forEach(dot => {
    dot.addEventListener('click', () => {
      dots.forEach(d => d.classList.remove('active'));
      dot.classList.add('active');
      const theme = dot.getAttribute('data-theme');
      
      // Update body class
      document.body.className = `theme-${theme}`;
      playClickSound();
    });
  });

  // Setup Difficulty Selection
  const diffButtons = [diffEasyBtn, diffMediumBtn, diffHardBtn];
  diffButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      diffButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      gameSpeed = parseInt(btn.getAttribute('data-speed'), 10);
      playClickSound();
    });
  });

  // Setup Mute Toggle
  soundToggleBtn.addEventListener('click', () => {
    isMuted = !isMuted;
    if (isMuted) {
      soundToggleBtn.classList.add('muted');
      soundToggleBtn.querySelector('span').textContent = "SOUNDS OFF";
      // Update SVG to muted icon
      soundToggleBtn.querySelector('svg').innerHTML = '<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.21.05-.42.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.3 1.3C20.39 14.73 21 13.43 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.03c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73 4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>';
    } else {
      soundToggleBtn.classList.remove('muted');
      soundToggleBtn.querySelector('span').textContent = "SOUNDS ON";
      soundToggleBtn.querySelector('svg').innerHTML = '<path d="M12 3v18l-6-6H2V9h4l6-6zm3 9c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM12 4.44v1.8c2.28.71 4 2.85 4 5.39s-1.72 4.68-4 5.39v1.8c3.27-.75 6-3.72 6-7.19s-2.73-6.44-6-7.19z"/>';
      initAudio();
      playClickSound();
    }
  });

  // Setup Event Listeners for Game Controls
  window.addEventListener('keydown', handleKeyDown);
  
  // Setup Buttons
  btnStart.addEventListener('click', () => { initAudio(); startGame(); });
  btnResume.addEventListener('click', () => { initAudio(); togglePause(); });
  btnRestart.addEventListener('click', () => { initAudio(); startGame(); });

  // Mobile Controller Binds
  document.getElementById('ctrl-up').addEventListener('pointerdown', () => triggerDirection('up'));
  document.getElementById('ctrl-down').addEventListener('pointerdown', () => triggerDirection('down'));
  document.getElementById('ctrl-left').addEventListener('pointerdown', () => triggerDirection('left'));
  document.getElementById('ctrl-right').addEventListener('pointerdown', () => triggerDirection('right'));
  document.getElementById('ctrl-pause').addEventListener('pointerdown', () => { playClickSound(); togglePause(); });

  // Render initial static background
  drawBackground();
}

function formatScore(num) {
  return String(num).padStart(4, '0');
}

// --- GAMEPLAY CONTROL LOOPS ---
function startGame() {
  // Reset Variables
  snake = [
    { x: 15, y: 15 },
    { x: 14, y: 15 },
    { x: 13, y: 15 }
  ];
  direction = { x: 1, y: 0 };
  nextDirection = { x: 1, y: 0 };
  directionQueue = [];
  score = 0;
  foodEatenCount = 0;
  isPaused = false;
  isGameOver = false;
  isPlaying = true;

  // Clear powerups
  clearPowerup('speed');
  clearPowerup('shield');

  // Spawn initial green and red burgers
  foods = [
    spawnFoodItem('green'),
    spawnFoodItem('red')
  ];

  // Update HUD
  currentScoreEl.textContent = formatScore(score);
  
  // Hide Start/Gameover screens
  modalStart.classList.remove('active');
  modalPaused.classList.remove('active');
  modalGameOver.classList.remove('active');

  // Start timers
  gameStartTime = Date.now();
  gamePlayTime = 0;
  if (playTimeTimer) clearInterval(playTimeTimer);
  playTimeTimer = setInterval(() => {
    if (!isPaused && isPlaying) {
      gamePlayTime++;
    }
  }, 1000);

  // Play retro chime start sound
  playNote(261.63, 'square', 0.15, 0.1, 0); // C4
  playNote(329.63, 'square', 0.15, 0.1, 0.08); // E4
  playNote(392.00, 'square', 0.15, 0.1, 0.16); // G4
  playNote(523.25, 'square', 0.35, 0.15, 0.24); // C5

  // Start Animation Frame loop
  lastTickTime = performance.now();
  requestAnimationFrame(gameLoop);
}

function togglePause() {
  if (!isPlaying || isGameOver) return;

  isPaused = !isPaused;
  if (isPaused) {
    modalPaused.classList.add('active');
  } else {
    modalPaused.classList.remove('active');
    lastTickTime = performance.now(); // Reset baseline tick timer
    requestAnimationFrame(gameLoop);
  }
}

function gameOver() {
  isPlaying = false;
  isGameOver = true;
  if (playTimeTimer) clearInterval(playTimeTimer);
  
  // Save High Score
  if (score > highScore) {
    highScore = score;
    localStorage.setItem('neon_snake_high_score', highScore);
    highScoreEl.textContent = formatScore(highScore);
  }

  // Populate game stats
  finalScoreEl.textContent = score;
  statFoodEl.textContent = foodEatenCount;
  statTimeEl.textContent = `${gamePlayTime}s`;

  // Display overlay
  modalGameOver.classList.add('active');

  // Play death sound
  playGameOverSound();
}

// --- DIRECTIONS & KEYBOARD HANDLING ---
function handleKeyDown(e) {
  // Prevent default arrow/space scrolling
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
    e.preventDefault();
  }

  // Start game on keypress if modal is active
  if (!isPlaying && modalStart.classList.contains('active')) {
    initAudio();
    startGame();
    return;
  }

  if (isGameOver && modalGameOver.classList.contains('active') && e.key === 'Enter') {
    initAudio();
    startGame();
    return;
  }

  switch(e.key.toLowerCase()) {
    case 'w':
    case 'arrowup':
      triggerDirection('up');
      break;
    case 's':
    case 'arrowdown':
      triggerDirection('down');
      break;
    case 'a':
    case 'arrowleft':
      triggerDirection('left');
      break;
    case 'd':
    case 'arrowright':
      triggerDirection('right');
      break;
    case 'p':
    case ' ':
      playClickSound();
      togglePause();
      break;
  }
}

function triggerDirection(dirStr) {
  if (isPaused || !isPlaying) return;

  let newDir;
  switch (dirStr) {
    case 'up': newDir = { x: 0, y: -1 }; break;
    case 'down': newDir = { x: 0, y: 1 }; break;
    case 'left': newDir = { x: -1, y: 0 }; break;
    case 'right': newDir = { x: 1, y: 0 }; break;
  }

  // Get last queued direction to prevent quick double taps leading to direct 180 flips
  let prevDir = direction;
  if (directionQueue.length > 0) {
    prevDir = directionQueue[directionQueue.length - 1];
  }

  // Do not allow running directly back into oneself
  if (newDir.x !== -prevDir.x || newDir.y !== -prevDir.y) {
    directionQueue.push(newDir);
  }
}

// --- GAME TICK & PHYSICS ---
function gameLoop(currentTime) {
  if (!isPlaying || isPaused || isGameOver) return;

  requestAnimationFrame(gameLoop);

  // Limit loop execution speed based on selected level difficulty and speed power-ups
  const activeSpeed = powerups.speed.active ? gameSpeed * 0.65 : gameSpeed;
  const elapsed = currentTime - lastTickTime;

  if (elapsed >= activeSpeed) {
    lastTickTime = currentTime - (elapsed % activeSpeed);
    
    // Process input queue
    if (directionQueue.length > 0) {
      direction = directionQueue.shift();
    }

    updatePhysics();
    drawGame();
  }
}

function updatePhysics() {
  // 1. Calculate new Head Position
  const head = snake[0];
  const newHead = {
    x: head.x + direction.x,
    y: head.y + direction.y
  };

  // 2. Wall Collisions Check
  if (newHead.x < 0 || newHead.x >= TILE_COUNT || newHead.y < 0 || newHead.y >= TILE_COUNT) {
    if (powerups.shield.active) {
      triggerShieldDeflect();
      return; // skip this movement tick, bounce/deflect handled
    } else {
      gameOver();
      return;
    }
  }

  // 3. Self-Collision Check
  for (let i = 0; i < snake.length; i++) {
    if (snake[i].x === newHead.x && snake[i].y === newHead.y) {
      if (powerups.shield.active) {
        triggerShieldDeflect();
        return;
      } else {
        gameOver();
        return;
      }
    }
  }

  // Add new head segment to front
  snake.unshift(newHead);

  // 4. Food Check
  let foodEatenIndex = -1;
  for (let i = 0; i < foods.length; i++) {
    if (newHead.x === foods[i].x && newHead.y === foods[i].y) {
      foodEatenIndex = i;
      break;
    }
  }

  if (foodEatenIndex !== -1) {
    const eatenFood = foods[foodEatenIndex];
    foods.splice(foodEatenIndex, 1);

    handleFoodConsumption(eatenFood);

    if (eatenFood.type === 'red') {
      // Penalty: Pop tail twice to shrink the snake
      if (snake.length > 3) {
        snake.pop();
        snake.pop();
      } else {
        snake.pop();
      }
    }

    // Check if green burger needs to be respawned (always keep 1 green burger)
    const hasGreen = foods.some(f => f.type === 'green');
    if (!hasGreen && eatenFood.type === 'green') {
      foods.push(spawnFoodItem('green'));
    }

    // Spawn / manage red burgers (keep up to 2 on screen)
    const redCount = foods.filter(f => f.type === 'red').length;
    if (eatenFood.type === 'green' && redCount < 2 && Math.random() < 0.45) {
      foods.push(spawnFoodItem('red'));
    }

    // If a red burger was eaten, respawn it elsewhere
    if (eatenFood.type === 'red') {
      foods.push(spawnFoodItem('red'));
    }

    // Small chance to spawn a bonus powerup food if none exists on board
    const powerupCount = foods.filter(f => ['gold', 'speed', 'shield'].includes(f.type)).length;
    if (powerupCount === 0 && Math.random() < 0.25 && eatenFood.type === 'green') {
      const pTypes = ['gold', 'speed', 'shield'];
      const randType = pTypes[Math.floor(Math.random() * pTypes.length)];
      foods.push(spawnFoodItem(randType));
    }
  } else {
    // Regular move: pop last tail element
    snake.pop();
  }

  // Update active particles physics
  updateParticles();
}

function triggerShieldDeflect() {
  // Deflect crash once, pops shield, turns snake head slightly or pushes it
  clearPowerup('shield');
  playShieldPopSound();
  
  // Bounce direction back inside if hitting walls, or pivot away
  const head = snake[0];
  let possibleDirs = [
    { x: 0, y: -1 }, { x: 0, y: 1 },
    { x: -1, y: 0 }, { x: 1, y: 0 }
  ];

  // Filter out direct backward moves and collisions
  possibleDirs = possibleDirs.filter(d => {
    // Not opposite
    if (d.x === -direction.x && d.y === -direction.y) return false;
    
    const targetX = head.x + d.x;
    const targetY = head.y + d.y;
    
    // inside bounds
    if (targetX < 0 || targetX >= TILE_COUNT || targetY < 0 || targetY >= TILE_COUNT) return false;
    
    // no self-collision
    for (let segment of snake) {
      if (segment.x === targetX && segment.y === targetY) return false;
    }
    return true;
  });

  if (possibleDirs.length > 0) {
    // Pick first valid pivot direction
    direction = possibleDirs[0];
    directionQueue = []; // flush queue
  } else {
    // No escape possible
    gameOver();
  }
}

// --- FOOD & POWER-UP LOGIC ---
function spawnFoodItem(type) {
  let newX, newY;
  let onSnake = true;
  let onOtherFood = true;

  while (onSnake || onOtherFood) {
    newX = Math.floor(Math.random() * TILE_COUNT);
    newY = Math.floor(Math.random() * TILE_COUNT);

    // check snake overlap
    onSnake = snake.some(seg => seg.x === newX && seg.y === newY);
    // check other active food overlap
    onOtherFood = foods.some(f => f.x === newX && f.y === newY);
  }

  return {
    x: newX,
    y: newY,
    type: type,
    pulseOffset: Math.random() * 100 // for floating visual offset
  };
}

function handleFoodConsumption(food) {
  foodEatenCount++;
  
  let points = 0;
  if (food.type === 'green') {
    points = 1;
  } else if (food.type === 'red') {
    points = -1;
  } else if (food.type === 'gold') {
    points = 2; // Golden burger gives 2 points
  } else if (food.type === 'speed' || food.type === 'shield') {
    points = 1; // Power-up burgers give 1 point
  }

  const scoreMultiplier = powerups.speed.active ? 2 : 1;
  
  if (points > 0) {
    score += points * scoreMultiplier;
  } else {
    score += points; // subtracting points is not multiplied by speed boost
  }

  // Bound score at 0
  if (score < 0) score = 0;
  
  currentScoreEl.textContent = formatScore(score);

  // Spawn explosion particles
  spawnExplosion(food.x * TILE_SIZE + TILE_SIZE/2, food.y * TILE_SIZE + TILE_SIZE/2, food.type);

  // Handle power-up types
  if (food.type === 'speed') {
    activatePowerup('speed');
    playPowerupSound();
  } else if (food.type === 'shield') {
    activatePowerup('shield');
    playPowerupSound();
  } else if (food.type === 'red') {
    // Low buzzer penalty sound
    playNote(150, 'sawtooth', 0.2, 0.25);
  } else {
    // Ordinary burger eat sound
    playEatSound();
  }
}

function activatePowerup(type) {
  // Clear any existing timers for this type
  if (powerups[type].intervalId) {
    clearInterval(powerups[type].intervalId);
  }

  powerups[type].active = true;
  powerups[type].timeLeft = POWERUP_DURATIONS[type];

  // Visual sidebar feedback
  const statusEl = document.getElementById(`status-${type}`);
  statusEl.classList.remove('disabled');
  statusEl.classList.add('active');

  const timerEl = statusEl.querySelector('.status-timer');
  timerEl.textContent = `${(powerups[type].timeLeft / 1000).toFixed(1)}s`;

  // Countdown timer loop (running at 100ms ticks for smoothness)
  powerups[type].intervalId = setInterval(() => {
    if (!isPaused && isPlaying) {
      powerups[type].timeLeft -= 100;
      
      if (powerups[type].timeLeft <= 0) {
        clearPowerup(type);
      } else {
        timerEl.textContent = `${(powerups[type].timeLeft / 1000).toFixed(1)}s`;
      }
    }
  }, 1000/10);
}

function clearPowerup(type) {
  if (powerups[type].intervalId) {
    clearInterval(powerups[type].intervalId);
    powerups[type].intervalId = null;
  }
  
  powerups[type].active = false;
  powerups[type].timeLeft = 0;

  const statusEl = document.getElementById(`status-${type}`);
  statusEl.classList.add('disabled');
  statusEl.classList.remove('active');
  
  const timerEl = statusEl.querySelector('.status-timer');
  timerEl.textContent = 'Inactive';
}

// --- PARTICLE EXPLOSIONS ---
function spawnExplosion(x, y, foodType) {
  let particleColor = '#22c55e'; // green burger particles
  if (foodType === 'red') particleColor = '#ef4444'; // red burger particles
  if (foodType === 'gold') particleColor = '#eab308';
  if (foodType === 'speed') particleColor = '#a855f7';
  if (foodType === 'shield') particleColor = '#06b6d4';

  const count = 12;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 / count) * i + (Math.random() * 0.4 - 0.2);
    const velocity = 2.5 + Math.random() * 3.5;
    particles.push({
      x: x,
      y: y,
      vx: Math.cos(angle) * velocity,
      vy: Math.sin(angle) * velocity,
      alpha: 1.0,
      decay: 0.04 + Math.random() * 0.04,
      size: 2 + Math.random() * 4,
      color: particleColor
    });
  }
}

function updateParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.alpha -= p.decay;
    
    // Slow down physics
    p.vx *= 0.95;
    p.vy *= 0.95;

    if (p.alpha <= 0) {
      particles.splice(i, 1);
    }
  }
}

// --- CANVAS RENDERING ---
function drawGame() {
  // Clear canvas
  ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

  // 1. Grid Background (Subtle lines)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.015)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= TILE_COUNT; i++) {
    ctx.beginPath();
    ctx.moveTo(i * TILE_SIZE, 0);
    ctx.lineTo(i * TILE_SIZE, CANVAS_SIZE);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i * TILE_SIZE);
    ctx.lineTo(CANVAS_SIZE, i * TILE_SIZE);
    ctx.stroke();
  }

  // Get Primary theme colors dynamically from CSS variables
  const computedStyle = getComputedStyle(document.body);
  const primaryThemeColor = computedStyle.getPropertyValue('--primary').trim();
  const secondaryThemeColor = computedStyle.getPropertyValue('--secondary').trim();

  // 2. Render Food (as Tiny Burgers!)
  foods.forEach(food => {
    const t = performance.now() + food.pulseOffset;
    const pulseFactor = 1 + Math.sin(t * 0.012) * 0.08;
    const size = TILE_SIZE * pulseFactor;
    
    drawBurger(ctx, food.x * TILE_SIZE + TILE_SIZE/2, food.y * TILE_SIZE + TILE_SIZE/2, size, food.type);
  });

  // 3. Render Snake
  snake.forEach((segment, index) => {
    const isHead = index === 0;
    const sizeOffset = isHead ? 0 : Math.min(index * 0.35, 6); // smoothly tapered tail
    const size = TILE_SIZE - 2 - sizeOffset;
    const offset = (TILE_SIZE - size) / 2;

    const x = segment.x * TILE_SIZE + offset;
    const y = segment.y * TILE_SIZE + offset;

    ctx.save();

    if (isHead) {
      // Glow and render head
      ctx.shadowBlur = 18;
      ctx.shadowColor = primaryThemeColor;
      ctx.fillStyle = primaryThemeColor;
      
      // Draw rounded head
      drawRoundedRect(ctx, x, y, size, size, 6);
      ctx.fill();

      // Render Eyes looking in current direction
      ctx.fillStyle = '#05030a';
      const eyeSize = 3.5;
      let eyeLeft = {x: 0, y: 0};
      let eyeRight = {x: 0, y: 0};

      if (direction.x === 1) { // Right
        eyeLeft = { x: x + size - 6, y: y + 4 };
        eyeRight = { x: x + size - 6, y: y + size - 7.5 };
      } else if (direction.x === -1) { // Left
        eyeLeft = { x: x + 6, y: y + 4 };
        eyeRight = { x: x + 6, y: y + size - 7.5 };
      } else if (direction.y === -1) { // Up
        eyeLeft = { x: x + 4, y: y + 6 };
        eyeRight = { x: x + size - 7.5, y: y + 6 };
      } else if (direction.y === 1) { // Down
        eyeLeft = { x: x + 4, y: y + size - 6 };
        eyeRight = { x: x + size - 7.5, y: y + size - 6 };
      }

      ctx.beginPath();
      ctx.arc(eyeLeft.x, eyeLeft.y, eyeSize, 0, Math.PI * 2);
      ctx.arc(eyeRight.x, eyeRight.y, eyeSize, 0, Math.PI * 2);
      ctx.fill();

      // Pupil white spark
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(eyeLeft.x + direction.x, eyeLeft.y + direction.y, 1, 0, Math.PI * 2);
      ctx.arc(eyeRight.x + direction.x, eyeRight.y + direction.y, 1, 0, Math.PI * 2);
      ctx.fill();

      // Render Ghost Shield Aura around head
      if (powerups.shield.active) {
        ctx.restore(); // reset shadow
        ctx.save();
        ctx.strokeStyle = '#06b6d4';
        ctx.shadowBlur = 15;
        ctx.shadowColor = '#06b6d4';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        // Pulsating shield aura outer circle
        const t = performance.now();
        const glowRadius = (size / 1.1) + Math.sin(t * 0.015) * 3;
        ctx.arc(x + size/2, y + size/2, glowRadius, 0, Math.PI * 2);
        ctx.stroke();
      }

    } else {
      // Body segments gradient fade from primary to secondary theme
      const ratio = index / snake.length;
      ctx.fillStyle = blendColors(primaryThemeColor, secondaryThemeColor, ratio);
      ctx.globalAlpha = 1 - (ratio * 0.4); // slightly fade towards tail

      // Draw rounded corner body segments
      drawRoundedRect(ctx, x, y, size, size, Math.max(2, 6 - index * 0.2));
      ctx.fill();
    }

    ctx.restore();
  });

  // 4. Render Particles
  particles.forEach(p => {
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.shadowBlur = 10;
    ctx.shadowColor = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

function drawBackground() {
  // Renders canvas placeholder view before game start
  ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  ctx.fillStyle = '#05030a';
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

  // Render static decorative grid lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.015)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= TILE_COUNT; i++) {
    ctx.beginPath();
    ctx.moveTo(i * TILE_SIZE, 0);
    ctx.lineTo(i * TILE_SIZE, CANVAS_SIZE);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i * TILE_SIZE);
    ctx.lineTo(CANVAS_SIZE, i * TILE_SIZE);
    ctx.stroke();
  }
}

// --- UTILITY DRAWING FUNCTIONS ---
function drawBurger(ctx, cx, cy, size, type) {
  let color = '#22c55e'; // default green burger
  if (type === 'red') color = '#ef4444'; // red burger
  else if (type === 'gold') color = '#eab308'; // golden burger
  else if (type === 'speed') color = '#a855f7'; // speed burger
  else if (type === 'shield') color = '#06b6d4'; // shield burger

  const w = size * 0.95;
  const h = size * 0.75;
  const x = cx - w / 2;
  const y = cy - h / 2;

  ctx.save();
  // Draw glow shadow
  ctx.shadowBlur = 12;
  ctx.shadowColor = color;

  // 1. Bottom Bun (Colored)
  ctx.fillStyle = color;
  drawRoundedRect(ctx, x, y + h * 0.68, w, h * 0.32, 3);
  ctx.fill();

  // Remove shadow for inner details
  ctx.shadowBlur = 0;

  // 2. Patty (Middle - Dark Brown)
  ctx.fillStyle = '#4c2f20';
  drawRoundedRect(ctx, x + 1, y + h * 0.42, w - 2, h * 0.28, 2);
  ctx.fill();

  // 3. Cheese layer (Yellow)
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(x + 2, y + h * 0.38, w - 4, h * 0.08);

  // 4. Lettuce layer (Light Green)
  ctx.fillStyle = '#4ade80';
  ctx.fillRect(x + 1, y + h * 0.30, w - 2, h * 0.08);

  // 5. Top Bun (Colored Dome)
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, y + h * 0.32, w / 2, Math.PI, 0); 
  ctx.lineTo(x + w, y + h * 0.38);
  ctx.lineTo(x, y + h * 0.38);
  ctx.closePath();
  ctx.fill();

  // 6. Sesame Seeds (Tiny white specs)
  ctx.fillStyle = '#ffffff';
  ctx.globalAlpha = 0.85;
  ctx.fillRect(cx - 3, y + h * 0.12, 1.5, 1.5);
  ctx.fillRect(cx + 2, y + h * 0.14, 1.5, 1.5);
  ctx.fillRect(cx - 1, y + h * 0.22, 1.5, 1.5);

  ctx.restore();
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height - radius);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Blend two hex/rgb colors together by ratio [0-1]
 */
function blendColors(c1, c2, ratio) {
  // Handle CSS variable parsing or hex defaults
  let rgb1 = parseToRgb(c1);
  let rgb2 = parseToRgb(c2);

  const r = Math.round(rgb1.r + (rgb2.r - rgb1.r) * ratio);
  const g = Math.round(rgb1.g + (rgb2.g - rgb1.g) * ratio);
  const b = Math.round(rgb1.b + (rgb2.b - rgb1.b) * ratio);

  return `rgb(${r}, ${g}, ${b})`;
}

function parseToRgb(colorStr) {
  // Simple parser for '#ffffff' or 'rgb(x,y,z)' or standard CSS hex names
  if (colorStr.startsWith('#')) {
    let hex = colorStr.substring(1);
    if (hex.length === 3) {
      hex = hex.split('').map(c => c + c).join('');
    }
    return {
      r: parseInt(hex.substring(0, 2), 16),
      g: parseInt(hex.substring(2, 4), 16),
      b: parseInt(hex.substring(4, 6), 16)
    };
  } else if (colorStr.startsWith('rgb')) {
    const matches = colorStr.match(/\d+/g);
    return {
      r: parseInt(matches[0], 10),
      g: parseInt(matches[1], 10),
      b: parseInt(matches[2], 10)
    };
  }
  // fallback for fallback theme colors
  return { r: 192, g: 132, b: 252 };
}

// --- RUN INITIALIZATION ---
initGame();
