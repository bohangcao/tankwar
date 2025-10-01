// 基础工具
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const randRange = (min, max) => Math.random() * (max - min) + min;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// 输入管理
const Input = (() => {
  const pressed = new Set();
  const map = new Map([
    ['ArrowUp', 'up'], ['KeyW', 'up'],
    ['ArrowDown', 'down'], ['KeyS', 'down'],
    ['ArrowLeft', 'left'], ['KeyA', 'left'],
    ['ArrowRight', 'right'], ['KeyD', 'right'],
    ['Space', 'fire'], ['KeyJ', 'fire'],
    ['KeyP', 'pause']
  ]);
  const down = e => { const a = map.get(e.code); if (a) { pressed.add(a); e.preventDefault(); }};
  const up = e => { const a = map.get(e.code); if (a) { pressed.delete(a); e.preventDefault(); }};
  window.addEventListener('keydown', down, { passive: false });
  window.addEventListener('keyup', up, { passive: false });
  return {
    isHeld: action => pressed.has(action)
  };
})();

// 游戏状态
const Game = {
  width: 960,
  height: 540,
  running: false,
  paused: false,
  score: 0,
  lives: 3,
  level: 1,
  time: 0,
  last: 0,
  entities: [],
  bullets: [],
  enemies: [],
  particles: [],
  // 地图/关卡
  tileSize: 40,
  mapW: 24,
  mapH: 13,
  map: [],
  levelIndex: 0,
  levels: [],
  // 关卡刷怪
  enemiesToSpawn: 0,
  enemiesKilled: 0,
};

// 画布
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// WebAudio 简易音效
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
}
function beep({ freq = 440, dur = 0.08, type = 'square', gain = 0.05 }) {
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type; osc.frequency.value = freq;
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(audioCtx.destination);
  osc.start(t0); osc.stop(t0 + dur);
}
const sfx = {
  start: () => { beep({ freq: 220, dur: 0.06, gain: 0.06 }); beep({ freq: 440, dur: 0.08, gain: 0.06 }); },
  shoot: () => beep({ freq: 720, dur: 0.05, type: 'square', gain: 0.05 }),
  hit: () => beep({ freq: 360, dur: 0.06, type: 'sawtooth', gain: 0.05 }),
  explode: () => { beep({ freq: 180, dur: 0.12, type: 'triangle', gain: 0.07 }); setTimeout(() => beep({ freq: 120, dur: 0.12, type: 'triangle', gain: 0.05 }), 40); },
};

// 地图：0空、1砖(可破坏)、2钢(不可破坏)
function makeEmptyMap() { return new Array(Game.mapW * Game.mapH).fill(0); }
function idx(x, y) { return y * Game.mapW + x; }
function inBounds(tx, ty) { return tx >= 0 && tx < Game.mapW && ty >= 0 && ty < Game.mapH; }
function tileAtPx(px, py) { const ts = Game.tileSize; return { tx: Math.floor(px / ts), ty: Math.floor(py / ts) }; }
function getTile(tx, ty) { if (!inBounds(tx, ty)) return 2; return Game.map[idx(tx, ty)]; }
function setTile(tx, ty, v) { if (!inBounds(tx, ty)) return; Game.map[idx(tx, ty)] = v; }
function isSolid(tile) { return tile === 1 || tile === 2; }

function loadLevels() {
  // 关卡模板（24x13）。使用字符串直观描述
  // #=钢(2), *=砖(1), 空格=空(0)
  const templates = [
    [
      '########################',
      '#        **      **    #',
      '#  ****        ****    #',
      '#                      #',
      '#    ####        ####  #',
      '#                      #',
      '#  **      ****        #',
      '#          **          #',
      '#    ####        ####  #',
      '#                      #',
      '#  ****        ****    #',
      '#        **      **    #',
      '########################',
    ],
    [
      '########################',
      '# **   **   **   **   ##',
      '# #### #### #### ####  #',
      '#                      #',
      '##   **   **   **   ** #',
      '#  #### #### #### #### #',
      '#                      #',
      '# **   **   **   **   ##',
      '# #### #### #### ####  #',
      '#                      #',
      '##   **   **   **   ** #',
      '#  #### #### #### #### #',
      '########################',
    ],
  ];
  Game.levels = templates.map(rows => rows.flatMap((row, y) =>
    [...row].map((ch, x) => ch === '#' ? 2 : ch === '*' ? 1 : 0)
  ));
}

