"use strict";
const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const placeholder = "/static/img/favicon.svg";
const safeImage = value => {
  try { const url = new URL(value); return url.protocol === "https:" ? url.href : placeholder; } catch { return placeholder; }
};
const validAnime = item => item && Number.isSafeInteger(item.id) && item.id > 0 && typeof item.title === "string";
const readSaved = () => {
  try { const data = JSON.parse(localStorage.getItem("animex-shortlist-v3") || "[]"); return Array.isArray(data) ? data.filter(validAnime).slice(0, 100) : []; } catch { return []; }
};
let saved = readSaved();
const compare = new Map();
let results = [], currentSort = "trending", query = "", page = 1, hasNext = false, loading = false, controller, activeView = "discover", heroIndex = 0, spotlight = [];
let toastTimer;
const filterForm = $("filters");
const tabs = [...filterForm.querySelectorAll("[data-sort]")];
const filterToggle = $("filter-toggle");
filterToggle.addEventListener("click", () => {
  const open = filterToggle.getAttribute("aria-expanded") !== "true";
  filterToggle.setAttribute("aria-expanded", open); $("filter-options").classList.toggle("expanded", open);
  updateFilterLabel();
});
function updateFilterLabel() {
  const count = [...new FormData(filterForm)].filter(([,v]) => v).length;
  filterToggle.textContent = "Filters" + (count ? " (" + count + ")" : "") + (filterToggle.getAttribute("aria-expanded") === "true" ? " ▴" : " ▾");
}
document.addEventListener("error", e => {
  if (e.target instanceof HTMLImageElement && !e.target.src.endsWith(placeholder)) e.target.src = placeholder;
}, true);

