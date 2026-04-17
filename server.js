const WebSocket = require('ws');
const http = require('http');
const fs = require('fs');
const path = require('path');

const server = http.createServer((req, res) => {
  let filePath = req.url === '/' ? '/index.html' : req.url;
  filePath = path.join(__dirname, 'public', filePath);
  const ext = path.extname(filePath);
  const contentTypes = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' };
  const contentType = contentTypes[ext] || 'text/plain';
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  });
});

const wss = new WebSocket.Server({ server });

// ─── GAME CONSTANTS ───────────────────────────────────────────────────────────
const TICK = 50; // ms per server tick (20 tps)
const MAP_W = 2400, MAP_H = 1600;

const CLASSES = {
  warrior:  { name:'Warrior',  hp:180, speed:160, armor:3, color:'#e74c3c', abilityName:'Shield Bash',    abilityCooldown:5000 },
  archer:   { name:'Archer',   hp:120, speed:220, armor:0, color:'#2ecc71', abilityName:'Arrow Storm',     abilityCooldown:8000 },
  mage:     { name:'Mage',     hp:100, speed:190, armor:0, color:'#9b59b6', abilityName:'Arcane Surge',    abilityCooldown:6000 },
  rogue:    { name:'Rogue',    hp:130, speed:250, armor:1, color:'#f39c12', abilityName:'Shadow Strike',   abilityCooldown:4000 },
};

const WEAPONS = {
  sword:        { name:'Sword',        damage:35, range:60,   speed:400,  type:'melee',  bullet:null,        color:'#95a5a6' },
  greataxe:     { name:'Great Axe',    damage:60, range:80,   speed:700,  type:'melee',  bullet:null,        color:'#e67e22' },
  dagger:       { name:'Dagger',       damage:20, range:45,   speed:200,  type:'melee',  bullet:null,        color:'#bdc3c7' },
  bow:          { name:'Bow',          damage:30, range:500,  speed:600,  type:'ranged', bulletSpeed:500,    color:'#27ae60' },
  crossbow:     { name:'Crossbow',     damage:50, range:550,  speed:900,  type:'ranged', bulletSpeed:600,    color:'#8e44ad' },
  firewand:     { name:'Fire Wand',    damage:25, range:450,  speed:400,  type:'ranged', bulletSpeed:450,    color:'#e74c3c', aoe:40 },
  icewand:      { name:'Ice Wand',     damage:20, range:420,  speed:500,  type:'ranged', bulletSpeed:400,    color:'#3498db', slow:0.4 },
  shotgun:      { name:'Shotgun',      damage:20, range:350,  speed:800,  type:'ranged', bulletSpeed:550, spread:5, color:'#7f8c8d' },
  rocketlauncher:{ name:'Rocket',      damage:80, range:600,  speed:1500, type:'ranged', bulletSpeed:350, aoe:80, color:'#e74c3c' },
  poisonblade:  { name:'Poison Blade', damage:18, range:55,   speed:350,  type:'melee',  poison:true,        color:'#27ae60' },
  thunderstaff: { name:'Thunder Staff',damage:40, range:480,  speed:700,  type:'ranged', bulletSpeed:700, chain:true, color:'#f1c40f' },
  flamethrower: { name:'Flamethrower', damage:15, range:200,  speed:100,  type:'ranged', bulletSpeed:300, continuous:true, color:'#e74c3c' },
};

const WEAPON_DROPS = Object.keys(WEAPONS);

const MOB_TYPES = {
  goblin:    { name:'Goblin',     hp:60,  speed:130, damage:12, xp:10, color:'#27ae60', size:16, behavior:'chase' },
  orc:       { name:'Orc',        hp:150, speed:90,  damage:25, xp:25, color:'#e67e22', size:24, behavior:'chase' },
  archer_mob:{ name:'Skeleton Archer', hp:80, speed:100, damage:20, xp:20, color:'#ecf0f1', size:18, behavior:'ranged', attackRange:350 },
  witch:     { name:'Witch',      hp:100, speed:110, damage:18, xp:30, color:'#9b59b6', size:18, behavior:'ranged', attackRange:400, aoe:50 },
  golem:     { name:'Stone Golem',hp:300, speed:60,  damage:40, xp:50, color:'#7f8c8d', size:32, behavior:'chase', armor:5 },
  bat:       { name:'Bat',        hp:40,  speed:200, damage:8,  xp:8,  color:'#2c3e50', size:12, behavior:'swarm' },
  slime:     { name:'Slime',      hp:70,  speed:80,  damage:10, xp:12, color:'#1abc9c', size:18, behavior:'chase', split:true },
  dragon_boss:{ name:'Dragon',    hp:2000, speed:120, damage:60, xp:300, color:'#c0392b', size:50, behavior:'boss' },
  lich_boss:  { name:'Lich',      hp:1500, speed:90, damage:45, xp:280, color:'#8e44ad', size:44, behavior:'boss_ranged' },
};

