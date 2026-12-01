const SUPABASE_URL = 'https://ykkupfmvyvpofjlfbayq.supabase.co';
const SUPABASE_KEY = 'Sb_publishable_72Kf3Dmwt_3Ccjb0JK2UBg_GvgzRUSZ';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// Стартовая точка по умолчанию (Лианозово / Москва, если GPS еще не поймал)
let currentPos = [55.8985, 37.5750];
let map, playerMarker, routeLine;
let isWalking = false;
let walkPoints = [];
let walkDistance = 0;
let walkStartTime = 0;

// Множество открытых ячеек тумана войны ("latGrid_lngGrid")
let revealedCells = new Set(JSON.parse(localStorage.getItem('unfog_cells') || '[]'));
let totalDistanceAllTime = Number(localStorage.getItem('unfog_dist') || 0);
let userProfile = null;

// Переменные админ-симулятора
let simMode = false;
let simStepMeters = 25;
let autoWalkInterval = null;
let watchId = null;

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.style.display = 'none'; }, 2800);
}

function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

// ==========================================
// 1. КАРТА И ТУМАН ВОЙНЫ (CANVAS OVERLAY)
// ==========================================
function initMap() {
  map = L.map('map', { zoomControl: false, attributionControl: false }).setView(currentPos, 16);

  // Тёмная стильная подложка CartoDB Dark Matter
  L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 19
  }).addTo(map);

  const icon = L.divIcon({ className: 'player-beacon', iconSize: [18, 18], iconAnchor: [9, 9] });
  playerMarker = L.marker(currentPos, { icon }).addTo(map);
  routeLine = L.polyline([], { color: '#10b981', weight: 4, opacity: 0.9 }).addTo(map);

  // Админ-телепорт по клику на карту
  map.on('click', (e) => {
    if (simMode && document.getElementById('tapTeleportCheck')?.checked) {
      updatePosition(e.latlng.lat, e.latlng.lng, true);
      showToast('Телепорт в выбранную точку');
    }
  });

  map.on('move zoom resize', drawFogOfWar);
  window.addEventListener('resize', resizeFogCanvas);
  resizeFogCanvas();
  revealAround(currentPos[0], currentPos[1]);
  updateStatsUI();
}

function resizeFogCanvas() {
  const c = document.getElementById('fogCanvas');
  c.width = window.innerWidth;
  c.height = window.innerHeight;
  drawFogOfWar();
}

// Квантование координат в сетку ~35 метров для облачного хранения тумана
function cellKey(lat, lng) {
  const latIdx = Math.floor(lat / 0.00032);
  const lngIdx = Math.floor(lng / 0.00055);
  return `${latIdx}_${lngIdx}`;
}

function cellCenter(key) {
  const [latIdx, lngIdx] = key.split('_').map(Number);
  return [(latIdx + 0.5) * 0.00032, (lngIdx + 0.5) * 0.00055];
}

function revealAround(lat, lng) {
  // Открываем центральную ячейку и соседние вокруг игрока (радиус ~65м)
  const baseLat = Math.floor(lat / 0.00032);
  const baseLng = Math.floor(lng / 0.00055);
  let added = false;
  for (let dLat = -1; dLat <= 1; dLat++) {
    for (let dLng = -1; dLng <= 1; dLng++) {
      const k = `${baseLat + dLat}_${baseLng + dLng}`;
      if (!revealedCells.has(k)) {
        revealedCells.add(k);
        added = true;
      }
    }
  }
  if (added) {
    localStorage.setItem('unfog_cells', JSON.stringify(Array.from(revealedCells)));
  }
  drawFogOfWar();
}