const fmt = value => (value || "Anime").replaceAll("_", " ");
const score = item => Number.isFinite(item.score) ? (item.score / 10).toFixed(1) : "—";
function toast(message) {
  $("toast").textContent = message; $("toast").hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2700);
}
async function fetchJSON(url, signal) {
  const res = await fetch(url, { signal });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed. Try again.");
  return data;
}
function card(item) {
  const liked = saved.some(x => x.id === item.id), selected = compare.has(item.id);
  const url = "/anime/" + item.id;
  const facts = [item.season_year, fmt(item.format), item.episodes ? item.episodes + " eps" : null].filter(Boolean).join(" · ");
  return `<article class="ax-card" data-id="${item.id}"><a class="ax-card-cover" href="${url}" aria-label="View ${esc(item.title)}"><img src="${esc(safeImage(item.image))}" alt="" loading="lazy" decoding="async" width="200" height="300"><span class="ax-card-score">★ ${esc(score(item))}</span></a><a class="ax-card-name" href="${url}" title="${esc(item.title)}">${esc(item.title)}</a><span class="ax-card-meta">${esc(facts)}</span><div class="ax-card-actions"><button aria-pressed="${liked}" data-action="save" type="button">${liked ? "♥ Saved" : "♡ Save"}</button><button aria-pressed="${selected}" data-action="compare" type="button">${selected ? "✓ Added" : "＋ Compare"}</button></div></article>`;
}
function updateSavedUI() {
  $("saved-count").textContent = saved.length;
  if (activeView === "shortlist") {
    $("shortlist-grid").innerHTML = saved.length ? saved.map(card).join("") : '<div class="ax-empty">Nothing saved yet. Discover anime and tap Save to build your shortlist.</div>';
    $("shortlist-status").textContent = saved.length + (saved.length === 1 ? " saved title" : " saved titles");
  }
  document.querySelectorAll(".ax-card").forEach(el => {
    const id = Number(el.dataset.id), liked = saved.some(x => x.id === id), selected = compare.has(id);
    const save = el.querySelector("[data-action=save]"), cmp = el.querySelector("[data-action=compare]");
    if (save) { save.setAttribute("aria-pressed", liked); save.textContent = liked ? "♥ Saved" : "♡ Save"; }
    if (cmp) { cmp.setAttribute("aria-pressed", selected); cmp.textContent = selected ? "✓ Added" : "＋ Compare"; }
  });
  $("compare-bar").hidden = compare.size === 0;
  $("compare-count").textContent = compare.size + "/3 selected";
  $("compare-open").disabled = compare.size < 2;
}
function onCardAction(e) {
  const button = e.target.closest("button[data-action]");
  if (!button) return;
  const id = Number(button.closest("[data-id]").dataset.id);
  const item = results.find(x => x.id === id) || saved.find(x => x.id === id) || compare.get(id);
  if (!item) return;
  if (button.dataset.action === "save") {
    if (saved.some(x => x.id === id)) saved = saved.filter(x => x.id !== id);
    else if (saved.length >= 100) { toast("Your shortlist is full. Remove a title first."); return; }
    else saved = [item, ...saved];
    try { localStorage.setItem("animex-shortlist-v3", JSON.stringify(saved)); }
    catch { toast("Browser storage is unavailable. Changes may not survive a reload."); }
  } else {
    if (compare.has(id)) compare.delete(id);
    else if (compare.size >= 3) { toast("Compare up to three anime at a time."); return; }
    else compare.set(id, item);
  }
  updateSavedUI();
}
$("anime-grid").addEventListener("click", onCardAction);
$("shortlist-grid").addEventListener("click", onCardAction);
$("compare-clear").addEventListener("click", () => { compare.clear(); updateSavedUI(); });
$("compare-open").addEventListener("click", () => {
  const rows = [...compare.values()];
  $("compare-grid").innerHTML = `<div class="ax-compare-grid" style="--count:${rows.length}">${rows.map(a => `<article class="ax-compare-item"><a href="/anime/${a.id}"><img src="${esc(safeImage(a.image))}" alt="" loading="lazy"><h3>${esc(a.title)}</h3></a><dl><dt>Score</dt><dd>${esc(score(a))}/10</dd><dt>Episodes</dt><dd>${esc(a.episodes ?? "Unknown")}</dd><dt>Year</dt><dd>${esc(a.season_year ?? "Unknown")}</dd><dt>Format</dt><dd>${esc(fmt(a.format))}</dd><dt>Status</dt><dd>${esc(fmt(a.status))}</dd><dt>Genres</dt><dd>${esc((a.genres || []).join(", ") || "Not listed")}</dd></dl></article>`).join("")}</div>`;
  $("compare-dialog").showModal();
});
$("compare-close").addEventListener("click", () => $("compare-dialog").close());
function showHero() {
  const item = spotlight[heroIndex];
  if (!item) return;
  $("hero-image").style.backgroundImage = `url("${safeImage(item.banner || item.image).replace(/["\\\n\r]/g, encodeURIComponent)}")`;
  $("hero-title").textContent = item.title;
  $("hero-kicker").textContent = "SPOTLIGHT";
  $("hero-meta").textContent = [item.season_year, fmt(item.format), item.score ? "★ " + score(item) + "/10" : null, ...(item.genres || []).slice(0, 3)].filter(Boolean).join("  ·  ");
  $("hero-link").href = "/anime/" + item.id; $("hero-link").textContent = "View anime →";
  $("hero-index").textContent = (heroIndex + 1) + " / " + spotlight.length;
  $("hero-next").disabled = spotlight.length < 2;
}
$("hero-next").addEventListener("click", () => { heroIndex = (heroIndex + 1) % spotlight.length; showHero(); });
function resetHero() {
  spotlight = []; heroIndex = 0;
  $("hero-image").style.backgroundImage = "";
  $("hero-title").textContent = "Your next great story.";
  $("hero-meta").textContent = "Explore the anime universe, find something new and make it yours.";
  $("hero-kicker").textContent = "ANIMEX / DISCOVER";
  $("hero-link").href = "#trending"; $("hero-link").textContent = "Explore anime →";
  $("hero-next").disabled = true; $("hero-index").textContent = "";
}
function filterParams(nextPage) {
  const params = new URLSearchParams({sort: currentSort, page: String(nextPage)});
  if (query) params.set("q", query);
  for (const [key, value] of new FormData(filterForm)) if (value) params.set(key, value);
  return params;
}
function syncURL() {
  const params = filterParams(1); params.delete("page");
  if (params.get("sort") === "trending") params.delete("sort");
  history.replaceState(null, "", location.pathname + (params.size ? "?" + params : "") + location.hash);
}
function updateTabs() {
  tabs.forEach(b => { b.classList.toggle("active", b.dataset.sort === currentSort); b.setAttribute("aria-pressed", b.dataset.sort === currentSort); });
  filterForm.elements.status.disabled = currentSort === "upcoming";
  if (currentSort === "upcoming") filterForm.elements.status.value = "";
  updateFilterLabel();
  $("results-title").textContent = query ? 'Search: ' + query : "Discover anime";
}
async function loadDiscovery(append = false) {
  if (append && (loading || !hasNext)) return;
  controller?.abort();
  const request = new AbortController(); controller = request;
  loading = true; const nextPage = append ? page + 1 : 1;
  $("retry").hidden = true; $("load-more").hidden = true;
  $("anime-grid").setAttribute("aria-busy", "true");
  $("status").textContent = append ? "Loading more titles…" : "Finding anime…";
  if (!append) { page = 1; hasNext = false; results = []; $("anime-grid").innerHTML = '<div class="ax-skeleton" aria-hidden="true"></div>'.repeat(12); }
  updateTabs(); syncURL();
  try {
    const data = await fetchJSON("/api/discover?" + filterParams(nextPage), request.signal);
    if (controller !== request) return;
    const items = Array.isArray(data.results) ? data.results.filter(validAnime) : [];
    const unique = items.filter(item => !results.some(x => x.id === item.id));
    results = [...results, ...unique]; page = nextPage; hasNext = Boolean(data.has_next);
    if (append) $("anime-grid").insertAdjacentHTML("beforeend", unique.map(card).join(""));
    else $("anime-grid").innerHTML = results.length ? results.map(card).join("") : '<div class="ax-empty">No anime matches these filters. Try changing your search or resetting filters.</div>';
    $("status").textContent = results.length + (results.length === 1 ? " title shown" : " titles shown");
    if (!append) { spotlight = results.filter(x => x.banner || x.image).slice(0, 5); heroIndex = 0; spotlight.length ? showHero() : resetHero(); }
    $("load-more").hidden = !hasNext;
  } catch (error) {
    if (error.name === "AbortError" || controller !== request) return;
    if (!append) { $("anime-grid").innerHTML = ""; resetHero(); }
    $("status").textContent = error.message; $("retry").hidden = false;
    $("retry").dataset.append = String(append);
  } finally {
    if (controller === request) { loading = false; $("anime-grid").setAttribute("aria-busy", "false"); updateSavedUI(); }
  }
}
function resetFilters() {
  filterForm.reset(); query = ""; $("search-input").value = ""; currentSort = "trending";
  loadDiscovery();
}
$("reset-filters").addEventListener("click", resetFilters);
$("filters").addEventListener("submit", e => e.preventDefault());
filterForm.addEventListener("change", () => loadDiscovery());
tabs.forEach(button => button.addEventListener("click", () => { currentSort = button.dataset.sort; loadDiscovery(); }));
$("search-form").addEventListener("submit", e => {
  e.preventDefault(); query = $("search-input").value.trim(); currentSort = query ? "search" : "trending";
  navigate("discover"); location.hash = "trending"; loadDiscovery();
  $("trending").scrollIntoView({ block:"start" });
});
$("load-more").addEventListener("click", () => loadDiscovery(true));
$("retry").addEventListener("click", e => loadDiscovery(e.target.dataset.append === "true"));
$("surprise").addEventListener("click", () => {
  if (!results.length) { navigate("discover"); toast("Load some anime to find a surprise pick."); return; }
  location.href = "/anime/" + results[Math.floor(Math.random() * results.length)].id;
});
document.addEventListener("keydown", e => {
  if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "") && !e.metaKey && !e.ctrlKey && !$("compare-dialog").open) { e.preventDefault(); $("search-input").focus(); }
});