const LOCATIONS = {
  dungeon:  { name:'Dungeon',   bgColor:'#1a1a2e', wallColor:'#2c3e50', lightColor:'rgba(255,200,100,0.15)', mobSet:['goblin','orc','bat','slime'],        boss:'dragon_boss' },
  forest:   { name:'Dark Forest', bgColor:'#0d2818', wallColor:'#1a5c2a', lightColor:'rgba(100,255,100,0.1)', mobSet:['goblin','archer_mob','bat','witch'], boss:'lich_boss' },
  ruins:    { name:'Ancient Ruins', bgColor:'#2d1b00', wallColor:'#5d4037', lightColor:'rgba(255,150,50,0.12)', mobSet:['orc','golem','archer_mob','witch'], boss:'dragon_boss' },
};

// ─── ROOMS/WAVE SYSTEM ────────────────────────────────────────────────────────
function createRoom(roomId) {
  return {
    id: roomId,
    players: {},
    bullets: [],
    mobs: [],
    drops: [],
    wave: 0,
    waveActive: false,
    waveTimer: 0,
    location: 'dungeon',
    walls: generateWalls(),
    state: 'waiting', // waiting, playing, victory, defeat
    score: 0,
    nextBulletId: 1,
    nextMobId: 1,
    nextDropId: 1,
    bossSpawned: false,
    paused: false,
    pauseUnpauseCountdown: 0, // ms remaining in 3s unpause countdown
  };
}

function generateWalls() {
  const walls = [];
  // Border walls
  walls.push({ x:0, y:0, w:MAP_W, h:20 });
  walls.push({ x:0, y:MAP_H-20, w:MAP_W, h:20 });
  walls.push({ x:0, y:0, w:20, h:MAP_H });
  walls.push({ x:MAP_W-20, y:0, w:20, h:MAP_H });
  // Interior obstacles — random seed
  const rng = () => Math.random();
  for (let i = 0; i < 30; i++) {
    const w = 60 + rng()*120;
    const h = 60 + rng()*120;
    const x = 100 + rng()*(MAP_W - 300);
    const y = 100 + rng()*(MAP_H - 300);
    // Skip center spawn area
    if (x > 1000 && x < 1400 && y > 600 && y < 1000) continue;
    walls.push({ x, y, w, h });
  }
  return walls;
}

function rectOverlap(ax,ay,aw,ah, bx,by,bw,bh) {
  return ax < bx+bw && ax+aw > bx && ay < by+bh && ay+ah > by;
}

function circleRect(cx,cy,cr, rx,ry,rw,rh) {
  const nx = Math.max(rx, Math.min(cx, rx+rw));
  const ny = Math.max(ry, Math.min(cy, ry+rh));
  const dx = cx-nx, dy = cy-ny;
  return dx*dx + dy*dy < cr*cr;
}

function dist(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y;
  return Math.sqrt(dx*dx + dy*dy);
}

// ─── ROOMS MAP ────────────────────────────────────────────────────────────────
const rooms = new Map();
let waitingRoom = null;

function getOrCreateWaitingRoom() {
  if (!waitingRoom) {
    const id = 'room_' + Date.now();
    rooms.set(id, createRoom(id));
    waitingRoom = id;
  }
  return waitingRoom;
}

// ─── WEBSOCKET ───────────────────────────────────────────────────────────────
let nextPlayerId = 1;

