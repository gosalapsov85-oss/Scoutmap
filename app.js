const SUPABASE_URL = 'https://ykkupfmvyvpofjlfbayq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_72Kf3Dmwt_3Ccjb0JK2UBg_GvgzRUSZ';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const APP_VERSION = '1.0';
const CURRENT_POLICY_VERSION = 'v1.0';
const SYNC_INTERVAL_MS = 3600 * 1000;

// 128 микро-ячеек в круге (~6.2 м x 6 м)
const CELL_LAT = 0.000056;
const CELL_LNG = 0.000096;
const CELL_AREA_KM2 = 0.000038;

const CITY_AREAS_KM2 = { 'Москва': 2561, 'Санкт-Петербург': 1439, 'Казань': 589, 'Екатеринбург': 468, 'Новосибирск': 502 };
const STYLE_CONFIG = {
  default:   { name: 'Базовый Изумруд', color: '#10b981', rarity: 'Базовый' },
  common:    { name: 'Небесный Скаут',  color: '#38bdf8', rarity: 'Обычный' },
  rare:      { name: 'Кобальт Радар',   color: '#3b82f6', rarity: 'Редкий' },
  epic:      { name: 'Кибер-Неон',      color: '#a855f7', rarity: 'Эпический' },
  legendary: { name: 'Золотой Азимут',  color: '#f59e0b', rarity: 'Легендарный' },
  mythic:    { name: 'Алый Горизонт',   color: '#f43f5e', rarity: 'Мифический' }
};
const CHEST_TYPES = {
  common:    { name: 'Обычный сундук',     icon: '📦', ttl: 4 * 3600 * 1000, css: 'chest-common' },
  rare:      { name: 'Редкий сундук',      icon: '🧰', ttl: 90 * 60 * 1000,  css: 'chest-rare' },
  epic:      { name: 'Эпический сундук',   icon: '🔮', ttl: 45 * 60 * 1000,  css: 'chest-epic' },
  legendary: { name: 'Легендарный сундук', icon: '👑', ttl: 25 * 60 * 1000,  css: 'chest-legendary' },
  mythic:    { name: 'Мифический сундук',  icon: '💎', ttl: 15 * 60 * 1000,  css: 'chest-mythic' }
};
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];
const PROFANITY_LIST = ['хуй', 'пизд', 'еба', 'бля', 'сука', 'пидор', 'гандон', 'мудак', 'шлюх', 'fuck', 'shit', 'bitch', 'admin', 'moder', 'debokiy'];

let currentPos = [55.7558, 37.6173];
let hasInitialGpsFix = false;
let gpsWatchId = null;
let map, playerMarker, routeLine;
let trailPoints = JSON.parse(localStorage.getItem('sm_trail_v1') || '[]');
let pendingBgPoints = [];
let ultraWalkingActive = false;
let selectedNoteIcon = '📍';
let noteIsPrivate = false;
let currentLbTab = 1;
let cachedLbProfiles = [];
let fogRafScheduled = false;

let navPriority = 'explore';
let navRouteLine = null;
let navDest = null;
let waitingTapDest = false;
let compassTarget = null;
let deviceHeading = 0;

let tripBuffer = {
  suspicious: false,
  cells: [],
  distM: 0,
  xp: 0,
  walkedAfterMeters: 0,
  walkedAfterStart: 0
};

function todayStr() { return new Date().toISOString().slice(0, 10); }

function normalizeDistrictName(raw) {
  if (!raw) return '';
  return raw
    .replace(/\b(муниципальный округ|городской округ|район|поселение|р-н)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

let state = {
  revealedCells: new Set(JSON.parse(localStorage.getItem('sm_cells_v5') || '[]')),
  friendCells: new Set(),
  capturedBuildings: JSON.parse(localStorage.getItem('sm_buildings') || '[]'),
  capturedLoops: JSON.parse(localStorage.getItem('sm_loops') || '[]'),
  osmCache: new Map(),
  totalDist: Number(localStorage.getItem('sm_dist') || 0),
  xp: Number(localStorage.getItem('sm_xp') || 0),
  streakDays: Number(localStorage.getItem('sm_streak') || 1),
  streakFreezes: Number(localStorage.getItem('sm_freezes') || 0),
  mythicRadarShards: Number(localStorage.getItem('sm_mythic_shards') || 0),
  styleShards: JSON.parse(localStorage.getItem('sm_style_shards') || '{"common":0,"rare":0,"epic":0}'),
  unlockedStyles: JSON.parse(localStorage.getItem('sm_unlocked_styles') || '["default"]'),
  activeStyle: localStorage.getItem('sm_active_style') || 'default',
  chests: [],
  alertedChests: new Set(JSON.parse(localStorage.getItem('sm_alerted_chests') || '[]')),
  buffs: JSON.parse(localStorage.getItem('sm_buffs') || '{"radarUntil":0,"xpMult":1,"xpUntil":0}'),
  leaderboardMode: Number(localStorage.getItem('sm_lb_mode') || 0),
  batteryMode: localStorage.getItem('sm_battery_mode') || 'normal',
  currentCity: localStorage.getItem('sm_city') || '',
  currentDistrict: normalizeDistrictName(localStorage.getItem('sm_district') || ''),
  districtAreaKm2: Number(localStorage.getItem('sm_district_area') || 6.6),
  visitedDistricts: JSON.parse(localStorage.getItem('sm_visited_districts') || '{}'),
  visitedCities: JSON.parse(localStorage.getItem('sm_visited_cities') || '{}'),
  daily: JSON.parse(localStorage.getItem('sm_daily') || `{"date":"${todayStr()}","distM":0,"districtPctGain":0,"buildings":0,"completed":false}`),
  layers: JSON.parse(localStorage.getItem('sm_layers') || '{"districts":true,"notes":true,"friends":true,"nav":true}'),
  cachedNotes: JSON.parse(localStorage.getItem('sm_cached_notes') || '[]'),
  privateNotes: JSON.parse(localStorage.getItem('sm_private_notes') || '[]'),
  pendingNotes: JSON.parse(localStorage.getItem('sm_pending_notes') || '[]'),
  policyAccepted: localStorage.getItem('sm_policy_ver') || ''
};

(function deduplicateDistricts() {
  const merged = {};
  Object.entries(state.visitedDistricts).forEach(([k, v]) => {
    const clean = normalizeDistrictName(k) || k;
    if (!merged[clean]) merged[clean] = { ...v };
    else merged[clean].cells = (merged[clean].cells || 0) + (v.cells || 0);
  });
  state.visitedDistricts = merged;
})();

if (state.daily.date !== todayStr()) {
  state.daily = { date: todayStr(), distM: 0, districtPctGain: 0, buildings: 0, completed: false };
}

let chestMarkers = {}, noteMarkers = [], friendMarkers = [], buildingLayers = [], loopLayers = [], districtBorderLayers = [];
let frontierLayer = null, friendFrontierLayer = null, userProfile = null;
let lastOsmScanPos = null, lastGeoLookupPos = null, lastCloudSyncAt = 0;
let simMode = false, autoWalkInterval = null;

function saveLocalState() {
  localStorage.setItem('sm_cells_v5', JSON.stringify(Array.from(state.revealedCells)));
  localStorage.setItem('sm_trail_v1', JSON.stringify(trailPoints.slice(-500)));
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
  localStorage.setItem('sm_alerted_chests', JSON.stringify(Array.from(state.alertedChests)));
  localStorage.setItem('sm_buffs', JSON.stringify(state.buffs));
  localStorage.setItem('sm_lb_mode', state.leaderboardMode);
  localStorage.setItem('sm_battery_mode', state.batteryMode);
  localStorage.setItem('sm_city', state.currentCity);
  localStorage.setItem('sm_district', state.currentDistrict);
  localStorage.setItem('sm_district_area', state.districtAreaKm2);
  localStorage.setItem('sm_visited_districts', JSON.stringify(state.visitedDistricts));
  localStorage.setItem('sm_visited_cities', JSON.stringify(state.visitedCities));
  localStorage.setItem('sm_daily', JSON.stringify(state.daily));
  localStorage.setItem('sm_layers', JSON.stringify(state.layers));
  localStorage.setItem('sm_cached_notes', JSON.stringify(state.cachedNotes));
  localStorage.setItem('sm_private_notes', JSON.stringify(state.privateNotes));
  localStorage.setItem('sm_pending_notes', JSON.stringify(state.pendingNotes));
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.style.display = 'block';
  clearTimeout(t._timer); t._timer = setTimeout(() => { t.style.display = 'none'; }, 3200);
}
function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); if (map) setTimeout(() => map.invalidateSize(), 60); }
function toggleDrawer(id) {
  ['layersDrawer', 'adminDrawer'].forEach(d => { if (d !== id) document.getElementById(d).classList.remove('open'); });
  document.getElementById(id).classList.toggle('open');
}

function getActiveColor() { return (STYLE_CONFIG[state.activeStyle] || STYLE_CONFIG.default).color; }
function applyThemeStyle(styleKey) {
  if (!STYLE_CONFIG[styleKey]) styleKey = 'default';
  state.activeStyle = styleKey;
  document.body.className = `theme-${styleKey}`;
  const col = getActiveColor();
  if (routeLine) routeLine.setStyle({ color: col });
  buildingLayers.forEach(l => l.setStyle({ color: col, fillColor: col }));
  loopLayers.forEach(l => l.setStyle({ color: col, fillColor: col }));
  rebuildTerritoryFrontier();
  saveLocalState();
}

