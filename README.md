# Soplaya Shorts

Feed verticale stile Reels con 10 YouTube Shorts scelti ogni mattina per tematica, da embeddare nel sito.

- `site/index.html`: la pagina del feed (swipe verticale, like, link a YouTube, audio on/off)
- `site/feed.json`: i video mostrati, rigenerato ogni mattina
- `site/config.js`: configurazione pubblica (endpoint dei like)
- `feed.config.json`: regole di selezione (parole chiave, canali, filtri)
- `scripts/fetch-feed.mjs`: applica le regole e scrive `feed.json`
- `data/history.json`: video già mostrati, per evitare ripetizioni
- `.github/workflows/update-feed.yml`: ogni mattina aggiorna il feed e pubblica su GitHub Pages

## Setup

1. **API key YouTube** → GitHub repo › Settings › Secrets and variables › Actions › *New repository secret*
   nome `YOUTUBE_API_KEY`. Mai scriverla nei file del repo.
2. **Pages** → Settings › Pages › Source: *GitHub Actions*.
3. Lancia la prima volta da Actions › *Aggiorna feed e pubblica* › *Run workflow*.

## Regole di selezione (`feed.config.json`)

| Campo | Significato |
|---|---|
| `keywords` | Ricerche su YouTube (parole o hashtag) |
| `trustedChannels` | Canali di cui si prendono sempre gli upload recenti |
| `priorityChannels` | Canali i cui shorts nuovi vanno in cima al feed |
| `priorityMaxAgeDays` | Per quanti giorni uno short prioritario resta in cima |
| `maxAgeDays` | Età massima dei video considerati |
| `language`, `regionCode` | Lingua e paese (i video con altra lingua dichiarata vengono scartati) |
| `noRepeatDays` | Per quanti giorni un video già mostrato non viene riproposto |

Ordine: prima gli shorts nuovi dei canali prioritari, poi gli altri per visualizzazioni.
Se i video mai mostrati non bastano, si riempie con quelli mostrati da più tempo.
Dopo una modifica, lancia il workflow a mano da Actions per vedere subito il risultato.

Quota API: ogni parola chiave costa 100 unità (limite gratuito 10.000/giorno), quindi c'è margine per decine di parole chiave.

## Embed nel sito

```html
<iframe src="https://davide-soplaya.github.io/Soplaya-shorts/"
        style="width:100%;height:100dvh;border:0"
        allow="autoplay; encrypted-media; fullscreen"></iframe>
```

## Like

Imposta `likeEndpoint` in `site/config.js`. Ad ogni like/unlike la pagina invia:

```json
POST { "videoId": "abc123", "liked": true, "clientId": "uuid-del-browser", "at": "2026-10-22T08:00:00Z" }
```

L'endpoint deve accettare CORS dal dominio di GitHub Pages. Finché è vuoto, il like resta solo nel browser.

## Test in locale

```sh
YOUTUBE_API_KEY=... node scripts/fetch-feed.mjs
npx serve site
```
