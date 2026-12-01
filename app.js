const SUPABASE_URL = 'https://ykkupfmvyvpofjlfbayq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_72Kf3Dmwt_3Ccjb0JK2UBg_GvgzRUSZ';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// Конфиг стилей карты и маршрута
const STYLE_CONFIG = {
  default:   { name: 'Базовый Изумруд', color: '#10b981', rarity: 'Базовый' },
  common:    { name: 'Небесный Скаут',  color: '#38bdf8', rarity: 'Обычный' },
  rare:      { name: 'Кобальт Радар',   color: '#3b82f6', rarity: 'Редкий' },
  epic:      { name: 'Кибер-Неон',      color: '#a855f7', rarity: 'Эпический' },
  legendary: { name: 'Золотой Азимут',  color: '#f59e0b', rarity: 'Легендарный' },
  mythic:    { name: 'Алый Горизонт',   color: '#f43f5e', rarity: 'Мифический' }
};

// Конфиг сундуков (шансы и время жизни в мс)
const CHEST_TYPES = {
  common:    { name: 'Обычный сундук',     icon: '📦', ttl: 6 * 3600 * 1000, css: 'chest-common' },
  rare:      { name: 'Редкий сундук',      icon: '🧰', ttl: 2 * 3600 * 1000, css: 'chest-rare' },
  epic:      { name: 'Эпический сундук',   icon: '🔮', ttl: 1 * 3600 * 1000, css: 'chest-epic' },
  legendary: { name: 'Легендарный сундук', icon: '👑', ttl: 30 * 60 * 1000,  css: 'chest-legendary' },
  mythic:    { name: 'Мифический сундук',  icon: '💎', ttl: 15 * 60 * 1000,  css: 'chest-mythic' }
};

let currentPos = [55.8985, 37.5750];
let map, playerMarker, routeLine;
let isWalking = false;
let walkPoints = [];
let walkDistance = 0;
let walkStartTime = 0;

// Состояние игрока и инвентарь
let state = {
  revealedCells: new Set(JSON.parse(localStorage.getItem('sm_cells') || '[]')),
  capturedBuildings: JSON.parse(localStorage.getItem('sm_buildings') || '[]'), // [{id, coords}]
  capturedLoops: JSON.parse(localStorage.getItem('sm_loops') || '[]'),         // [[[lat,lng],...]]
  osmCache: [], // Загруженные здания вокруг из OpenStreetMap Overpass API
  totalDist: Number(localStorage.getItem('sm_dist') || 0),
  xp: Number(localStorage.getItem('sm_xp') || 0),
  streakDays: Number(localStorage.getItem('sm_streak') || 1),
  streakFreezes: Number(localStorage.getItem('sm_freezes') || 0),
  mythicRadarShards: Number(localStorage.getItem('sm_mythic_shards') || 0),
  styleShards: JSON.parse(localStorage.getItem('sm_style_shards') || '{"common":0,"rare":0,"epic":0}'),
  unlockedStyles: JSON.parse(localStorage.getItem('sm_unlocked_styles') || '["default"]'),
  activeStyle: localStorage.getItem('sm_active_style') || 'default',
  chests: JSON.parse(localStorage.getItem('sm_chests') || '[]'), // {id, rarity, lat, lng, expiresAt, sectorKey}
  buffs: JSON.parse(localStorage.getItem('sm_buffs') || '{"radarUntil":0,"xpMult":1,"xpUntil":0}')
};

let chestMarkers = {};
let buildingLayers = [];
let loopLayers = [];
let userProfile = null;
let lastOsmScanPos = null;

// Админ-симулятор
let simMode = false;
let simStepMeters = 25;
let autoWalkInterval = null;

function saveLocalState() {
  localStorage.setItem('sm_cells', JSON.stringify(Array.from(state.revealedCells)));
  localStorage.setItem('sm_buildings', JSON.stringify(state.capturedBuildings));
  localStorage.setItem('sm_loops', JSON.stringify(state.capturedLoops));
  localStorage.setItem('sm_dist', state.totalDist);
  localStorage.setItem('sm_xp', state.xp);
  localStorage.setItem('sm_streak', state.streakDays);
  localStorage.setItem('sm_freezes', state.streakFreezes);
  localStorage.setItem('sm_mythic_shards', state.mythicRadarShards);
  localStorage.setItem('sm_style_shards', JSON.stringify(state.styleShards));
  localStorage.setItem('sm_unlocked_styles', JSON.stringify(state.unlockedStyles));
  localStorage.setItem('sm_active_style', state.activeStyle);
  localStorage.setItem('sm_chests', JSON.stringify(state.chests));
  localStorage.setItem('sm_buffs', JSON.stringify(state.buffs));
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.style.display = 'none'; }, 3000);
}