async function hashPasswordSecure(password) {
  const msgUint8 = new TextEncoder().encode('ScoutMap_Salt_2026::' + password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
  return 'sha256:' + Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ==========================================
// 1. КАРТА, ОПТИМИЗАЦИИ (CULLING + LOD) И СЛОИ
// ==========================================
function initMap() {
  if (trailPoints.length > 0) currentPos = trailPoints[trailPoints.length - 1];
  map = L.map('map', { zoomControl: false, attributionControl: false, preferCanvas: true }).setView(currentPos, 16);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, keepBuffer: 4 }).addTo(map);

  const icon = L.divIcon({ className: 'player-beacon', iconSize: [18, 18], iconAnchor: [9, 9] });
  playerMarker = L.marker(currentPos, { icon }).addTo(map);
  if (trailPoints.length === 0) trailPoints = [currentPos];
  routeLine = L.polyline(trailPoints, { color: getActiveColor(), weight: 4, opacity: 0.95 }).addTo(map);

  state.capturedLoops.forEach(coords => drawCapturedLoop(coords));
  state.capturedBuildings.forEach(b => drawCapturedBuilding(b.coords));

  map.on('click', (e) => {
    if (waitingTapDest) {
      waitingTapDest = false;
      buildPedestrianRoute(e.latlng.lat, e.latlng.lng, 'Выбранная точка');
      return;
    }
    if (simMode && document.getElementById('tapTeleportCheck')?.checked) {
      updatePosition(e.latlng.lat, e.latlng.lng, true);
      showToast('Телепорт в выбранную точку');
    }
  });

  map.on('move zoom resize', () => {
    scheduleFogRender();
    renderChestsOnMap();
    if (map.getZoom() < 14) {
      buildingLayers.forEach(l => l.setStyle({ opacity: 0, fillOpacity: 0 }));
    } else {
      buildingLayers.forEach(l => l.setStyle({ opacity: 0.95, fillOpacity: 0.45 }));
    }
  });

  window.addEventListener('resize', () => { map.invalidateSize(); resizeFogCanvas(); });
  window.addEventListener('deviceorientation', (e) => {
    if (typeof e.alpha === 'number') { deviceHeading = 360 - e.alpha; updateCompassUI(); }
  });

  ['districts', 'notes', 'friends', 'nav'].forEach(k => {
    const el = document.getElementById(`layer${k[0].toUpperCase() + k.slice(1)}`);
    if (el) el.checked = state.layers[k] !== false;
  });

  // Добавляем кнопку отката последних 5 точек GPS в админ-панель
  const admCol = document.querySelector('#adminDrawer .drawer-col');
  if (admCol && !document.getElementById('rollbackTrailBtn')) {
    const rbBtn = document.createElement('button');
    rbBtn.id = 'rollbackTrailBtn';
    rbBtn.className = 'btn-sec';
    rbBtn.textContent = '↩️ Откатить 5 точек GPS-прострела';
    rbBtn.onclick = rollbackLastTrailPoints;
    admCol.appendChild(rbBtn);
  }

  resizeFogCanvas();
  applyThemeStyle(state.activeStyle);
  applyBatteryModeUI();
  rebuildTerritoryFrontier();
  updateLeaderboardVisibility();
  updateBuffsUI();
  updateStatsUI();
  renderAllNotes();
  syncNotesWithCloud();

  if (state.policyAccepted !== CURRENT_POLICY_VERSION) {
    openPolicyModal(true);
  }
}

function rollbackLastTrailPoints() {
  if (trailPoints.length <= 1) return showToast('Нет точек для отката');
  trailPoints = trailPoints.slice(0, Math.max(1, trailPoints.length - 5));
  currentPos = trailPoints[trailPoints.length - 1];
  routeLine.setLatLngs(trailPoints);
  playerMarker.setLatLng(currentPos);
  saveLocalState();
  showToast('↩️ Последние 5 точек маршрута откатаны');
}

function toggleMapLayer(key, enabled) {
  state.layers[key] = enabled;
  saveLocalState();
  if (key === 'districts') {
    districtBorderLayers.forEach(l => enabled ? l.addTo(map) : map.removeLayer(l));
  } else if (key === 'notes') {
    renderAllNotes();
  } else if (key === 'friends') {
    if (!enabled) {
      friendMarkers.forEach(m => map.removeLayer(m));
      if (friendFrontierLayer) map.removeLayer(friendFrontierLayer);
    } else {
      loadTrustedFriendsOverlay();
    }
  } else if (key === 'nav') {
    if (navRouteLine) enabled ? navRouteLine.addTo(map) : map.removeLayer(navRouteLine);
  }
}

function scheduleFogRender() {
  if (fogRafScheduled || document.hidden) return;
  fogRafScheduled = true;
  requestAnimationFrame(() => {
    fogRafScheduled = false;
    drawFogOfWar();
  });
}

function resizeFogCanvas() {
  const c = document.getElementById('fogCanvas');
  c.width = window.innerWidth;
  c.height = window.innerHeight;
  scheduleFogRender();
}

function cellCenter(key) {
  const [latIdx, lngIdx] = key.split('_').map(Number);
  return [(latIdx + 0.5) * CELL_LAT, (lngIdx + 0.5) * CELL_LNG];
}

function getRadarMultiplier() {
  let mult = 1;
  if (state.mythicRadarShards >= 3) mult *= 1.5;
  if (Date.now() < state.buffs.radarUntil) mult *= 2.0;
  return mult;
}

function getDistrictCompletionPct(districtName = state.currentDistrict) {
  const clean = normalizeDistrictName(districtName);
  const distObj = state.visitedDistricts[clean];
  if (!distObj) return 0;
  const area = distObj.areaKm2 || state.districtAreaKm2 || 6.6;
  return Math.min(100, (distObj.cells * CELL_AREA_KM2 / area) * 100);
}

function getCityCompletionPct(cityName = state.currentCity) {
  const cityObj = state.visitedCities[cityName];
  if (!cityObj) return 0;
  const area = cityObj.areaKm2 || CITY_AREAS_KM2[cityName] || 850;
  return Math.min(100, (cityObj.cells * CELL_AREA_KM2 / area) * 100);
}

function revealPathSegment(lat1, lng1, lat2, lng2, countDaily = true, deferRender = false) {
  const dist = haversineMeters(lat1, lng1, lat2, lng2);
  const steps = Math.max(1, Math.ceil(dist / 8));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    revealPointCircle(lat1 + (lat2 - lat1) * t, lng1 + (lng2 - lng1) * t, countDaily, true);
  }
  if (!deferRender) {
    rebuildTerritoryFrontier();
    scheduleFogRender();
  }
}

function revealPointCircle(lat, lng, countTowardsDaily = true, deferRender = false) {
  const baseLat = Math.floor(lat / CELL_LAT);
  const baseLng = Math.floor(lng / CELL_LNG);
  const radiusInCells = 6.35 * getRadarMultiplier();
  const rCeil = Math.ceil(radiusInCells);
  const prevDistrictPct = getDistrictCompletionPct();
  const newKeys = [];

  for (let dLat = -rCeil; dLat <= rCeil; dLat++) {
    for (let dLng = -rCeil; dLng <= rCeil; dLng++) {
      if (Math.hypot(dLat, dLng) > radiusInCells) continue;
      const k = `${baseLat + dLat}_${baseLng + dLng}`;
      if (!state.revealedCells.has(k)) {
        state.revealedCells.add(k);
        newKeys.push(k);
      }
    }
  }

  if (newKeys.length > 0) {
    if (tripBuffer.suspicious) {
      tripBuffer.cells.push(...newKeys);
    } else if (state.currentDistrict && state.currentCity) {
      creditCellsToLocation(newKeys.length, prevDistrictPct, countTowardsDaily);
    }
    if (!deferRender) {
      rebuildTerritoryFrontier();
      scheduleFogRender();
    }
    saveLocalState();
  } else if (!deferRender) {
    scheduleFogRender();
  }
}

function creditCellsToLocation(cellCount, prevDistrictPct, countTowardsDaily) {
  if (!state.currentDistrict || !state.currentCity) return;
  if (!state.visitedDistricts[state.currentDistrict]) {
    state.visitedDistricts[state.currentDistrict] = {
      city: state.currentCity, firstVisit: todayStr(), cells: 0, areaKm2: state.districtAreaKm2
    };
  }
  state.visitedDistricts[state.currentDistrict].cells += cellCount;

  if (!state.visitedCities[state.currentCity]) {
    state.visitedCities[state.currentCity] = {
      firstVisit: todayStr(), cells: 0, areaKm2: CITY_AREAS_KM2[state.currentCity] || 850
    };
  }
  state.visitedCities[state.currentCity].cells += cellCount;

  if (countTowardsDaily) {
    state.daily.districtPctGain += Math.max(0, getDistrictCompletionPct() - prevDistrictPct);
    checkDailyGoalCompletion();
  }
  updateBuffsUI();
}

function rebuildTerritoryFrontier() {
  if (!map) return;
  if (frontierLayer) { map.removeLayer(frontierLayer); frontierLayer = null; }
  if (state.revealedCells.size === 0) return;

  const segments = [];
  state.revealedCells.forEach(key => {
    const [la, ln] = key.split('_').map(Number);
    const lat0 = la * CELL_LAT, lat1 = (la + 1) * CELL_LAT;
    const lng0 = ln * CELL_LNG, lng1 = (ln + 1) * CELL_LNG;

    if (!state.revealedCells.has(`${la + 1}_${ln}`)) segments.push([[lat1, lng0], [lat1, lng1]]);
    if (!state.revealedCells.has(`${la - 1}_${ln}`)) segments.push([[lat0, lng0], [lat0, lng1]]);
    if (!state.revealedCells.has(`${la}_${ln - 1}`)) segments.push([[lat0, lng0], [lat1, lng0]]);
    if (!state.revealedCells.has(`${la}_${ln + 1}`)) segments.push([[lat0, lng1], [lat1, lng1]]);
  });

  frontierLayer = L.polyline(segments, { color: getActiveColor(), weight: 2.2, opacity: 0.85, smoothFactor: 1.8 }).addTo(map);
}