function loadLevel(i) {
  Game.levelIndex = i % Game.levels.length;
  Game.level = i + 1;
  Game.map = Game.levels[Game.levelIndex].slice();
  Game.enemies = [];
  Game.bullets = [];
  Game.particles = [];
  Game.enemiesKilled = 0;
  Game.enemiesToSpawn = 12 + Math.floor(i * 4);
  // 玩家出生在中心附近并清空一片地面
  Game.player = new Player(Game.width * 0.5, Game.height * 0.5);
  const { tx, ty } = tileAtPx(Game.player.x, Game.player.y);
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) setTile(tx + ox, ty + oy, 0);
}

// 坦克基类
class Tank {
  constructor(x, y, color) {
    this.x = x;
    this.y = y;
    this.rotation = 0; // 车体朝向，角度制
    this.speed = 0;
    this.maxSpeed = 160; // px/s
    this.turnSpeed = 140; // deg/s
    this.color = color;
    this.radius = 18;
    this.fireCooldown = 0;
    this.fireInterval = 0.35; // s
    this.alive = true;
    this.hp = 1;
  }
  update(dt) {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    const dx = Math.cos(this.rotation * DEG2RAD) * this.speed * dt;
    const dy = Math.sin(this.rotation * DEG2RAD) * this.speed * dt;
    // 逐轴移动并与瓦片碰撞
    this.x = clamp(this.x + dx, this.radius, Game.width - this.radius);
    if (overlapsSolid(this.x, this.y, this.radius)) this.x = this.x - Math.sign(dx) * (Math.abs(dx));
    this.x = clamp(this.x, this.radius, Game.width - this.radius);
    this.y = clamp(this.y + dy, this.radius, Game.height - this.radius);
    if (overlapsSolid(this.x, this.y, this.radius)) this.y = this.y - Math.sign(dy) * (Math.abs(dy));
    this.y = clamp(this.y, this.radius, Game.height - this.radius);
  }
  draw(g) {
    g.save();
    g.translate(this.x, this.y);
    g.rotate(this.rotation * DEG2RAD);
    // 车体
    g.fillStyle = this.color;
    g.fillRect(-22, -14, 44, 28);
    // 炮塔
    g.fillStyle = '#dde6f1';
    g.fillRect(2, -4, 22, 8);
    g.beginPath();
    g.arc(-8, 0, 10, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  canFire() { return this.fireCooldown <= 0; }
  fire() {
    if (!this.canFire()) return;
    this.fireCooldown = this.fireInterval;
    const dir = this.rotation * DEG2RAD;
    const bx = this.x + Math.cos(dir) * 24;
    const by = this.y + Math.sin(dir) * 24;
    Game.bullets.push(new Bullet(bx, by, dir, this));
    sfx.shoot();
  }
}

class Player extends Tank {
  constructor(x, y) { super(x, y, '#3fb950'); this.maxSpeed = 200; this.turnSpeed = 180; this.hp = 3; }
  update(dt) {
    let move = 0, turn = 0;
    if (Input.isHeld('up')) move += 1;
    if (Input.isHeld('down')) move -= 1;
    if (Input.isHeld('left')) turn -= 1;
    if (Input.isHeld('right')) turn += 1;
    this.speed = move * this.maxSpeed;
    this.rotation += turn * this.turnSpeed * dt;
    if (Input.isHeld('fire')) this.fire();
    super.update(dt);
  }
}

class Enemy extends Tank {
  constructor(x, y) { super(x, y, '#e25555'); this.aiTimer = 0; this.targetRot = 0; }
  update(dt) {
    const player = Game.player;
    if (!player) return;
    // 简单追踪：朝向玩家，保持一定速度
    const dx = player.x - this.x;
    const dy = player.y - this.y;
    const desired = Math.atan2(dy, dx) / DEG2RAD;
    // 将角度差限制在 [-180,180]
    let delta = ((desired - this.rotation + 540) % 360) - 180;
    const maxTurn = this.turnSpeed * dt;
    delta = clamp(delta, -maxTurn, maxTurn);
    this.rotation += delta;
    this.speed = this.maxSpeed * 0.6;
    // 偶尔开火
    this.aiTimer -= dt;
    if (this.aiTimer <= 0) {
      if (Math.hypot(dx, dy) < 420) this.fire();
      this.aiTimer = randRange(0.6, 1.4);
    }
    super.update(dt);
  }
}

class Bullet {
  constructor(x, y, dir, owner) {
    this.x = x; this.y = y; this.dir = dir; this.owner = owner;
    this.speed = 460; this.radius = 4; this.alive = true; this.life = 1.6; // s
  }
  update(dt) {
    this.life -= dt; if (this.life <= 0) this.alive = false;
    this.x += Math.cos(this.dir) * this.speed * dt;
    this.y += Math.sin(this.dir) * this.speed * dt;
    // 边界
    if (this.x < 0 || this.x > Game.width || this.y < 0 || this.y > Game.height) this.alive = false;
    // 瓦片碰撞
    const { tx, ty } = tileAtPx(this.x, this.y);
    const t = getTile(tx, ty);
    if (t === 1) { // 砖
      setTile(tx, ty, 0);
      this.alive = false;
      spawnParticles(this.x, this.y, '#f5a524', 10);
      sfx.hit();
      Game.score += 10;
    } else if (t === 2) { // 钢
      this.alive = false;
      spawnParticles(this.x, this.y, '#d7dee7', 8);
      sfx.hit();
    }
  }
  draw(g) {
    g.fillStyle = '#f5a524';
    g.beginPath(); g.arc(this.x, this.y, this.radius, 0, Math.PI * 2); g.fill();
  }
}

// 碰撞检测
function circleHit(a, b, r) { const dx = a.x - b.x; const dy = a.y - b.y; return dx * dx + dy * dy <= r * r; }
function overlapsSolid(px, py, radius) {
  const ts = Game.tileSize;
  const minTx = Math.floor((px - radius) / ts), maxTx = Math.floor((px + radius) / ts);
  const minTy = Math.floor((py - radius) / ts), maxTy = Math.floor((py + radius) / ts);
  for (let ty = minTy; ty <= maxTy; ty++) for (let tx = minTx; tx <= maxTx; tx++) {
    if (isSolid(getTile(tx, ty))) return true;
  }
  return false;
}

// 粒子
class Particle {
  constructor(x, y, vx, vy, color, life = 0.4, size = 3) {
    this.x = x; this.y = y; this.vx = vx; this.vy = vy;
    this.life = life; this.color = color; this.size = size; this.alive = true;
  }
  update(dt) {
    this.life -= dt; if (this.life <= 0) { this.alive = false; return; }
    this.vy += 240 * dt * 0.0; // 可加入重力，这里为0
    this.x += this.vx * dt; this.y += this.vy * dt;
  }
  draw(g) {
    g.globalAlpha = Math.max(0, this.life * 2.0);
    g.fillStyle = this.color;
    g.fillRect(this.x - this.size * 0.5, this.y - this.size * 0.5, this.size, this.size);
    g.globalAlpha = 1;
  }
}
function spawnParticles(x, y, color, count = 12) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 60 + Math.random() * 160;
    Game.particles.push(new Particle(x, y, Math.cos(a) * s, Math.sin(a) * s, color, 0.4 + Math.random() * 0.3, 2 + Math.random() * 2));
  }
}