function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

function getActiveColor() {
  return (STYLE_CONFIG[state.activeStyle] || STYLE_CONFIG.default).color;
}

function applyThemeStyle(styleKey) {
  if (!STYLE_CONFIG[styleKey]) styleKey = 'default';
  state.activeStyle = styleKey;
  document.body.className = `theme-${styleKey}`;
  const col = getActiveColor();
  if (routeLine) routeLine.setStyle({ color: col });
  buildingLayers.forEach(l => l.setStyle({ color: col, fillColor: col }));
  loopLayers.forEach(l => l.setStyle({ color: col, fillColor: col }));
  saveLocalState();
}

// ==========================================
// 1. КАРТА, ТУМАН И OPENSTREETMAP ЗДАНИЯ
// ==========================================
function initMap() {
  map = L.map('map', { zoomControl: false, attributionControl: false }).setView(currentPos, 16);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);

  const icon = L.divIcon({ className: 'player-beacon', iconSize: [18, 18], iconAnchor: [9, 9] });
  playerMarker = L.marker(currentPos, { icon }).addTo(map);
  routeLine = L.polyline([], { color: getActiveColor(), weight: 4, opacity: 0.95 }).addTo(map);

  // Восстановление захваченных зданий (яркие) и обычных обходов (еле заметные)
  state.capturedLoops.forEach(coords => drawCapturedLoop(coords));
  state.capturedBuildings.forEach(b => drawCapturedBuilding(b.coords));

  map.on('click', (e) => {
    if (simMode && document.getElementById('tapTeleportCheck')?.checked) {
      updatePosition(e.latlng.lat, e.latlng.lng, true);
      showToast('Телепорт в выбранную точку');
    }
  });

  map.on('move zoom resize', drawFogOfWar);
  window.addEventListener('resize', resizeFogCanvas);
  resizeFogCanvas();
  applyThemeStyle(state.activeStyle);

  revealAround(currentPos[0], currentPos[1]);
  manageSectorChests(currentPos[0], currentPos[1]);
  scanOsmBuildings(false);
  updateStatsUI();
}

function drawCapturedLoop(coords) {
  const col = getActiveColor();
  const poly = L.polygon(coords, {
    color: col,
    weight: 1,
    opacity: 0.35,
    dashArray: '4, 6',
    fillColor: col,
    fillOpacity: 0.08 // Еле заметная закраска обычного контура
  }).addTo(map);
  loopLayers.push(poly);
}

function drawCapturedBuilding(coords) {
  const col = getActiveColor();
  const poly = L.polygon(coords, {
    color: col,
    weight: 2,
    opacity: 0.95,
    fillColor: col,
    fillOpacity: 0.45 // Сочная яркая закраска реального здания OSM
  }).addTo(map);
  buildingLayers.push(poly);
}

// Загрузка реальных контуров зданий в радиусе 500 м через Overpass API
async function scanOsmBuildings(manual = false) {
  if (lastOsmScanPos && !manual) {
    const moved = haversineMeters(lastOsmScanPos[0], lastOsmScanPos[1], currentPos[0], currentPos[1]);
    if (moved < 350) return;
  }
  lastOsmScanPos = [...currentPos];
  if (manual) showToast('Сканирование зданий OpenStreetMap...');

  const query = `[out:json][timeout:12];way["building"](around:500,${currentPos[0]},${currentPos[1]});out geom;`;
  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      body: 'data=' + encodeURIComponent(query)
    });
    const data = await res.json();
    if (data && Array.isArray(data.elements)) {
      state.osmCache = data.elements
        .filter(el => el.geometry && el.geometry.length >= 3)
        .map(el => ({
          id: String(el.id),
          coords: el.geometry.map(pt => [pt.lat, pt.lon])
        }));
      if (manual) showToast(`Найдено зданий в секторе: ${state.osmCache.length}`);
    }
  } catch (e) {
    if (manual) showToast('OSM временно занят, попробуй позже');
  }
}

function resizeFogCanvas() {
  const c = document.getElementById('fogCanvas');
  c.width = window.innerWidth;
  c.height = window.innerHeight;
  drawFogOfWar();
}