function drawFogOfWar() {
  if (!map || document.hidden) return;
  const canvas = document.getElementById('fogCanvas');
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(6, 9, 15, 0.50)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.globalCompositeOperation = 'destination-out';
  const zoom = map.getZoom();
  const bounds = map.getBounds().pad(0.15);
  const minLa = Math.floor(bounds.getSouth() / CELL_LAT);
  const maxLa = Math.ceil(bounds.getNorth() / CELL_LAT);
  const minLn = Math.floor(bounds.getWest() / CELL_LNG);
  const maxLn = Math.ceil(bounds.getEast() / CELL_LNG);

  const metersPerPx = 156543.03392 * Math.cos(currentPos[0] * Math.PI / 180) / Math.pow(2, zoom);
  const radiusPx = Math.max(6, (40 * getRadarMultiplier()) / metersPerPx);
  const stepSkip = zoom < 14 ? 3 : 1;

  ctx.fillStyle = 'rgba(0,0,0,1)';
  state.revealedCells.forEach(key => {
    const [la, ln] = key.split('_').map(Number);
    if (la < minLa || la > maxLa || ln < minLn || ln > maxLn) return;
    if (stepSkip > 1 && (Math.abs(la) % stepSkip !== 0 || Math.abs(ln) % stepSkip !== 0)) return;

    const pt = map.latLngToContainerPoint([(la + 0.5) * CELL_LAT, (ln + 0.5) * CELL_LNG]);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radiusPx * (stepSkip > 1 ? 1.5 : 1), 0, Math.PI * 2);
    ctx.fill();
  });
}

async function detectLocationAndDistricts(manual = false) {
  if (lastGeoLookupPos && !manual) {
    if (haversineMeters(lastGeoLookupPos[0], lastGeoLookupPos[1], currentPos[0], currentPos[1]) < 450) return;
  }
  lastGeoLookupPos = [...currentPos];

  try {
    const nomRes = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${currentPos[0]}&lon=${currentPos[1]}&accept-language=ru`);
    const nom = await nomRes.json();
    if (nom && nom.address) {
      const addr = nom.address;
      const city = addr.city || addr.town || addr.state || '';
      const rawDistrict = addr.suburb || addr.city_district || addr.municipality || addr.village || '';
      const district = normalizeDistrictName(rawDistrict);

      if (city) state.currentCity = city;
      if (district) state.currentDistrict = district;

      if (nom.boundingbox && nom.boundingbox.length === 4) {
        const [s, n, w, e] = nom.boundingbox.map(Number);
        state.districtAreaKm2 = Math.max(1.5, (haversineMeters(s, w, n, w) / 1000) * (haversineMeters(s, w, s, e) / 1000) * 0.65);
      }

      if (district && !state.visitedDistricts[district]) {
        state.visitedDistricts[district] = { city: state.currentCity, firstVisit: todayStr(), cells: 0, areaKm2: state.districtAreaKm2 };
        showToast(`🧭 Открыт район: ${district}`);
      }
      if (city && !state.visitedCities[city]) {
        state.visitedCities[city] = { firstVisit: todayStr(), cells: 0, areaKm2: CITY_AREAS_KM2[city] || 850 };
      }
      if (!simMode) {
        document.getElementById('gpsStatus').textContent = state.currentDistrict || state.currentCity || 'GPS активен';
      }
      saveLocalState();
      updateBuffsUI();
      updateStatsUI();
    }
  } catch (_) {}

  if (!state.layers.districts) return;
  const borderQuery = `[out:json][timeout:10];relation["boundary"="administrative"]["admin_level"~"8|9"](around:3500,${currentPos[0]},${currentPos[1]});out geom;`;
  for (const url of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(borderQuery) });
      if (!res.ok) continue;
      const data = await res.json();
      if (data && Array.isArray(data.elements)) {
        districtBorderLayers.forEach(l => map.removeLayer(l));
        districtBorderLayers = [];
        data.elements.forEach(rel => {
          const name = normalizeDistrictName(rel.tags?.name || '');
          (rel.members || []).forEach(m => {
            if (m.type === 'way' && m.geometry?.length > 1) {
              const line = L.polyline(m.geometry.map(p => [p.lat, p.lon]), { color: '#94a3b8', weight: 1.5, opacity: 0.4, dashArray: '6, 8' });
              if (state.layers.districts) line.addTo(map);
              districtBorderLayers.push(line);
            }
          });
          if (name && rel.bounds) {
            const lbl = L.marker([(rel.bounds.minlat + rel.bounds.maxlat) / 2, (rel.bounds.minlon + rel.bounds.maxlon) / 2], {
              icon: L.divIcon({ className: '', html: `<span class="district-label">${name}</span>` }), interactive: false
            });
            if (state.layers.districts) lbl.addTo(map);
            districtBorderLayers.push(lbl);
          }
        });
        break;
      }
    } catch (_) {}
  }
}

async function scanOsmBuildings(manual = false) {
  if (lastOsmScanPos && !manual && haversineMeters(lastOsmScanPos[0], lastOsmScanPos[1], currentPos[0], currentPos[1]) < 300) return;
  lastOsmScanPos = [...currentPos];
  const query = `[out:json][timeout:10];way["building"](around:450,${currentPos[0]},${currentPos[1]});out geom;`;
  for (const url of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(query) });
      if (!res.ok) continue;
      const data = await res.json();
      if (data?.elements) {
        if (state.osmCache.size > 1500) state.osmCache.clear();
        data.elements.forEach(el => {
          if (el.geometry?.length >= 3) state.osmCache.set(String(el.id), { id: String(el.id), coords: el.geometry.map(pt => [pt.lat, pt.lon]) });
        });
        return;
      }
    } catch (_) {}
  }
}

function refreshMapData(manual = true) {
  if (manual) showToast('Обновление карты и границ...');
  scanOsmBuildings(manual);
  detectLocationAndDistricts(manual);
}

function clearCurrentTrail() {
  trailPoints = [currentPos];
  routeLine.setLatLngs(trailPoints);
  saveLocalState();
  showToast('След очищен');
}

function drawCapturedLoop(coords) {
  const col = getActiveColor();
  loopLayers.push(L.polygon(coords, { color: col, weight: 1, opacity: 0.3, dashArray: '4, 6', fillColor: col, fillOpacity: 0.08 }).addTo(map));
}
function drawCapturedBuilding(coords) {
  const col = getActiveColor();
  buildingLayers.push(L.polygon(coords, { color: col, weight: 2, opacity: 0.95, fillColor: col, fillOpacity: 0.45 }).addTo(map));
}

function isPointInPolygon(lat, lng, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (((yi > lng) !== (yj > lng)) && (lat < (xj - xi) * (lng - yi) / (yj - yi + 1e-12) + xi)) inside = !inside;
  }
  return inside;
}

function checkLoopCapture() {
  if (trailPoints.length < 6 || tripBuffer.suspicious) return;
  const last = trailPoints[trailPoints.length - 1];
  for (let i = 0; i < trailPoints.length - 5; i++) {
    if (haversineMeters(last[0], last[1], trailPoints[i][0], trailPoints[i][1]) <= 30) {
      const loopCoords = trailPoints.slice(i);
      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      loopCoords.forEach(([la, ln]) => {
        if (la < minLat) minLat = la; if (la > maxLat) maxLat = la;
        if (ln < minLng) minLng = ln; if (ln > maxLng) maxLng = ln;
      });
      if ((maxLat - minLat) < 0.0002 && (maxLng - minLng) < 0.00032) return;

      const prevPct = getDistrictCompletionPct();
      let opened = 0;
      for (let laI = Math.floor(minLat / CELL_LAT); laI <= Math.floor(maxLat / CELL_LAT); laI++) {
        for (let lnI = Math.floor(minLng / CELL_LNG); lnI <= Math.floor(maxLng / CELL_LNG); lnI++) {
          const k = `${laI}_${lnI}`;
          const [cLat, cLng] = cellCenter(k);
          if (!state.revealedCells.has(k) && isPointInPolygon(cLat, cLng, loopCoords)) { state.revealedCells.add(k); opened++; }
        }
      }
      if (opened > 0) creditCellsToLocation(opened, prevPct, true);

      const capturedIds = new Set(state.capturedBuildings.map(b => b.id));
      let newB = 0;
      state.osmCache.forEach(b => {
        if (capturedIds.has(b.id)) return;
        if (b.coords.some(([vLat, vLng]) => isPointInPolygon(vLat, vLng, loopCoords))) {
          state.capturedBuildings.push(b); capturedIds.add(b.id); drawCapturedBuilding(b.coords); newB++;
        }
      });

      if (newB > 0) {
        state.daily.buildings += newB;
        state.xp += newB * 120 * getActiveXpMultiplier();
        showToast(`🏢 Захвачено зданий: ${newB}`);
      } else {
        state.capturedLoops.push(loopCoords);
        drawCapturedLoop(loopCoords);
        state.xp += 35 * getActiveXpMultiplier();
      }
      trailPoints = [last]; routeLine.setLatLngs(trailPoints);
      rebuildTerritoryFrontier(); checkDailyGoalCompletion(); saveLocalState(); scheduleFogRender(); updateStatsUI();
      syncCloudProfileOnly(false);
      break;
    }
  }
}

// ==========================================
// 2. ПЕШИЙ НАВИГАТОР ПО РАЙОНАМ И ДВОРАМ
// ==========================================
function openNavModal() {
  document.getElementById('clearNavBtn').style.display = navDest ? 'block' : 'none';
  openModal('navModal');
}

function setNavPriority(mode) {
  navPriority = mode;
  document.getElementById('navModeExplore').classList.toggle('active', mode === 'explore');
  document.getElementById('navModeFast').classList.toggle('active', mode === 'fast');
  if (navDest) buildPedestrianRoute(navDest.lat, navDest.lng, navDest.label);
}

function enableTapDestination() {
  waitingTapDest = true;
  closeModal('navModal');
  showToast('Нажми в любую точку на карте для маршрута');
}

async function buildExploreLoopAround() {
  closeModal('navModal');
  let bestLat = currentPos[0] + 0.0022, bestLng = currentPos[1] + 0.0034, minKnown = 999;
  for (let a = 0; a < 12; a++) {
    const rad = (a * 30) * Math.PI / 180;
    const tLat = currentPos[0] + Math.cos(rad) * 0.0024;
    const tLng = currentPos[1] + Math.sin(rad) * 0.0038;
    const bLa = Math.floor(tLat / CELL_LAT), bLn = Math.floor(tLng / CELL_LNG);
    let known = 0;
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) if (state.revealedCells.has(`${bLa + i}_${bLn + j}`)) known++;
    if (known < minKnown) { minKnown = known; bestLat = tLat; bestLng = tLng; }
  }
  await buildPedestrianRoute(bestLat, bestLng, 'Разведка района');
}

function scoreNeighborhoodRoute(route, mode, baseDistance) {
  if (baseDistance && route.distance > Math.min(baseDistance * 1.25, baseDistance + 250)) {
    return { score: -999999, unrevealedHits: 0 };
  }

  let score = -route.distance * 1.0;
  const legs = route.legs || [];
  let unrevealedHits = 0;

  legs.forEach(leg => {
    (leg.steps || []).forEach(step => {
      const name = (step.name || '').toLowerCase();
      const ref = (step.ref || '').toLowerCase();
      if (/(шоссе|мкад|хорда|проспект|магистраль|эстакада|развязка|садовое кольцо|бульварное кольцо)/i.test(name) || ref) {
        score -= step.distance * 2.5;
      }
      if (/(улица|переулок|проезд|аллея|парк|сквер|тропа)/i.test(name) || !name) {
        score += step.distance * 0.25;
      }
    });
  });

  const coords = route.geometry?.coordinates || [];
  for (let i = 0; i < coords.length; i += 2) {
    const [ln, la] = coords[i];
    const key = `${Math.floor(la / CELL_LAT)}_${Math.floor(ln / CELL_LNG)}`;
    if (!state.revealedCells.has(key)) unrevealedHits++;
  }

  score += unrevealedHits * (mode === 'explore' ? 8 : 2);
  return { score, unrevealedHits };
}

async function fetchOsrmCandidate(waypointsStr) {
  const url = `https://router.project-osrm.org/route/v1/foot/${waypointsStr}?overview=full&geometries=geojson&alternatives=true&steps=true`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  return data.routes || [];
}

async function buildPedestrianRoute(destLat, destLng, label = 'Цель') {
  navDest = { lat: destLat, lng: destLng, label };
  compassTarget = { lat: destLat, lng: destLng, label };
  updateCompassUI();

  const straightDist = haversineMeters(currentPos[0], currentPos[1], destLat, destLng);

  try {
    const directRoutes = await fetchOsrmCandidate(`${currentPos[1]},${currentPos[0]};${destLng},${destLat}`);
    let allCandidates = [...directRoutes];

    if (straightDist > 250) {
      const midLat = (currentPos[0] + destLat) / 2;
      const midLng = (currentPos[1] + destLng) / 2;
      const dLat = (destLng - currentPos[1]) * 0.10;
      const dLng = -(destLat - currentPos[0]) * 0.10;

      const [leftRoutes, rightRoutes] = await Promise.all([
        fetchOsrmCandidate(`${currentPos[1]},${currentPos[0]};${midLng + dLng},${midLat + dLat};${destLng},${destLat}`),
        fetchOsrmCandidate(`${currentPos[1]},${currentPos[0]};${midLng - dLng},${midLat - dLat};${destLng},${destLat}`)
      ]);
      allCandidates.push(...leftRoutes, ...rightRoutes);
    }

    if (allCandidates.length > 0) {
      const baseDist = directRoutes[0]?.distance || straightDist;
      let best = allCandidates[0];
      let bestMeta = scoreNeighborhoodRoute(best, navPriority, baseDist);

      allCandidates.slice(1).forEach(cand => {
        const meta = scoreNeighborhoodRoute(cand, navPriority, baseDist);
        if (meta.score > bestMeta.score) {
          best = cand;
          bestMeta = meta;
        }
      });

      const coords = best.geometry.coordinates.map(([ln, la]) => [la, ln]);
      if (navRouteLine) map.removeLayer(navRouteLine);
      navRouteLine = L.polyline(coords, { color: '#38bdf8', weight: 5, opacity: 0.88, dashArray: '8, 8' });
      if (state.layers.nav) navRouteLine.addTo(map);

      const modeLabel = navPriority === 'explore' ? 'Дворы и туман' : 'По району';
      showToast(`🧭 ${modeLabel}: ${Math.round(best.distance)} м`);
    }
  } catch (_) {
    showToast('Компас наведён напрямую на цель');
  }
}

function clearNavAndCompass() {
  navDest = null;
  compassTarget = null;
  if (navRouteLine) { map.removeLayer(navRouteLine); navRouteLine = null; }
  document.getElementById('compassPill').style.display = 'none';
}

function updateCompassUI() {
  const pill = document.getElementById('compassPill');
  if (!compassTarget) { pill.style.display = 'none'; return; }
  const dist = Math.round(haversineMeters(currentPos[0], currentPos[1], compassTarget.lat, compassTarget.lng));
  if (dist < 20) {
    showToast(`🎯 Вы прибыли: ${compassTarget.label}!`);
    clearNavAndCompass();
    return;
  }
  const y = Math.sin((compassTarget.lng - currentPos[1]) * Math.PI / 180) * Math.cos(compassTarget.lat * Math.PI / 180);
  const x = Math.cos(currentPos[0] * Math.PI / 180) * Math.sin(compassTarget.lat * Math.PI / 180) -
            Math.sin(currentPos[0] * Math.PI / 180) * Math.cos(compassTarget.lat * Math.PI / 180) * Math.cos((compassTarget.lng - currentPos[1]) * Math.PI / 180);
  const bearing = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  const relAngle = (bearing - deviceHeading + 360) % 360;

  document.getElementById('compassArrow').style.transform = `rotate(${relAngle}deg)`;
  document.getElementById('compassText').textContent = `${compassTarget.label}: ${dist} м`;
  pill.style.display = 'flex';
}

// ==========================================
// 3. GPS, ЗАЩИТА ОТ ГЛИТЧЕЙ И БУФЕРНЫЙ АНТИЧИТ
// ==========================================
let lastGpsTimestamp = Date.now();

function startGpsWatcher() {
  if (state.batteryMode === 'ultra' && !ultraWalkingActive && !simMode) return;
  if (!('geolocation' in navigator)) return;
  if (gpsWatchId !== null) navigator.geolocation.clearWatch(gpsWatchId);

  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (simMode) return;
      const acc = pos.coords.accuracy || 50;
      if (!hasInitialGpsFix) {
        hasInitialGpsFix = true;
        currentPos = [pos.coords.latitude, pos.coords.longitude];
        playerMarker.setLatLng(currentPos);
        if (trailPoints.length <= 1) trailPoints = [currentPos];
        routeLine.setLatLngs(trailPoints);
        map.setView(currentPos, 16);
        document.getElementById('gpsStatus').textContent = `${state.currentDistrict || 'GPS'} (±${Math.round(acc)}м)`;
        revealPointCircle(currentPos[0], currentPos[1], false, false);
        syncServerChestsWithin3Km(currentPos[0], currentPos[1]);
        refreshMapData(false);
        updateStatsUI();
        return;
      }
      if (acc > 55) return;

      if (state.batteryMode === 'saver' && document.hidden) {
        pendingBgPoints.push([pos.coords.latitude, pos.coords.longitude]);
        return;
      }
      document.getElementById('gpsStatus').textContent = `${state.currentDistrict || 'GPS'} (±${Math.round(acc)}м)`;
      updatePosition(pos.coords.latitude, pos.coords.longitude, false);
    },
    () => { if (!simMode) document.getElementById('gpsStatus').textContent = 'Ожидание GPS'; },
    { enableHighAccuracy: true, maximumAge: 2500, timeout: 10000 }
  );
}

