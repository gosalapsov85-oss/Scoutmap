/* ============================================================
   SCOUTMAP 1.0 — ПОЛНАЯ ЛОГИКА КЛИЕНТА
   ============================================================ */

// 1. ПОДКЛЮЧЕНИЕ SUPABASE
const SUPABASE_URL = "https://ykkupfmvyvpofjlfbayq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_72Kf3Dmwt_3Ccjb0JK2UBg_GvgzRUSZ";
const PRO_PRIVATE_CHANNEL_URL = "https://t.me/debokiyy"; // Закрытый канал Pro с опросами

const sb = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

// 2. КОНСТАНТЫ ИГРОВОГО БАЛАНСА
const CHEST_CONFIG = {
  MAX_COUNT: 25,          // Не больше 25 сундуков на зону 3 км
  ZONE_RADIUS_M: 3000,    // Радиус зоны 3 км
  MIN_PLAYER_DIST_M: 150, // Не ближе 150 м от игрока
  MIN_PAIR_DIST_M: 220,   // Антислипание между сундуками
  PICKUP_RADIUS_M: 28     // Радиус подбора
};

const CHEST_META = {
  common: { title: "Обычный сундук", chance: "60.5%", xp: 150 },
  rare: { title: "Редкий сундук", chance: "20%", xp: 300 },
  epic: { title: "Эпический сундук", chance: "9.5%", xp: 600 },
  legendary: { title: "Легендарный сундук", chance: "9.98%", xp: 1200 },
  mythic: { title: "Мифический сундук", chance: "0.02%", xp: 2500 }
};

const GPS_GUARD = {
  MAX_START_ACCURACY_M: 150, // Игнорировать мусорный фикс при старте (>150 м)
  MAX_JUMP_KM: 50,           // Блокировать телепорты (>50 км)
  GLITCH_SEGMENT_M: 450      // Порог прострела при очистке истории трека
};

const OVERPASS_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
];

const OSRM_MIRRORS = [
  "https://router.project-osrm.org/route/v1/foot",
  "https://routing.openstreetmap.de/routed-foot/route/v1/foot"
];

// SVG-иконка настоящего сундука с золотым замком
function getChestSvg(rarity) {
  const trimColors = {
    common: "#cbd5e1",
    rare: "#60a5fa",
    epic: "#c084fc",
    legendary: "#fbbf24",
    mythic: "#f87171"
  };
  const bodyColors = {
    common: "#6b4423",
    rare: "#1e3a8a",
    epic: "#581c87",
    legendary: "#92400e",
    mythic: "#7f1d1d"
  };
  const trim = trimColors[rarity] || trimColors.common;
  const body = bodyColors[rarity] || bodyColors.common;

  return `
    <svg width="20" height="18" viewBox="0 0 24 20" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="2" y="4" width="20" height="14" rx="3" fill="${body}" stroke="${trim}" stroke-width="2"/>
      <path d="M2 9H22" stroke="${trim}" stroke-width="2"/>
      <rect x="10" y="7" width="4" height="5" rx="1" fill="#fde047" stroke="#78350f" stroke-width="1"/>
    </svg>
  `;
}

// 3. ГЕНЕРАЦИЯ 45 СТИЛЕЙ (10+10+10+10+5)
const STYLE_CATALOG = (() => {
  const defs = [
    { rarity: "common", names: ["Изумрудный стандарт", "Сталь мегаполиса", "Утренний туман", "Хвойный след", "Песчаный двор", "Графит", "Мятный бриз", "Олива", "Серебряный контур", "Ночной асфальт"], colors: ["#10b981", "#64748b", "#94a3b8", "#22c55e", "#eab308", "#475569", "#2dd4bf", "#84cc16", "#cbd5e1", "#38bdf8"] },
    { rarity: "rare", names: ["Кобальт", "Лазурный берег", "Бирюзовый импульс", "Сапфировый вектор", "Ледяной радар", "Океанская глубина", "Небесный периметр", "Индиго", "Аквамарин", "Северное сияние"], colors: ["#3b82f6", "#0ea5e9", "#06b6d4", "#2563eb", "#7dd3fc", "#0284c7", "#60a5fa", "#4f46e5", "#14b8a6", "#34d399"] },
    { rarity: "epic", names: ["Неоновый киберпанк", "Аметист", "Фиолетовый шторм", "Ультрафиолет", "Маджента", "Королевский пурпур", "Плазменный след", "Орхидея", "Синтвейв", "Электрик"], colors: ["#a855f7", "#9333ea", "#7e22ce", "#c084fc", "#d946ef", "#8b5cf6", "#e879f9", "#ec4899", "#f43f5e", "#6366f1"] },
    { rarity: "legendary", names: ["Золото разведчика", "Солнечная корона", "Янтарный огонь", "Расплавленная лава", "Медный закат", "Имперский топаз", "Огненный вихрь", "Шафран", "Бронзовый бастион", "Звёздная пыль"], colors: ["#f59e0b", "#fbbf24", "#d97706", "#ea580c", "#f97316", "#eab308", "#dc2626", "#facc15", "#b45309", "#fde047"] },
    { rarity: "mythic", names: ["Алый абсолют", "Квантовый разлом", "Драконье сердце", "Хроматический спектр", "Абсолют Основателя"], colors: ["#ef4444", "#f43f5e", "#be123c", "#10b981", "#fbbf24"] }
  ];

  const list = [];
  let idx = 1;
  for (const group of defs) {
    group.names.forEach((name, i) => {
      list.push({
        id: `style_${idx++}`,
        name,
        rarity: group.rarity,
        color: group.colors[i]
      });
    });
  }
  return list;
})();