// UTC date windows and local episode display.
const iso = d => d.toISOString().slice(0, 10);
const today = () => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
let week = today(), calendarPage = 1, calendarData = [], calendarHasNext = false, calendarLoading = false, calendarController;
function renderCalendar() {
  const groups = new Map();
  for (const item of calendarData) {
    const date = new Date(item.airing_at * 1000);
    const day = date.toLocaleDateString(undefined, { weekday:"long", month:"short", day:"numeric" });
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(`<a class="ax-release" href="/anime/${item.anime.id}"><img src="${esc(safeImage(item.anime.image))}" alt="" loading="lazy"><div><strong>${esc(item.anime.title)}</strong><small>Episode ${esc(item.episode)}</small></div><time datetime="${date.toISOString()}">${esc(date.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"}))}</time></a>`);
  }
  $("calendar-grid").innerHTML = groups.size ? [...groups].map(([day, items]) => `<section class="ax-calendar-day"><h3>${esc(day)}</h3>${items.join("")}</section>`).join("") : '<div class="ax-empty">No releases were returned for this page. Try a different week or load more.</div>';
}
async function loadCalendar(append = false) {
  if (append && (calendarLoading || !calendarHasNext)) return;
  calendarController?.abort(); const request = new AbortController(); calendarController = request; calendarLoading = true;
  const nextPage = append ? calendarPage + 1 : 1;
  const end = new Date(week.getTime() + 6 * 86400000);
  $("week-range").textContent = iso(week) + " — " + iso(end) + " UTC";
  $("week-prev").disabled = week.getTime() - 7 * 86400000 < today().getTime() - 90 * 86400000;
  $("week-next").disabled = week.getTime() + 7 * 86400000 > today().getTime() + 90 * 86400000;
  $("calendar-status").textContent = "Loading releases…"; $("calendar-more").hidden = true; $("calendar-retry").hidden = true;
  if (!append) { calendarData = []; calendarPage = 1; calendarHasNext = false; $("calendar-grid").innerHTML = ""; }
  try {
    const data = await fetchJSON("/api/calendar?start=" + iso(week) + "&page=" + nextPage, request.signal);
    if (calendarController !== request) return;
    const key = x => x.anime.id + ":" + x.episode + ":" + x.airing_at;
    const existing = new Set(calendarData.map(key));
    calendarData = [...calendarData, ...(data.results || []).filter(x => validAnime(x.anime) && Number.isFinite(x.airing_at) && !existing.has(key(x)))].sort((a,b) => a.airing_at-b.airing_at);
    calendarPage = nextPage; calendarHasNext = Boolean(data.has_next); renderCalendar();
    $("calendar-status").textContent = calendarData.length + " releases loaded"; $("calendar-more").hidden = !calendarHasNext;
  } catch (error) {
    if (error.name === "AbortError" || calendarController !== request) return;
    $("calendar-status").textContent = error.message; $("calendar-retry").hidden = false; $("calendar-retry").dataset.append = String(append);
  } finally { if (calendarController === request) calendarLoading = false; }
}
$("week-prev").addEventListener("click", () => { week = new Date(week.getTime()-7*86400000); loadCalendar(); });
$("week-next").addEventListener("click", () => { week = new Date(week.getTime()+7*86400000); loadCalendar(); });
$("week-today").addEventListener("click", () => { week = today(); loadCalendar(); });
$("calendar-more").addEventListener("click", () => loadCalendar(true));
$("calendar-retry").addEventListener("click", e => loadCalendar(e.target.dataset.append === "true"));