function updatePosition(lat, lng, isTeleport = false) {
  const prev = currentPos;
  const dist = haversineMeters(prev[0], prev[1], lat, lng);
  const now = Date.now();
  const dtSec = Math.max(1, (now - lastGpsTimestamp) / 1000);

  if (!isTeleport && dist < 4) return;
  const speedKmh = (dist / dtSec) * 3.6;

  // Анти-глитч GPS: отсекаем одиночные телепорты > 120 м за тик (< 15 сек), чтобы не чертить прямую через полрайона
  if (!isTeleport && !simMode && dist > 120 && dtSec < 15) {
    console.warn(`GPS glitch ignored: ${Math.round(dist)}m in ${dtSec}s`);
    return;
  }

  lastGpsTimestamp = now;

  if (!isTeleport && !simMode) {
    if (speedKmh > 22) {
      if (!tripBuffer.suspicious) {
        tripBuffer.suspicious = true;
        tripBuffer.walkedAfterMeters = 0;
        tripBuffer.walkedAfterStart = 0;
        showToast('🚌 Похоже на транспорт — ждём пешую прогулку для подтверждения');
      } else {
        tripBuffer.walkedAfterMeters = 0;
        tripBuffer.walkedAfterStart = 0;
      }
    } else if (tripBuffer.suspicious) {
      if (speedKmh <= 12) {
        if (!tripBuffer.walkedAfterStart) tripBuffer.walkedAfterStart = now;
        tripBuffer.walkedAfterMeters += dist;
        if (tripBuffer.walkedAfterMeters >= 250 && (now - tripBuffer.walkedAfterStart) >= 180000) {
          const prevPct = getDistrictCompletionPct();
          creditCellsToLocation(tripBuffer.cells.length, prevPct, true);
          state.totalDist += tripBuffer.distM;
          state.daily.distM += tripBuffer.distM;
          state.xp += tripBuffer.xp;
          tripBuffer = { suspicious: false, cells: [], distM: 0, xp: 0, walkedAfterMeters: 0, walkedAfterStart: 0 };
          showToast('✅ Пешая прогулка подтверждена, отрезок засчитан!');
        }
      }
      if (tripBuffer.walkedAfterStart && (now - tripBuffer.walkedAfterStart) > 600000 && tripBuffer.walkedAfterMeters < 250) {
        tripBuffer.cells.forEach(k => state.revealedCells.delete(k));
        tripBuffer = { suspicious: false, cells: [], distM: 0, xp: 0, walkedAfterMeters: 0, walkedAfterStart: 0 };
        rebuildTerritoryFrontier();
        showToast('🚌 Отрезок поездки на транспорте аннулирован');
      }
    }
  }

  currentPos = [lat, lng];
  playerMarker.setLatLng(currentPos);
  updateCompassUI();

  if (!isTeleport) {
    revealPathSegment(prev[0], prev[1], lat, lng, !tripBuffer.suspicious, false);
    const xpAdd = Math.round(dist * getActiveXpMultiplier());
    if (tripBuffer.suspicious) {
      tripBuffer.distM += dist;
      tripBuffer.xp += xpAdd;
    } else {
      state.totalDist += dist;
      state.daily.distM += dist;
      state.xp += xpAdd;
      checkDailyGoalCompletion();
    }
    if (dist >= 12) checkRareChestProximityAlert(lat, lng);
    trailPoints.push(currentPos);
    routeLine.setLatLngs(trailPoints);
    checkLoopCapture();
  } else {
    revealPointCircle(lat, lng, false, false);
    trailPoints = [currentPos];
    routeLine.setLatLngs(trailPoints);
    syncServerChestsWithin3Km(lat, lng);
  }

  checkChestPickup(lat, lng);
  refreshMapData(false);
  saveLocalState();
  updateStatsUI();

  if (navDest && navRouteLine) {
    const pts = navRouteLine.getLatLngs();
    const minD = pts.reduce((m, p) => Math.min(m, haversineMeters(lat, lng, p.lat, p.lng)), 9999);
    if (minD > 45) buildPedestrianRoute(navDest.lat, navDest.lng, navDest.label);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    saveLocalState();
    if (userProfile && !tripBuffer.suspicious) syncCloudProfileOnly(false);
    return;
  }
  map.invalidateSize();
  if (pendingBgPoints.length > 0) {
    const pts = [...pendingBgPoints];
    pendingBgPoints = [];
    pts.forEach(([la, ln], i) => {
      const prev = i === 0 ? currentPos : pts[i - 1];
      if (haversineMeters(prev[0], prev[1], la, ln) <= 180) {
        revealPathSegment(prev[0], prev[1], la, ln, true, i < pts.length - 1);
        trailPoints.push([la, ln]);
      }
    });
    currentPos = trailPoints[trailPoints.length - 1];
    playerMarker.setLatLng(currentPos);
    routeLine.setLatLngs(trailPoints);
    rebuildTerritoryFrontier();
    saveLocalState();
    updateStatsUI();
  }
  scheduleFogRender();
});