wss.on('connection', (ws) => {
  const playerId = 'p' + (nextPlayerId++);
  ws.playerId = playerId;

  const roomId = getOrCreateWaitingRoom();
  const room = rooms.get(roomId);
  ws.roomId = roomId;

  const playerCount = Object.keys(room.players).length;
  // Default class until player sends 'ready'
  const defaultClassKey = playerCount === 0 ? 'warrior' : 'archer';
  const cls = CLASSES[defaultClassKey];

  room.players[playerId] = {
    id: playerId,
    ws,
    x: 1200 + (playerCount === 0 ? -80 : 80),
    y: 800,
    vx: 0, vy: 0,
    hp: cls.hp, maxHp: cls.hp,
    armor: cls.armor,
    speed: cls.speed,
    classKey: defaultClassKey,
    className: cls.name,
    color: cls.color,
    weapon: playerCount === 0 ? 'sword' : 'bow',
    facing: 0,
    alive: true,
    abilityCooldown: 0,
    abilityActive: false,
    abilityTimer: 0,
    xp: 0,
    level: 1,
    keys: { up:false, down:false, left:false, right:false, shoot:false, ability:false },
    shootCooldown: 0,
    invincible: 0,
    poisoned: 0,
    slowed: 0,
    score: 0,
    ready: false,
  };

  if (playerCount >= 1) {
    waitingRoom = null; // Room is full, no more joins
  }

  ws.send(JSON.stringify({ type:'init', playerId, roomId,
    classKey: defaultClassKey, className: cls.name, color: cls.color,
    abilityName: cls.abilityName, abilityCooldown: cls.abilityCooldown,
    weapon: room.players[playerId].weapon,
    mapW: MAP_W, mapH: MAP_H, walls: room.walls,
    location: room.location, locationData: LOCATIONS[room.location],
    weapons: WEAPONS, classes: CLASSES,
  }));

  broadcastToRoom(room, { type:'playerJoined', playerId,
    classKey: defaultClassKey, color: cls.color, className: cls.name,
    x: room.players[playerId].x, y: room.players[playerId].y });

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data);
      handleMessage(room, playerId, msg);
    } catch(e) {}
  });

  ws.on('error', (e) => console.error('WS client error:', e.message));

  ws.on('close', () => {
    const r = rooms.get(ws.roomId);
    if (!r) return;
    delete r.players[ws.playerId];
    broadcastToRoom(r, { type:'playerLeft', playerId: ws.playerId });
    // If room empty — reset it so new players can join
    if (Object.keys(r.players).length === 0) {
      rooms.delete(ws.roomId);
      if (waitingRoom === ws.roomId) waitingRoom = null;
    }
  });
});

function handleMessage(room, playerId, msg) {
  const player = room.players[playerId];
  if (!player) return;

  switch(msg.type) {
    case 'input':
      player.keys = msg.keys;
      if (msg.facing !== undefined) player.facing = msg.facing;
      break;
    case 'shoot':
      if (room.state !== 'playing') return;
      tryShoot(room, player, msg.angle);
      break;
    case 'ability':
      if (room.state !== 'playing') return;
      tryAbility(room, player);
      break;
    case 'pause':
      if (room.state !== 'playing') break;
      if (!room.paused) {
        room.paused = true;
        room.pauseUnpauseCountdown = 0;
        broadcastToRoom(room, { type:'paused', by: playerId });
      } else if (room.pauseUnpauseCountdown <= 0) {
        // Start 3s unpause countdown
        room.pauseUnpauseCountdown = 3000;
        broadcastToRoom(room, { type:'pauseCountdown', ms: 3000 });
      }
      break;
    case 'pickWeapon':
      const drop = room.drops.find(d => d.id === msg.dropId);
      if (drop && dist(player, drop) < 60) {
        player.weapon = drop.weaponKey;
        room.drops = room.drops.filter(d => d.id !== msg.dropId);
        broadcastToRoom(room, { type:'dropRemoved', dropId: drop.id });
        broadcastToRoom(room, { type:'playerWeapon', playerId, weapon: player.weapon });
      }
      break;
    case 'selectLocation':
      if (room.state === 'waiting' && LOCATIONS[msg.location]) {
        room.location = msg.location;
        broadcastToRoom(room, { type:'locationChanged', location: msg.location });
      }
      break;
    case 'ready':
      if (room.state !== 'waiting') break;
      // Apply chosen class
      if (msg.classKey && CLASSES[msg.classKey]) {
        const chosen = CLASSES[msg.classKey];
        player.classKey = msg.classKey;
        player.className = chosen.name;
        player.color = chosen.color;
        player.speed = chosen.speed;
        player.armor = chosen.armor;
        player.hp = chosen.hp;
        player.maxHp = chosen.hp;
        // Default starting weapon by class
        const defaultWeapons = { warrior:'sword', archer:'bow', mage:'firewand', rogue:'dagger' };
        player.weapon = defaultWeapons[msg.classKey] || 'sword';
        broadcastToRoom(room, { type:'playerClass', playerId,
          classKey: msg.classKey, color: chosen.color, weapon: player.weapon });
      }
      player.ready = true;
      broadcastToRoom(room, { type:'playerReady', playerId });
      // Check if all players ready (need at least 2)
      const allPlayers = Object.values(room.players);
      if (allPlayers.length >= 2 && allPlayers.every(p => p.ready)) {
        startGame(room);
      } else if (allPlayers.length === 1) {
        // Solo debug mode — start after 10s or immediately if flagged
        // For now just notify waiting
      }
      break;
  }
}

