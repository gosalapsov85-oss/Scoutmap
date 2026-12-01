const SUPABASE_URL = 'https://ykkupfmvyvpofjlfbayq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_72Kf3Dmwt_3Ccjb0JK2UBg_GvgzRUSZ';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// Микро-сетка (~12.7 м x 12 м): 1 базовый радиус открывает ~32 клетки вместо 4 -> плавный круглый контур!
const CELL_LAT = 0.000115;
const CELL_LNG = 0.000195;
const CELL_AREA_KM2 = 0.000154;

const CITY_AREAS_KM2 = {
  'Москва': 2561,
  'Санкт-Петербург': 1439,
  'Казань': 589,
  'Екатеринбург': 468,
  'Новосибирск': 502
};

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

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];

let currentPos = [55.8985, 37.5750];
let hasInitialGpsFix = false;
let gpsWatchId = null;
let map, playerMarker, routeLine;
let trailPoints = [];
let pendingBgPoints = []; // Точки, накопленные в энергосберегающем режиме при выключенном экране
let ultraWalkingActive = false;
let selectedNoteIcon = '📍';
let currentLbTab = 1;
let cachedLbProfiles = [];

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

let state = {
  revealedCells: new Set(JSON.parse(localStorage.getItem('sm_cells_v4') || '[]')),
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
  currentCity: localStorage.getItem('sm_city') || 'Москва',
  currentDistrict: localStorage.getItem('sm_district') || 'Лианозово',
  districtAreaKm2: Number(localStorage.getItem('sm_district_area') || 6.6),
  visitedDistricts: JSON.parse(localStorage.getItem('sm_visited_districts') || '{}'),
  visitedCities: JSON.parse(localStorage.getItem('sm_visited_cities') || '{}'),
  daily: JSON.parse(localStorage.getItem('sm_daily') || `{"date":"${todayStr()}","distM":0,"districtPctGain":0,"buildings":0,"completed":false}`)
};

if (state.daily.date !== todayStr()) {
  state.daily = { date: todayStr(), distM: 0, districtPctGain: 0, buildings: 0, completed: false };
}

let chestMarkers = {};
let noteMarkers = [];
let buildingLayers = [];
let loopLayers = [];
let districtBorderLayers = [];
let frontierLayer = null;
let userProfile = null;
let lastOsmScanPos = null;
let lastGeoLookupPos = null;
let lastCloudSyncAt = 0;

let simMode = false;
let simStepMeters = 25;
let autoWalkInterval = null;

function saveLocalState() {
  localStorage.setItem('sm_cells_v4', JSON.stringify(Array.from(state.revealedCells)));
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
  rebuildTerritoryFrontier();
  saveLocalState();
}

async function hashPasswordSecure(password) {
  const msgUint8 = new TextEncoder().encode('ScoutMap_Salt_2026::' + password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
  return 'sha256:' + Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ==========================================
// 1. КАРТА, КРУГЛЫЙ ПЕРИМЕТР ИЗ 32 ЯЧЕЕК И ПЛАВНЫЙ ТУМАН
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
    renderChestsOnMap();
  });

  window.addEventListener('resize', resizeFogCanvas);
  resizeFogCanvas();
  applyThemeStyle(state.activeStyle);
  applyBatteryModeUI();
  rebuildTerritoryFrontier();
  updateLeaderboardVisibility();
  updateStatsUI();
  loadMapNotes();
  checkBackgroundGpsReminder();
}

// Проверка разрешения на фоновую геолокацию
async function checkBackgroundGpsReminder() {
  if (localStorage.getItem('sm_gps_prompt_dismissed') === todayStr()) return;
  try {
    if (navigator.permissions && navigator.permissions.query) {
      const res = await navigator.permissions.query({ name: 'geolocation' });
      if (res.state !== 'granted') {
        openModal('gpsPermModal');
      }
    }
  } catch (_) {}
}

function dismissGpsPrompt() {
  localStorage.setItem('sm_gps_prompt_dismissed', todayStr());
  closeModal('gpsPermModal');
}

function requestBgGpsAgain() {
  closeModal('gpsPermModal');
  startGpsWatcher();
  showToast('Запрос геолокации отправлен');
}

function clearCurrentTrail() {
  trailPoints = [currentPos];
  routeLine.setLatLngs(trailPoints);
  showToast('Линия следа очищена');
}

function drawCapturedLoop(coords) {
  const col = getActiveColor();
  const poly = L.polygon(coords, {
    color: col, weight: 1, opacity: 0.3, dashArray: '4, 6', fillColor: col, fillOpacity: 0.08
  }).addTo(map);
  loopLayers.push(poly);
}

function drawCapturedBuilding(coords) {
  const col = getActiveColor();
  const poly = L.polygon(coords, {
    color: col, weight: 2, opacity: 0.95, fillColor: col, fillOpacity: 0.45
  }).addTo(map);
  buildingLayers.push(poly);
}

