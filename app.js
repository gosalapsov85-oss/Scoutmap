const SUPABASE_URL = 'https://ykkupfmvyvpofjlfbayq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_72Kf3Dmwt_3Ccjb0JK2UBg_GvgzRUSZ';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const STYLE_CONFIG = {
  default:   { name: 'Базовый Изумруд', color: '#10b981', rarity: 'Базовый' },
  common:    { name: 'Небесный Скаут',  color: '#38bdf8', rarity: 'Обычный' },
  rare:      { name: 'Кобальт Радар',   color: '#3b82f6', rarity: 'Редкий' },
  epic:      { name: 'Кибер-Неон',      color: '#a855f7', rarity: 'Эпический' },
  legendary: { name: 'Золотой Азимут',  color: '#f59e0b', rarity: 'Легендарный' },
  mythic:    { name: 'Алый Горизонт',   color: '#f43f5e', rarity: 'Мифический' }
};

const CHEST_TYPES = {
  common:    { name: 'Обычный сундук',     icon: '📦', ttl: 6 * 3600 * 1000, css: 'chest-common' },
  rare:      { name: 'Редкий сундук',      icon: '🧰', ttl: 2 * 3600 * 1000, css: 'chest-rare' },
  epic:      { name: 'Эпический сундук',   icon: '🔮', ttl: 1 * 3600 * 1000, css: 'chest-epic' },
  legendary: { name: 'Легендарный сундук', icon: '👑', ttl: 30 * 60 * 1000,  css: 'chest-legendary' },
  mythic:    { name: 'Мифический сундук',  icon: '💎', ttl: 15 * 60 * 1000,  css: 'chest-mythic' }
};

// Несколько зеркал Overpass API, чтобы не ловить ошибку занятости сервера
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];

let currentPos = [55.8985, 37.5750];
let map, playerMarker, routeLine;
let trailPoints = [];

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

let state = {
  revealedCells: new Set(JSON.parse(localStorage.getItem('sm_cells') || '[]')),
  capturedBuildings: JSON.parse(localStorage.getItem('sm_buildings') || '[]'),
  capturedLoops: JSON.parse(localStorage.getItem('sm_loops') || '[]'),
  osmCache: new Map(), // id -> {id, coords}
  totalDist: Number(localStorage.getItem('sm_dist') || 0),
  xp: Number(localStorage.getItem('sm_xp') || 0),
  streakDays: Number(localStorage.getItem('sm_streak') || 1),
  streakFreezes: Number(localStorage.getItem('sm_freezes') || 0),
  mythicRadarShards: Number(localStorage.getItem('sm_mythic_shards') || 0),
  styleShards: JSON.parse(localStorage.getItem('sm_style_shards') || '{"common":0,"rare":0,"epic":0}'),
  unlockedStyles: JSON.parse(localStorage.getItem('sm_unlocked_styles') || '["default"]'),
  activeStyle: localStorage.getItem('sm_active_style') || 'default',
  chests: JSON.parse(localStorage.getItem('sm_chests') || '[]'),
  buffs: JSON.parse(localStorage.getItem('sm_buffs') || '{"radarUntil":0,"xpMult":1,"xpUntil":0}'),
  daily: JSON.parse(localStorage.getItem('sm_daily') || `{"date":"${todayStr()}","distM":0,"newCells":0,"completed":false}`)
};

if (state.daily.date !== todayStr()) {
  state.daily = { date: todayStr(), distM: 0, newCells: 0, completed: false };
}

let chestMarkers = {};
let buildingLayers = [];
let loopLayers = [];
let userProfile = null;
let lastOsmScanPos = null;
let lastCloudSyncAt = 0;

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
  localStorage.setItem('sm_daily', JSON.stringify(state.daily));
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.style.display = 'none'; }, 2800);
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
// 1. КАРТА, ПОЛУПРОЗРАЧНЫЙ ТУМАН И ЗДАНИЯ OSM
// ==========================================
function initMap() {
  map = L.map('map', { zoomControl: false, attributionControl: false }).setView(currentPos, 16);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);

  const icon = L.divIcon({ className: 'player-beacon', iconSize: [18, 18], iconAnchor: [9, 9] });
  playerMarker = L.marker(currentPos, { icon }).addTo(map);
  trailPoints = [currentPos];
  routeLine = L.polyline(trailPoints, { color: getActiveColor(), weight: 4, opacity: 0.95 }).addTo(map);

  state.capturedLoops.forEach(coords => drawCapturedLoop(coords));
  state.capturedBuildings.forEach(b => drawCapturedBuilding(b.coords));

  map.on('click', (e) => {
    if (simMode && document.getElementById('tapTeleportCheck')?.checked) {
      updatePosition(e.latlng.lat, e.latlng.lng, true);
      showToast('Телепорт в выбранную точку');
    }
  });

  map.on('move zoom resize', () => {
    drawFogOfWar();
    renderChestsOnMap(); // Скрываем/показываем сундуки в зависимости от зума
  });

  window.addEventListener('resize', resizeFogCanvas);
  resizeFogCanvas();
  applyThemeStyle(state.activeStyle);

  revealAround(currentPos[0], currentPos[1]);
  manageChestsWithin3Km(currentPos[0], currentPos[1]);
  scanOsmBuildings(false);
  updateStatsUI();
}