function tryShoot(room, player, angle) {
  if (!player.alive) return;
  const wep = WEAPONS[player.weapon];
  if (!wep) return;
  if (player.shootCooldown > 0) return;
  player.shootCooldown = wep.speed;

  if (wep.type === 'melee') {
    // Melee hit check
    const reach = wep.range;
    const ax = player.x + Math.cos(angle) * reach * 0.5;
    const ay = player.y + Math.sin(angle) * reach * 0.5;
    let hits = [];
    for (const mob of room.mobs) {
      if (!mob.alive) continue;
      if (dist({x:ax,y:ay}, mob) < reach * 0.7 + mob.size) {
        let dmg = wep.damage;
        if (mob.armor) dmg = Math.max(1, dmg - mob.armor);
        mob.hp -= dmg;
        if (wep.poison) mob.poisoned = 3000;
        hits.push({ mobId: mob.id, dmg, x: mob.x, y: mob.y });
        if (mob.hp <= 0) killMob(room, mob, player);
      }
    }
    broadcastToRoom(room, { type:'meleeHit', playerId: player.id, angle, reach, hits });
  } else {
    const spreadCount = wep.spread || 1;
    for (let i = 0; i < spreadCount; i++) {
      const spreadAngle = angle + (i - (spreadCount-1)/2) * 0.15;
      const bullet = {
        id: room.nextBulletId++,
        ownerId: player.id,
        x: player.x, y: player.y,
        vx: Math.cos(spreadAngle) * wep.bulletSpeed,
        vy: Math.sin(spreadAngle) * wep.bulletSpeed,
        damage: wep.damage,
        range: wep.range,
        traveled: 0,
        aoe: wep.aoe || 0,
        slow: wep.slow || 0,
        chain: wep.chain || false,
        color: wep.color,
        weaponKey: player.weapon,
        size: wep.aoe ? 8 : 5,
      };
      room.bullets.push(bullet);
    }
    broadcastToRoom(room, { type:'bulletsSpawned', bullets: room.bullets.slice(-spreadCount).map(b=>({
      id:b.id, x:b.x, y:b.y, vx:b.vx, vy:b.vy, color:b.color, size:b.size, aoe:b.aoe
    }))});
  }
}

function tryAbility(room, player) {
  if (!player.alive) return;
  const cls = CLASSES[player.classKey];
  if (player.abilityCooldown > 0) return;
  player.abilityCooldown = cls.abilityCooldown;

  switch(player.classKey) {
    case 'warrior': // Shield Bash — stun all nearby mobs
      for (const mob of room.mobs) {
        if (!mob.alive) continue;
        if (dist(player, mob) < 150) {
          mob.stunned = 2000;
          mob.hp -= 50;
          if (mob.hp <= 0) killMob(room, mob, player);
        }
      }
      player.invincible = 1500;
      broadcastToRoom(room, { type:'ability', playerId: player.id, kind:'shieldBash', x:player.x, y:player.y });
      break;
    case 'archer': // Arrow Storm — fire 12 arrows in circle
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        room.bullets.push({
          id: room.nextBulletId++, ownerId: player.id,
          x: player.x, y: player.y,
          vx: Math.cos(a)*550, vy: Math.sin(a)*550,
          damage: 25, range: 500, traveled: 0, aoe:0, slow:0, chain:false,
          color:'#f39c12', weaponKey:'bow', size:5
        });
      }
      broadcastToRoom(room, { type:'ability', playerId: player.id, kind:'arrowStorm', x:player.x, y:player.y });
      broadcastToRoom(room, { type:'bulletsSpawned', bullets: room.bullets.slice(-12).map(b=>({id:b.id,x:b.x,y:b.y,vx:b.vx,vy:b.vy,color:b.color,size:b.size,aoe:b.aoe})) });
      break;
    case 'mage': // Arcane Surge — nova + mana shield
      for (let i = 0; i < 16; i++) {
        const a = (i/16)*Math.PI*2;
        room.bullets.push({
          id: room.nextBulletId++, ownerId: player.id,
          x: player.x, y: player.y,
          vx: Math.cos(a)*400, vy: Math.sin(a)*400,
          damage: 40, range: 400, traveled: 0, aoe:60, slow:0, chain:false,
          color:'#9b59b6', weaponKey:'firewand', size:10
        });
      }
      player.invincible = 2000;
      broadcastToRoom(room, { type:'ability', playerId: player.id, kind:'arcaneSurge', x:player.x, y:player.y });
      broadcastToRoom(room, { type:'bulletsSpawned', bullets: room.bullets.slice(-16).map(b=>({id:b.id,x:b.x,y:b.y,vx:b.vx,vy:b.vy,color:b.color,size:b.size,aoe:b.aoe})) });
      break;
    case 'rogue': // Shadow Strike — dash + burst
      const dx = Math.cos(player.facing)*150, dy = Math.sin(player.facing)*150;
      player.x = Math.max(30, Math.min(MAP_W-30, player.x + dx));
      player.y = Math.max(30, Math.min(MAP_H-30, player.y + dy));
      player.invincible = 500;
      // Damage mobs in new position
      for (const mob of room.mobs) {
        if (!mob.alive) continue;
        if (dist(player, mob) < 80) {
          mob.hp -= 70;
          if (mob.hp <= 0) killMob(room, mob, player);
        }
      }
      broadcastToRoom(room, { type:'ability', playerId: player.id, kind:'shadowStrike',
        x: player.x, y: player.y, facing: player.facing });
      break;
  }
}