// ==========================================
// 4. ДРУЗЬЯ С ДВУМЯ УРОВНЯМИ ДОВЕРИЯ (SNAP MAP)
// ==========================================
function openFriendsModal() {
  if (!userProfile) { showToast('Войди в аккаунт для друзей'); return openModal('authModal'); }
  loadFriendsData();
  openModal('friendsModal');
}

async function sendFriendRequest(e) {
  e.preventDefault();
  const nick = document.getElementById('friendSearchInp').value.trim();
  const { data: target } = await sb.from('fw_profiles').select('id, username').ilike('username', nick).maybeSingle();
  if (!target) return showToast('Игрок не найден');
  if (target.id === userProfile.id) return showToast('Нельзя добавить себя');

  const { error } = await sb.from('fw_friends').insert({ user_id: userProfile.id, friend_id: target.id, status: 'pending' });
  if (error) return showToast('Заявка уже отправлена или вы уже друзья');
  document.getElementById('friendSearchInp').value = '';
  showToast(`Заявка отправлена игроку ${target.username}`);
}

async function loadFriendsData() {
  if (!userProfile) return;
  const { data: rows } = await sb.from('fw_friends').select('*').or(`user_id.eq.${userProfile.id},friend_id.eq.${userProfile.id}`);
  const incoming = (rows || []).filter(r => r.friend_id === userProfile.id && r.status === 'pending');
  document.getElementById('friendReqDot').style.display = incoming.length ? 'block' : 'none';

  const ids = new Set();
  (rows || []).forEach(r => { ids.add(r.user_id); ids.add(r.friend_id); });
  ids.delete(userProfile.id);

  let profilesMap = {};
  if (ids.size > 0) {
    const { data: profs } = await sb.from('fw_profiles').select('id, username, xp, last_lat, last_lng, revealed_cells').in('id', Array.from(ids));
    (profs || []).forEach(p => { profilesMap[p.id] = p; });
  }

  const reqBox = document.getElementById('friendRequestsBox');
  reqBox.innerHTML = incoming.map(r => `
    <div class="visited-row" style="border:1px solid var(--accent);margin-bottom:6px;">
      <span>Заявка от <b>${profilesMap[r.user_id]?.username || 'Игрок'}</b></span>
      <button class="btn-main" style="padding:5px 10px;" onclick="acceptFriend('${r.id}')">Принять</button>
    </div>
  `).join('');

  const accepted = (rows || []).filter(r => r.status === 'accepted');
  const list = document.getElementById('friendsList');
  if (!accepted.length) { list.innerHTML = '<div class="dim-txt">Пока нет друзей. Добавь по нику выше.</div>'; return; }

  list.innerHTML = accepted.map(r => {
    const isSender = r.user_id === userProfile.id;
    const otherId = isSender ? r.friend_id : r.user_id;
    const other = profilesMap[otherId] || { username: 'Друг', xp: 0 };
    const myTrust = isSender ? r.trust_user_to_friend : r.trust_friend_to_user;
    const hisTrust = isSender ? r.trust_friend_to_user : r.trust_user_to_friend;

    return `
      <div class="visited-row">
        <div>
          <b>${other.username}</b> <span class="dim-txt">${Math.floor((other.xp || 0)/500)+1} LVL</span>
          <div class="dim-txt">${hisTrust ? '🟢 Открыл тебе карту' : '🔒 Обычный доступ'}</div>
        </div>
        <div class="inline-row">
          <button class="btn-sec" style="padding:5px 8px;font-size:10px;${myTrust ? 'border-color:var(--accent);color:var(--accent);' : ''}"
            onclick="toggleFriendTrust('${r.id}', ${isSender}, ${!myTrust})">
            ${myTrust ? '👁️ Доверяю' : '🙈 Скрыт'}
          </button>
          ${hisTrust && other.last_lat ? `<button class="btn-sec" style="padding:5px 8px;font-size:10px;" onclick="focusTrustedFriend(${other.last_lat}, ${other.last_lng}, '${other.username}')">📍</button>` : ''}
        </div>
      </div>
    `;
  }).join('');

  renderTrustedFriendsMap(accepted, profilesMap);
}

async function acceptFriend(relId) {
  await sb.from('fw_friends').update({ status: 'accepted' }).eq('id', relId);
  showToast('Друг добавлен!');
  loadFriendsData();
}

async function toggleFriendTrust(relId, isSender, newVal) {
  const field = isSender ? 'trust_user_to_friend' : 'trust_friend_to_user';
  await sb.from('fw_friends').update({ [field]: newVal }).eq('id', relId);
  showToast(newVal ? 'Друг теперь видит твою геопозицию и карту' : 'Доступ к карте закрыт');
  loadFriendsData();
}

function focusTrustedFriend(lat, lng, name) {
  closeModal('friendsModal');
  map.setView([lat, lng], 16);
  compassTarget = { lat, lng, label: name };
  updateCompassUI();
}

function renderTrustedFriendsMap(accepted, profilesMap) {
  friendMarkers.forEach(m => map.removeLayer(m));
  friendMarkers = [];
  if (friendFrontierLayer) { map.removeLayer(friendFrontierLayer); friendFrontierLayer = null; }
  if (!state.layers.friends || !userProfile) return;

  const friendSegments = [];
  accepted.forEach(r => {
    const isSender = r.user_id === userProfile.id;
    const hisTrust = isSender ? r.trust_friend_to_user : r.trust_user_to_friend;
    if (!hisTrust) return;
    const other = profilesMap[isSender ? r.friend_id : r.user_id];
    if (!other) return;

    if (other.last_lat && other.last_lng) {
      const m = L.marker([other.last_lat, other.last_lng], {
        icon: L.divIcon({ className: '', html: `<div class="friend-pin">👤 ${other.username}</div>` })
      }).addTo(map);
      friendMarkers.push(m);
    }

    if (Array.isArray(other.revealed_cells)) {
      const fSet = new Set(other.revealed_cells);
      fSet.forEach(key => {
        const [la, ln] = key.split('_').map(Number);
        const lat0 = la * CELL_LAT, lat1 = (la + 1) * CELL_LAT, lng0 = ln * CELL_LNG, lng1 = (ln + 1) * CELL_LNG;
        if (!fSet.has(`${la + 1}_${ln}`)) friendSegments.push([[lat1, lng0], [lat1, lng1]]);
        if (!fSet.has(`${la}_${ln + 1}`)) friendSegments.push([[lat0, lng1], [lat1, lng1]]);
      });
    }
  });

  if (friendSegments.length > 0) {
    friendFrontierLayer = L.polyline(friendSegments, { color: '#3b82f6', weight: 1.5, opacity: 0.55 }).addTo(map);
  }
}

async function loadTrustedFriendsOverlay() { if (userProfile) await loadFriendsData(); }

// ==========================================
// 5. ЗАМЕТКИ (ПУБЛИЧНЫЕ / ПРИВАТНЫЕ / ОФЛАЙН)
// ==========================================
function openNoteModal() { openModal('noteModal'); }
function setNotePrivacy(priv) {
  noteIsPrivate = priv;
  document.getElementById('notePubBtn').classList.toggle('active', !priv);
  document.getElementById('notePrivBtn').classList.toggle('active', priv);
}
function pickNoteIcon(btn) {
  document.querySelectorAll('.n-icon-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active'); selectedNoteIcon = btn.dataset.icon;
}

