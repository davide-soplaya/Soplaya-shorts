// Seleziona gli shorts del giorno secondo feed.config.json e scrive site/feed.json.
// Uso: YOUTUBE_API_KEY=... node scripts/fetch-feed.mjs
import { readFile, writeFile, mkdir } from "node:fs/promises";

const API_KEY = process.env.YOUTUBE_API_KEY;
const CONFIG_FILE = new URL("../feed.config.json", import.meta.url);
const OUT_FILE = new URL("../site/feed.json", import.meta.url);
const HISTORY_FILE = new URL("../data/history.json", import.meta.url);
const MAX_SHORT_SECONDS = 180; // gli Shorts possono durare fino a 3 minuti
const DAY = 24 * 60 * 60 * 1000;

if (!API_KEY) {
  console.error("Manca YOUTUBE_API_KEY");
  process.exit(1);
}

const cfg = JSON.parse(await readFile(CONFIG_FILE, "utf8"));
const now = Date.now();
const since = new Date(now - cfg.maxAgeDays * DAY);
const prioritySince = now - cfg.priorityMaxAgeDays * DAY;

async function yt(path, params) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
  for (const [k, v] of Object.entries({ ...params, key: API_KEY })) url.searchParams.set(k, v);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube API ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

// ISO 8601 (PT1M5S) -> secondi
function durationSeconds(iso) {
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return Infinity;
  return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
}

// youtube.com/shorts/ID risponde 200 per gli Shorts e fa redirect per i video normali.
// Se il controllo non è possibile ci si affida solo alla durata.
async function isShortUrl(id) {
  try {
    const res = await fetch(`https://www.youtube.com/shorts/${id}`, { method: "HEAD", redirect: "manual" });
    if (res.status === 200) return true;
    if (res.status >= 300 && res.status < 400) return false;
  } catch {}
  return null;
}

// Accetta sia handle (@nome) sia ID canale (UC...)
async function channelInfo(ref) {
  const params = ref.startsWith("UC") ? { id: ref } : { forHandle: ref };
  const res = await yt("channels", { part: "contentDetails,snippet", ...params });
  const ch = res.items?.[0];
  if (!ch) console.warn(`Canale ${ref} non trovato`);
  return ch;
}

// Storico dei video già mostrati: { videoId: "data prima apparizione" }
let history = {};
try { history = JSON.parse(await readFile(HISTORY_FILE, "utf8")); } catch {}
for (const [id, date] of Object.entries(history)) {
  if (now - Date.parse(date) > cfg.noRepeatDays * DAY) delete history[id];
}

// 1. Candidati: ricerca per parola chiave + ultimi upload dei canali fidati
const candidateIds = new Set();
for (const q of cfg.keywords) {
  const res = await yt("search", {
    part: "id",
    q,
    type: "video",
    videoDuration: "short", // < 4 minuti, poi si filtra meglio sotto
    publishedAfter: since.toISOString(),
    relevanceLanguage: cfg.language,
    regionCode: cfg.regionCode,
    order: "viewCount",
    maxResults: 50,
  });
  res.items.forEach((i) => candidateIds.add(i.id.videoId));
}

const trusted = new Set();
const priority = new Set();
for (const ref of new Set([...cfg.trustedChannels, ...cfg.priorityChannels])) {
  const ch = await channelInfo(ref);
  if (!ch) continue;
  trusted.add(ch.id);
  if (cfg.priorityChannels.includes(ref)) priority.add(ch.id);
  const page = await yt("playlistItems", {
    part: "contentDetails",
    playlistId: ch.contentDetails.relatedPlaylists.uploads,
    maxResults: 50,
  });
  page.items
    .filter((i) => Date.parse(i.contentDetails.videoPublishedAt) >= since)
    .forEach((i) => candidateIds.add(i.contentDetails.videoId));
}

// 2. Dettagli e filtri
const ids = [...candidateIds];
const videos = [];
for (let i = 0; i < ids.length; i += 50) {
  const res = await yt("videos", { part: "snippet,contentDetails,status,statistics", id: ids.slice(i, i + 50).join(",") });
  videos.push(...res.items);
}

const isItalian = (v) => {
  const lang = v.snippet.defaultAudioLanguage || v.snippet.defaultLanguage;
  return !lang || lang.startsWith(cfg.language); // senza lingua dichiarata ci si fida della ricerca
};

const eligible = videos.filter((v) =>
  v.status.privacyStatus === "public" &&
  v.status.embeddable &&
  durationSeconds(v.contentDetails.duration) <= MAX_SHORT_SECONDS &&
  (trusted.has(v.snippet.channelId) || isItalian(v)));

// 3. Ordine: shorts nuovi dei canali prioritari in cima, poi i più visti
const isPriority = (v) => priority.has(v.snippet.channelId) && Date.parse(v.snippet.publishedAt) >= prioritySince;
const views = (v) => Number(v.statistics.viewCount || 0);
const ranked = [
  ...eligible.filter(isPriority).sort((a, b) => Date.parse(b.snippet.publishedAt) - Date.parse(a.snippet.publishedAt)),
  ...eligible.filter((v) => !isPriority(v)).sort((a, b) => views(b) - views(a)),
];

// 4. Niente ripetizioni (tranne i prioritari, che restano in cima finché sono nuovi).
// Se i video nuovi non bastano, si riempie con quelli mostrati da più tempo.
const fresh = ranked.filter((v) => isPriority(v) || !history[v.id]);
const repeats = ranked.filter((v) => !isPriority(v) && history[v.id])
  .sort((a, b) => Date.parse(history[a.id]) - Date.parse(history[b.id]));

const picked = [];
for (const v of [...fresh, ...repeats]) {
  if (picked.length >= cfg.feedSize) break;
  if ((await isShortUrl(v.id)) === false) continue;
  picked.push(v);
}

const today = new Date(now).toISOString();
for (const v of picked) history[v.id] ??= today;

const feed = {
  updatedAt: today,
  items: picked.map((v) => ({
    id: v.id,
    title: v.snippet.title,
    channelTitle: v.snippet.channelTitle,
    channelId: v.snippet.channelId,
    publishedAt: v.snippet.publishedAt,
    views: views(v),
    thumbnail: v.snippet.thumbnails?.high?.url || v.snippet.thumbnails?.default?.url,
    url: `https://www.youtube.com/shorts/${v.id}`,
  })),
};

await writeFile(OUT_FILE, JSON.stringify(feed, null, 2) + "\n");
await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(HISTORY_FILE, JSON.stringify(history, null, 2) + "\n");
console.log(`Feed aggiornato: ${picked.length} shorts su ${eligible.length} idonei (${candidateIds.size} candidati)`);