function startGame(room) {
  room.state = 'playing';
  room.wave = 0;
  room.bossSpawned = false;
  broadcastToRoom(room, { type:'gameStart', location: room.location, locationData: LOCATIONS[room.location] });
  scheduleNextWave(room, 3000);
}

function scheduleNextWave(room, delay) {
  room.waveTimer = delay;
}

function spawnWave(room) {
  room.wave++;
  const loc = LOCATIONS[room.location];
  const mobSet = loc.mobSet;
  const count = 4 + room.wave * 3;
  const isBossWave = room.wave % 5 === 0;

  if (isBossWave && !room.bossSpawned) {
    room.bossSpawned = true;
    spawnMob(room, loc.boss, 200 + Math.random()*(MAP_W-400), 200 + Math.random()*(MAP_H-400));
  }

  for (let i = 0; i < count; i++) {
    const mobKey = mobSet[Math.floor(Math.random()*mobSet.length)];
    let sx, sy;
    // Spawn on edges
    const side = Math.floor(Math.random()*4);
    if (side === 0) { sx = Math.random()*MAP_W; sy = 30; }
    else if (side === 1) { sx = Math.random()*MAP_W; sy = MAP_H-30; }
    else if (side === 2) { sx = 30; sy = Math.random()*MAP_H; }
    else { sx = MAP_W-30; sy = Math.random()*MAP_H; }
    spawnMob(room, mobKey, sx, sy);
  }

  broadcastToRoom(room, { type:'wave', wave: room.wave, isBoss: isBossWave,
    mobs: room.mobs.map(m=>({ id:m.id, type:m.type, x:m.x, y:m.y, hp:m.hp, maxHp:m.maxHp, color:m.color, size:m.size }))
  });
}

function spawnMob(room, type, x, y) {
  const def = MOB_TYPES[type];
  if (!def) return;
  const mob = {
    id: room.nextMobId++, type,
    x, y, vx:0, vy:0,
    hp: def.hp, maxHp: def.hp,
    speed: def.speed, damage: def.damage,
    color: def.color, size: def.size,
    behavior: def.behavior,
    attackRange: def.attackRange || 50,
    armor: def.armor || 0,
    alive: true,
    attackCooldown: 0,
    stunned: 0,
    poisoned: 0,
    xp: def.xp,
    split: def.split || false,
    name: def.name,
  };
  room.mobs.push(mob);
  return mob;
}

function killMob(room, mob, killer) {
  if (!mob.alive) return;
  mob.alive = false;
  room.score += mob.xp;

  // XP to killer
  if (killer) {
    killer.xp += mob.xp;
    const newLevel = 1 + Math.floor(killer.xp / 100);
    if (newLevel > killer.level) {
      killer.level = newLevel;
      killer.maxHp += 20;
      killer.hp = Math.min(killer.hp + 30, killer.maxHp);
      broadcastToRoom(room, { type:'levelUp', playerId: killer.id, level: newLevel });
    }
  }

  // Weapon drop chance
  if (Math.random() < 0.25) {
    const wKey = WEAPON_DROPS[Math.floor(Math.random()*WEAPON_DROPS.length)];
    const drop = { id: room.nextDropId++, weaponKey: wKey, x: mob.x, y: mob.y, color: WEAPONS[wKey].color };
    room.drops.push(drop);
    broadcastToRoom(room, { type:'dropSpawned', drop });
  }

  // Slime split
  if (mob.split && mob.maxHp > 35) {
    for (let i = 0; i < 2; i++) {
      const sm = spawnMob(room, 'slime', mob.x + (Math.random()-0.5)*40, mob.y + (Math.random()-0.5)*40);
      if (sm) { sm.maxHp = 35; sm.hp = 35; sm.size = 12; sm.split = false; }
    }
  }

  broadcastToRoom(room, { type:'mobDied', mobId: mob.id, x: mob.x, y: mob.y, xp: mob.xp });
}