// Единый внешний периметр из 32 микро-ячеек (выглядит как плавный круг вокруг игрока)
function rebuildTerritoryFrontier() {
  if (!map) return;
  if (frontierLayer) {
    map.removeLayer(frontierLayer);
    frontierLayer = null;
  }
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

  frontierLayer = L.polyline(segments, {
    color: getActiveColor(),
    weight: 2.2,
    opacity: 0.85,
    smoothFactor: 1.5
  }).addTo(map);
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
      const city = addr.city || addr.town || addr.state || 'Москва';
      const district = addr.suburb || addr.city_district || addr.municipality || addr.village || 'Центральный';

      state.currentCity = city;
      state.currentDistrict = district;

      if (nom.boundingbox && nom.boundingbox.length === 4) {
        const [s, n, w, e] = nom.boundingbox.map(Number);
        const hKm = haversineMeters(s, w, n, w) / 1000;
        const wKm = haversineMeters(s, w, s, e) / 1000;
        state.districtAreaKm2 = Math.max(1.5, hKm * wKm * 0.65);
      }

      if (!state.visitedDistricts[district]) {
        state.visitedDistricts[district] = {
          city, firstVisit: todayStr(), cells: 0, areaKm2: state.districtAreaKm2
        };
        showToast(`🧭 Открыт новый район: ${district}!`);
      }
      if (!state.visitedCities[city]) {
        state.visitedCities[city] = {
          firstVisit: todayStr(), cells: 0, areaKm2: CITY_AREAS_KM2[city] || 850
        };
      }
      saveLocalState();
      updateBuffsUI();
      updateStatsUI();
    }
  } catch (_) {}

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
          const name = rel.tags?.name;
          if (!rel.members) return;
          rel.members.forEach(m => {
            if (m.type === 'way' && m.geometry && m.geometry.length > 1) {
              const pts = m.geometry.map(p => [p.lat, p.lon]);
              const line = L.polyline(pts, {
                color: '#94a3b8', weight: 1.5, opacity: 0.45, dashArray: '6, 8'
              }).addTo(map);
              districtBorderLayers.push(line);
            }
          });
          if (name && rel.bounds) {
            const cLat = (rel.bounds.minlat + rel.bounds.maxlat) / 2;
            const cLng = (rel.bounds.minlon + rel.bounds.maxlon) / 2;
            const lbl = L.marker([cLat, cLng], {
              icon: L.divIcon({ className: '', html: `<span class="district-label">${name}</span>` }),
              interactive: false
            }).addTo(map);
            districtBorderLayers.push(lbl);
          }
        });
        break;
      }
    } catch (_) {}
  }
}

async function scanOsmBuildings(manual = false) {
  if (lastOsmScanPos && !manual) {
    if (haversineMeters(lastOsmScanPos[0], lastOsmScanPos[1], currentPos[0], currentPos[1]) < 300) return;
  }
  lastOsmScanPos = [...currentPos];
  if (manual) showToast('Обновление контуров зданий и границ...');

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
        if (manual) showToast(`Загружено зданий: ${state.osmCache.size}`);
        return;
      }
    } catch (_) {}
  }
}

function refreshMapData(manual = true) {
  scanOsmBuildings(manual);
  detectLocationAndDistricts(manual);
}

function resizeFogCanvas() {
  const c = document.getElementById('fogCanvas');
  c.width = window.innerWidth;
  c.height = window.innerHeight;
  drawFogOfWar();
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
  const distObj = state.visitedDistricts[districtName];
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

// Базовый радиус = 3.2 микро-клетки (~32 клетки в круге вместо 4!)
function revealAround(lat, lng, countTowardsDaily = true, deferRender = false) {
  const baseLat = Math.floor(lat / CELL_LAT);
  const baseLng = Math.floor(lng / CELL_LNG);
  const radiusInCells = 3.2 * getRadarMultiplier();
  const rCeil = Math.ceil(radiusInCells);
  const prevDistrictPct = getDistrictCompletionPct();
  let newlyOpened = 0;

  for (let dLat = -rCeil; dLat <= rCeil; dLat++) {
    for (let dLng = -rCeil; dLng <= rCeil; dLng++) {
      if (Math.hypot(dLat, dLng) > radiusInCells) continue;
      const k = `${baseLat + dLat}_${baseLng + dLng}`;
      if (!state.revealedCells.has(k)) {
        state.revealedCells.add(k);
        newlyOpened++;
      }
    }
  }

  if (newlyOpened > 0) {
    if (!state.visitedDistricts[state.currentDistrict]) {
      state.visitedDistricts[state.currentDistrict] = {
        city: state.currentCity, firstVisit: todayStr(), cells: 0, areaKm2: state.districtAreaKm2
      };
    }
    state.visitedDistricts[state.currentDistrict].cells += newlyOpened;

    if (!state.visitedCities[state.currentCity]) {
      state.visitedCities[state.currentCity] = {
        firstVisit: todayStr(), cells: 0, areaKm2: CITY_AREAS_KM2[state.currentCity] || 850
      };
    }
    state.visitedCities[state.currentCity].cells += newlyOpened;

    if (countTowardsDaily) {
      const gainedPct = Math.max(0, getDistrictCompletionPct() - prevDistrictPct);
      state.daily.districtPctGain += gainedPct;
      checkDailyGoalCompletion();
    }

    if (!deferRender) {
      rebuildTerritoryFrontier();
      drawFogOfWar();
    }
    saveLocalState();
  } else if (!deferRender) {
    drawFogOfWar();
  }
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

      const prevDistrictPct = getDistrictCompletionPct();
      const startLatIdx = Math.floor(minLat / CELL_LAT);
      const endLatIdx = Math.floor(maxLat / CELL_LAT);
      const startLngIdx = Math.floor(minLng / CELL_LNG);
      const endLngIdx = Math.floor(maxLng / CELL_LNG);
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
      if (newlyOpened > 0) {
        if (state.visitedDistricts[state.currentDistrict]) state.visitedDistricts[state.currentDistrict].cells += newlyOpened;
        if (state.visitedCities[state.currentCity]) state.visitedCities[state.currentCity].cells += newlyOpened;
        state.daily.districtPctGain += Math.max(0, getDistrictCompletionPct() - prevDistrictPct);
      }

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
        state.daily.buildings += newlyCapturedBuildings;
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
      rebuildTerritoryFrontier();
      checkDailyGoalCompletion();
      saveLocalState();
      drawFogOfWar();
      updateStatsUI();
      throttledCloudSync();
      break;
    }
  }
}