async function submitMapNote(e) {
  e.preventDefault();
  const text = document.getElementById('noteTextInp').value.trim();
  if (!text) return;

  const noteObj = {
    id: 'n_' + Date.now(),
    user_id: userProfile?.id || null,
    author_name: userProfile?.username || 'Я',
    icon: selectedNoteIcon,
    text,
    lat: currentPos[0],
    lng: currentPos[1],
    is_private: noteIsPrivate
  };

  if (noteIsPrivate) {
    state.privateNotes.push(noteObj);
    saveLocalState();
    renderAllNotes();
    closeModal('noteModal');
    document.getElementById('noteTextInp').value = '';
    return showToast('🔒 Приватная заметка сохранена');
  }

  if (!userProfile) return showToast('Войди в профиль для публичных заметок');
  state.cachedNotes.unshift(noteObj);
  saveLocalState();
  renderAllNotes();
  closeModal('noteModal');
  document.getElementById('noteTextInp').value = '';

  const { error } = await sb.from('fw_notes').insert({
    user_id: userProfile.id, author_name: userProfile.username, icon: noteObj.icon, text, lat: noteObj.lat, lng: noteObj.lng, is_private: false
  });
  if (error) {
    state.pendingNotes.push(noteObj);
    saveLocalState();
    showToast('Нет сети — заметка в офлайн-очереди');
  } else {
    showToast('🌐 Публичная заметка добавлена');
  }
}

async function syncNotesWithCloud() {
  try {
    if (state.pendingNotes.length > 0 && userProfile) {
      for (const n of state.pendingNotes) {
        await sb.from('fw_notes').insert({ user_id: userProfile.id, author_name: userProfile.username, icon: n.icon, text: n.text, lat: n.lat, lng: n.lng, is_private: false });
      }
      state.pendingNotes = [];
    }
    const { data } = await sb.from('fw_notes').select('*').eq('is_private', false).order('created_at', { ascending: false }).limit(120);
    if (data) {
      state.cachedNotes = data;
      saveLocalState();
    }
  } catch (_) {}
  renderAllNotes();
}