// 4. СОСТОЯНИЕ ИГРОКА (БЕЗ ЗАХАРДКОЖЕННОГО РАЙОНА ПРИ СТАРТЕ)
const DEFAULT_STATE = {
  username: "Гость",
  isAdmin: false,
  isPro: false,
  proUntil: null,
  proForever: false,
  xp: 0,
  totalKm: 0,
  todayKm: 0,
  todayDistrictPct: 0,
  lastActiveDate: new Date().toISOString().slice(0, 10),
  streak: 0,
  lastBrokenStreak: 0,
  streakRestoreUsedMonth: "",
  freezes: 0,
  equippedStyle: "style_1",
  unlockedStyles: ["style_1"],
  styleShards: { common: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 },
  trackPoints: [],
  buildingsCount: 0,
  districtName: "",
  districtPct: 0,
  notes: [],
  walksHistory: [],
  chests: [],
  layers: {
    fog: true,
    chests: true,
    track: true,
    buildings: true,
    notes: true
  },
  lastValidPos: null
};

let state = loadLocalState();
let map, playerMarker, trackPolyline, fogOverlayLayer, chestsLayer, notesLayer, navRouteLine;
let hasInitialFix = false;
let currentPos = null;
let currentWalkKm = 0;
let activeNavTarget = null;
let selectedChestForModal = null;
let selectedProPlan = { plan: "3 месяца", price: 130 };
let activeRarityTab = "common";

// 5. ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ПРОГРЕССА И PRO
function isProActive() {
  if (state.proForever) return true;
  if (!state.isPro || !state.proUntil) return false;
  return new Date(state.proUntil).getTime() > Date.now();
}

function getMaxFreezes() {
  return isProActive() ? 3 : 2;
}

// Прогрессивная шкала уровней: 1->2 = 2500 XP, каждый следующий +750 XP
function getXpForLevel(lvl) {
  return 2500 + (lvl - 1) * 750;
}