function clearCurrentTrail() {
  trailPoints = [currentPos];
  routeLine.setLatLngs(trailPoints);
  showToast('Текущая линия маршрута очищена');
}

function drawCapturedLoop(coords) {
  const col = getActiveColor();
  const poly = L.polygon(coords, {
    color: col,
    weight: 1,
    opacity: 0.35,
    dashArray: '4, 6',
    fillColor: col,
    fillOpacity: 0.08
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
    fillOpacity: 0.45
  }).addTo(map);
  buildingLayers.push(poly);
}

// Загрузка зданий OSM с перебором зеркал при нагрузке
async function scanOsmBuildings(manual = false) {
  if (lastOsmScanPos && !manual) {
    const moved = haversineMeters(lastOsmScanPos[0], lastOsmScanPos[1], currentPos[0], currentPos[1]);
    if (moved < 300) return;
  }
  lastOsmScanPos = [...currentPos];
  if (manual) showToast('Сканирование контуров зданий...');

  const query = `[out:json][timeout:10];way["building"](around:450,${currentPos[0]},${currentPos[1]});out geom;`;

  for (const url of OVERPASS_MIRRORS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) continue;

      const data = await res.json();
      if (data && Array.isArray(data.elements)) {
        data.elements.forEach(el => {
          if (el.geometry && el.geometry.length >= 3) {
            state.osmCache.set(String(el.id), {
              id: String(el.id),
              coords: el.geometry.map(pt => [pt.lat, pt.lon])
            });
          }
        });
        if (manual) showToast(`Зданий в памяти: ${state.osmCache.size}`);
        return;
      }
    } catch (_) {
      // Пробуем следующее зеркало
    }
  }
  if (manual) showToast('Серверы OSM перегружены, попробуй через минуту');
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

function getRadarMultiplier() {
  let mult = 1;
  if (state.mythicRadarShards >= 3) mult *= 1.5;
  if (Date.now() < state.buffs.radarUntil) mult *= 2.0;
  return mult;
}

