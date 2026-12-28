"use strict";
const $ = id => document.getElementById(id), auth = window.AnimeXAuth;
const grid = $("library-grid"), statusBox = $("library-status");
let items = [], filter = "all", busy = new Set(), loaded = false;
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const img = v => { try { const url = new URL(v); return url.protocol === "https:" ? url.href : "/static/img/favicon.svg"; } catch { return "/static/img/favicon.svg"; } };
document.addEventListener("error", e=>{if(e.target instanceof HTMLImageElement && !e.target.src.endsWith("/static/img/favicon.svg")) e.target.src="/static/img/favicon.svg";},true);
const statuses = {watching:"Watching",completed:"Completed",plan_to_watch:"Plan to watch",on_hold:"On hold",dropped:"Dropped"};
async function request(url, options) {
  const res = await auth.apiFetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data;
}
function stats() {
  $("stat-total").textContent = items.length;
  $("stat-watching").textContent = items.filter(x => x.status === "watching").length;
  $("stat-completed").textContent = items.filter(x => x.status === "completed").length;
  $("stat-favorites").textContent = items.filter(x => x.is_favorite).length;
  $("stat-episodes").textContent = items.reduce((n, x) => n + (Number(x.progress) || 0), 0);
}
function markup(item) {
  const id = Number(item.anime_id), pending = busy.has(id);
  return `<article class="ax-library-card" data-id="${id}" data-busy="${pending}"><a href="/anime/${id}"><img class="ax-library-poster" src="${esc(img(item.image))}" alt="" loading="lazy"></a><div class="ax-library-body"><h3><a href="/anime/${id}">${esc(item.title)}</a></h3><select aria-label="Watch status for ${esc(item.title)}" data-status ${pending?"disabled":""}>${Object.entries(statuses).map(([k,v]) => `<option value="${k}" ${item.status===k?"selected":""}>${v}</option>`).join("")}</select><p class="ax-progress-line">Episodes logged: <strong>${esc(item.progress || 0)}</strong></p><div class="ax-library-actions"><button class="ax-secondary" data-action="plus" type="button" ${pending||item.progress>=10000?"disabled":""}>+1 episode</button><button class="ax-secondary" data-action="minus" type="button" ${pending||!item.progress?"disabled":""}>−1</button><button class="ax-secondary" data-action="favorite" aria-pressed="${Boolean(item.is_favorite)}" type="button" ${pending?"disabled":""}>${item.is_favorite?"♥":"♡"} Favourite</button><button class="ax-text ax-danger" data-action="remove" type="button" ${pending?"disabled":""}>Remove</button></div></div></article>`;
}
function render() {
  if(!loaded) return;
  const search = $("library-search").value.trim().toLowerCase();
  const shown = items.filter(x => (filter === "all" || (filter === "favorites" ? x.is_favorite : x.status === filter)) && (!search || String(x.title).toLowerCase().includes(search)));
  const sort = $("library-sort").value;
  if(sort === "title") shown.sort((a,b) => String(a.title).localeCompare(String(b.title)));
  else if(sort === "progress") shown.sort((a,b) => (b.progress || 0)-(a.progress || 0));
  else shown.sort((a,b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
  grid.innerHTML = shown.length ? shown.map(markup).join("") : '<div class="ax-empty">No titles match. Explore anime or change the filter.</div>';
  statusBox.textContent = shown.length + " of " + items.length + " saved titles" + (items.length === 500 ? " (latest 500)" : "");
  stats();
}
async function change(id, data, remove=false) {
  if(busy.has(id)) return;
  busy.add(id); render();
  try {
    const result = await request("/api/me/library/" + id, {method:remove?"DELETE":"PATCH", ...(remove ? {} : {body:JSON.stringify(data)})});
    if(remove) items = items.filter(x => Number(x.anime_id) !== id);
    else items = items.map(x => Number(x.anime_id) === id ? result.item : x);
    busy.delete(id); render();
  } catch(err) { busy.delete(id); render(); statusBox.textContent = err.message; }
}
grid.addEventListener("click", e => {
  const b = e.target.closest("button[data-action]"); if(!b) return;
  const id = Number(b.closest("[data-id]").dataset.id), item = items.find(x => Number(x.anime_id)===id); if(!item) return;
  if(b.dataset.action==="plus") change(id,{progress:Math.min(10000,(item.progress||0)+1)});
  else if(b.dataset.action==="minus") change(id,{progress:Math.max(0,(item.progress||0)-1)});
  else if(b.dataset.action==="favorite") change(id,{is_favorite:!item.is_favorite});
  else if(b.dataset.action==="remove" && confirm("Remove " + item.title + " from your library?")) change(id,{},true);
});
grid.addEventListener("change", e => { if(e.target.matches("[data-status]")) change(Number(e.target.closest("[data-id]").dataset.id),{status:e.target.value}); });
document.querySelector(".library-tabs").addEventListener("click", e => {
  const b = e.target.closest("[data-filter]"); if(!b) return; filter=b.dataset.filter;
  document.querySelectorAll("[data-filter]").forEach(x=> { x.classList.toggle("active", x===b); x.setAttribute("aria-pressed", x===b); }); render();
});
$("library-search").addEventListener("input",render); $("library-sort").addEventListener("change",render);
$("signout-button").addEventListener("click", async () => { await auth.client.auth.signOut(); location.href="/"; });
$("export-library").addEventListener("click", () => {
  const data = items.map(({anime_id,title,status,progress,is_favorite})=>({anime_id,title,status,progress,is_favorite}));
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"})); const a=document.createElement("a"); a.href=url; a.download="animex-library.json"; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
});
async function load() {
  if(!auth?.ready) { statusBox.textContent="Account service is unavailable. You can still use the browser shortlist."; return; }
  try {
    const session=await auth.session(); if(!session){location.href="/login";return;}
    $("library-user").textContent=session.user.email||""; $("signout-button").hidden=false;
    const lib=await request("/api/me/library"); items=Array.isArray(lib.items)?lib.items:[]; loaded=true;
    $("library-stats").hidden=false; $("export-library").disabled=false; render();
  } catch(e){statusBox.textContent=e.message;return;}
  try {
    const rec=await request("/api/me/recent"); const recent=rec.items||[];
    $("recent-grid").innerHTML=recent.length?recent.map(x=>`<article class="ax-card"><a class="ax-card-cover" href="/anime/${Number(x.anime_id)}"><img src="${esc(img(x.image))}" alt="" loading="lazy"></a><a class="ax-card-name" href="/anime/${Number(x.anime_id)}">${esc(x.title)}</a></article>`).join(""):'<div class="ax-empty">Recently viewed anime will appear here.</div>';
  } catch(e){$("recent-status").textContent=e.message;}
}
load();