// ─── GAME LOOP ────────────────────────────────────────────────────────────────
function gameLoop() {
  const dt = TICK; // ms
  for (const [roomId, room] of rooms) {
    if (room.state !== 'playing') continue;
    // Handle unpause countdown outside tickRoom so it runs while paused
    if (room.pauseUnpauseCountdown > 0) {
      room.pauseUnpauseCountdown -= dt;
      broadcastToRoom(room, { type:'pauseCountdown', ms: Math.max(0, room.pauseUnpauseCountdown) });
      if (room.pauseUnpauseCountdown <= 0) {
        room.paused = false;
        room.pauseUnpauseCountdown = 0;
        broadcastToRoom(room, { type:'unpaused' });
      }
    }
    if (room.paused) continue;
    tickRoom(room, dt);
  }
}

function tickRoom(room, dt) {
  const dtS = dt / 1000;

  // Wave timer — reset to 3s countdown when all mobs cleared
  const aliveMobs = room.mobs.filter(m=>m.alive).length;
  if (aliveMobs === 0) {
    if (room.waveTimer > 3000) room.waveTimer = 3000; // wave just cleared — start 3s countdown
    room.waveTimer -= dt;
    if (room.waveTimer <= 0) {
      spawnWave(room);
      room.waveTimer = 999999; // block until next clear
    }
  }

  // Update players
  for (const pid in room.players) {
    const p = room.players[pid];
    if (!p.alive) continue;

    // Movement
    let mx = 0, my = 0;
    if (p.keys.up)    my -= 1;
    if (p.keys.down)  my += 1;
    if (p.keys.left)  mx -= 1;
    if (p.keys.right) mx += 1;
    const len = Math.sqrt(mx*mx+my*my)||1;
    mx /= len; my /= len;

    let spd = p.speed;
    if (p.slowed > 0) spd *= 0.5;
    const nx = p.x + mx * spd * dtS;
    const ny = p.y + my * spd * dtS;

    // Wall collision
    let blocked = false;
    for (const w of room.walls) {
      if (circleRect(nx, ny, 16, w.x, w.y, w.w, w.h)) { blocked = true; break; }
    }
    if (!blocked) { p.x = Math.max(25, Math.min(MAP_W-25, nx)); p.y = Math.max(25, Math.min(MAP_H-25, ny)); }

    // Cooldowns
    if (p.shootCooldown > 0) p.shootCooldown -= dt;
    if (p.abilityCooldown > 0) p.abilityCooldown -= dt;
    if (p.invincible > 0) p.invincible -= dt;
    if (p.slowed > 0) p.slowed -= dt;
    if (p.poisoned > 0) {
      p.poisoned -= dt;
      if (Math.random() < 0.1) {
        p.hp -= 2;
        if (p.hp <= 0) playerDie(room, p);
      }
    }

    // Mob collision damage
    for (const mob of room.mobs) {
      if (!mob.alive || mob.stunned > 0) continue;
      if (dist(p, mob) < 20 + mob.size) {
        if (p.invincible <= 0) {
          let dmg = mob.damage * dtS * 2;
          dmg = Math.max(0, dmg - p.armor * 0.5);
          p.hp -= dmg;
          if (p.hp <= 0) playerDie(room, p);
        }
      }
    }
  }

  // Update mobs
  const alivePlayers = Object.values(room.players).filter(p => p.alive);
  for (const mob of room.mobs) {
    if (!mob.alive) continue;
    if (mob.stunned > 0) { mob.stunned -= dt; continue; }
    if (mob.poisoned > 0) {
      mob.poisoned -= dt;
      mob.hp -= 1 * dtS * 20;
      if (mob.hp <= 0) { killMob(room, mob, null); continue; }
    }
    if (mob.attackCooldown > 0) mob.attackCooldown -= dt;

    if (alivePlayers.length === 0) continue;
    // Pick nearest player target
    let target = alivePlayers[0];
    let minD = dist(mob, target);
    for (const p of alivePlayers) {
      const d = dist(mob, p);
      if (d < minD) { minD = d; target = p; }
    }

    const dx = target.x - mob.x, dy = target.y - mob.y;
    const d = Math.sqrt(dx*dx+dy*dy)||1;

    if (mob.behavior === 'ranged' || mob.behavior === 'boss_ranged') {
      // Keep distance, shoot
      const preferred = mob.attackRange * 0.7;
      if (d > preferred) {
        mob.x += (dx/d)*mob.speed*dtS;
        mob.y += (dy/d)*mob.speed*dtS;
      } else if (d < preferred*0.5) {
        mob.x -= (dx/d)*mob.speed*0.5*dtS;
        mob.y -= (dy/d)*mob.speed*0.5*dtS;
      }
      // Shoot
      if (d < mob.attackRange && mob.attackCooldown <= 0) {
        mob.attackCooldown = 1500;
        const angle = Math.atan2(dy, dx);
        const count = mob.behavior === 'boss_ranged' ? 3 : 1;
        for (let i = 0; i < count; i++) {
          const a = angle + (i-(count-1)/2)*0.3;
          room.bullets.push({
            id: room.nextBulletId++, ownerId: 'mob_'+mob.id,
            x: mob.x, y: mob.y,
            vx: Math.cos(a)*350, vy: Math.sin(a)*350,
            damage: mob.damage, range: mob.attackRange+50, traveled:0,
            aoe:0, slow:0, chain:false, color: mob.color, weaponKey:null, size:6
          });
        }
        broadcastToRoom(room, { type:'bulletsSpawned', bullets: room.bullets.slice(-count).map(b=>({id:b.id,x:b.x,y:b.y,vx:b.vx,vy:b.vy,color:b.color,size:b.size,aoe:b.aoe})) });
      }
    } else if (mob.behavior === 'boss') {
      mob.x += (dx/d)*mob.speed*dtS;
      mob.y += (dy/d)*mob.speed*dtS;
      // Boss also shoots
      if (mob.attackCooldown <= 0) {
        mob.attackCooldown = 1000;
        for (let i = 0; i < 4; i++) {
          const a = Math.atan2(dy,dx) + (i-1.5)*0.4;
          room.bullets.push({
            id:room.nextBulletId++, ownerId:'mob_'+mob.id,
            x:mob.x, y:mob.y, vx:Math.cos(a)*400, vy:Math.sin(a)*400,
            damage:mob.damage, range:500, traveled:0, aoe:60, slow:0, chain:false,
            color:mob.color, weaponKey:null, size:10
          });
        }
        broadcastToRoom(room, { type:'bulletsSpawned', bullets: room.bullets.slice(-4).map(b=>({id:b.id,x:b.x,y:b.y,vx:b.vx,vy:b.vy,color:b.color,size:b.size,aoe:b.aoe})) });
      }
    } else if (mob.behavior === 'swarm') {
      // Fast zigzag
      const zigzag = Math.sin(Date.now()*0.005 + mob.id) * 100;
      const perp = { x: -dy/d, y: dx/d };
      mob.x += (dx/d + perp.x*0.5)*mob.speed*dtS;
      mob.y += (dy/d + perp.y*0.5)*mob.speed*dtS;
    } else {
      // Chase
      mob.x += (dx/d)*mob.speed*dtS;
      mob.y += (dy/d)*mob.speed*dtS;
    }

    // Wall collision for mobs
    mob.x = Math.max(25, Math.min(MAP_W-25, mob.x));
    mob.y = Math.max(25, Math.min(MAP_H-25, mob.y));
  }

  // Update bullets
  const toRemove = [];
  for (const b of room.bullets) {
    const spd = Math.sqrt(b.vx*b.vx+b.vy*b.vy);
    b.x += b.vx * dtS;
    b.y += b.vy * dtS;
    b.traveled += spd * dtS;

    let hit = false;

    // Wall collision
    for (const w of room.walls) {
      if (circleRect(b.x, b.y, b.size, w.x, w.y, w.w, w.h)) { hit = true; break; }
    }
    if (b.traveled > b.range) hit = true;
    if (b.x < 0 || b.x > MAP_W || b.y < 0 || b.y > MAP_H) hit = true;

    if (hit) { toRemove.push(b.id); continue; }

    const isMob = b.ownerId.startsWith('mob_');

    if (isMob) {
      // Hit players
      for (const pid in room.players) {
        const p = room.players[pid];
        if (!p.alive || p.invincible > 0) continue;
        if (dist(b, p) < 20 + b.size + (b.aoe||0)*0.3) {
          let dmg = b.damage;
          dmg = Math.max(0, dmg - p.armor);
          p.hp -= dmg;
          if (b.slow) p.slowed = 2000;
          broadcastToRoom(room, { type:'playerHit', playerId: p.id, dmg, hp: p.hp });
          if (p.hp <= 0) playerDie(room, p);
          toRemove.push(b.id);
          break;
        }
      }
    } else {
      // Hit mobs
      for (const mob of room.mobs) {
        if (!mob.alive) continue;
        const hitDist = mob.size + b.size + (b.aoe||0)*0.3;
        if (dist(b, mob) < hitDist) {
          let dmg = b.damage;
          if (mob.armor) dmg = Math.max(1, dmg - mob.armor);
          mob.hp -= dmg;
          if (b.slow) mob.stunned = Math.max(mob.stunned, 1000);
          const killerPlayer = room.players[b.ownerId];
          broadcastToRoom(room, { type:'mobHit', mobId: mob.id, dmg, hp: mob.hp, x:mob.x, y:mob.y });
          if (mob.hp <= 0) killMob(room, mob, killerPlayer || null);
          if (!b.chain) { toRemove.push(b.id); break; }
          // Chain lightning: hits next mob
          if (b.chain) {
            b.chain = false;
            let nextMob = null, bestD = 200;
            for (const m2 of room.mobs) {
              if (!m2.alive || m2.id === mob.id) continue;
              const d = dist(b, m2);
              if (d < bestD) { bestD = d; nextMob = m2; }
            }
            if (nextMob) { b.vx = (nextMob.x-b.x); b.vy = (nextMob.y-b.y); const l=Math.sqrt(b.vx*b.vx+b.vy*b.vy)||1; b.vx=(b.vx/l)*700; b.vy=(b.vy/l)*700; }
          }
        }
      }
    }
  }
  if (toRemove.length > 0) {
    room.bullets = room.bullets.filter(b => !toRemove.includes(b.id));
    broadcastToRoom(room, { type:'bulletsRemoved', ids: toRemove });
  }

  // Check win/lose
  const alive = room.mobs.filter(m=>m.alive);
  const playersAlive = Object.values(room.players).filter(p=>p.alive);

  if (playersAlive.length === 0) {
    room.state = 'defeat';
    broadcastToRoom(room, { type:'gameOver', result:'defeat', score: room.score, wave: room.wave });
  }

  // Broadcast state
  broadcastState(room);
}

