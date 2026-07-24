// ============================================================
// CONFIG — edit these two lines for your repo, then push.
// Use the RAW github URL, e.g.:
// https://raw.githubusercontent.com/<user>/<repo>/main/alumni.xlsx
// ============================================================
const CONFIG = {
  EXCEL_URL: "alumni.xlsx",           // path or raw GitHub URL to the spreadsheet
  CACHE_URL: "geocode-cache.json",    // committed cache file (pre-warmed lookups)
  GEOCODE_DELAY_MS: 1100              // Nominatim allows ~1 request/sec — don't lower this
};

const LOCAL_CACHE_KEY = "alumniAtlas_geocodeCache_v1";

let map, markersLayer;
let allRows = [];            // raw parsed rows
let cityGroups = {};         // key -> { city, country, lat, lng, rows: [] }
let geocodeCache = {};       // "city|country" -> {lat, lng} | null

// ---------- boot ----------

document.addEventListener("DOMContentLoaded", init);

async function init() {
  initMap();
  wireUI();
  setStatus("Loading spreadsheet…");

  try {
    allRows = await loadExcel(CONFIG.EXCEL_URL);
  } catch (err) {
    console.error(err);
    setStatus("Could not load " + CONFIG.EXCEL_URL + " — check CONFIG.EXCEL_URL in script.js");
    return;
  }

  if (!allRows.length) {
    setStatus("Spreadsheet loaded but no rows were found.");
    return;
  }

  populateFilterOptions(allRows);
  groupByCity(allRows);

  setStatus("Loading geocode cache…");
  await loadCaches();

  setStatus("Locating cities…");
  await geocodeMissingCities();

  setStatus("");
  renderMarkers();
  updateStatline(allRows, cityGroups);
}

// ---------- map ----------

function initMap() {
  map = L.map("map", { zoomControl: true, worldCopyJump: true }).setView([20, 10], 2);
  L.tileLayer(
    "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    {
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      subdomains: "abcd",
      maxZoom: 19
    }
  ).addTo(map);

  markersLayer = L.markerClusterGroup({
    maxClusterRadius: 55,
    spiderfyOnMaxZoom: true,
    showCoverageOnHover: false,
    iconCreateFunction: clusterIcon
  });
  map.addLayer(markersLayer);
}

// Cluster badge shows the total number of alumni across every pin it's
// hiding (not just how many cities), so zooming out never loses the count.
function clusterIcon(cluster) {
  const total = cluster.getAllChildMarkers()
    .reduce((sum, m) => sum + (m.alumniCount || 0), 0);

  let sizeClass = "";
  if (total >= 50) sizeClass = " huge";
  else if (total >= 10) sizeClass = " large";

  return L.divIcon({
    className: "",
    html: `<div class="alumni-cluster${sizeClass}">${total}</div>`,
    iconSize: [42, 42],
    iconAnchor: [21, 21]
  });
}

// ---------- excel ----------

async function loadExcel(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Fetch failed: " + res.status);
  const buf = await res.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const json = XLSX.utils.sheet_to_json(sheet, { defval: "" });

  return json.map(r => normalizeRow(r)).filter(r => r.city);
}

function pick(row, ...keys) {
  for (const k of Object.keys(row)) {
    const norm = k.trim().toLowerCase();
    if (keys.includes(norm)) return String(row[k]).trim();
  }
  return "";
}

function normalizeRow(r) {
  return {
    name: pick(r, "name"),
    city: pick(r, "city"),
    country: pick(r, "country"),
    campus: pick(r, "campus attended", "campus"),
    year: pick(r, "year graduated", "year"),
    major: pick(r, "major"),
    fieldOfStudy: pick(r, "field of study", "field", "fieldofstudy")
  };
}

// ---------- filters ----------

function populateFilterOptions(rows) {
  fillSelect("filterCampus", uniqueSorted(rows.map(r => r.campus)));
  fillSelect("filterYear", uniqueSorted(rows.map(r => r.year)));
  fillSelect("filterMajor", uniqueSorted(rows.map(r => r.major)));
}

function uniqueSorted(arr) {
  return [...new Set(arr.filter(Boolean))].sort();
}

function fillSelect(id, values) {
  const sel = document.getElementById(id);
  values.forEach(v => {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    sel.appendChild(opt);
  });
}

function currentFilters() {
  return {
    campus: document.getElementById("filterCampus").value,
    year: document.getElementById("filterYear").value,
    major: document.getElementById("filterMajor").value
  };
}

function applyFilters(rows) {
  const f = currentFilters();
  return rows.filter(r =>
    (!f.campus || r.campus === f.campus) &&
    (!f.year || r.year === f.year) &&
    (!f.major || r.major === f.major)
  );
}

// ---------- grouping ----------

function cityKey(city, country) {
  return (city.toLowerCase().trim()) + "|" + (country.toLowerCase().trim());
}

function groupByCity(rows) {
  cityGroups = {};
  rows.forEach(r => {
    const key = cityKey(r.city, r.country);
    if (!cityGroups[key]) {
      cityGroups[key] = { city: r.city, country: r.country, lat: null, lng: null, rows: [] };
    }
    cityGroups[key].rows.push(r);
  });
}