// Чистый полупрозрачный туман (без странных артефактов) с точным вырезом по кругу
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
  // Радиус выреза точно совпадает с радиусом 3.2 микро-ячеек (~40 метров на местности)
  const metersPerPx = 156543.03392 * Math.cos(currentPos[0] * Math.PI / 180) / Math.pow(2, zoom);
  const radiusPx = Math.max(8, (42 * getRadarMultiplier()) / metersPerPx);

  state.revealedCells.forEach(key => {
    const [lat, lng] = cellCenter(key);
    const pt = map.latLngToContainerPoint([lat, lng]);
    if (pt.x < -radiusPx || pt.y < -radiusPx || pt.x > canvas.width + radiusPx || pt.y > canvas.height + radiusPx) return;

    ctx.fillStyle = 'rgba(0,0,0,1)';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radiusPx, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ==========================================
// 2. ОБЩИЕ СЕРВЕРНЫЕ СУНДУКИ В SUPABASE (ЖИВУТ И УХОДЯТ БЕЗ ТЕБЯ)
// ==========================================
function rollChestRarity() {
  const r = Math.random() * 100;
  if (r < 75.0) return 'common';
  if (r < 90.0) return 'rare';
  if (r < 99.0) return 'epic';
  if (r < 99.9) return 'legendary';
  return 'mythic';
}

function getSectorKey(lat, lng) {
  return `${Math.floor(lat / 0.009)}_${Math.floor(lng / 0.0155)}`;
}

// Синхронизируем живые серверные сундуки из таблицы fw_chests
async function syncServerChestsWithin3Km(lat, lng) {
  const nowIso = new Date().toISOString();
  // Удаляем истекшие сундуки с сервера
  await sb.from('fw_chests').delete().lt('expires_at', nowIso);

  const baseSLat = Math.floor(lat / 0.009);
  const baseSLng = Math.floor(lng / 0.0155);
  const sectorKeys = [];

  for (let dLat = -3; dLat <= 3; dLat++) {
    for (let dLng = -3; dLng <= 3; dLng++) {
      const sKey = `${baseSLat + dLat}_${baseSLng + dLng}`;
      const cLat = (baseSLat + dLat + 0.5) * 0.009;
      const cLng = (baseSLng + dLng + 0.5) * 0.0155;
      if (haversineMeters(lat, lng, cLat, cLng) <= 3400) sectorKeys.push(sKey);
    }
  }

  const { data: existing } = await sb.from('fw_chests').select('*').in('sector_key', sectorKeys);
  const serverChests = (existing || []).map(c => ({
    id: c.id,
    sectorKey: c.sector_key,
    rarity: c.rarity,
    lat: c.lat,
    lng: c.lng,
    expiresAt: new Date(c.expires_at).getTime()
  }));

  const toInsert = [];
  sectorKeys.forEach(sKey => {
    const inSec = serverChests.filter(c => c.sectorKey === sKey && c.expiresAt > Date.now());
    const [sLat, sLng] = sKey.split('_').map(Number);
    while (inSec.length < 2) {
      const rarity = rollChestRarity();
      const cfg = CHEST_TYPES[rarity];
      const expiresAt = Date.now() + cfg.ttl;
      const row = {
        id: `srv_${sKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sector_key: sKey,
        rarity,
        lat: (sLat + Math.random()) * 0.009,
        lng: (sLng + Math.random()) * 0.0155,
        expires_at: new Date(expiresAt).toISOString()
      };
      toInsert.push(row);
      inSec.push({ id: row.id, sectorKey: sKey, rarity, lat: row.lat, lng: row.lng, expiresAt });
      serverChests.push({ id: row.id, sectorKey: sKey, rarity, lat: row.lat, lng: row.lng, expiresAt });
    }
  });

  if (toInsert.length > 0) {
    await sb.from('fw_chests').insert(toInsert);
  }

  state.chests = serverChests.filter(c => c.expiresAt > Date.now());
  renderChestsOnMap();
}

function checkRareChestProximityAlert(lat, lng) {
  state.chests.forEach(c => {
    if (c.rarity !== 'legendary' && c.rarity !== 'mythic') return;
    if (state.alertedChests.has(c.id)) return;

    const dist = haversineMeters(lat, lng, c.lat, c.lng);
    if (dist <= 1000) {
      state.alertedChests.add(c.id);
      saveLocalState();
      const title = c.rarity === 'mythic' ? '💎 МИФИЧЕСКИЙ СУНДУК РЯДОМ!' : '👑 ЛЕГЕНДАРНЫЙ СУНДУК РЯДОМ!';
      showToast(`${title} (${Math.round(dist)} м)`);
      if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification(title, { body: `В ${Math.round(dist)} м от тебя! Успей забрать.` }); } catch (_) {}
      }
    }
  });
}

async function adminSpawnChestNear() {
  const rarity = document.getElementById('adminChestRarity').value;
  const cfg = CHEST_TYPES[rarity];
  const sKey = getSectorKey(currentPos[0], currentPos[1]);
  const expiresAt = Date.now() + cfg.ttl;
  const row = {
    id: `adm_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    sector_key: sKey,
    rarity,
    lat: currentPos[0] + (Math.random() - 0.5) * 0.00035,
    lng: currentPos[1] + (Math.random() - 0.5) * 0.00055,
    expires_at: new Date(expiresAt).toISOString()
  };
  await sb.from('fw_chests').insert(row);
  state.chests.push({ id: row.id, sectorKey: sKey, rarity, lat: row.lat, lng: row.lng, expiresAt });
  renderChestsOnMap();
  showToast(`Заспавнен ${cfg.name}`);
}

function renderChestsOnMap() {
  if (!map) return;
  const now = Date.now();
  state.chests = state.chests.filter(c => c.expiresAt > now);

  if (map.getZoom() < 13) {
    Object.values(chestMarkers).forEach(m => map.removeLayer(m));
    chestMarkers = {};
    return;
  }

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
    const minsLeft = Math.max(1, Math.round((c.expiresAt - now) / 60000));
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

async function checkChestPickup(lat, lng) {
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
    await sb.from('fw_chests').delete().eq('id', opened.id);
    openChestReward(opened);
    syncServerChestsWithin3Km(lat, lng);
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

const ROULETTE_POOLS = {
  common: [
    { icon: '🧩', label: 'Осколок Обычн.', tier: 'tier-common' },
    { icon: '🧊', label: 'Заморозка', tier: 'tier-freeze' },
    { icon: '⚡', label: 'x2 XP (10м)', tier: 'tier-buff' }
  ],
  rare: [
    { icon: '🧩', label: 'Осколок Редк.', tier: 'tier-rare' },
    { icon: '🔮', label: 'Осколок Эпик', tier: 'tier-epic' },
    { icon: '📡', label: 'Радар (10м)', tier: 'tier-buff' },
    { icon: '⚡', label: 'x2 XP (10м)', tier: 'tier-buff' }
  ],
  epic: [
    { icon: '🔮', label: 'Осколок Эпик', tier: 'tier-epic' },
    { icon: '📡', label: 'Радар (10м)', tier: 'tier-buff' },
    { icon: '🛰️', label: 'Радар (15м)', tier: 'tier-buff' }
  ]
};

function runChestRoulette(rarity, winCard, rewardTexts) {
  const wrap = document.getElementById('rouletteWrap');
  const track = document.getElementById('rouletteTrack');
  const list = document.getElementById('lootItemsList');
  const btn = document.getElementById('lootClaimBtn');
  const title = document.getElementById('lootTitle');

  wrap.style.display = 'block';
  list.style.display = 'none';
  btn.style.display = 'none';
  title.textContent = 'Крутим награду...';

  const pool = ROULETTE_POOLS[rarity];
  const cards = Array.from({ length: 45 }, (_, i) => i === 38 ? winCard : pool[Math.floor(Math.random() * pool.length)]);

  track.style.transition = 'none';
  track.style.transform = 'translateX(0px)';
  track.innerHTML = cards.map((c, idx) => `
    <div class="r-card ${c.tier}" id="rcard_${idx}">
      <div class="r-card-icon">${c.icon}</div>
      <div class="r-card-name">${c.label}</div>
    </div>
  `).join('');

  openModal('lootModal');

  requestAnimationFrame(() => {
    const wrapWidth = wrap.offsetWidth || 320;
    const jitter = (Math.random() - 0.5) * 34;
    const targetX = (38 * 92 + 42) - (wrapWidth / 2) + jitter + 10;

    requestAnimationFrame(() => {
      track.style.transition = 'transform 3.2s cubic-bezier(0.12, 0.85, 0.22, 1)';
      track.style.transform = `translateX(-${targetX}px)`;
    });
  });

  setTimeout(() => {
    document.getElementById('rcard_38')?.classList.add('winner');
    title.textContent = `${CHEST_TYPES[rarity].icon} Выпало!`;
    list.innerHTML = rewardTexts.map(r => `<div class="loot-row">${r}</div>`).join('');
    list.style.display = 'flex';
    btn.style.display = 'block';
  }, 3300);
}

function openChestReward(chest) {
  const rewards = [];
  let winCard = null;
  const roll = Math.random() * 100;

  if (chest.rarity === 'common') {
    if (roll < 75) {
      rewards.push(addStyleShard('common'));
      winCard = { icon: '🧩', label: 'Осколок Обычн.', tier: 'tier-common' };
    } else if (roll < 90) {
      state.streakFreezes += 1;
      rewards.push('🧊 Заморозка стрика (+1 шт.)');
      winCard = { icon: '🧊', label: 'Заморозка', tier: 'tier-freeze' };
    } else {
      rewards.push(activateXpBuff(2, 10));
      winCard = { icon: '⚡', label: 'x2 XP (10м)', tier: 'tier-buff' };
    }
  } else if (chest.rarity === 'rare') {
    if (roll < 50) {
      rewards.push(addStyleShard('rare'));
      winCard = { icon: '🧩', label: 'Осколок Редк.', tier: 'tier-rare' };
    } else if (roll < 60) {
      rewards.push(addStyleShard('epic'));
      winCard = { icon: '🔮', label: 'Осколок Эпик', tier: 'tier-epic' };
    } else if (roll < 85) {
      rewards.push(activateRadarBuff(10));
      winCard = { icon: '📡', label: 'Радар (10м)', tier: 'tier-buff' };
    } else {
      rewards.push(activateXpBuff(2, 10));
      winCard = { icon: '⚡', label: 'x2 XP (10м)', tier: 'tier-buff' };
    }
  } else if (chest.rarity === 'epic') {
    if (roll < 40) {
      rewards.push(addStyleShard('epic'));
      winCard = { icon: '🔮', label: 'Осколок Эпик', tier: 'tier-epic' };
    } else if (roll < 80) {
      rewards.push(activateRadarBuff(10));
      winCard = { icon: '📡', label: 'Радар (10м)', tier: 'tier-buff' };
    } else {
      rewards.push(activateRadarBuff(15));
      winCard = { icon: '🛰️', label: 'Радар (15м)', tier: 'tier-buff' };
    }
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

  if (winCard) {
    runChestRoulette(chest.rarity, winCard, rewards);
  } else {
    document.getElementById('rouletteWrap').style.display = 'none';
    document.getElementById('lootTitle').textContent = `${cfg.icon} Джекпот! Полный набор получен`;
    document.getElementById('lootItemsList').innerHTML = rewards.map(r => `<div class="loot-row">${r}</div>`).join('');
    document.getElementById('lootItemsList').style.display = 'flex';
    document.getElementById('lootClaimBtn').style.display = 'block';
    openModal('lootModal');
  }
}

// ==========================================
// 3. ЭНЕРГОСБЕРЕЖЕНИЕ, УЛЬТРА-РЕЖИМ И GPS
// ==========================================
function changeBatteryMode(mode) {
  state.batteryMode = mode;
  saveLocalState();
  applyBatteryModeUI();
  syncCloudProfileOnly(false);

  if (mode === 'ultra') {
    ultraWalkingActive = false;
    stopGpsWatcher();
    showToast('Ультра-режим: GPS выключен до старта прогулки');
  } else {
    startGpsWatcher();
    showToast(mode === 'saver' ? 'Включено энергосбережение фона' : 'Включён обычный режим');
  }
}

function applyBatteryModeUI() {
  const ultraBar = document.getElementById('ultraWalkBar');
  const dot = document.getElementById('gpsDot');
  if (state.batteryMode === 'ultra') {
    ultraBar.style.display = 'block';
    if (!ultraWalkingActive) {
      dot.classList.add('paused');
      document.getElementById('gpsStatus').textContent = 'Ультра-режим (GPS пауза)';
    }
  } else {
    ultraBar.style.display = 'none';
    dot.classList.remove('paused');
  }
}

function toggleUltraWalk() {
  const btn = document.getElementById('ultraWalkBtn');
  const dot = document.getElementById('gpsDot');
  if (!ultraWalkingActive) {
    ultraWalkingActive = true;
    btn.classList.add('recording');
    btn.textContent = '■ Завершить прогулку';
    dot.classList.remove('paused');
    startGpsWatcher();
    showToast('Прогулка запущена — GPS активен');
  } else {
    ultraWalkingActive = false;
    btn.classList.remove('recording');
    btn.textContent = '▶ Начать прогулку (Ультра-режим)';
    dot.classList.add('paused');
    document.getElementById('gpsStatus').textContent = 'Ультра-режим (GPS пауза)';
    stopGpsWatcher();
    syncCloudProfileOnly(true);
  }
}

function stopGpsWatcher() {
  if (gpsWatchId !== null && 'geolocation' in navigator) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
}

function startGpsWatcher() {
  if (state.batteryMode === 'ultra' && !ultraWalkingActive && !simMode) return;
  if (!('geolocation' in navigator)) return;
  stopGpsWatcher();

  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (simMode) return;
      const acc = pos.coords.accuracy || 50;

      if (!hasInitialGpsFix) {
        hasInitialGpsFix = true;
        currentPos = [pos.coords.latitude, pos.coords.longitude];
        playerMarker.setLatLng(currentPos);
        trailPoints = [currentPos];
        routeLine.setLatLngs(trailPoints);
        map.setView(currentPos, 16);
        revealAround(currentPos[0], currentPos[1], false, false);
        syncServerChestsWithin3Km(currentPos[0], currentPos[1]);
        refreshMapData(false);
        updateStatsUI();
        return;
      }

      if (acc > 65) return;

      // В режиме Энергосбережения при выключенном экране пишем только путь без отрисовки
      if (state.batteryMode === 'saver' && document.hidden) {
        recordBackgroundSaverPoint(pos.coords.latitude, pos.coords.longitude);
        return;
      }

      document.getElementById('gpsStatus').textContent = `${state.currentDistrict} (±${Math.round(acc)}м)`;
      updatePosition(pos.coords.latitude, pos.coords.longitude, false);
    },
    () => {
      if (!simMode) document.getElementById('gpsStatus').textContent = 'Ожидание GPS';
    },
    { enableHighAccuracy: true, maximumAge: 2500, timeout: 10000 }
  );
}

// Запись точек в энергосберегающем фоне (раскроется 1 входом при открытии приложения)
function recordBackgroundSaverPoint(lat, lng) {
  const dist = haversineMeters(currentPos[0], currentPos[1], lat, lng);
  if (dist < 6 || dist > 500) return;

  currentPos = [lat, lng];
  state.totalDist += dist;
  state.daily.distM += dist;
  state.xp += Math.round(dist * getActiveXpMultiplier());
  pendingBgPoints.push([lat, lng]);
  if (dist >= 12) checkRareChestProximityAlert(lat, lng);
  saveLocalState();
}

// При разворачивании приложения из фона — одним махом рисуем всё вокруг накопленного пути!
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    if (pendingBgPoints.length > 0) {
      const pts = [...pendingBgPoints];
      pendingBgPoints = [];
      pts.forEach(([la, ln], idx) => {
        revealAround(la, ln, true, idx < pts.length - 1);
        trailPoints.push([la, ln]);
        checkChestPickup(la, ln);
      });
      playerMarker.setLatLng(currentPos);
      routeLine.setLatLngs(trailPoints);
      checkLoopCapture();
      rebuildTerritoryFrontier();
      checkDailyGoalCompletion();
      updateStatsUI();
      showToast(`🔋 Отрисовано ${pts.length} точек из фонового пути`);
    }
    drawFogOfWar();
    renderChestsOnMap();
  }
});

function checkDailyGoalCompletion() {
  if (state.daily.date !== todayStr()) {
    state.daily = { date: todayStr(), distM: 0, districtPctGain: 0, buildings: 0, completed: false };
  }
  if (!state.daily.completed && (state.daily.distM >= 3000 || state.daily.districtPctGain >= 0.5 || state.daily.buildings >= 1)) {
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
  const chips = [`<div class="buff-chip">📍 ${state.currentDistrict}: ${getDistrictCompletionPct().toFixed(2)}%</div>`];

  if (state.mythicRadarShards >= 3) chips.push(`<div class="buff-chip">💎 Мифик-Радар ×1.5</div>`);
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
  renderChestsOnMap(); // Просроченные сундуки исчезают точно по таймеру
}, 5000);

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function updatePosition(lat, lng, isTeleport = false) {
  const prev = currentPos;
  const dist = haversineMeters(prev[0], prev[1], lat, lng);
  if (!isTeleport && dist < 4) return;

  currentPos = [lat, lng];
  playerMarker.setLatLng(currentPos);

  revealAround(lat, lng, !isTeleport, false);
  checkChestPickup(lat, lng);
  refreshMapData(false);

  if (!isTeleport && dist >= 4 && dist < 500) {
    state.totalDist += dist;
    state.daily.distM += dist;
    state.xp += Math.round(dist * getActiveXpMultiplier());
    checkDailyGoalCompletion();
    saveLocalState();

    if (dist >= 12) checkRareChestProximityAlert(lat, lng);

    trailPoints.push(currentPos);
    routeLine.setLatLngs(trailPoints);
    checkLoopCapture();
    throttledCloudSync();
  } else if (isTeleport) {
    trailPoints = [currentPos];
    routeLine.setLatLngs(trailPoints);
    syncServerChestsWithin3Km(lat, lng);
  }
  updateStatsUI();
}

function centerOnPlayer() { map.setView(currentPos, 17, { animate: true }); }

function updateStatsUI() {
  const distPct = getDistrictCompletionPct();
  document.getElementById('statDist').textContent = `${(state.totalDist / 1000).toFixed(2)} км`;
  document.getElementById('statObjects').textContent = `${state.capturedBuildings.length} / ${distPct.toFixed(1)}%`;
  const lvl = Math.max(1, Math.floor(state.xp / 500) + 1);
  document.getElementById('statLevel').textContent = `${lvl} LVL`;
  document.getElementById('streakCount').textContent = state.streakDays;
  document.getElementById('freezeCount').textContent = state.streakFreezes;

  const kmToday = (state.daily.distM / 1000).toFixed(2);
  const pctGainToday = state.daily.districtPctGain.toFixed(2);
  document.getElementById('dailyGoalLabel').textContent = `Сегодня: ${kmToday} / 3.00 км или +${pctGainToday}% / 0.50% района`;

  const pctDist = Math.min(100, (state.daily.distM / 3000) * 100);
  const pctArea = Math.min(100, (state.daily.districtPctGain / 0.5) * 100);
  const bestPct = state.daily.completed ? 100 : Math.max(pctDist, pctArea);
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
// 4. ПАСПОРТ РАЙОНОВ, СМЕНА ПАРОЛЯ И ЛИДЕРБОРД ПО ГОРОДАМ
// ==========================================
function handleHeaderUserClick() {
  if (userProfile) openProfileModal();
  else openModal('authModal');
}

function openProfileModal() {
  document.getElementById('profName').textContent = userProfile ? userProfile.username : 'Гость';
  document.getElementById('profCityBadge').textContent = `${state.currentCity} • ${state.currentDistrict}`;
  document.getElementById('profCityPct').textContent = `${getCityCompletionPct().toFixed(3)}%`;
  document.getElementById('profDistPct').textContent = `${getDistrictCompletionPct().toFixed(2)}%`;
  document.getElementById('lbModeSelect').value = String(state.leaderboardMode);
  document.getElementById('batteryModeSelect').value = state.batteryMode;

  document.getElementById('changePassSection').style.display = userProfile ? 'block' : 'none';
  document.getElementById('logoutBtn').style.display = userProfile ? 'inline-block' : 'none';

  const entries = Object.entries(state.visitedDistricts);
  document.getElementById('visitedCount').textContent = entries.length;

  const list = document.getElementById('visitedDistrictsList');
  if (!entries.length) {
    list.innerHTML = '<div class="dim-txt">Пройдись по улице, чтобы открыть первый район.</div>';
  } else {
    list.innerHTML = entries
      .map(([name, info]) => {
        const pct = Math.min(100, ((info.cells || 0) * CELL_AREA_KM2 / (info.areaKm2 || 6.6)) * 100);
        return { name, city: info.city || '', pct };
      })
      .sort((a, b) => b.pct - a.pct)
      .map(item => `
        <div class="visited-row">
          <div><b>${item.name}</b> <span class="dim-txt">(${item.city})</span></div>
          <span class="mono" style="color:var(--accent);font-weight:800;">${item.pct.toFixed(2)}%</span>
        </div>
      `).join('');
  }
  openModal('profileModal');
}

async function handleChangePassword(e) {
  e.preventDefault();
  if (!userProfile) return;
  const oldPass = document.getElementById('oldPassInp').value.trim();
  const newPass = document.getElementById('newPassInp').value.trim();

  const oldSecHash = await hashPasswordSecure(oldPass);
  const oldLegHash = btoa(unescape(encodeURIComponent(oldPass)));

  if (userProfile.password_hash !== oldSecHash && userProfile.password_hash !== oldLegHash) {
    return showToast('Старый пароль введён неверно');
  }

  const newSecHash = await hashPasswordSecure(newPass);
  const { error } = await sb.from('fw_profiles').update({ password_hash: newSecHash }).eq('id', userProfile.id);
  if (error) return showToast('Ошибка обновления: ' + error.message);

  userProfile.password_hash = newSecHash;
  document.getElementById('oldPassInp').value = '';
  document.getElementById('newPassInp').value = '';
  showToast('Пароль успешно изменён!');
}

function updateLeaderboardVisibility() {
  document.getElementById('lbHeaderBtn').style.display = state.leaderboardMode > 0 ? 'inline-block' : 'none';
}

function changeLeaderboardMode(mode) {
  state.leaderboardMode = mode;
  if (mode > 0) currentLbTab = mode;
  saveLocalState();
  updateLeaderboardVisibility();
  syncCloudProfileOnly(false);
  showToast(mode === 0 ? 'Лидерборд скрыт' : 'Рейтинг включён!');
}

async function openLeaderboard() {
  if (state.leaderboardMode === 0) return;
  currentLbTab = state.leaderboardMode;
  openModal('lbModal');

  const { data } = await sb
    .from('fw_profiles')
    .select('id, username, xp, current_city, city_pct, current_district, district_pct, visited_cities')
    .gt('leaderboard_mode', 0)
    .limit(100);

  cachedLbProfiles = data || [];
  await switchLbTab(currentLbTab);
}

// Собираем динамический список городов, где побывал хотя бы 1 публичный игрок
function populateLeaderboardCities() {
  const citiesSet = new Set();
  cachedLbProfiles.forEach(u => {
    if (u.current_city) citiesSet.add(u.current_city);
    if (u.visited_cities) Object.keys(u.visited_cities).forEach(c => citiesSet.add(c));
  });
  if (state.currentCity) citiesSet.add(state.currentCity);

  const sel = document.getElementById('lbCitySelect');
  const prevVal = sel.value || state.currentCity;
  sel.innerHTML = Array.from(citiesSet).map(c => `<option value="${c}">${c}</option>`).join('');
  if (citiesSet.has(prevVal)) sel.value = prevVal;
}

function renderCityLeaderboard(selectedCity) {
  const list = document.getElementById('lbList');
  const rows = cachedLbProfiles.map(u => {
    const cityInfo = u.visited_cities?.[selectedCity];
    let pct = 0;
    if (cityInfo) {
      const area = cityInfo.areaKm2 || CITY_AREAS_KM2[selectedCity] || 850;
      pct = Math.min(100, ((cityInfo.cells || 0) * CELL_AREA_KM2 / area) * 100);
    } else if (u.current_city === selectedCity) {
      pct = Number(u.city_pct || 0);
    }
    return { id: u.id, username: u.username, pct };
  }).sort((a, b) => b.pct - a.pct);

  list.innerHTML = rows.map((u, idx) => {
    const isMe = userProfile && u.id === userProfile.id;
    return `
      <div class="lb-row ${isMe ? 'me' : ''}">
        <div><b>#${idx + 1}</b> ${u.username}</div>
        <div class="mono" style="color:var(--accent);font-weight:700;">${selectedCity}: ${u.pct.toFixed(3)}%</div>
      </div>
    `;
  }).join('');
}

async function switchLbTab(tab) {
  currentLbTab = tab;
  [1, 2, 3].forEach(i => document.getElementById(`lbTab${i}`).classList.toggle('active', i === tab));
  const cityWrap = document.getElementById('lbCityFilterWrap');
  const list = document.getElementById('lbList');

  if (!cachedLbProfiles.length) {
    cityWrap.style.display = 'none';
    list.innerHTML = '<div class="dim-txt">Пока нет участников с открытым профилем.</div>';
    return;
  }

  if (tab === 2) {
    cityWrap.style.display = 'block';
    populateLeaderboardCities();
    renderCityLeaderboard(document.getElementById('lbCitySelect').value);
    return;
  }

  cityWrap.style.display = 'none';
  const sorted = [...cachedLbProfiles].sort((a, b) => tab === 1 ? (b.xp - a.xp) : (b.district_pct - a.district_pct));

  list.innerHTML = sorted.map((u, idx) => {
    const isMe = userProfile && u.id === userProfile.id;
    const rightVal = tab === 1
      ? `${Math.max(1, Math.floor((u.xp || 0) / 500) + 1)} LVL • ${u.xp || 0} XP`
      : `${u.current_district || 'Район'}: ${Number(u.district_pct || 0).toFixed(2)}%`;

    return `
      <div class="lb-row ${isMe ? 'me' : ''}">
        <div><b>#${idx + 1}</b> ${u.username}</div>
        <div class="mono" style="color:var(--accent);font-weight:700;">${rightVal}</div>
      </div>
    `;
  }).join('');
}

// Заметки
function openNoteModal() {
  if (!userProfile) {
    showToast('Войди в профиль, чтобы ставить заметки');
    return openModal('authModal');
  }
  openModal('noteModal');
}

function pickNoteIcon(btn) {
  document.querySelectorAll('.n-icon-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  selectedNoteIcon = btn.dataset.icon;
}

async function submitMapNote(e) {
  e.preventDefault();
  if (!userProfile) return;
  const text = document.getElementById('noteTextInp').value.trim();
  if (!text) return;

  const { error } = await sb.from('fw_notes').insert({
    user_id: userProfile.id,
    author_name: userProfile.username,
    icon: selectedNoteIcon,
    text,
    lat: currentPos[0],
    lng: currentPos[1]
  });

  if (error) return showToast('Ошибка заметки: ' + error.message);
  document.getElementById('noteTextInp').value = '';
  closeModal('noteModal');
  showToast('Заметка добавлена на карту!');
  loadMapNotes();
}

async function loadMapNotes() {
  const { data } = await sb.from('fw_notes').select('*').order('created_at', { ascending: false }).limit(100);
  if (!data || !map) return;

  noteMarkers.forEach(m => map.removeLayer(m));
  noteMarkers = [];

  data.forEach(n => {
    const icon = L.divIcon({
      className: '',
      html: `<div class="note-pin">${n.icon || '📍'}</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13]
    });
    const m = L.marker([n.lat, n.lng], { icon })
      .bindPopup(`<b>${n.icon} ${n.author_name}</b><br>${n.text}`)
      .addTo(map);
    noteMarkers.push(m);
  });
}

// ==========================================
// 5. ИНВЕНТАРЬ И СТИЛИ
// ==========================================
function openInventory() {
  document.getElementById('invFreezes').textContent = state.streakFreezes;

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
// 6. СИНХРОНИЗАЦИЯ С SUPABASE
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
    total_distance_m: Math.round(state.totalDist),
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
    captured_loops: state.capturedLoops,
    leaderboard_mode: state.leaderboardMode,
    battery_mode: state.batteryMode,
    current_city: state.currentCity,
    city_pct: Number(getCityCompletionPct().toFixed(3)),
    current_district: state.currentDistrict,
    district_pct: Number(getDistrictCompletionPct().toFixed(3)),
    visited_districts: state.visitedDistricts,
    visited_cities: state.visitedCities
  }).eq('id', userProfile.id);

  if (manual) showToast('Все данные сохранены в облако!');
}

// ==========================================
// 7. АДМИН-СИМУЛЯТОР @DEBOKIY
// ==========================================
function toggleAdminPanel() { document.getElementById('adminDrawer').classList.toggle('open'); }

function toggleSimMode(enabled) {
  simMode = enabled;
  if (enabled) {
    hasInitialGpsFix = true;
    document.getElementById('gpsStatus').textContent = 'SIMULATION';
    showToast('Симулятор GPS включён');
  } else {
    clearInterval(autoWalkInterval);
    autoWalkInterval = null;
    startGpsWatcher();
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
// 8. АВТОРИЗАЦИЯ
// ==========================================
async function initAuth() {
  const savedId = localStorage.getItem('sm_uid');
  if (savedId) {
    const { data } = await sb.from('fw_profiles').select('*').eq('id', savedId).maybeSingle();
    if (data) applyProfile(data);
  }
}

function logoutProfile() {
  localStorage.removeItem('sm_uid');
  userProfile = null;
  document.getElementById('authBtn').textContent = 'Войти';
  document.getElementById('adminBadge').style.display = 'none';
  document.getElementById('adminToggleBtn').style.display = 'none';
  closeModal('profileModal');
  showToast('Вышел из профиля');
}

function applyProfile(p) {
  userProfile = p;
  localStorage.setItem('sm_uid', p.id);
  document.getElementById('authBtn').textContent = p.username;

  if (Array.isArray(p.revealed_cells)) {
    p.revealed_cells.forEach(c => {
      // Переносим только клетки нового микро-формата или конвертируем аккуратно
      state.revealedCells.add(c);
    });
  }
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
  if (typeof p.leaderboard_mode === 'number') state.leaderboardMode = p.leaderboard_mode;
  if (p.battery_mode) state.batteryMode = p.battery_mode;
  if (p.visited_districts) state.visitedDistricts = { ...p.visited_districts, ...state.visitedDistricts };
  if (p.visited_cities) state.visitedCities = { ...p.visited_cities, ...state.visitedCities };
  if (p.active_style) applyThemeStyle(p.active_style);

  applyBatteryModeUI();
  rebuildTerritoryFrontier();
  updateLeaderboardVisibility();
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
  const secureHash = await hashPasswordSecure(password);
  const legacyHash = btoa(unescape(encodeURIComponent(password)));

  const { data: existing } = await sb.from('fw_profiles').select('*').ilike('username', username).maybeSingle();
  if (existing) {
    if (existing.password_hash !== secureHash && existing.password_hash !== legacyHash) {
      return showToast('Неверный пароль');
    }
    if (existing.password_hash === legacyHash) {
      await sb.from('fw_profiles').update({ password_hash: secureHash }).eq('id', existing.id);
    }
    applyProfile(existing);
    closeModal('authModal');
    return showToast(`С возвращением, ${existing.username}!`);
  }

  const isAdmin = username.toLowerCase().replace('@', '') === 'debokiy';
  const { data: created, error } = await sb.from('fw_profiles').insert({
    username,
    password_hash: secureHash,
    role: isAdmin ? 'admin' : 'user',
    total_distance_m: Math.round(state.totalDist),
    xp: state.xp,
    revealed_cells: Array.from(state.revealedCells),
    captured_buildings: state.capturedBuildings,
    visited_districts: state.visitedDistricts,
    visited_cities: state.visitedCities
  }).select().single();

  if (error) return showToast('Ошибка: ' + error.message);
  applyProfile(created);
  closeModal('authModal');
  showToast(isAdmin ? 'Админ-профиль @debokiy активирован!' : 'Профиль создан!');
}

window.addEventListener('DOMContentLoaded', () => {
  initMap();
  startGpsWatcher();
  initAuth();
});