function renderAllNotes() {
  noteMarkers.forEach(m => map.removeLayer(m));
  noteMarkers = [];
  if (!state.layers.notes || !map) return;

  const all = [...state.cachedNotes, ...state.privateNotes];
  all.forEach(n => {
    const icon = L.divIcon({ className: '', html: `<div class="note-pin ${n.is_private ? 'priv' : ''}">${n.icon || '📍'}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
    const delBtn = (userProfile && (userProfile.role === 'admin' || n.user_id === userProfile.id || n.is_private))
      ? `<br><button onclick="deleteNote('${n.id}', ${!!n.is_private})" style="margin-top:4px;color:#ef4444;background:none;border:none;font-weight:700;">Удалить</button>` : '';
    const m = L.marker([n.lat, n.lng], { icon }).bindPopup(`<b>${n.icon} ${n.author_name}</b> ${n.is_private ? '🔒' : ''}<br>${n.text}${delBtn}`).addTo(map);
    noteMarkers.push(m);
  });
}

async function deleteNote(id, isPriv) {
  if (isPriv) state.privateNotes = state.privateNotes.filter(n => n.id !== id);
  else {
    state.cachedNotes = state.cachedNotes.filter(n => n.id !== id);
    await sb.from('fw_notes').delete().eq('id', id);
  }
  saveLocalState();
  renderAllNotes();
}

// ==========================================
// 6. ПОЛИТИКА, БАН, УДАЛЕНИЕ АККАУНТА, БЭКАП И ОБЛАКО
// ==========================================
function openPolicyModal(mandatory = false) {
  document.getElementById('policyVerLabel').textContent = CURRENT_POLICY_VERSION;
  document.getElementById('policyCloseBtn').style.display = mandatory ? 'none' : 'inline-block';
  openModal('policyModal');
}

async function acceptCurrentPolicy() {
  state.policyAccepted = CURRENT_POLICY_VERSION;
  localStorage.setItem('sm_policy_ver', CURRENT_POLICY_VERSION);
  closeModal('policyModal');
  if (userProfile) await sb.from('fw_profiles').update({ policy_version: CURRENT_POLICY_VERSION }).eq('id', userProfile.id);
}

function isNicknameAllowed(nick) {
  const low = nick.toLowerCase();
  if (!/^[a-zA-Zа-яА-ЯёЁ0-9_@.-]{3,20}$/.test(nick)) return false;
  if (low === 'debokiy' || low === '@debokiy') return true;
  return !PROFANITY_LIST.some(bad => low.includes(bad));
}

async function adminBanUser() {
  const nick = document.getElementById('adminTargetUser').value.trim();
  if (!nick) return;
  const { data } = await sb.from('fw_profiles').select('id, is_banned').ilike('username', nick).maybeSingle();
  if (!data) return showToast('Пользователь не найден');
  const nextBan = !data.is_banned;
  await sb.from('fw_profiles').update({ is_banned: nextBan, ban_reason: nextBan ? 'Нарушение правил ScoutMap' : '' }).eq('id', data.id);
  showToast(nextBan ? `Пользователь ${nick} забанен` : `Пользователь ${nick} разбанен`);
}

async function deleteAccountForever() {
  if (!userProfile) return;
  const pass = prompt('Введи пароль для ПОЛНОГО удаления аккаунта и всех данных:');
  if (!pass) return;
  const secHash = await hashPasswordSecure(pass);
  const legHash = btoa(unescape(encodeURIComponent(pass)));
  if (userProfile.password_hash !== secHash && userProfile.password_hash !== legHash) {
    return showToast('Неверный пароль');
  }
  await sb.from('fw_notes').delete().eq('user_id', userProfile.id);
  await sb.from('fw_friends').delete().or(`user_id.eq.${userProfile.id},friend_id.eq.${userProfile.id}`);
  await sb.from('fw_profiles').delete().eq('id', userProfile.id);
  localStorage.clear();
  location.reload();
}

function exportBackupJson() {
  const blob = new Blob([JSON.stringify({
    version: APP_VERSION, date: new Date().toISOString(),
    cells: Array.from(state.revealedCells), trail: trailPoints, buildings: state.capturedBuildings,
    visitedDistricts: state.visitedDistricts, visitedCities: state.visitedCities,
    privateNotes: state.privateNotes, xp: state.xp, totalDist: state.totalDist
  })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `scoutmap_v1_backup_${todayStr()}.json`;
  a.click();
  showToast('Резервная копия скачана');
}

setInterval(() => {
  if (userProfile && !tripBuffer.suspicious) syncCloudProfileOnly(false);
  syncNotesWithCloud();
}, SYNC_INTERVAL_MS);

// Автопроверка и догенерация сундуков каждые 2 минуты
setInterval(() => {
  if (hasInitialGpsFix && !document.hidden) {
    syncServerChestsWithin3Km(currentPos[0], currentPos[1]);
  }
}, 120 * 1000);

async function syncCloudProfileOnly(manual = false) {
  if (!userProfile) { if (manual) showToast('Войди в профиль для облака'); return; }
  lastCloudSyncAt = Date.now();
  const { data: fresh, error: checkErr } = await sb
    .from('fw_profiles')
    .select('is_banned, ban_reason')
    .eq('id', userProfile.id)
    .maybeSingle();

  if (checkErr) {
    if (manual) showToast('Ошибка связи: ' + checkErr.message);
    return;
  }
  if (fresh?.is_banned) {
    alert(`Аккаунт заблокирован: ${fresh.ban_reason || 'Нарушение правил'}`);
    logoutProfile();
    return;
  }

  const { error } = await sb.from('fw_profiles').update({
    total_distance_m: Math.round(state.totalDist),
    xp: state.xp,
    streak_days: state.streakDays,
    streak_freezes: state.streakFreezes,
    mythic_radar_shards: state.mythicRadarShards,
    style_shards: state.styleShards,
    unlocked_styles: state.unlockedStyles,
    active_style: state.activeStyle,
    revealed_cells: Array.from(state.revealedCells),
    trail_points: trailPoints.slice(-500),
    captured_buildings: state.capturedBuildings,
    captured_loops: state.capturedLoops,
    leaderboard_mode: state.leaderboardMode,
    battery_mode: state.batteryMode,
    current_city: state.currentCity,
    city_pct: Number(getCityCompletionPct().toFixed(3)),
    current_district: state.currentDistrict,
    district_pct: Number(getDistrictCompletionPct().toFixed(3)),
    visited_districts: state.visitedDistricts,
    visited_cities: state.visitedCities,
    last_lat: currentPos[0],
    last_lng: currentPos[1],
    last_seen_at: new Date().toISOString()
  }).eq('id', userProfile.id);

  if (error) {
    showToast('Ошибка облака: ' + error.message);
    console.error('Supabase sync error:', error);
    return;
  }

  if (manual) showToast('☁️ Путь и территория сохранены!');
}

// ==========================================
// 7. СУНДУКИ С ТАЙМЕРОМ ОБНОВЛЕНИЯ, ИНВЕНТАРЬ И ЛИДЕРБОРД
// ==========================================
function rollChestRarity() {
  const r = Math.random() * 100;
  if (r < 68) return 'common';
  if (r < 88) return 'rare';
  if (r < 97.5) return 'epic';
  if (r < 99.6) return 'legendary';
  return 'mythic';
}

function getSectorKey(lat, lng) { return `${Math.floor(lat / 0.009)}_${Math.floor(lng / 0.0155)}`; }

function formatTimeLeft(ms) {
  if (ms <= 0) return 'обновляется...';
  const totalMin = Math.ceil(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h} ч ${m} мин` : `${m} мин`;
}

async function syncServerChestsWithin3Km(lat, lng) {
  await sb.from('fw_chests').delete().lt('expires_at', new Date().toISOString());
  const bLa = Math.floor(lat / 0.009), bLn = Math.floor(lng / 0.0155), keys = [];
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    if (haversineMeters(lat, lng, (bLa + i + 0.5) * 0.009, (bLn + j + 0.5) * 0.0155) <= 3400) keys.push(`${bLa + i}_${bLn + j}`);
  }
  const { data: existing } = await sb.from('fw_chests').select('*').in('sector_key', keys);
  const srv = (existing || []).map(c => ({ id: c.id, sectorKey: c.sector_key, rarity: c.rarity, lat: c.lat, lng: c.lng, expiresAt: new Date(c.expires_at).getTime() }));
  const ins = [];
  keys.forEach(sKey => {
    const inS = srv.filter(c => c.sectorKey === sKey && c.expiresAt > Date.now());
    const [sLat, sLng] = sKey.split('_').map(Number);
    while (inS.length < 2) {
      const rarity = rollChestRarity(), exp = Date.now() + CHEST_TYPES[rarity].ttl;
      const row = { id: `srv_${sKey}_${Date.now()}_${Math.random().toString(36).slice(2,6)}`, sector_key: sKey, rarity, lat: (sLat + Math.random()) * 0.009, lng: (sLng + Math.random()) * 0.0155, expires_at: new Date(exp).toISOString() };
      ins.push(row); inS.push(row); srv.push({ ...row, sectorKey: sKey, expiresAt: exp });
    }
  });
  if (ins.length) await sb.from('fw_chests').insert(ins);
  state.chests = srv.filter(c => c.expiresAt > Date.now());
  renderChestsOnMap();
}

function checkRareChestProximityAlert(lat, lng) {
  state.chests.forEach(c => {
    if ((c.rarity === 'legendary' || c.rarity === 'mythic') && !state.alertedChests.has(c.id)) {
      const dist = haversineMeters(lat, lng, c.lat, c.lng);
      if (dist <= 1000) {
        state.alertedChests.add(c.id); saveLocalState();
        compassTarget = { lat: c.lat, lng: c.lng, label: CHEST_TYPES[c.rarity].name };
        updateCompassUI();
        showToast(`${CHEST_TYPES[c.rarity].icon} Рядом в ${Math.round(dist)} м!`);
      }
    }
  });
}

async function adminSpawnChestNear() {
  const rarity = document.getElementById('adminChestRarity').value;
  const exp = Date.now() + CHEST_TYPES[rarity].ttl;
  const row = { id: `adm_${Date.now()}`, sector_key: getSectorKey(currentPos[0], currentPos[1]), rarity, lat: currentPos[0] + 0.00015, lng: currentPos[1] + 0.0002, expires_at: new Date(exp).toISOString() };
  await sb.from('fw_chests').insert(row);
  state.chests.push({ ...row, sectorKey: row.sector_key, expiresAt: exp });
  renderChestsOnMap(); showToast('Сундук заспавнен');
}

function renderChestsOnMap() {
  if (!map) return;
  const now = Date.now();
  const prevLen = state.chests.length;
  state.chests = state.chests.filter(c => c.expiresAt > now);

  if (state.chests.length < prevLen && hasInitialGpsFix) {
    syncServerChestsWithin3Km(currentPos[0], currentPos[1]);
  }

  if (map.getZoom() < 13) { Object.values(chestMarkers).forEach(m => map.removeLayer(m)); chestMarkers = {}; return; }
  const vis = state.chests.filter(c => haversineMeters(currentPos[0], currentPos[1], c.lat, c.lng) <= 3000);
  const ids = new Set(vis.map(c => c.id));
  Object.keys(chestMarkers).forEach(id => { if (!ids.has(id)) { map.removeLayer(chestMarkers[id]); delete chestMarkers[id]; } });

  vis.forEach(c => {
    const cfg = CHEST_TYPES[c.rarity];
    const popupHtml = `<b>${cfg.icon} ${cfg.name}</b><br>Подойди на 28 м<br><span style="color:#94a3b8;font-size:11px;">⏳ До обновления: <b>${formatTimeLeft(c.expiresAt - Date.now())}</b></span>`;
    if (chestMarkers[c.id]) {
      chestMarkers[c.id].setPopupContent(popupHtml);
      return;
    }
    chestMarkers[c.id] = L.marker([c.lat, c.lng], {
      icon: L.divIcon({ className: '', html: `<div class="chest-pin ${cfg.css}">${cfg.icon}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] })
    }).bindPopup(popupHtml).addTo(map);
  });
}

async function checkChestPickup(lat, lng) {
  let opened = null;
  state.chests = state.chests.filter(c => { if (!opened && haversineMeters(lat, lng, c.lat, c.lng) <= 28) { opened = c; return false; } return true; });
  if (opened) {
    await sb.from('fw_chests').delete().eq('id', opened.id);
    openChestReward(opened);
    syncServerChestsWithin3Km(lat, lng);
  }
}

function openChestReward(chest) {
  const rewards = [];
  if (chest.rarity === 'mythic') { state.mythicRadarShards += 1; rewards.push(`💎 Мифик-осколок (${state.mythicRadarShards}/3)`); }
  if (!state.unlockedStyles.includes(chest.rarity)) { state.unlockedStyles.push(chest.rarity); rewards.push(`🎨 Стиль «${STYLE_CONFIG[chest.rarity].name}»`); }
  state.streakFreezes += 1; rewards.push('🧊 Заморозка стрика +1');
  state.buffs.xpMult = 2; state.buffs.xpUntil = Date.now() + 15 * 60000; rewards.push('⚡ x2 XP на 15 мин');
  saveLocalState(); updateStatsUI(); updateBuffsUI();
  document.getElementById('lootRarityBadge').textContent = CHEST_TYPES[chest.rarity].name.toUpperCase();
  document.getElementById('lootTitle').textContent = `${CHEST_TYPES[chest.rarity].icon} Награда получена!`;
  document.getElementById('lootItemsList').innerHTML = rewards.map(r => `<div class="loot-row">${r}</div>`).join('');
  document.getElementById('lootItemsList').style.display = 'flex';
  document.getElementById('lootClaimBtn').style.display = 'block';
  openModal('lootModal');
}

function checkDailyGoalCompletion() {
  if (!state.daily.completed && (state.daily.distM >= 3000 || state.daily.districtPctGain >= 0.5 || state.daily.buildings >= 1)) {
    state.daily.completed = true; state.streakDays += 1; state.xp += 250;
    showToast(`🔥 День засчитан! Серия: ${state.streakDays} дн.`);
  }
}
function getActiveXpMultiplier() { return Date.now() < state.buffs.xpUntil ? state.buffs.xpMult : 1; }
function updateBuffsUI() {
  const chips = [];
  if (state.currentDistrict) chips.push(`<div class="buff-chip">📍 ${state.currentDistrict}: ${getDistrictCompletionPct().toFixed(2)}%</div>`);
  if (state.mythicRadarShards >= 3) chips.push(`<div class="buff-chip">💎 Радар ×1.5</div>`);
  document.getElementById('buffsBar').innerHTML = chips.join('');
}
function haversineMeters(la1, lo1, la2, lo2) {
  const R = 6371000, dLa = (la2 - la1) * Math.PI / 180, dLo = (lo2 - lo1) * Math.PI / 180;
  const a = Math.sin(dLa/2)**2 + Math.cos(la1*Math.PI/180)*Math.cos(la2*Math.PI/180)*Math.sin(dLo/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function centerOnPlayer() { map.setView(currentPos, 17, { animate: true }); }

function updateStatsUI() {
  document.getElementById('statDist').textContent = `${(state.totalDist / 1000).toFixed(2)} км`;
  document.getElementById('statObjects').textContent = `${state.capturedBuildings.length} / ${getDistrictCompletionPct().toFixed(1)}%`;
  document.getElementById('statLevel').textContent = `${Math.max(1, Math.floor(state.xp / 500) + 1)} LVL`;
  document.getElementById('streakCount').textContent = state.streakDays;
  document.getElementById('freezeCount').textContent = state.streakFreezes;
  const bestPct = state.daily.completed ? 100 : Math.max(Math.min(100, (state.daily.distM / 3000) * 100), Math.min(100, (state.daily.districtPctGain / 0.5) * 100));
  document.getElementById('dailyGoalLabel').textContent = `Сегодня: ${(state.daily.distM/1000).toFixed(2)} / 3.00 км или +${state.daily.districtPctGain.toFixed(2)}% / 0.50%`;
  document.getElementById('dailyBarFill').style.width = `${bestPct}%`;
  const badge = document.getElementById('dailyGoalStatus');
  badge.textContent = state.daily.completed ? 'День засчитан ✓' : `${Math.round(bestPct)}%`;
  badge.classList.toggle('done', state.daily.completed);
  updateBuffsUI();
}

function changeBatteryMode(m) { state.batteryMode = m; saveLocalState(); applyBatteryModeUI(); }
function applyBatteryModeUI() {
  document.getElementById('ultraWalkBar').style.display = state.batteryMode === 'ultra' ? 'block' : 'none';
  document.getElementById('gpsDot').classList.toggle('paused', state.batteryMode === 'ultra' && !ultraWalkingActive);
}
function toggleUltraWalk() {
  ultraWalkingActive = !ultraWalkingActive;
  const btn = document.getElementById('ultraWalkBtn');
  btn.classList.toggle('recording', ultraWalkingActive);
  btn.textContent = ultraWalkingActive ? '■ Завершить прогулку' : '▶ Начать прогулку (Ультра-режим)';
  applyBatteryModeUI();
  if (ultraWalkingActive) startGpsWatcher();
  else {
    if (gpsWatchId) navigator.geolocation.clearWatch(gpsWatchId);
    syncCloudProfileOnly(true);
  }
}

function handleHeaderUserClick() { userProfile ? openProfileModal() : openModal('authModal'); }
function openProfileModal() {
  document.getElementById('profName').textContent = userProfile ? userProfile.username : 'Гость';
  document.getElementById('profCityBadge').textContent = state.currentCity ? `${state.currentCity} • ${state.currentDistrict}` : 'Локация не определена';
  document.getElementById('profCityPct').textContent = `${getCityCompletionPct().toFixed(3)}%`;
  document.getElementById('profDistPct').textContent = `${getDistrictCompletionPct().toFixed(2)}%`;
  document.getElementById('lbModeSelect').value = String(state.leaderboardMode);
  document.getElementById('batteryModeSelect').value = state.batteryMode;
  document.getElementById('accountSecurityBox').style.display = userProfile ? 'block' : 'none';
  document.getElementById('accountDangerBox').style.display = userProfile ? 'flex' : 'none';

  const entries = Object.entries(state.visitedDistricts);
  document.getElementById('visitedCount').textContent = entries.length;
  document.getElementById('visitedDistrictsList').innerHTML = entries.length
    ? entries.map(([name, info]) => `<div class="visited-row"><div><b>${name}</b> <span class="dim-txt">(${info.city || ''})</span></div><span class="mono" style="color:var(--accent);">${Math.min(100, ((info.cells||0)*CELL_AREA_KM2/(info.areaKm2||6.6))*100).toFixed(2)}%</span></div>`).join('')
    : '<div class="dim-txt">Пройдись по улице, чтобы открыть первый район.</div>';
  openModal('profileModal');
}

async function handleChangePassword(e) {
  e.preventDefault();
  if (!userProfile) return;
  const oldH = await hashPasswordSecure(document.getElementById('oldPassInp').value.trim());
  if (userProfile.password_hash !== oldH) return showToast('Неверный старый пароль');
  const newH = await hashPasswordSecure(document.getElementById('newPassInp').value.trim());
  await sb.from('fw_profiles').update({ password_hash: newH }).eq('id', userProfile.id);
  userProfile.password_hash = newH;
  showToast('Пароль обновлён');
}

function updateLeaderboardVisibility() {}
function changeLeaderboardMode(m) { state.leaderboardMode = m; saveLocalState(); syncCloudProfileOnly(false); }

async function openLeaderboard() {
  openModal('lbModal');
  const { data } = await sb.from('fw_profiles').select('id, username, xp, current_city, city_pct, current_district, district_pct, visited_cities').gt('leaderboard_mode', 0).eq('is_banned', false).limit(100);
  cachedLbProfiles = data || [];
  switchLbTab(state.leaderboardMode > 0 ? state.leaderboardMode : 1);
}

function renderCityLeaderboard(city) {
  const rows = cachedLbProfiles.map(u => {
    const c = u.visited_cities?.[city];
    const pct = c ? Math.min(100, ((c.cells||0)*CELL_AREA_KM2/(c.areaKm2||CITY_AREAS_KM2[city]||850))*100) : (u.current_city === city ? Number(u.city_pct||0) : 0);
    return { username: u.username, pct };
  }).sort((a, b) => b.pct - a.pct);
  document.getElementById('lbList').innerHTML = rows.map((u, i) => `<div class="lb-row"><div><b>#${i+1}</b> ${u.username}</div><div class="mono" style="color:var(--accent);">${city}: ${u.pct.toFixed(3)}%</div></div>`).join('');
}

async function switchLbTab(tab) {
  currentLbTab = tab;
  [1, 2, 3, 4].forEach(i => document.getElementById(`lbTab${i}`).classList.toggle('active', i === tab));
  const cityWrap = document.getElementById('lbCityFilterWrap');
  const list = document.getElementById('lbList');
  if (tab === 2) {
    cityWrap.style.display = 'block';
    const cities = new Set();
    cachedLbProfiles.forEach(u => { if (u.current_city) cities.add(u.current_city); if (u.visited_cities) Object.keys(u.visited_cities).forEach(c => cities.add(c)); });
    const sel = document.getElementById('lbCitySelect');
    sel.innerHTML = Array.from(cities).map(c => `<option value="${c}">${c}</option>`).join('');
    if (sel.value) renderCityLeaderboard(sel.value);
    return;
  }
  cityWrap.style.display = 'none';
  let pool = [...cachedLbProfiles];
  if (tab === 4 && userProfile) {
    const { data: fr } = await sb.from('fw_friends').select('*').eq('status', 'accepted').or(`user_id.eq.${userProfile.id},friend_id.eq.${userProfile.id}`);
    const fIds = new Set([userProfile.id]);
    (fr || []).forEach(r => { fIds.add(r.user_id); fIds.add(r.friend_id); });
    pool = pool.filter(u => fIds.has(u.id));
  }
  pool.sort((a, b) => tab === 3 ? (b.district_pct - a.district_pct) : (b.xp - a.xp));
  list.innerHTML = pool.map((u, i) => `<div class="lb-row"><div><b>#${i+1}</b> ${u.username}</div><div class="mono" style="color:var(--accent);">${tab === 3 ? `${u.current_district || ''}: ${Number(u.district_pct||0).toFixed(2)}%` : `${u.xp||0} XP`}</div></div>`).join('');
}

function openInventory() {
  document.getElementById('invFreezes').textContent = state.streakFreezes;
  document.getElementById('invMythicIcon').textContent = state.mythicRadarShards > 0 ? '💎' : '❓';
  document.getElementById('invMythicTitle').textContent = state.mythicRadarShards > 0 ? 'Мифик-Радар' : 'Секретный слот';
  document.getElementById('invMythicVal').textContent = state.mythicRadarShards > 0 ? `${state.mythicRadarShards}/3` : '???';
  document.getElementById('shardsRow').innerHTML = ['common', 'rare', 'epic'].map(t => `<div class="shard-pill"><b>${STYLE_CONFIG[t].rarity}</b><div class="mono">${state.styleShards[t]||0}/3</div></div>`).join('');
  document.getElementById('stylesList').innerHTML = Object.entries(STYLE_CONFIG).map(([k, cfg]) => {
    const unl = state.unlockedStyles.includes(k);
    return `<div class="style-item ${state.activeStyle===k?'active':''}"><div><span class="style-dot" style="background:${cfg.color}"></span><b>${cfg.name}</b></div>${unl ? `<button class="btn-sec" style="padding:4px 9px;" onclick="applyThemeStyle('${k}');openInventory()">Надеть</button>` : '<span class="dim-txt">🔒</span>'}</div>`;
  }).join('');
  openModal('invModal');
}

function toggleSimMode(en) { simMode = en; hasInitialGpsFix = true; if (!en) { clearInterval(autoWalkInterval); startGpsWatcher(); } }
function moveSimulated(dLa, dLn) { if (!simMode) toggleSimMode(true); updatePosition(currentPos[0] + dLa * 0.00022, currentPos[1] + dLn * 0.00038, false); map.panTo(currentPos); }
function autoWalkStep() {
  if (autoWalkInterval) { clearInterval(autoWalkInterval); autoWalkInterval = null; return; }
  autoWalkInterval = setInterval(() => moveSimulated(1, 0), 900);
}

async function initAuth() {
  const savedId = localStorage.getItem('sm_uid');
  if (savedId) {
    const { data } = await sb.from('fw_profiles').select('*').eq('id', savedId).maybeSingle();
    if (data && !data.is_banned) applyProfile(data);
  }
}
function logoutProfile() { localStorage.removeItem('sm_uid'); userProfile = null; document.getElementById('authBtn').textContent = 'Войти'; closeModal('profileModal'); }

function applyProfile(p) {
  userProfile = p;
  localStorage.setItem('sm_uid', p.id);
  document.getElementById('authBtn').textContent = p.username;
  if (Array.isArray(p.revealed_cells)) p.revealed_cells.forEach(c => state.revealedCells.add(c));
  if (Array.isArray(p.trail_points) && p.trail_points.length > 1) {
    trailPoints = p.trail_points;
    currentPos = trailPoints[trailPoints.length - 1];
    if (routeLine) routeLine.setLatLngs(trailPoints);
    if (playerMarker) playerMarker.setLatLng(currentPos);
  }
  state.totalDist = Math.max(state.totalDist, Number(p.total_distance_m || 0));
  state.xp = Math.max(state.xp, Number(p.xp || 0));
  if (p.visited_districts) {
    Object.entries(p.visited_districts).forEach(([k, v]) => {
      const clean = normalizeDistrictName(k) || k;
      state.visitedDistricts[clean] = v;
    });
  }
  if (p.visited_cities) state.visitedCities = { ...p.visited_cities, ...state.visitedCities };
  if (p.active_style) applyThemeStyle(p.active_style);
  rebuildTerritoryFrontier(); scheduleFogRender(); updateStatsUI(); loadFriendsData();

  if (p.role === 'admin' || p.username.toLowerCase().includes('debokiy')) {
    document.getElementById('adminBadge').style.display = 'inline-block';
    document.getElementById('adminToggleBtn').style.display = 'inline-block';
  }
}

async function handleAuth(e) {
  e.preventDefault();
  const username = document.getElementById('inpUser').value.trim();
  const password = document.getElementById('inpPass').value.trim();
  if (!isNicknameAllowed(username)) return showToast('Ник нарушает правила (запрещены оскорбления и спецсимволы)');

  const secureHash = await hashPasswordSecure(password);
  const legacyHash = btoa(unescape(encodeURIComponent(password)));
  const { data: existing } = await sb.from('fw_profiles').select('*').ilike('username', username).maybeSingle();

  if (existing) {
    if (existing.is_banned) return showToast(`Аккаунт заблокирован: ${existing.ban_reason || 'Нарушение правил'}`);
    if (existing.password_hash !== secureHash && existing.password_hash !== legacyHash) return showToast('Неверный пароль');
    if (existing.password_hash === legacyHash) await sb.from('fw_profiles').update({ password_hash: secureHash }).eq('id', existing.id);
    applyProfile(existing); closeModal('authModal');
    return showToast(`С возвращением, ${existing.username}!`);
  }

  const isAdmin = username.toLowerCase().replace('@', '') === 'debokiy';
  const { data: created, error } = await sb.from('fw_profiles').insert({
    username, password_hash: secureHash, role: isAdmin ? 'admin' : 'user', policy_version: CURRENT_POLICY_VERSION,
    total_distance_m: Math.round(state.totalDist), xp: state.xp,
    revealed_cells: Array.from(state.revealedCells), trail_points: trailPoints.slice(-500)
  }).select().single();

  if (error) return showToast('Ошибка: ' + error.message);
  applyProfile(created); closeModal('authModal');
  showToast('ScoutMap 1.0: профиль создан!');
}

window.addEventListener('DOMContentLoaded', () => { initMap(); startGpsWatcher(); initAuth(); });