// ---------- geocode cache ----------

async function loadCaches() {
  geocodeCache = {};
  try {
    const res = await fetch(CONFIG.CACHE_URL);
    if (res.ok) {
      Object.assign(geocodeCache, await res.json());
    }
  } catch (e) {
    console.warn("No committed cache found, starting fresh.", e);
  }
  try {
    const local = JSON.parse(localStorage.getItem(LOCAL_CACHE_KEY) || "{}");
    Object.assign(geocodeCache, local);
  } catch (e) { /* ignore */ }
}

function saveLocalCache() {
  try {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(geocodeCache));
  } catch (e) { /* storage full or unavailable — non-fatal */ }
}

async function geocodeMissingCities() {
  const keys = Object.keys(cityGroups);
  const toLookUp = keys.filter(k => !(k in geocodeCache));

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const cached = geocodeCache[key];
    if (cached) {
      cityGroups[key].lat = cached.lat;
      cityGroups[key].lng = cached.lng;
    }
  }

  for (let i = 0; i < toLookUp.length; i++) {
    const key = toLookUp[i];
    const group = cityGroups[key];
    setStatus(`Locating cities… (${i + 1}/${toLookUp.length}) ${group.city}`);

    const coords = await geocodeCity(group.city, group.country);
    geocodeCache[key] = coords; // may be null if not found — cached to avoid retrying every load
    if (coords) {
      group.lat = coords.lat;
      group.lng = coords.lng;
    }
    saveLocalCache();

    if (i < toLookUp.length - 1) {
      await sleep(CONFIG.GEOCODE_DELAY_MS);
    }
  }
}

async function geocodeCity(city, country) {
  const q = encodeURIComponent([city, country].filter(Boolean).join(", "));
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${q}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.length) return null;
    return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
  } catch (e) {
    console.warn("Geocode failed for", city, country, e);
    return null;
  }
}

function sleep(ms) { return new Promise(res => setTimeout(res, ms)); }

// ---------- rendering ----------

function renderMarkers() {
  markersLayer.clearLayers();
  const filtered = applyFilters(allRows);

  // re-group the filtered set so pin counts reflect active filters
  const filteredGroups = {};
  filtered.forEach(r => {
    const key = cityKey(r.city, r.country);
    if (!filteredGroups[key]) filteredGroups[key] = [];
    filteredGroups[key].push(r);
  });

  Object.keys(filteredGroups).forEach(key => {
    const base = cityGroups[key];
    if (!base || base.lat == null) return; // not geocoded
    const rows = filteredGroups[key];
    const count = rows.length;

    const icon = L.divIcon({
      className: "",
      html: `<div class="alumni-pin${count >= 10 ? " large" : ""}">${count}</div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });

    const marker = L.marker([base.lat, base.lng], { icon });
    marker.alumniCount = count;
    marker.on("click", () => showLedger(base.city, base.country, rows));
    markersLayer.addLayer(marker);
  });

  updateStatline(filtered, filteredGroups);
}

function updateStatline(rows, groups) {
  document.getElementById("statPeople").textContent = rows.length;
  document.getElementById("statCities").textContent = Object.keys(groups).length;
  const countries = new Set(rows.map(r => r.country).filter(Boolean));
  document.getElementById("statCountries").textContent = countries.size;
}

// ---------- ledger card ----------

function tally(rows, field) {
  const counts = {};
  rows.forEach(r => {
    const v = r[field] || "—";
    counts[v] = (counts[v] || 0) + 1;
  });
  return Object.entries(counts).sort((a, b) => b[1] - a[1]);
}

function showLedger(city, country, rows) {
  document.getElementById("ledgerCity").textContent = `${city}, ${country}`;
  document.getElementById("ledgerTotal").textContent = rows.length;

  fillLedgerList("ledgerCampus", tally(rows, "campus"));
  fillLedgerList("ledgerYear", tally(rows, "year"));
  fillLedgerList("ledgerMajor", tally(rows, "major"));
  fillLedgerList("ledgerFieldOfStudy", tally(rows, "fieldOfStudy"));

  document.getElementById("ledgerCard").classList.remove("hidden");
}

function fillLedgerList(id, entries) {
  const ul = document.getElementById(id);
  ul.innerHTML = "";
  entries.forEach(([label, count]) => {
    const li = document.createElement("li");
    li.innerHTML = `<span>${label}</span><span>${count}</span>`;
    ul.appendChild(li);
  });
}

// ---------- UI wiring ----------

function wireUI() {
  document.getElementById("closeLedger").addEventListener("click", () => {
    document.getElementById("ledgerCard").classList.add("hidden");
  });

  ["filterCampus", "filterYear", "filterMajor"].forEach(id => {
    document.getElementById(id).addEventListener("change", renderMarkers);
  });

  document.getElementById("resetFilters").addEventListener("click", () => {
    ["filterCampus", "filterYear", "filterMajor"].forEach(id => {
      document.getElementById(id).value = "";
    });
    renderMarkers();
  });

  document.getElementById("downloadCache").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(geocodeCache, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "geocode-cache.json";
    a.click();
  });
}

function setStatus(msg) {
  document.getElementById("statusMsg").textContent = msg;
}