function cellCenter(key) {
  const [latIdx, lngIdx] = key.split('_').map(Number);
  return [(latIdx + 0.5) * 0.00032, (lngIdx + 0.5) * 0.00055];
}

// Итоговый множитель радиуса радара (баффы + постоянный мифик-радар)
function getRadarMultiplier() {
  let mult = 1;
  if (state.mythicRadarShards >= 3) mult *= 1.5;
  if (Date.now() < state.buffs.radarUntil) mult *= 2.0;
  return mult;
}

function revealAround(lat, lng) {
  const baseLat = Math.floor(lat / 0.00032);
  const baseLng = Math.floor(lng / 0.00055);
  const radCells = Math.round(1 * getRadarMultiplier()); // 1 ячейка базово, 2-3 с радаром
  let added = false;

  for (let dLat = -radCells; dLat <= radCells; dLat++) {
    for (let dLng = -radCells; dLng <= radCells; dLng++) {
      if (Math.hypot(dLat, dLng) > radCells + 0.4) continue;
      const k = `${baseLat + dLat}_${baseLng + dLng}`;
      if (!state.revealedCells.has(k)) {
        state.revealedCells.add(k);
        added = true;
      }
    }
  }
  if (added) saveLocalState();
  drawFogOfWar();
}

function isPointInPolygon(lat, lng, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = ((yi > lng) !== (yj > lng)) && (lat < (xj - xi) * (lng - yi) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function polygonCenter(coords) {
  let lat = 0, lng = 0;
  coords.forEach(c => { lat += c[0]; lng += c[1]; });
  return [lat / coords.length, lng / coords.length];
}

// Замыкание петли: ищем здания OSM внутри или закрашиваем территорию еле заметным цветом
function checkLoopCapture() {
  if (walkPoints.length < 6) return;
  const last = walkPoints[walkPoints.length - 1];

  for (let i = 0; i < walkPoints.length - 5; i++) {
    const distToStart = haversineMeters(last[0], last[1], walkPoints[i][0], walkPoints[i][1]);
    if (distToStart <= 28) {
      const loopCoords = walkPoints.slice(i);
      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      loopCoords.forEach(([la, ln]) => {
        if (la < minLat) minLat = la;
        if (la > maxLat) maxLat = la;
        if (ln < minLng) minLng = ln;
        if (ln > maxLng) maxLng = ln;
      });
      if ((maxLat - minLat) < 0.00022 && (maxLng - minLng) < 0.00035) return;

      // 1. Открываем ячейки тумана внутри контура
      const startLatIdx = Math.floor(minLat / 0.00032);
      const endLatIdx = Math.floor(maxLat / 0.00032);
      const startLngIdx = Math.floor(minLng / 0.00055);
      const endLngIdx = Math.floor(maxLng / 0.00055);
      for (let laI = startLatIdx; laI <= endLatIdx; laI++) {
        for (let lnI = startLngIdx; lnI <= endLngIdx; lnI++) {
          const k = `${laI}_${lnI}`;
          const [cLat, cLng] = cellCenter(k);
          if (isPointInPolygon(cLat, cLng, loopCoords)) state.revealedCells.add(k);
        }
      }

      // 2. Ищем реальные здания OpenStreetMap, попавшие внутрь петли
      const capturedIds = new Set(state.capturedBuildings.map(b => b.id));
      let newlyCapturedBuildings = 0;

      state.osmCache.forEach(b => {
        if (capturedIds.has(b.id)) return;
        const [cLat, cLng] = polygonCenter(b.coords);
        if (isPointInPolygon(cLat, cLng, loopCoords)) {
          state.capturedBuildings.push(b);
          capturedIds.add(b.id);
          drawCapturedBuilding(b.coords);
          newlyCapturedBuildings++;
        }
      });

      if (newlyCapturedBuildings > 0) {
        const xpGain = newlyCapturedBuildings * 120 * getActiveXpMultiplier();
        state.xp += xpGain;
        showToast(`🏢 Захвачено зданий: ${newlyCapturedBuildings} (+${xpGain} XP)`);
      } else {
        // Если зданий нет — закрашиваем обойдённый участок еле заметным цветом
        state.capturedLoops.push(loopCoords);
        drawCapturedLoop(loopCoords);
        const xpGain = 35 * getActiveXpMultiplier();
        state.xp += xpGain;
        showToast(`Территория разведана (+${xpGain} XP)`);
      }

      walkPoints = [last];
      routeLine.setLatLngs(walkPoints);
      saveLocalState();
      drawFogOfWar();
      updateStatsUI();
      break;
    }
  }
}

function drawFogOfWar() {
  if (!map) return;
  const canvas = document.getElementById('fogCanvas');
  const ctx = canvas.getContext('2d');

  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(6, 9, 15, 0.84)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.globalCompositeOperation = 'destination-out';
  const zoom = map.getZoom();
  const radiusPx = Math.max(14, Math.pow(2, zoom - 15) * 44 * getRadarMultiplier());

  state.revealedCells.forEach(key => {
    const [lat, lng] = cellCenter(key);
    const pt = map.latLngToContainerPoint([lat, lng]);
    if (pt.x < -radiusPx || pt.y < -radiusPx || pt.x > canvas.width + radiusPx || pt.y > canvas.height + radiusPx) return;

    const grad = ctx.createRadialGradient(pt.x, pt.y, radiusPx * 0.35, pt.x, pt.y, radiusPx);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radiusPx, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ==========================================
// 2. СИСТЕМА СУНДУКОВ (2 НА СЕКТОР 1x1 КМ)
// ==========================================
function rollChestRarity() {
  const r = Math.random() * 100;
  if (r < 75.0) return 'common';      // 75%
  if (r < 90.0) return 'rare';        // 15%
  if (r < 99.0) return 'epic';        // 9%
  if (r < 99.9) return 'legendary';   // 0.9%
  return 'mythic';                    // 0.1%
}

function getSectorKey(lat, lng) {
  // Сектор примерно 1 км × 1 км
  const sLat = Math.floor(lat / 0.009);
  const sLng = Math.floor(lng / 0.0155);
  return `${sLat}_${sLng}`;
}

function spawnChestInSector(sectorKey, forcedRarity = null, nearPlayer = false) {
  const [sLat, sLng] = sectorKey.split('_').map(Number);
  const rarity = forcedRarity || rollChestRarity();
  const cfg = CHEST_TYPES[rarity];

  let lat, lng;
  if (nearPlayer) {
    lat = currentPos[0] + (Math.random() - 0.5) * 0.00035;
    lng = currentPos[1] + (Math.random() - 0.5) * 0.00055;
  } else {
    lat = (sLat + Math.random()) * 0.009;
    lng = (sLng + Math.random()) * 0.0155;
  }

  return {
    id: 'ch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    rarity,
    lat,
    lng,
    sectorKey,
    expiresAt: Date.now() + cfg.ttl
  };
}

function manageSectorChests(lat, lng) {
  const now = Date.now();
  // Удаляем просроченные сундуки (при удалении в секторе автоматически заспавнится новый в другом месте)
  state.chests = state.chests.filter(c => c.expiresAt > now);

  const sectorKey = getSectorKey(lat, lng);
  const inSector = state.chests.filter(c => c.sectorKey === sectorKey);

  // Ровно 2 сундука на сектор 1x1 км
  while (inSector.length < 2) {
    const ch = spawnChestInSector(sectorKey);
    state.chests.push(ch);
    inSector.push(ch);
  }
  saveLocalState();
  renderChestsOnMap();
}

function adminSpawnChestNear() {
  const rarity = document.getElementById('adminChestRarity').value;
  const ch = spawnChestInSector(getSectorKey(currentPos[0], currentPos[1]), rarity, true);
  state.chests.push(ch);
  saveLocalState();
  renderChestsOnMap();
  showToast(`Заспавнен ${CHEST_TYPES[rarity].name}`);
}

function renderChestsOnMap() {
  if (!map) return;
  const activeIds = new Set(state.chests.map(c => c.id));
  Object.keys(chestMarkers).forEach(id => {
    if (!activeIds.has(id)) {
      map.removeLayer(chestMarkers[id]);
      delete chestMarkers[id];
    }
  });

  state.chests.forEach(c => {
    if (chestMarkers[c.id]) return;
    const cfg = CHEST_TYPES[c.rarity];
    const minsLeft = Math.max(1, Math.round((c.expiresAt - Date.now()) / 60000));
    const icon = L.divIcon({
      className: '',
      html: `<div class="chest-pin ${cfg.css}">${cfg.icon}</div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15]
    });
    const m = L.marker([c.lat, c.lng], { icon })
      .bindPopup(`<b>${cfg.name}</b><br>Исчезнет через ~${minsLeft} мин<br><small>Подойди на 25 м чтобы открыть</small>`)
      .addTo(map);
    chestMarkers[c.id] = m;
  });
}

function checkChestPickup(lat, lng) {
  let opened = null;
  state.chests = state.chests.filter(c => {
    if (opened) return true;
    const dist = haversineMeters(lat, lng, c.lat, c.lng);
    if (dist <= 28) {
      opened = c;
      return false;
    }
    return true;
  });

  if (opened) {
    openChestReward(opened);
    manageSectorChests(lat, lng);
  }
}

function addStyleShard(tier) {
  state.styleShards[tier] = (state.styleShards[tier] || 0) + 1;
  if (state.styleShards[tier] >= 3 && !state.unlockedStyles.includes(tier)) {
    state.unlockedStyles.push(tier);
    return `🎨 Собрано 3/3 осколков — открыт стиль «${STYLE_CONFIG[tier].name}»!`;
  }
  return `🧩 Осколок стиля «${STYLE_CONFIG[tier].name}» (${state.styleShards[tier]}/3)`;
}

function activateRadarBuff(minutes) {
  const addMs = minutes * 60 * 1000;
  state.buffs.radarUntil = Math.max(Date.now(), state.buffs.radarUntil) + addMs;
  drawFogOfWar();
  return `📡 Радар (радиус ×2) на ${minutes} мин`;
}

function activateXpBuff(mult, minutes) {
  const addMs = minutes * 60 * 1000;
  state.buffs.xpMult = Math.max(state.buffs.xpMult, mult);
  state.buffs.xpUntil = Math.max(Date.now(), state.buffs.xpUntil) + addMs;
  return `⚡ Буст опыта x${mult} XP на ${minutes} мин`;
}

function openChestReward(chest) {
  const rewards = [];
  const roll = Math.random() * 100;

  if (chest.rarity === 'common') {
    // 75% осколок обычного стиля, 15% заморозка стрика, 10% x2 XP на 10 мин
    if (roll < 75) rewards.push(addStyleShard('common'));
    else if (roll < 90) {
      state.streakFreezes += 1;
      rewards.push('🧊 Заморозка стрика (+1 шт.)');
    } else {
      rewards.push(activateXpBuff(2, 10));
    }
  } else if (chest.rarity === 'rare') {
    // 50% редкий стиль, 10% эпик стиль, 25% радар 10м, 15% x2 XP 10м
    if (roll < 50) rewards.push(addStyleShard('rare'));
    else if (roll < 60) rewards.push(addStyleShard('epic'));
    else if (roll < 85) rewards.push(activateRadarBuff(10));
    else rewards.push(activateXpBuff(2, 10));
  } else if (chest.rarity === 'epic') {
    // 40% эпик стиль, 40% радар 10м, 20% радар 15м
    if (roll < 40) rewards.push(addStyleShard('epic'));
    else if (roll < 80) rewards.push(activateRadarBuff(10));
    else rewards.push(activateRadarBuff(15));
  } else if (chest.rarity === 'legendary') {
    // 100% легендарный стиль + радар 10м + x3 XP 5м + заморозка
    if (!state.unlockedStyles.includes('legendary')) state.unlockedStyles.push('legendary');
    rewards.push(`👑 Стиль «${STYLE_CONFIG.legendary.name}» разблокирован!`);
    rewards.push(activateRadarBuff(10));
    rewards.push(activateXpBuff(3, 5));
    state.streakFreezes += 1;
    rewards.push('🧊 Заморозка стрика (+1 шт.)');
  } else if (chest.rarity === 'mythic') {
    // Мифик осколок радара (3 = ×1.5 навсегда) + мифик стиль + радар 20м + x2 XP 30м + заморозка
    state.mythicRadarShards += 1;
    rewards.push(`💎 Мифический осколок радара (${state.mythicRadarShards}/3)${state.mythicRadarShards >= 3 ? ' — РАДИУС ×1.5 НАВСЕГДА!' : ''}`);
    if (!state.unlockedStyles.includes('mythic')) state.unlockedStyles.push('mythic');
    rewards.push(`🔥 Стиль «${STYLE_CONFIG.mythic.name}» разблокирован!`);
    rewards.push(activateRadarBuff(20));
    rewards.push(activateXpBuff(2, 30));
    state.streakFreezes += 1;
    rewards.push('🧊 Заморозка стрика (+1 шт.)');
  }

  saveLocalState();
  updateStatsUI();
  updateBuffsUI();
  syncCloudProfileOnly();

  const cfg = CHEST_TYPES[chest.rarity];
  document.getElementById('lootRarityBadge').textContent = cfg.name.toUpperCase();
  document.getElementById('lootTitle').textContent = `${cfg.icon} Добыча получена!`;
  document.getElementById('lootItemsList').innerHTML = rewards.map(r => `<div class="loot-row">${r}</div>`).join('');
  openModal('lootModal');
}

// ==========================================
// 3. GPS, ТАЙМЕРЫ БАФФОВ И UI
// ==========================================
function getActiveXpMultiplier() {
  if (Date.now() < state.buffs.xpUntil) return state.buffs.xpMult;
  state.buffs.xpMult = 1;
  return 1;
}

function updateBuffsUI() {
  const bar = document.getElementById('buffsBar');
  const now = Date.now();
  const chips = [];

  if (state.mythicRadarShards >= 3) {
    chips.push(`<div class="buff-chip">💎 Мифик-Радар ×1.5 (Навсегда)</div>`);
  }
  if (now < state.buffs.radarUntil) {
    const sec = Math.ceil((state.buffs.radarUntil - now) / 1000);
    chips.push(`<div class="buff-chip">📡 Радар ×2 (${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')})</div>`);
  }
  if (now < state.buffs.xpUntil) {
    const sec = Math.ceil((state.buffs.xpUntil - now) / 1000);
    chips.push(`<div class="buff-chip">⚡ x${state.buffs.xpMult} XP (${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')})</div>`);
  }
  bar.innerHTML = chips.join('');
}

setInterval(() => {
  updateBuffsUI();
  manageSectorChests(currentPos[0], currentPos[1]);
}, 5000);

function startRealGPS() {
  if (!('geolocation' in navigator)) {
    document.getElementById('gpsStatus').textContent = 'GPS недоступен';
    return;
  }
  navigator.geolocation.watchPosition(
    (pos) => {
      if (simMode) return;
      document.getElementById('gpsStatus').textContent = `GPS ±${Math.round(pos.coords.accuracy)}м`;
      updatePosition(pos.coords.latitude, pos.coords.longitude, false);
    },
    () => {
      if (!simMode) document.getElementById('gpsStatus').textContent = 'Ожидание GPS';
    },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
  );
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function updatePosition(lat, lng, isTeleport = false) {
  const prev = currentPos;
  currentPos = [lat, lng];
  playerMarker.setLatLng(currentPos);
  revealAround(lat, lng);
  manageSectorChests(lat, lng);
  checkChestPickup(lat, lng);
  scanOsmBuildings(false);

  if (isWalking) {
    const dist = haversineMeters(prev[0], prev[1], lat, lng);
    if (!isTeleport && dist > 1 && dist < 500) {
      walkDistance += dist;
      state.totalDist += dist;
      state.xp += Math.round(dist * getActiveXpMultiplier());
      saveLocalState();
    }
    walkPoints.push(currentPos);
    routeLine.setLatLngs(walkPoints);
    if (!isTeleport) checkLoopCapture();
  }
  updateStatsUI();
}

function centerOnPlayer() { map.setView(currentPos, 17, { animate: true }); }

function updateStatsUI() {
  const shownMeters = isWalking ? walkDistance : state.totalDist;
  document.getElementById('statDist').textContent = `${(shownMeters / 1000).toFixed(2)} км`;
  document.getElementById('statObjects').textContent = `${state.capturedBuildings.length} / ${state.revealedCells.size}`;
  const lvl = Math.max(1, Math.floor(state.xp / 500) + 1);
  document.getElementById('statLevel').textContent = `${lvl} LVL`;
  document.getElementById('streakCount').textContent = state.streakDays;
  document.getElementById('freezeCount').textContent = state.streakFreezes;
}

// ==========================================
// 4. ИНВЕНТАРЬ И ВЫБОР СТИЛЯ
// ==========================================
function openInventory() {
  document.getElementById('invMythicShards').textContent = state.mythicRadarShards;
  document.getElementById('invFreezes').textContent = state.streakFreezes;
  if (state.mythicRadarShards >= 3) {
    document.getElementById('invRadarBonus').textContent = 'АКТИВЕН: радиус ×1.5 навсегда!';
  }

  document.getElementById('shardsRow').innerHTML = ['common', 'rare', 'epic'].map(t => `
    <div class="shard-pill">
      <div style="color:${STYLE_CONFIG[t].color};font-weight:800;">${STYLE_CONFIG[t].rarity}</div>
      <div class="mono">${state.styleShards[t] || 0} / 3</div>
    </div>
  `).join('');

  document.getElementById('stylesList').innerHTML = Object.entries(STYLE_CONFIG).map(([key, cfg]) => {
    const unlocked = state.unlockedStyles.includes(key);
    const isActive = state.activeStyle === key;
    return `
      <div class="style-item ${isActive ? 'active' : ''}">
        <div><span class="style-dot" style="background:${cfg.color}"></span><b>${cfg.name}</b></div>
        ${unlocked
          ? `<button class="btn-sec" style="padding:5px 10px;font-size:11px;" onclick="selectStyle('${key}')">${isActive ? 'Выбран' : 'Надеть'}</button>`
          : `<span style="font-size:11px;color:var(--dim);">🔒 В сундуках</span>`
        }
      </div>
    `;
  }).join('');

  openModal('invModal');
}

function selectStyle(key) {
  applyThemeStyle(key);
  openInventory();
  syncCloudProfileOnly();
  showToast(`Стиль «${STYLE_CONFIG[key].name}» применён`);
}

// ==========================================
// 5. СТАРТ / ФИНИШ ПРОГУЛКИ И SUPABASE
// ==========================================
async function toggleWalk() {
  const btn = document.getElementById('walkToggleBtn');
  if (!isWalking) {
    isWalking = true;
    walkPoints = [currentPos];
    walkDistance = 0;
    walkStartTime = Date.now();
    routeLine.setLatLngs(walkPoints);
    btn.classList.add('recording');
    btn.textContent = '■ Завершить и сохранить';
    scanOsmBuildings(false);
    showToast('Вылазка началась! Обходи здания по контуру');
  } else {
    isWalking = false;
    btn.classList.remove('recording');
    btn.textContent = '▶ Начать прогулку';
    const durSec = Math.round((Date.now() - walkStartTime) / 1000);
    await syncCloudProgress(walkDistance, durSec, walkPoints);
    updateStatsUI();
  }
}

async function syncCloudProfileOnly() {
  if (!userProfile) return;
  await sb.from('fw_profiles').update({
    total_distance_m: state.totalDist,
    total_steps: Math.round(state.totalDist / 0.75),
    xp: state.xp,
    streak_days: state.streakDays,
    streak_freezes: state.streakFreezes,
    mythic_radar_shards: state.mythicRadarShards,
    style_shards: state.styleShards,
    unlocked_styles: state.unlockedStyles,
    active_style: state.activeStyle,
    revealed_cells: Array.from(state.revealedCells),
    captured_buildings: state.capturedBuildings,
    captured_loops: state.capturedLoops
  }).eq('id', userProfile.id);
}

async function syncCloudProgress(distM, durSec, points) {
  if (!userProfile) return showToast('Сохранено локально (войди для облака)');
  await syncCloudProfileOnly();
  if (distM >= 10) {
    await sb.from('fw_walks').insert({
      user_id: userProfile.id,
      title: `Вылазка ${(distM / 1000).toFixed(2)} км`,
      distance_m: Math.round(distM),
      duration_sec: durSec,
      points
    });
  }
  showToast('Прогресс и захваченные здания в облаке!');
}

// ==========================================
// 6. АДМИН-СИМУЛЯТОР @DEBOKIY
// ==========================================
function toggleAdminPanel() { document.getElementById('adminDrawer').classList.toggle('open'); }

function toggleSimMode(enabled) {
  simMode = enabled;
  if (enabled) {
    document.getElementById('gpsStatus').textContent = 'SIMULATION MODE (ADMIN)';
    showToast('Симулятор GPS включён');
  } else {
    clearInterval(autoWalkInterval);
    autoWalkInterval = null;
    document.getElementById('gpsStatus').textContent = 'Реальный GPS';
  }
}

function moveSimulated(dLatDir, dLngDir) {
  if (!simMode) {
    document.getElementById('simModeCheck').checked = true;
    toggleSimMode(true);
  }
  const stepDeg = simStepMeters * 0.000009;
  updatePosition(currentPos[0] + dLatDir * stepDeg, currentPos[1] + dLngDir * (stepDeg * 1.7), false);
  map.panTo(currentPos);
}

function autoWalkStep() {
  if (autoWalkInterval) {
    clearInterval(autoWalkInterval);
    autoWalkInterval = null;
    return showToast('Авто-ходьба остановлена');
  }
  showToast('Авто-ходьба запущена');
  autoWalkInterval = setInterval(() => {
    const dirs = [[1,0],[0,1],[1,1],[-1,1],[0,-1]];
    const [a, b] = dirs[Math.floor(Math.random() * dirs.length)];
    moveSimulated(a, b);
  }, 900);
}

// ==========================================
// 7. АВТОРИЗАЦИЯ И ПРОВЕРКА СТРИКА
// ==========================================
async function initAuth() {
  const savedId = localStorage.getItem('sm_uid');
  if (savedId) {
    const { data } = await sb.from('fw_profiles').select('*').eq('id', savedId).maybeSingle();
    if (data) applyProfile(data);
  }
}

function applyProfile(p) {
  userProfile = p;
  localStorage.setItem('sm_uid', p.id);
  document.getElementById('authBtn').textContent = p.username;

  if (Array.isArray(p.revealed_cells)) p.revealed_cells.forEach(c => state.revealedCells.add(c));
  if (Array.isArray(p.captured_buildings) && p.captured_buildings.length > state.capturedBuildings.length) {
    state.capturedBuildings = p.captured_buildings;
    state.capturedBuildings.forEach(b => drawCapturedBuilding(b.coords));
  }
  if (Array.isArray(p.captured_loops) && p.captured_loops.length > state.capturedLoops.length) {
    state.capturedLoops = p.captured_loops;
    state.capturedLoops.forEach(c => drawCapturedLoop(c));
  }

  state.totalDist = Math.max(state.totalDist, Number(p.total_distance_m || 0));
  state.xp = Math.max(state.xp, Number(p.xp || 0));
  state.streakDays = Math.max(state.streakDays, Number(p.streak_days || 1));
  state.streakFreezes = Math.max(state.streakFreezes, Number(p.streak_freezes || 0));
  state.mythicRadarShards = Math.max(state.mythicRadarShards, Number(p.mythic_radar_shards || 0));
  if (p.style_shards) state.styleShards = p.style_shards;
  if (Array.isArray(p.unlocked_styles)) state.unlockedStyles = Array.from(new Set([...state.unlockedStyles, ...p.unlocked_styles]));
  if (p.active_style) applyThemeStyle(p.active_style);

  saveLocalState();
  drawFogOfWar();
  updateStatsUI();
  updateBuffsUI();

  if (p.role === 'admin' || p.username.toLowerCase().includes('debokiy')) {
    document.getElementById('adminBadge').style.display = 'inline-block';
    document.getElementById('adminToggleBtn').style.display = 'inline-block';
  }
}

async function handleAuth(e) {
  e.preventDefault();
  const username = document.getElementById('inpUser').value.trim();
  const password = document.getElementById('inpPass').value.trim();
  const hash = btoa(unescape(encodeURIComponent(password)));

  const { data: existing } = await sb.from('fw_profiles').select('*').ilike('username', username).maybeSingle();
  if (existing) {
    if (existing.password_hash !== hash) return showToast('Неверный пароль');
    applyProfile(existing);
    closeModal('authModal');
    return showToast(`С возвращением, ${existing.username}!`);
  }

  const isAdmin = username.toLowerCase().replace('@', '') === 'debokiy';
  const { data: created, error } = await sb.from('fw_profiles').insert({
    username,
    password_hash: hash,
    role: isAdmin ? 'admin' : 'user',
    total_distance_m: state.totalDist,
    xp: state.xp,
    revealed_cells: Array.from(state.revealedCells),
    captured_buildings: state.capturedBuildings
  }).select().single();

  if (error) return showToast('Ошибка: ' + error.message);
  applyProfile(created);
  closeModal('authModal');
  showToast(isAdmin ? 'Админ-профиль @debokiy активирован!' : 'Профиль создан!');
}

async function openHistory() {
  const list = document.getElementById('historyList');
  if (!userProfile) {
    list.innerHTML = '<p style="font-size:12px;color:var(--dim);">Войди в аккаунт, чтобы видеть историю прогулок.</p>';
    return openModal('historyModal');
  }
  const { data } = await sb.from('fw_walks').select('*').eq('user_id', userProfile.id).order('created_at', { ascending: false }).limit(20);
  list.innerHTML = (data && data.length)
    ? data.map(w => `<div class="hist-item"><b>${w.title}</b><span class="mono">${Math.round(w.duration_sec / 60)} мин</span></div>`).join('')
    : '<p style="font-size:12px;color:var(--dim);">Пока нет сохранённых прогулок.</p>';
  openModal('historyModal');
}

window.addEventListener('DOMContentLoaded', () => {
  initMap();
  startRealGPS();
  initAuth();
});