function drawFogOfWar() {
  if (!map) return;
  const canvas = document.getElementById('fogCanvas');
  const ctx = canvas.getContext('2d');

  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(6, 9, 15, 0.84)'; // Плотный ночной туман
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Вырезаем открытые области в тумане
  ctx.globalCompositeOperation = 'destination-out';
  const zoom = map.getZoom();
  const radiusPx = Math.max(14, Math.pow(2, zoom - 15) * 44);

  revealedCells.forEach(key => {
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
// 2. GPS-ТРЕКИНГ И ДИСТАНЦИЯ
// ==========================================
function startRealGPS() {
  if (!('geolocation' in navigator)) {
    document.getElementById('gpsStatus').textContent = 'GPS недоступен';
    return;
  }
  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (simMode) return;
      document.getElementById('gpsStatus').textContent = `GPS точный (±${Math.round(pos.coords.accuracy)}м)`;
      updatePosition(pos.coords.latitude, pos.coords.longitude, false);
    },
    () => {
      if (!simMode) document.getElementById('gpsStatus').textContent = 'Ожидание сигнала GPS';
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

  if (isWalking) {
    const dist = haversineMeters(prev[0], prev[1], lat, lng);
    if (!isTeleport && dist > 1 && dist < 500) {
      walkDistance += dist;
      totalDistanceAllTime += dist;
      localStorage.setItem('unfog_dist', totalDistanceAllTime);
    }
    walkPoints.push(currentPos);
    routeLine.setLatLngs(walkPoints);
  }
  updateStatsUI();
}

function centerOnPlayer() {
  map.setView(currentPos, 17, { animate: true });
}

function updateStatsUI() {
  const shownMeters = isWalking ? walkDistance : totalDistanceAllTime;
  document.getElementById('statDist').textContent = `${(shownMeters / 1000).toFixed(2)} км`;
  document.getElementById('statCells').textContent = revealedCells.size;
  const lvl = Math.max(1, Math.floor(revealedCells.size / 15) + 1);
  document.getElementById('statLevel').textContent = `${lvl} LVL`;
}

// ==========================================
// 3. СТАРТ / ФИНИШ ПРОГУЛКИ И СОХРАНЕНИЕ В SUPABASE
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
    showToast('Прогулка началась! Туман рассеивается');
  } else {
    isWalking = false;
    btn.classList.remove('recording');
    btn.textContent = '▶ Начать прогулку';
    const durSec = Math.round((Date.now() - walkStartTime) / 1000);
    await syncCloudProgress(walkDistance, durSec, walkPoints);
    updateStatsUI();
  }
}

async function syncCloudProgress(distM, durSec, points) {
  if (!userProfile) {
    return showToast('Сохранено локально (войди для облака)');
  }
  await sb.from('fw_profiles').update({
    total_distance_m: totalDistanceAllTime,
    total_steps: Math.round(totalDistanceAllTime / 0.75),
    revealed_cells: Array.from(revealedCells)
  }).eq('id', userProfile.id);

  if (distM >= 10) {
    await sb.from('fw_walks').insert({
      user_id: userProfile.id,
      title: `Вылазка ${(distM / 1000).toFixed(2)} км`,
      distance_m: Math.round(distM),
      duration_sec: durSec,
      points
    });
  }
  showToast('Маршрут и туман сохранены в облако!');
}

// ==========================================
// 4. АДМИН-СИМУЛЯТОР ДЛЯ @DEBOKIY
// ==========================================
function toggleAdminPanel() {
  document.getElementById('adminDrawer').classList.toggle('open');
}

function toggleSimMode(enabled) {
  simMode = enabled;
  if (enabled) {
    document.getElementById('gpsStatus').textContent = 'SIMULATION MODE (ADMIN)';
    showToast('Симулятор GPS активен');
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
  // 1 метр ~ 0.000009 градуса широты
  const stepDeg = simStepMeters * 0.000009;
  const newLat = currentPos[0] + dLatDir * stepDeg;
  const newLng = currentPos[1] + dLngDir * (stepDeg * 1.7);
  updatePosition(newLat, newLng, false);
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
// 5. АВТОРИЗАЦИЯ И ОБЛАЧНЫЙ ПРОФИЛЬ
// ==========================================
async function initAuth() {
  const savedId = localStorage.getItem('unfog_uid');
  if (savedId) {
    const { data } = await sb.from('fw_profiles').select('*').eq('id', savedId).maybeSingle();
    if (data) applyProfile(data);
  }
}

function applyProfile(p) {
  userProfile = p;
  localStorage.setItem('unfog_uid', p.id);
  document.getElementById('authBtn').textContent = p.username;

  // Объединяем облачный туман с локальным
  if (Array.isArray(p.revealed_cells)) {
    p.revealed_cells.forEach(c => revealedCells.add(c));
    localStorage.setItem('unfog_cells', JSON.stringify(Array.from(revealedCells)));
  }
  totalDistanceAllTime = Math.max(totalDistanceAllTime, Number(p.total_distance_m || 0));
  drawFogOfWar();
  updateStatsUI();

  // Включаем админку для @debokiy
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
    total_distance_m: totalDistanceAllTime,
    revealed_cells: Array.from(revealedCells)
  }).select().single();

  if (error) return showToast('Ошибка: ' + error.message);
  applyProfile(created);
  closeModal('authModal');
  showToast(isAdmin ? 'Админ-профиль @debokiy активирован!' : 'Профиль создан!');
}

async function openHistory() {
  const list = document.getElementById('historyList');
  if (!userProfile) {
    list.innerHTML = '<p style="font-size:12px;color:var(--dim);">Войди в аккаунт, чтобы видеть облачную историю прогулок.</p>';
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