function navigate(view) {
  const previous = activeView; activeView = view;
  ["discover","calendar","shortlist"].forEach(name => { $(name + "-view").hidden = name !== view; });
  document.querySelectorAll("[data-view]").forEach(link => {
    link.classList.toggle("active", link.dataset.view === view);
    if (link.dataset.view === view) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  });
  if (view === "calendar" && previous !== "calendar") loadCalendar();
  if (view === "shortlist") updateSavedUI();
  if (view !== previous) window.scrollTo(0, 0);
}
function hashView() { return location.hash === "#calendar" ? "calendar" : location.hash === "#shortlist" ? "shortlist" : "discover"; }
document.querySelectorAll("[data-view]").forEach(link => link.addEventListener("click", () => navigate(link.dataset.view)));
window.addEventListener("hashchange", () => navigate(hashView()));
window.addEventListener("storage", e => { if (e.key === "animex-shortlist-v3") { saved = readSaved(); updateSavedUI(); } });
const params = new URLSearchParams(location.search);
query = (params.get("q") || "").slice(0, 100); $("search-input").value = query;
const requestedSort = params.get("sort");
currentSort = tabs.some(b => b.dataset.sort === requestedSort) ? requestedSort : query ? "search" : "trending";
for (const select of filterForm.querySelectorAll("select")) {
  const requested = params.get(select.name); if ([...select.options].some(o => o.value === requested)) select.value = requested;
}
navigate(hashView()); updateSavedUI(); loadDiscovery();
(async () => {
  try { if (window.AnimeXAuth?.ready && await window.AnimeXAuth.session()) { $("auth-nav").href = "/library"; $("auth-nav").textContent = "My account ↗"; } } catch {}
})();