function spawnEnemy() {
  const margin = 40;
  const x = randRange(margin, Game.width - margin);
  const y = randRange(margin, Game.height - margin);
  // 避免与玩家太近
  if (Game.player && Math.hypot(x - Game.player.x, y - Game.player.y) < 140) return;
  // 避免刷在墙里
  const { tx, ty } = tileAtPx(x, y);
  if (isSolid(getTile(tx, ty))) return;
  Game.enemies.push(new Enemy(x, y));
}

function resetGame() {
  Game.score = 0;
  Game.lives = 3;
  Game.time = 0;
  Game.entities = [];
  Game.bullets = [];
  Game.enemies = [];
  Game.particles = [];
  loadLevels();
  loadLevel(0);
}

// UI
const scoreEl = document.getElementById('score');
const livesEl = document.getElementById('lives');
const startBtn = document.getElementById('btn-start');
const pauseBtn = document.getElementById('btn-pause');
const restartBtn = document.getElementById('btn-restart');
const levelEl = document.getElementById('level');

startBtn.addEventListener('click', () => { if (!Game.running) { ensureAudio(); sfx.start(); Game.running = true; Game.paused = false; Game.last = performance.now(); requestAnimationFrame(loop); }});
pauseBtn.addEventListener('click', () => { Game.paused = !Game.paused; });
restartBtn.addEventListener('click', () => { resetGame(); if (!Game.running) { Game.running = true; Game.paused = false; Game.last = performance.now(); requestAnimationFrame(loop); } });