function playerDie(room, player) {
  if (!player.alive) return;
  player.alive = false;
  broadcastToRoom(room, { type:'playerDied', playerId: player.id });
}

function broadcastState(room) {
  const state = {
    type: 'state',
    players: Object.values(room.players).map(p => ({
      id:p.id, x:p.x, y:p.y, hp:p.hp, maxHp:p.maxHp,
      alive:p.alive, facing:p.facing, abilityCooldown:p.abilityCooldown,
      classKey:p.classKey, color:p.color, weapon:p.weapon,
      invincible: p.invincible > 0, level:p.level, xp:p.xp,
      poisoned: p.poisoned > 0, slowed: p.slowed > 0,
    })),
    mobs: room.mobs.filter(m=>m.alive).map(m => ({
      id:m.id, x:m.x, y:m.y, hp:m.hp, maxHp:m.maxHp,
      color:m.color, size:m.size, type:m.type, name:m.name,
      stunned: m.stunned > 0,
    })),
    score: room.score,
    wave: room.wave,
    drops: room.drops,
    waveCountdown: room.waveTimer > 0 && room.waveTimer < 10000 ? Math.ceil(room.waveTimer/1000) : null,
  };
  broadcastToRoom(room, state);
}

function broadcastToRoom(room, msg) {
  const data = JSON.stringify(msg);
  for (const pid in room.players) {
    const p = room.players[pid];
    if (p.ws && p.ws.readyState === WebSocket.OPEN) {
      p.ws.send(data);
    }
  }
}

setInterval(gameLoop, TICK);

// Prevent server crash on unhandled errors
process.on('uncaughtException', (e) => console.error('Uncaught:', e.message));
process.on('unhandledRejection', (e) => console.error('Rejection:', e));

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log(`Soul Knight Clone running on http://localhost:${PORT}`));