function revealAround(lat, lng) {
  const baseLat = Math.floor(lat / 0.00032);
  const baseLng = Math.floor(lng / 0.00055);
  const radCells = Math.round(1 * getRadarMultiplier());
  let newlyOpened = 0;

  for (let dLat = -radCells; dLat <= radCells; dLat++) {
    for (let dLng = -radCells; dLng <= radCells; dLng++) {
      if (Math.hypot(dLat, dLng) > radCells + 0.4) continue;
      const k = `${baseLat + dLat}_${baseLng + dLng}`;
      if (!state.revealedCells.has(k)) {
        state.revealedCells.add(k);
        newlyOpened++;
      }
    }
  }
  if (newlyOpened > 0) {
    state.daily.newCells += newlyOpened;
    checkDailyGoalCompletion();
    saveLocalState();
  }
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

// Замыкание петли вокруг дома или территории (работает всегда автоматически)
function checkLoopCapture() {
  if (trailPoints.length < 6) return;
  const last = trailPoints[trailPoints.length - 1];

  for (let i = 0; i < trailPoints.length - 5; i++) {
    const distToStart = haversineMeters(last[0], last[1], trailPoints[i][0], trailPoints[i][1]);
    if (distToStart <= 30) {
      const loopCoords = trailPoints.slice(i);
      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      loopCoords.forEach(([la, ln]) => {
        if (la < minLat) minLat = la;
        if (la > maxLat) maxLat = la;
        if (ln < minLng) minLng = ln;
        if (ln > maxLng) maxLng = ln;
      });
      if ((maxLat - minLat) < 0.0002 && (maxLng - minLng) < 0.00032) return;

      // Открываем ячейки тумана внутри петли
      const startLatIdx = Math.floor(minLat / 0.00032);
      const endLatIdx = Math.floor(maxLat / 0.00032);
      const startLngIdx = Math.floor(minLng / 0.00055);
      const endLngIdx = Math.floor(maxLng / 0.00055);
      let newlyOpened = 0;

      for (let laI = startLatIdx; laI <= endLatIdx; laI++) {
        for (let lnI = startLngIdx; lnI <= endLngIdx; lnI++) {
          const k = `${laI}_${lnI}`;
          const [cLat, cLng] = cellCenter(k);
          if (!state.revealedCells.has(k) && isPointInPolygon(cLat, cLng, loopCoords)) {
            state.revealedCells.add(k);
            newlyOpened++;
          }
        }
      }
      if (newlyOpened > 0) state.daily.newCells += newlyOpened;

      // Ищем реальные здания OSM внутри петли (проверяем центр И вершины здания)
      const capturedIds = new Set(state.capturedBuildings.map(b => b.id));
      let newlyCapturedBuildings = 0;

      state.osmCache.forEach(b => {
        if (capturedIds.has(b.id)) return;
        const [cLat, cLng] = polygonCenter(b.coords);
        const insideByCenter = isPointInPolygon(cLat, cLng, loopCoords);
        const insideByVertex = b.coords.some(([vLat, vLng]) => isPointInPolygon(vLat, vLng, loopCoords));

        if (insideByCenter || insideByVertex) {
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
        state.capturedLoops.push(loopCoords);
        drawCapturedLoop(loopCoords);
        const xpGain = 35 * getActiveXpMultiplier();
        state.xp += xpGain;
        showToast(`Территория разведана (+${xpGain} XP)`);
      }

      trailPoints = [last];
      routeLine.setLatLngs(trailPoints);
      checkDailyGoalCompletion();
      saveLocalState();
      drawFogOfWar();
      updateStatsUI();
      throttledCloudSync();
      break;
    }
  }
}

function drawFogOfWar() {
  if (!map) return;
  const canvas = document.getElementById('fogCanvas');
  const ctx = canvas.getContext('2d');

  // Полупрозрачная лёгкая дымка вместо глухой черноты — улицы и дома читаются заранее
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(6, 9, 15, 0.56)';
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
// 2. СУНДУКИ В РАДИУСЕ 3 КМ (СКРЫТИЕ ПРИ ОТДАЛЕНИИ)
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

// Спавним сундуки во всех секторах в радиусе 3 км во все стороны от игрока
function manageChestsWithin3Km(lat, lng) {
  const now = Date.now();
  state.chests = state.chests.filter(c => c.expiresAt > now);

  const baseSLat = Math.floor(lat / 0.009);
  const baseSLng = Math.floor(lng / 0.0155);

  for (let dLat = -3; dLat <= 3; dLat++) {
    for (let dLng = -3; dLng <= 3; dLng++) {
      const sKey = `${baseSLat + dLat}_${baseSLng + dLng}`;
      const sectorCenterLat = (baseSLat + dLat + 0.5) * 0.009;
      const sectorCenterLng = (baseSLng + dLng + 0.5) * 0.0155;
      if (haversineMeters(lat, lng, sectorCenterLat, sectorCenterLng) > 3400) continue;

      const inSector = state.chests.filter(c => c.sectorKey === sKey);
      while (inSector.length < 2) {
        const ch = spawnChestInSector(sKey);
        state.chests.push(ch);
        inSector.push(ch);
      }
    }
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
  const zoom = map.getZoom();

  // Если карту сильно отдалили (зум < 13) — скрываем все сундуки, чтобы не мешали
  if (zoom < 13) {
    Object.values(chestMarkers).forEach(m => map.removeLayer(m));
    chestMarkers = {};
    return;
  }

  // Показываем только сундуки в радиусе 3 км от игрока
  const visibleChests = state.chests.filter(c => haversineMeters(currentPos[0], currentPos[1], c.lat, c.lng) <= 3000);
  const visibleIds = new Set(visibleChests.map(c => c.id));

  Object.keys(chestMarkers).forEach(id => {
    if (!visibleIds.has(id)) {
      map.removeLayer(chestMarkers[id]);
      delete chestMarkers[id];
    }
  });

  visibleChests.forEach(c => {
    if (chestMarkers[c.id]) return;
    const cfg = CHEST_TYPES[c.rarity];
    const minsLeft = Math.max(1, Math.round((c.expiresAt - Date.now()) / 60000));
    const icon = L.divIcon({
      className: '',
      html: `<div class="chest-pin ${cfg.css}">${cfg.icon}</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });
    const m = L.marker([c.lat, c.lng], { icon })
      .bindPopup(`<b>${cfg.name}</b><br>Исчезнет через ~${minsLeft} мин<br><small>Подойди на 28 м</small>`)
      .addTo(map);
    chestMarkers[c.id] = m;
  });
}

function checkChestPickup(lat, lng) {
  let opened = null;
  state.chests = state.chests.filter(c => {
    if (opened) return true;
    if (haversineMeters(lat, lng, c.lat, c.lng) <= 28) {
      opened = c;
      return false;
    }
    return true;
  });

  if (opened) {
    openChestReward(opened);
    manageChestsWithin3Km(lat, lng);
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
  state.buffs.radarUntil = Math.max(Date.now(), state.buffs.radarUntil) + minutes * 60 * 1000;
  drawFogOfWar();
  return `📡 Радар (радиус ×2) на ${minutes} мин`;
}

function activateXpBuff(mult, minutes) {
  state.buffs.xpMult = Math.max(state.buffs.xpMult, mult);
  state.buffs.xpUntil = Math.max(Date.now(), state.buffs.xpUntil) + minutes * 60 * 1000;
  return `⚡ Буст опыта x${mult} XP на ${minutes} мин`;
}

function openChestReward(chest) {
  const rewards = [];
  const roll = Math.random() * 100;

  if (chest.rarity === 'common') {
    if (roll < 75) rewards.push(addStyleShard('common'));
    else if (roll < 90) {
      state.streakFreezes += 1;
      rewards.push('🧊 Заморозка стрика (+1 шт.)');
    } else {
      rewards.push(activateXpBuff(2, 10));
    }
  } else if (chest.rarity === 'rare') {
    if (roll < 50) rewards.push(addStyleShard('rare'));
    else if (roll < 60) rewards.push(addStyleShard('epic'));
    else if (roll < 85) rewards.push(activateRadarBuff(10));
    else rewards.push(activateXpBuff(2, 10));
  } else if (chest.rarity === 'epic') {
    if (roll < 40) rewards.push(addStyleShard('epic'));
    else if (roll < 80) rewards.push(activateRadarBuff(10));
    else rewards.push(activateRadarBuff(15));
  } else if (chest.rarity === 'legendary') {
    if (!state.unlockedStyles.includes('legendary')) state.unlockedStyles.push('legendary');
    rewards.push(`👑 Стиль «${STYLE_CONFIG.legendary.name}» разблокирован!`);
    rewards.push(activateRadarBuff(10));
    rewards.push(activateXpBuff(3, 5));
    state.streakFreezes += 1;
    rewards.push('🧊 Заморозка стрика (+1 шт.)');
  } else if (chest.rarity === 'mythic') {
    state.mythicRadarShards += 1;
    rewards.push(`💎 Секретный Мифик-осколок (${state.mythicRadarShards}/3)${state.mythicRadarShards >= 3 ? ' — РАДИУС ×1.5 НАВСЕГДА!' : ''}`);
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
  syncCloudProfileOnly(false);

  const cfg = CHEST_TYPES[chest.rarity];
  document.getElementById('lootRarityBadge').textContent = cfg.name.toUpperCase();
  document.getElementById('lootTitle').textContent = `${cfg.icon} Добыча получена!`;
  document.getElementById('lootItemsList').innerHTML = rewards.map(r => `<div class="loot-row">${r}</div>`).join('');
  openModal('lootModal');
}

// ==========================================
// 3. АВТО-ТРЕКИНГ, ЦЕЛЬ ДНЯ (3 КМ / 12 СЕКТОРОВ) И UI
// ==========================================
function checkDailyGoalCompletion() {
  if (state.daily.date !== todayStr()) {
    state.daily = { date: todayStr(), distM: 0, newCells: 0, completed: false };
  }
  if (!state.daily.completed && (state.daily.distM >= 3000 || state.daily.newCells >= 12)) {
    state.daily.completed = true;
    state.streakDays += 1;
    state.xp += 250;
    showToast(`🔥 День засчитан! Серия: ${state.streakDays} дн. (+250 XP)`);
    syncCloudProfileOnly(false);
  }
}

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
  manageChestsWithin3Km(currentPos[0], currentPos[1]);
}, 6000);

function startRealGPS() {
  if (!('geolocation' in navigator)) {
    document.getElementById('gpsStatus').textContent = 'GPS недоступен';
    return;
  }
  navigator.geolocation.watchPosition(
    (pos) => {
      if (simMode) return;
      document.getElementById('gpsStatus').textContent = `Авто-трекинг (±${Math.round(pos.coords.accuracy)}м)`;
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
  manageChestsWithin3Km(lat, lng);
  checkChestPickup(lat, lng);
  scanOsmBuildings(false);

  const dist = haversineMeters(prev[0], prev[1], lat, lng);
  if (!isTeleport && dist > 1.5 && dist < 500) {
    state.totalDist += dist;
    state.daily.distM += dist;
    state.xp += Math.round(dist * getActiveXpMultiplier());
    checkDailyGoalCompletion();
    saveLocalState();

    trailPoints.push(currentPos);
    routeLine.setLatLngs(trailPoints);
    checkLoopCapture();
    throttledCloudSync();
  } else if (isTeleport) {
    trailPoints = [currentPos];
    routeLine.setLatLngs(trailPoints);
  }
  updateStatsUI();
}

function centerOnPlayer() { map.setView(currentPos, 17, { animate: true }); }

function updateStatsUI() {
  document.getElementById('statDist').textContent = `${(state.totalDist / 1000).toFixed(2)} км`;
  document.getElementById('statObjects').textContent = `${state.capturedBuildings.length} / ${state.revealedCells.size}`;
  const lvl = Math.max(1, Math.floor(state.xp / 500) + 1);
  document.getElementById('statLevel').textContent = `${lvl} LVL`;
  document.getElementById('streakCount').textContent = state.streakDays;
  document.getElementById('freezeCount').textContent = state.streakFreezes;

  // Обновляем шкалу цели дня (3 км ИЛИ 12 новых секторов)
  const kmToday = (state.daily.distM / 1000).toFixed(2);
  document.getElementById('dailyGoalLabel').textContent = `Сегодня: ${kmToday} / 3.00 км или ${state.daily.newCells} / 12 секторов`;

  const pctDist = Math.min(100, (state.daily.distM / 3000) * 100);
  const pctCells = Math.min(100, (state.daily.newCells / 12) * 100);
  const bestPct = state.daily.completed ? 100 : Math.max(pctDist, pctCells);
  document.getElementById('dailyBarFill').style.width = `${bestPct}%`;

  const badge = document.getElementById('dailyGoalStatus');
  if (state.daily.completed) {
    badge.textContent = 'День засчитан ✓';
    badge.classList.add('done');
  } else {
    badge.textContent = `${Math.round(bestPct)}%`;
    badge.classList.remove('done');
  }
}

// ==========================================
// 4. ИНВЕНТАРЬ (МИФИК-СЛОТ СКРЫТ ДО НАХОДКИ)
// ==========================================
function openInventory() {
  document.getElementById('invFreezes').textContent = state.streakFreezes;

  // Мифик-артефакт остаётся секретом (???), пока не найден хотя бы 1 мифический осколок
  if (state.mythicRadarShards > 0) {
    document.getElementById('invMythicIcon').textContent = '💎';
    document.getElementById('invMythicTitle').textContent = 'Осколки Мифик-Радара';
    document.getElementById('invMythicVal').textContent = `${state.mythicRadarShards} / 3`;
    document.getElementById('invRadarBonus').textContent = state.mythicRadarShards >= 3
      ? 'АКТИВЕН: радиус ×1.5 навсегда!'
      : 'Собери 3 шт. для постоянного усиления радара';
  } else {
    document.getElementById('invMythicIcon').textContent = '❓';
    document.getElementById('invMythicTitle').textContent = 'Секретный слот';
    document.getElementById('invMythicVal').textContent = '???';
    document.getElementById('invRadarBonus').textContent = 'Скрыто, пока не найдёшь сам';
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
  syncCloudProfileOnly(false);
  showToast(`Стиль «${STYLE_CONFIG[key].name}» применён`);
}

// ==========================================
// 5. АВТО-СИНХРОНИЗАЦИЯ С SUPABASE
// ==========================================
function throttledCloudSync() {
  if (!userProfile) return;
  if (Date.now() - lastCloudSyncAt < 30000) return;
  syncCloudProfileOnly(false);
}

async function syncCloudProfileOnly(manual = false) {
  if (!userProfile) {
    if (manual) showToast('Войди в профиль для облака');
    return;
  }
  lastCloudSyncAt = Date.now();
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
  if (manual) showToast('Все данные сохранены в облако!');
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
    document.getElementById('gpsStatus').textContent = 'Авто-трекинг';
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
// 7. АВТОРИЗАЦИЯ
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

window.addEventListener('DOMContentLoaded', () => {
  initMap();
  startRealGPS();
  initAuth();
});