function computeLevelInfo(totalXp) {
  let lvl = 1;
  let rem = Math.max(0, Math.floor(totalXp));
  while (rem >= getXpForLevel(lvl)) {
    rem -= getXpForLevel(lvl);
    lvl++;
  }
  return {
    level: lvl,
    currentXp: rem,
    neededXp: getXpForLevel(lvl),
    pct: Math.min(100, Math.round((rem / getXpForLevel(lvl)) * 100))
  };
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function showToast(msg) {
  const box = document.getElementById("toast-container");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function saveLocalState() {
  localStorage.setItem("scoutmap_v1_state", JSON.stringify(state));
}

function loadLocalState() {
  try {
    const raw = localStorage.getItem("scoutmap_v1_state");
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      layers: { ...DEFAULT_STATE.layers, ...(parsed.layers || {}) },
      styleShards: { ...DEFAULT_STATE.styleShards, ...(parsed.styleShards || {}) }
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

// 6. ПРИОРИТЕТ СЕРВЕРОВ ДЛЯ PRO (ПАРАЛЛЕЛЬНЫЙ ОПРОС ЗЕРКАЛ)
async function fetchWithServerPriority(urls, options = {}) {
  if (isProActive() && urls.length > 1) {
    const controllers = urls.map(() => new AbortController());
    try {
      const result = await Promise.any(
        urls.map(async (url, idx) => {
          const res = await fetch(url, { ...options, signal: controllers[idx].signal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res;
        })
      );
      controllers.forEach(c => c.abort());
      return result;
    } catch {
      throw new Error("Все приоритетные серверы недоступны");
    }
  }

  for (const url of urls) {
    try {
      const res = await fetch(url, options);
      if (res.ok) return res;
    } catch {
      // следующее зеркало
    }
  }
  throw new Error("Серверы временно недоступны");
}

// 7. ИНИЦИАЛИЗАЦИЯ КАРТЫ (ТЁМНЫЙ OPENSTREETMAP БЕЗ API KEY REQUIRED И БЕЗ ЛИАНОЗОВО)
function initMap() {
  const hasSavedPos = Boolean(state.lastValidPos);
  const startCenter = hasSavedPos
    ? [state.lastValidPos.lat, state.lastValidPos.lng]
    : [55.7558, 37.6173]; // Нейтральный центр Москвы до получения GPS

  map = L.map("map", {
    zoomControl: false,
    attributionControl: false
  }).setView(startCenter, hasSavedPos ? 15 : 11);

  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    className: "dark-osm-tiles"
  }).addTo(map);

  fogOverlayLayer = L.layerGroup().addTo(map);
  chestsLayer = L.layerGroup().addTo(map);
  notesLayer = L.layerGroup().addTo(map);

  const activeStyle = STYLE_CATALOG.find(s => s.id === state.equippedStyle) || STYLE_CATALOG[0];
  trackPolyline = L.polyline(
    state.trackPoints.map(p => [p.lat, p.lng]),
    { color: activeStyle.color, weight: 5, opacity: 0.9 }
  ).addTo(map);

  playerMarker = L.circleMarker(startCenter, {
    radius: 8,
    fillColor: "#10b981",
    color: "#ffffff",
    weight: 3,
    fillOpacity: hasSavedPos ? 1 : 0
  }).addTo(map);

  map.on("click", e => {
    if (activeNavTarget === "AWAITING_MAP_CLICK") {
      startNavigationTo(e.latlng.lat, e.latlng.lng, "Точка на карте");
    }
  });

  renderAllLayers();
  startGpsWatcher();
}

// 8. ЗАЩИТА ОТ ДАЛЬНИХ GPS-ПРЫЖКОВ
function startGpsWatcher() {
  if (!("geolocation" in navigator)) {
    showToast("GPS не поддерживается устройством");
    return;
  }

  navigator.geolocation.watchPosition(
    pos => {
      const { latitude: lat, longitude: lng, accuracy } = pos.coords;
      const dot = document.getElementById("gps-status-dot");

      if (!hasInitialFix && accuracy > GPS_GUARD.MAX_START_ACCURACY_M) {
        dot.classList.remove("ok");
        return;
      }

      if (state.lastValidPos) {
        const jumpKm = haversineMeters(state.lastValidPos.lat, state.lastValidPos.lng, lat, lng) / 1000;
        if (jumpKm > GPS_GUARD.MAX_JUMP_KM) {
          dot.classList.remove("ok");
          showToast(`⚠️ Отсечён GPS-прыжок (${Math.round(jumpKm)} км)`);
          return;
        }
      }

      dot.classList.add("ok");
      handleValidPosition(lat, lng);
    },
    () => {
      document.getElementById("gps-status-dot").classList.remove("ok");
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
  );
}

function handleValidPosition(lat, lng) {
  currentPos = { lat, lng };
  playerMarker.setLatLng([lat, lng]);
  playerMarker.setStyle({ fillOpacity: 1 });

  if (!hasInitialFix) {
    hasInitialFix = true;
    map.setView([lat, lng], 16);
    updateDistrictInfo(lat, lng);
  }

  if (state.lastValidPos) {
    const distM = haversineMeters(state.lastValidPos.lat, state.lastValidPos.lng, lat, lng);
    if (distM >= 4 && distM <= 180) {
      const addKm = distM / 1000;
      state.totalKm += addKm;
      state.todayKm += addKm;
      currentWalkKm += addKm;
      state.xp += Math.round(distM * 0.5);
      state.trackPoints.push({ lat, lng, ts: Date.now() });
      trackPolyline.addLatLng([lat, lng]);
      checkDailyStreakCompletion();
    }
  }

  state.lastValidPos = { lat, lng };
  ensureChestsAroundPlayer(lat, lng);
  checkChestPickup(lat, lng);
  updateNavigationProgress(lat, lng);
  renderFogOverlay();
  updateHudUI();
  saveLocalState();
}

// 9. ОЧИСТКА СТАРЫХ GPS-ПРОСТРЕЛОВ И ПОЛНЫЙ СБРОС ТЕРРИТОРИИ
function cleanHistoricalGpsGlitches() {
  if (state.trackPoints.length < 2) {
    showToast("Прострелов в треке не найдено");
    return;
  }
  const cleaned = [state.trackPoints[0]];
  let removed = 0;

  for (let i = 1; i < state.trackPoints.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    const curr = state.trackPoints[i];
    const d = haversineMeters(prev.lat, prev.lng, curr.lat, curr.lng);
    if (d > GPS_GUARD.GLITCH_SEGMENT_M) {
      removed++;
    } else {
      cleaned.push(curr);
    }
  }

  state.trackPoints = cleaned;
  trackPolyline.setLatLngs(cleaned.map(p => [p.lat, p.lng]));
  renderFogOverlay();
  saveLocalState();
  showToast(`🧹 Очищено прострелов: ${removed}`);
}

function resetUserTerritory() {
  if (!confirm("Точно сбросить всю открытую территорию, туман, след и статистику районов?")) return;
  if (!confirm("Это действие необратимо (уровень и стили сохранятся). Продолжить?")) return;

  state.trackPoints = [];
  state.buildingsCount = 0;
  state.districtPct = 0;
  state.todayDistrictPct = 0;
  trackPolyline.setLatLngs([]);
  renderFogOverlay();
  updateHudUI();
  saveLocalState();
  syncStateToCloud();
  showToast("Территория полностью сброшена");
}

// 10. УМНЫЙ СПАВН СУНДУКОВ И КЛИКАБЕЛЬНОСТЬ
function ensureChestsAroundPlayer(lat, lng) {
  state.chests = state.chests.filter(
    c => haversineMeters(lat, lng, c.lat, c.lng) <= CHEST_CONFIG.ZONE_RADIUS_M + 500
  );

  let attempts = 0;
  while (state.chests.length < CHEST_CONFIG.MAX_COUNT && attempts < 200) {
    attempts++;
    const dist =
      CHEST_CONFIG.MIN_PLAYER_DIST_M +
      Math.random() * (CHEST_CONFIG.ZONE_RADIUS_M - CHEST_CONFIG.MIN_PLAYER_DIST_M);
    const angle = Math.random() * 2 * Math.PI;

    const dLat = (dist * Math.cos(angle)) / 111320;
    const dLng = (dist * Math.sin(angle)) / (111320 * Math.cos((lat * Math.PI) / 180));
    const candLat = lat + dLat;
    const candLng = lng + dLng;

    const farFromPlayer = haversineMeters(lat, lng, candLat, candLng) >= CHEST_CONFIG.MIN_PLAYER_DIST_M;
    const farFromOthers = state.chests.every(
      c => haversineMeters(c.lat, c.lng, candLat, candLng) >= CHEST_CONFIG.MIN_PAIR_DIST_M
    );

    if (farFromPlayer && farFromOthers) {
      state.chests.push({
        id: `chest_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        lat: candLat,
        lng: candLng,
        rarity: rollChestRarity()
      });
    }
  }

  renderChestsLayer();
}

// Точные шансы: 60.5% обычный, 20% редкий, 9.5% эпический, 9.98% легендарный, 0.02% мифический
function rollChestRarity() {
  const r = Math.random() * 100;
  if (r < 60.5) return "common";
  if (r < 80.5) return "rare";
  if (r < 90.0) return "epic";
  if (r < 99.98) return "legendary";
  return "mythic";
}

function openChestInfoModal(chest) {
  selectedChestForModal = chest;
  const meta = CHEST_META[chest.rarity] || CHEST_META.common;
  const needed = isProActive() ? 1 : 3;

  document.getElementById("chest-modal-icon").innerHTML = getChestSvg(chest.rarity);
  document.getElementById("chest-modal-title").textContent = meta.title;
  document.getElementById("chest-modal-chance").textContent = `Шанс появления: ${meta.chance}`;

  if (currentPos) {
    const dist = Math.round(haversineMeters(currentPos.lat, currentPos.lng, chest.lat, chest.lng));
    document.getElementById("chest-modal-dist").textContent = `${dist} м (~${Math.max(1, Math.round(dist / 80))} мин пешком)`;
  } else {
    document.getElementById("chest-modal-dist").textContent = "Определяется...";
  }

  document.getElementById("chest-modal-reward").textContent =
    isProActive()
      ? `+${meta.xp} XP или целый стиль (1/1 с Pro)`
      : `+${meta.xp} XP или осколок стиля (1/${needed})`;

  document.getElementById("modal-chest-info").classList.remove("hidden");
}

function checkChestPickup(lat, lng) {
  const remaining = [];
  let pickedAny = false;

  for (const chest of state.chests) {
    const d = haversineMeters(lat, lng, chest.lat, chest.lng);
    if (d <= CHEST_CONFIG.PICKUP_RADIUS_M) {
      pickedAny = true;
      openChestReward(chest);
    } else {
      remaining.push(chest);
    }
  }

  if (pickedAny) {
    state.chests = remaining;
    renderChestsLayer();
  }
}

function openChestReward(chest) {
  const meta = CHEST_META[chest.rarity] || CHEST_META.common;

  if (Math.random() < 0.15) {
    const maxF = getMaxFreezes();
    if (state.freezes < maxF) {
      state.freezes++;
      showToast(`🧊 Из сундука выпала Заморозка стрика (${state.freezes}/${maxF})!`);
      return;
    }
  }

  const needed = isProActive() ? 1 : 3;
  state.styleShards[chest.rarity] = (state.styleShards[chest.rarity] || 0) + 1;

  if (state.styleShards[chest.rarity] >= needed) {
    state.styleShards[chest.rarity] = 0;
    const lockedPool = STYLE_CATALOG.filter(
      s => s.rarity === chest.rarity && !state.unlockedStyles.includes(s.id)
    );
    if (lockedPool.length > 0) {
      const won = lockedPool[Math.floor(Math.random() * lockedPool.length)];
      state.unlockedStyles.push(won.id);
      showToast(`🎉 Открыт стиль (${meta.title}): «${won.name}»!`);
      return;
    }
  }

  state.xp += meta.xp;
  showToast(`✨ ${meta.title}: +${meta.xp} XP (${state.styleShards[chest.rarity]}/${needed} к стилю)`);
}

// 11. СТРИКИ, ЗАМОРОЗКИ (2 БЕЗ PRO / 3 С PRO) И ЭКСТРЕННОЕ ВОССТАНОВЛЕНИЕ
function handleDailyRollover() {
  const today = new Date().toISOString().slice(0, 10);
  if (state.lastActiveDate === today) return;

  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const completedYesterday = state.todayKm >= 3.0 || state.todayDistrictPct >= 0.5;

  if (state.lastActiveDate !== yesterday || !completedYesterday) {
    if (state.streak > 0) {
      if (state.freezes > 0) {
        state.freezes--;
        showToast(`🧊 Сработала заморозка! Серия ${state.streak} дн. сохранена`);
      } else {
        state.lastBrokenStreak = state.streak;
        state.streak = 0;
        showToast("💔 Серия дней прервалась. Владельцы Pro могут восстановить её в профиле");
      }
    }
  }

  state.todayKm = 0;
  state.todayDistrictPct = 0;
  state.lastActiveDate = today;
  saveLocalState();
}

function checkDailyStreakCompletion() {
  if (state.todayKm >= 3.0 || state.todayDistrictPct >= 0.5) {
    const today = new Date().toISOString().slice(0, 10);
    if (state.streakAwardedDate !== today) {
      state.streak++;
      state.streakAwardedDate = today;
      showToast(`🔥 Стрик продлён: ${state.streak} дн.!`);
    }
  }
}

function emergencyRestoreStreakPro() {
  if (!isProActive()) {
    showToast("Доступно только с подпиской ScoutMap Pro");
    return;
  }
  const currentMonth = new Date().toISOString().slice(0, 7);
  if (state.streakRestoreUsedMonth === currentMonth) {
    showToast("Экстренное восстановление уже использовано в этом месяце");
    return;
  }
  if (!state.lastBrokenStreak || state.lastBrokenStreak <= 0) {
    showToast("Нет сгоревшего стрика для восстановления");
    return;
  }

  state.streak = state.lastBrokenStreak;
  state.lastBrokenStreak = 0;
  state.streakRestoreUsedMonth = currentMonth;
  saveLocalState();
  syncStateToCloud();
  updateHudUI();
  showToast(`⚡ Стрик восстановлен до ${state.streak} дн.!`);
}

// 12. ОТРИСОВКА СЛОЁВ (КЛИКАБЕЛЬНЫЕ SVG-СУНДУКИ)
function renderAllLayers() {
  renderFogOverlay();
  renderChestsLayer();
  renderNotesLayer();
  trackPolyline.setStyle({ opacity: state.layers.track ? 0.9 : 0 });
}

function renderChestsLayer() {
  chestsLayer.clearLayers();
  if (!state.layers.chests) return;

  for (const c of state.chests) {
    const icon = L.divIcon({
      className: "",
      html: `<div class="chest-marker ${c.rarity}">${getChestSvg(c.rarity)}</div>`,
      iconSize: [36, 36],
      iconAnchor: [18, 18]
    });
    const marker = L.marker([c.lat, c.lng], { icon, interactive: true });
    marker.on("click", e => {
      L.DomEvent.stopPropagation(e);
      openChestInfoModal(c);
    });
    marker.addTo(chestsLayer);
  }
}

function renderFogOverlay() {
  fogOverlayLayer.clearLayers();
  if (!state.layers.fog) return;

  const step = Math.max(1, Math.floor(state.trackPoints.length / 250));
  for (let i = 0; i < state.trackPoints.length; i += step) {
    const p = state.trackPoints[i];
    L.circle([p.lat, p.lng], {
      radius: 45,
      stroke: false,
      fillColor: "#10b981",
      fillOpacity: 0.14
    }).addTo(fogOverlayLayer);
  }
}

function renderNotesLayer() {
  notesLayer.clearLayers();
  if (!state.layers.notes) return;

  for (const n of state.notes) {
    L.marker([n.lat, n.lng]).bindPopup(`📌 ${n.text}`).addTo(notesLayer);
  }
}

// 13. НАВИГАТОР С ВИБРО-ПОДСКАЗКАМИ НА ПОВОРОТАХ
async function startNavigationTo(destLat, destLng, label) {
  if (!currentPos) {
    showToast("Ожидаем GPS-позицию...");
    return;
  }
  activeNavTarget = { lat: destLat, lng: destLng, label, lastVibStep: -1 };
  document.getElementById("modal-nav").classList.add("hidden");
  document.getElementById("modal-chest-info").classList.add("hidden");
  document.getElementById("nav-banner").classList.remove("hidden");
  document.getElementById("nav-turn-text").textContent = `Маршрут: ${label}`;

  try {
    const urls = OSRM_MIRRORS.map(
      base => `${base}/${currentPos.lng},${currentPos.lat};${destLng},${destLat}?overview=full&geometries=geojson&steps=true`
    );
    const res = await fetchWithServerPriority(urls);
    const data = await res.json();
    const route = data.routes?.[0];
    if (!route) throw new Error("Маршрут не найден");

    const coords = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    if (navRouteLine) navRouteLine.remove();
    navRouteLine = L.polyline(coords, { color: "#38bdf8", weight: 5, dashArray: "8 8" }).addTo(map);
    activeNavTarget.steps = route.legs?.[0]?.steps || [];
    updateNavigationProgress(currentPos.lat, currentPos.lng);
  } catch {
    if (navRouteLine) navRouteLine.remove();
    navRouteLine = L.polyline(
      [[currentPos.lat, currentPos.lng], [destLat, destLng]],
      { color: "#38bdf8", weight: 4, dashArray: "6 6" }
    ).addTo(map);
    updateNavigationProgress(currentPos.lat, currentPos.lng);
  }
}

function updateNavigationProgress(lat, lng) {
  if (!activeNavTarget || activeNavTarget === "AWAITING_MAP_CLICK") return;
  const distM = Math.round(haversineMeters(lat, lng, activeNavTarget.lat, activeNavTarget.lng));
  const mins = Math.max(1, Math.round(distM / 80));
  document.getElementById("nav-dist-text").textContent = `Осталось: ${distM} м • ~${mins} мин`;

  if (activeNavTarget.steps) {
    activeNavTarget.steps.forEach((st, idx) => {
      const [mLng, mLat] = st.maneuver.location;
      if (haversineMeters(lat, lng, mLat, mLng) < 25 && activeNavTarget.lastVibStep !== idx) {
        activeNavTarget.lastVibStep = idx;
        if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
        document.getElementById("nav-turn-text").textContent = `Поворот: ${st.name || "далее по маршруту"}`;
      }
    });
  }

  if (distM < 20) {
    if (navigator.vibrate) navigator.vibrate([200, 100, 300]);
    showToast(`🏁 Вы прибыли: ${activeNavTarget.label}`);
    stopNavigation();
  }
}

function stopNavigation() {
  activeNavTarget = null;
  if (navRouteLine) {
    navRouteLine.remove();
    navRouteLine = null;
  }
  document.getElementById("nav-banner").classList.add("hidden");
}

// 14. ОПРЕДЕЛЕНИЕ РАЙОНА
async function updateDistrictInfo(lat, lng) {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=ru`
    );
    const data = await res.json();
    const addr = data.address || {};
    const district = addr.suburb || addr.city_district || addr.town || addr.city || "Район";
    state.districtName = district;
    updateHudUI();
  } catch {
    // Оставляем текущее название
  }
}

// 15. ОБНОВЛЕНИЕ ВСЕГО ИНТЕРФЕЙСА
function updateHudUI() {
  const pro = isProActive();
  const lvlInfo = computeLevelInfo(state.xp);
  const maxF = getMaxFreezes();

  document.getElementById("hud-username").textContent = state.username;

  if (state.districtName) {
    document.getElementById("hud-district-sub").textContent = `${state.districtName} (±25м)`;
    document.getElementById("district-banner-text").textContent =
      `${state.districtName}: ${state.districtPct.toFixed(2)}%`;
  } else {
    document.getElementById("hud-district-sub").textContent = "Определение локации...";
    document.getElementById("district-banner-text").textContent = "Определение района...";
  }

  document.getElementById("hud-pro-badge").classList.toggle("hidden", !pro);
  document.getElementById("profile-pro-badge").classList.toggle("hidden", !pro);
  document.getElementById("hud-adm-badge").classList.toggle("hidden", !state.isAdmin);
  document.getElementById("btn-open-admin").classList.toggle("hidden", !state.isAdmin);

  document.getElementById("stat-total-km").textContent = `${state.totalKm.toFixed(2)} км`;
  document.getElementById("stat-buildings-district").textContent =
    `${state.buildingsCount} / ${state.districtPct.toFixed(1)}%`;
  document.getElementById("stat-level").textContent = `${lvlInfo.level} LVL`;

  document.getElementById("profile-lvl-title").textContent = `Уровень ${lvlInfo.level}`;
  document.getElementById("profile-xp-text").textContent =
    `${lvlInfo.currentXp.toLocaleString("ru-RU")} / ${lvlInfo.neededXp.toLocaleString("ru-RU")} XP`;
  document.getElementById("profile-xp-bar").style.width = `${lvlInfo.pct}%`;

  document.getElementById("profile-streak-days").textContent = `${state.streak} дн.`;
  document.getElementById("profile-freezes-count").textContent = `${Math.min(state.freezes, maxF)}/${maxF}`;
  const todayPct = Math.min(100, Math.round(Math.max(state.todayKm / 3.0, state.todayDistrictPct / 0.5) * 100));
  document.getElementById("streak-today-progress").textContent =
    `${state.todayKm.toFixed(2)} / 3.00 км (${state.todayDistrictPct.toFixed(2)}%)`;
  document.getElementById("streak-today-bar").style.width = `${todayPct}%`;

  const canRestore = pro && state.lastBrokenStreak > 0 && state.streak === 0;
  document.getElementById("btn-pro-restore-streak").classList.toggle("hidden", !canRestore);

  const proStatusEl = document.getElementById("profile-pro-status");
  if (state.proForever) {
    proStatusEl.textContent = "Активна НАВСЕГДА 🏆 (вы на Доске почёта)";
  } else if (pro) {
    proStatusEl.textContent = `Активна до ${new Date(state.proUntil).toLocaleDateString("ru-RU")}`;
  } else {
    proStatusEl.textContent = "Не активна — 1 сундук = 1 стиль с Pro";
  }

  const channelBtn = document.getElementById("btn-pro-channel");
  channelBtn.href = PRO_PRIVATE_CHANNEL_URL;
  channelBtn.classList.toggle("hidden", !pro);

  const srvPill = document.getElementById("pro-server-status");
  srvPill.textContent = pro
    ? "⚡ Приоритетный канал Pro: Активен (параллельные серверы)"
    : "⏳ Канал серверов: Стандартная очередь";

  document.getElementById("styles-unlocked-count").textContent = state.unlockedStyles.length;
  document.getElementById("style-shard-rule").textContent = pro
    ? "👑 Pro: 1 сундук = 1 стиль"
    : "3 осколка = 1 стиль";
  renderStylesGrid();
  renderWalksHistory();
}

function renderStylesGrid() {
  const grid = document.getElementById("styles-grid");
  grid.innerHTML = "";
  const items = STYLE_CATALOG.filter(s => s.rarity === activeRarityTab);

  for (const st of items) {
    const unlocked = state.unlockedStyles.includes(st.id);
    const equipped = state.equippedStyle === st.id;
    const card = document.createElement("div");
    card.className = `style-item ${unlocked ? "" : "locked"} ${equipped ? "equipped" : ""}`;
    card.innerHTML = `
      <span>${unlocked ? "" : "🔒 "}${st.name}</span>
      <span class="style-swatch" style="background:${st.color}"></span>
    `;
    card.onclick = () => {
      if (!unlocked) {
        showToast("Откройте стиль из сундука соответствующей редкости");
        return;
      }
      state.equippedStyle = st.id;
      trackPolyline.setStyle({ color: st.color });
      saveLocalState();
      updateHudUI();
      showToast(`Применён стиль: ${st.name}`);
    };
    grid.appendChild(card);
  }
}

function renderWalksHistory() {
  const list = document.getElementById("walks-history-list");
  if (!state.walksHistory.length) {
    list.innerHTML = `<div class="muted-text small-desc">Завершённых прогулок пока нет</div>`;
    return;
  }
  list.innerHTML = state.walksHistory
    .slice(-10)
    .reverse()
    .map(
      w => `<div class="honor-row"><span>🚶 ${w.date} • ${w.km.toFixed(2)} км</span><strong>+${w.xp} XP</strong></div>`
    )
    .join("");
}

// 16. SUPABASE: СИНХРОНИЗАЦИЯ, ДОСКА ПОЧЁТА И АДМИН-ИНСТРУМЕНТЫ
async function syncStateToCloud() {
  if (!sb || state.username === "Гость") return;
  try {
    await sb.from("profiles").upsert(
      {
        username: state.username,
        xp: state.xp,
        total_km: state.totalKm,
        streak: state.streak,
        freezes: state.freezes,
        state_json: state,
        updated_at: new Date().toISOString()
      },
      { onConflict: "username" }
    );
  } catch {
    // Тихий фоновый режим
  }
}

async function loginOrRegisterUser() {
  const uname = document.getElementById("auth-username").value.trim();
  const pwd = document.getElementById("auth-password").value.trim();
  if (!uname) {
    showToast("Введите никнейм");
    return;
  }

  state.username = uname;
  if (uname.toLowerCase() === "debokiy") state.isAdmin = true;

  if (sb) {
    const { data } = await sb.from("profiles").select("*").ilike("username", uname).maybeSingle();
    if (data) {
      if (data.password_hash && data.password_hash !== pwd) {
        showToast("Неверный пароль");
        return;
      }
      state.isAdmin = Boolean(data.is_admin || uname.toLowerCase() === "debokiy");
      state.isPro = Boolean(data.is_pro);
      state.proUntil = data.pro_until;
      state.proForever = Boolean(data.pro_forever);
      if (data.pro_compensation_msg) {
        showToast(`🎁 ${data.pro_compensation_msg}`);
        await sb.from("profiles").update({ pro_compensation_msg: null }).eq("id", data.id);
      }
    } else {
      await sb.from("profiles").insert({
        username: uname,
        password_hash: pwd,
        is_admin: state.isAdmin,
        xp: state.xp,
        total_km: state.totalKm,
        state_json: state
      });
    }
  }

  saveLocalState();
  updateHudUI();
  updateProBuyLink();
  showToast(`Вы вошли как ${state.username}`);
}

async function loadHonorBoard() {
  const list = document.getElementById("honor-board-list");
  if (!sb) {
    list.innerHTML = `<div class="honor-row"><span>👑 debokiy</span><strong>Основатель • Навсегда</strong></div>`;
    return;
  }
  const { data } = await sb.from("pro_honor_board").select("*").limit(30);
  if (!data || !data.length) {
    list.innerHTML = `<div class="muted-text small-desc">Станьте первым на Доске почёта с тарифом «Навсегда»!</div>`;
    return;
  }
  list.innerHTML = data
    .map(
      (row, idx) =>
        `<div class="honor-row"><span>#${idx + 1} 👑 <strong>${row.username}</strong></span><span>${Number(row.total_km || 0).toFixed(1)} км</span></div>`
    )
    .join("");
}

async function loadLeaderboard() {
  const list = document.getElementById("leaderboard-list");
  if (!sb) {
    list.innerHTML = `<div class="honor-row"><span>${state.username}</span><strong>${state.totalKm.toFixed(2)} км</strong></div>`;
    return;
  }
  const { data } = await sb
    .from("profiles")
    .select("username, total_km, is_pro, pro_forever")
    .order("total_km", { ascending: false })
    .limit(20);

  if (data) {
    list.innerHTML = data
      .map(
        (u, i) =>
          `<div class="honor-row"><span>#${i + 1} ${u.pro_forever || u.is_pro ? "👑 " : ""}${u.username}</span><strong>${Number(u.total_km || 0).toFixed(2)} км</strong></div>`
      )
      .join("");
  }
}

// 17. ПРИВЯЗКА СОБЫТИЙ ИНТЕРФЕЙСА
function updateProBuyLink() {
  const btn = document.getElementById("btn-buy-pro-tg");
  const text = encodeURIComponent(
    `Привет! Хочу купить ScoutMap Pro (${selectedProPlan.plan} — ${selectedProPlan.price} ₽). Мой ник: ${state.username}`
  );
  btn.href = `https://t.me/debokiyy?text=${text}`;
  btn.textContent = `Оформить «${selectedProPlan.plan} — ${selectedProPlan.price} ₽» в Telegram (@debokiyy)`;
}

function bindEvents() {
  document.querySelectorAll("[data-close]").forEach(btn => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.dataset.close).classList.add("hidden");
    });
  });

  // Кнопка маршрута из карточки нажатого сундука
  document.getElementById("btn-chest-route").onclick = () => {
    if (!selectedChestForModal) return;
    const meta = CHEST_META[selectedChestForModal.rarity] || CHEST_META.common;
    startNavigationTo(selectedChestForModal.lat, selectedChestForModal.lng, meta.title);
  };

  document.getElementById("btn-open-layers").onclick = () =>
    document.getElementById("layers-popover").classList.toggle("hidden");

  document.getElementById("btn-open-profile").onclick = () => {
    updateHudUI();
    document.getElementById("modal-profile").classList.remove("hidden");
  };

  document.getElementById("btn-open-pro").onclick = () => {
    updateProBuyLink();
    loadHonorBoard();
    document.getElementById("modal-pro").classList.remove("hidden");
  };

  document.getElementById("btn-profile-to-pro").onclick = () => {
    document.getElementById("modal-profile").classList.add("hidden");
    updateProBuyLink();
    loadHonorBoard();
    document.getElementById("modal-pro").classList.remove("hidden");
  };

  document.getElementById("btn-open-admin").onclick = () =>
    document.getElementById("modal-admin").classList.remove("hidden");

  document.getElementById("btn-open-friends").onclick = () => {
    loadLeaderboard();
    document.getElementById("modal-friends").classList.remove("hidden");
  };

  document.getElementById("profile-streak-toggle").onclick = e => {
    if (e.target.id === "btn-pro-restore-streak") return;
    document.getElementById("profile-streak-details").classList.toggle("hidden");
  };

  document.getElementById("btn-pro-restore-streak").onclick = emergencyRestoreStreakPro;

  document.querySelectorAll(".tariff-card").forEach(card => {
    card.onclick = () => {
      document.querySelectorAll(".tariff-card").forEach(c => c.classList.remove("selected"));
      card.classList.add("selected");
      selectedProPlan = { plan: card.dataset.plan, price: Number(card.dataset.price) };
      updateProBuyLink();
    };
  });

  document.getElementById("btn-adm-grant-pro").onclick = async () => {
    const target = document.getElementById("adm-pro-user").value.trim();
    const dur = document.getElementById("adm-pro-duration").value;
    if (!target) return showToast("Укажите ник игрока");

    const isForever = dur === "forever";
    const days = isForever ? 0 : Number(dur);

    if (sb) {
      await sb.rpc("admin_grant_pro", {
        target_username: target,
        add_days: days,
        make_forever: isForever,
        note: isForever ? "Активирован Pro Навсегда!" : `Активирован Pro на ${days} дн.`
      });
    }
    if (target.toLowerCase() === state.username.toLowerCase()) {
      state.isPro = true;
      state.proForever = isForever;
      state.proUntil = isForever ? null : new Date(Date.now() + days * 86400000).toISOString();
      saveLocalState();
      updateHudUI();
    }
    showToast(`👑 Pro выдан игроку ${target}`);
  };

  document.getElementById("btn-adm-compensate").onclick = async () => {
    const days = Number(document.getElementById("adm-comp-days").value || 0);
    const target = document.getElementById("adm-comp-target").value.trim();
    const reason = document.getElementById("adm-comp-reason").value.trim() || "Сбой серверов";
    if (days <= 0) return showToast("Укажите количество дней");

    if (sb) {
      if (target) {
        await sb.rpc("admin_grant_pro", {
          target_username: target,
          add_days: days,
          make_forever: false,
          note: `Компенсация +${days} дн.: ${reason}`
        });
        showToast(`🎁 Начислено +${days} дн. игроку ${target}`);
      } else {
        const { data: count } = await sb.rpc("admin_compensate_all_pro", {
          add_days: days,
          reason_msg: reason
        });
        showToast(`🎁 Компенсация +${days} дн. начислена всем активным Pro (${count || 0} чел.)`);
      }
    } else {
      showToast(`Локальный тест: +${days} дн. начислено`);
    }
  };

  const layerMap = [
    ["toggle-fog", "fog"],
    ["toggle-chests", "chests"],
    ["toggle-track", "track"],
    ["toggle-buildings", "buildings"],
    ["toggle-notes", "notes"]
  ];
  layerMap.forEach(([elId, key]) => {
    const el = document.getElementById(elId);
    el.checked = state.layers[key];
    el.onchange = () => {
      state.layers[key] = el.checked;
      saveLocalState();
      renderAllLayers();
    };
  });

  document.querySelectorAll("#styles-rarity-tabs .tab-btn").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#styles-rarity-tabs .tab-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      activeRarityTab = btn.dataset.rarity;
      renderStylesGrid();
    };
  });

  document.getElementById("btn-center-me").onclick = () => {
    if (currentPos) map.setView([currentPos.lat, currentPos.lng], 16);
    else showToast("Ожидаем сигнал GPS...");
  };

  document.getElementById("btn-clean-glitches").onclick = cleanHistoricalGpsGlitches;
  document.getElementById("btn-reset-territory").onclick = resetUserTerritory;

  document.getElementById("btn-add-note").onclick = () => {
    if (!currentPos) return showToast("Нет GPS-координат");
    const text = prompt("Текст личной заметки в этой точке:");
    if (!text) return;
    state.notes.push({ id: Date.now(), lat: currentPos.lat, lng: currentPos.lng, text });
    saveLocalState();
    renderNotesLayer();
    showToast("📌 Заметка сохранена");
  };

  document.getElementById("btn-open-nav").onclick = () =>
    document.getElementById("modal-nav").classList.remove("hidden");

  document.getElementById("btn-stop-nav").onclick = stopNavigation;

  document.getElementById("btn-nav-nearest-chest").onclick = () => {
    if (!currentPos || !state.chests.length) return showToast("Сундуков поблизости нет");
    const nearest = [...state.chests].sort(
      (a, b) =>
        haversineMeters(currentPos.lat, currentPos.lng, a.lat, a.lng) -
        haversineMeters(currentPos.lat, currentPos.lng, b.lat, b.lng)
    )[0];
    const meta = CHEST_META[nearest.rarity] || CHEST_META.common;
    startNavigationTo(nearest.lat, nearest.lng, meta.title);
  };

  document.getElementById("btn-nav-search").onclick = async () => {
    const q = document.getElementById("nav-search-input").value.trim();
    if (!q) {
      activeNavTarget = "AWAITING_MAP_CLICK";
      document.getElementById("modal-nav").classList.add("hidden");
      showToast("Нажмите на любую точку на карте");
      return;
    }
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}&limit=1`
      );
      const list = await res.json();
      if (!list.length) return showToast("Адрес не найден");
      startNavigationTo(Number(list[0].lat), Number(list[0].lon), q);
    } catch {
      showToast("Ошибка поиска адреса");
    }
  };

  document.getElementById("btn-login").onclick = loginOrRegisterUser;
  document.getElementById("btn-sync-now").onclick = async () => {
    await syncStateToCloud();
    showToast("☁️ Прогресс синхронизирован");
  };
}

// 18. ЗАПУСК ПРИЛОЖЕНИЯ
window.addEventListener("DOMContentLoaded", () => {
  handleDailyRollover();
  initMap();
  bindEvents();
  updateHudUI();
  setInterval(syncStateToCloud, isProActive() ? 20000 : 45000);
});