// 初始
resetGame();

// 主循环
function loop(now) {
  if (!Game.running) return;
  const dt = Math.min(0.033, (now - Game.last) / 1000 || 0);
  Game.last = now;
  if (!Game.paused) update(dt);
  render();
  requestAnimationFrame(loop);
}

function update(dt) {
  Game.time += dt;
  // 敌人生成（本关定量刷）
  if (Game.enemiesToSpawn > 0 && Game.enemies.length < 6 && Math.random() < dt * 1.0) {
    spawnEnemy();
    Game.enemiesToSpawn--;
  }

  // 更新单位
  if (Game.player && Game.player.alive) Game.player.update(dt);
  for (const e of Game.enemies) e.update(dt);
  for (const b of Game.bullets) b.update(dt);
  for (const p of Game.particles) p.update(dt);

  // 子弹碰撞
  for (const b of Game.bullets) {
    if (!b.alive) continue;
    // 击中敌人
    for (const e of Game.enemies) {
      if (!e.alive || b.owner === e) continue;
      if (circleHit(b, e, e.radius + b.radius)) {
        e.alive = false; b.alive = false; Game.score += 100; Game.enemiesKilled++;
        spawnParticles(e.x, e.y, '#ff7b72', 24);
        sfx.explode();
        break;
      }
    }
    // 击中玩家
    const p = Game.player;
    if (b.alive && p && p.alive && b.owner !== p && circleHit(b, p, p.radius + b.radius)) {
      b.alive = false; p.hp -= 1; sfx.hit(); spawnParticles(p.x, p.y, '#d7dee7', 12);
      if (p.hp <= 0) { p.alive = false; Game.lives -= 1; p.hp = 3; sfx.explode();
        if (Game.lives > 0) { p.alive = true; p.x = Game.width * 0.5; p.y = Game.height * 0.5; }
      }
    }
  }
  // 清理
  Game.bullets = Game.bullets.filter(b => b.alive);
  Game.enemies = Game.enemies.filter(e => e.alive);
  Game.particles = Game.particles.filter(p => p.alive);

  // 结束判断
  if (Game.lives <= 0) {
    Game.running = false;
  }

  // 关卡推进：刷完且清场
  if (Game.running && Game.enemiesToSpawn <= 0 && Game.enemies.length === 0) {
    loadLevel(Game.levelIndex + 1);
    sfx.start();
  }

  // HUD
  scoreEl.textContent = `得分：${Game.score}`;
  livesEl.textContent = `生命：${Game.lives}`;
  if (levelEl) levelEl.textContent = `关卡：${Game.level}`;
}

function render() {
  ctx.clearRect(0, 0, Game.width, Game.height);
  // 背景网格
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,.05)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= Game.width; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, Game.height); ctx.stroke(); }
  for (let y = 0; y <= Game.height; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(Game.width, y); ctx.stroke(); }
  ctx.restore();

  // 绘制瓦片
  const ts = Game.tileSize;
  for (let ty = 0; ty < Game.mapH; ty++) {
    for (let tx = 0; tx < Game.mapW; tx++) {
      const t = getTile(tx, ty);
      if (t === 0) continue;
      const x = tx * ts, y = ty * ts;
      if (t === 1) { // 砖
        ctx.fillStyle = '#b2552a';
        ctx.fillRect(x, y, ts, ts);
        ctx.fillStyle = 'rgba(0,0,0,.15)';
        ctx.fillRect(x, y + ts - 6, ts, 6);
      } else if (t === 2) { // 钢
        ctx.fillStyle = '#7b8896';
        ctx.fillRect(x, y, ts, ts);
        ctx.strokeStyle = '#aeb7c2'; ctx.lineWidth = 2;
        ctx.strokeRect(x + 3, y + 3, ts - 6, ts - 6);
      }
    }
  }

  // 实体
  if (Game.player && Game.player.alive) Game.player.draw(ctx);
  for (const e of Game.enemies) e.draw(ctx);
  for (const b of Game.bullets) b.draw(ctx);
  for (const p of Game.particles) p.draw(ctx);

  // 暂停/结束层
  if (!Game.running) drawCenterText('游戏结束 - 点击开始重开');
  else if (Game.paused) drawCenterText('已暂停');
}

function drawCenterText(text) {
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.4)';
  ctx.fillRect(0, 0, Game.width, Game.height);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 32px ui-sans-serif, system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, Game.width / 2, Game.height / 2);
  ctx.restore();
}


