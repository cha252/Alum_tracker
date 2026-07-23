# Alumni Atlas

A world map that pins how many alumni live in each city, with a click-through
breakdown by campus, graduation year, and major. Built to run as a static
site on GitHub Pages, reading directly from an Excel file in the repo.

## Files

- `index.html` — page structure
- `style.css` — the visual design (dark "atlas ledger" theme)
- `script.js` — loads the spreadsheet, geocodes cities, renders the map
- `geocode-cache.json` — cached city → lat/lng lookups, so returning visitors
  don't re-hit the geocoder for cities that are already known
- `alumni.xlsx` — **you add this.** Columns: `Name`, `City`, `Country`,
  `Campus attended`, `Year graduated`, `Major`

## Setup

1. Push this folder plus your `alumni.xlsx` to a GitHub repo.
2. In the repo, go to **Settings → Pages** and set the source to your main
   branch (root, or `/docs` if you put these files there).
3. Open `script.js` and check the `CONFIG` block at the top:

```js
const CONFIG = {
  EXCEL_URL: "alumni.xlsx",        // same repo → relative path works as-is
  CACHE_URL: "geocode-cache.json",
  GEOCODE_DELAY_MS: 1100
};
```

   If the Excel file lives in a *different* repo, point `EXCEL_URL` at its
   raw URL instead, e.g.
   `https://raw.githubusercontent.com/<user>/<repo>/main/alumni.xlsx`.

4. Visit your GitHub Pages URL. The map loads the spreadsheet, geocodes any
   city it hasn't seen before (using OpenStreetMap's free Nominatim service,
   rate-limited to ~1 request/second), and drops a numbered pin per city.

## Keeping the cache warm

Geocoding happens in the visitor's browser, one request per second — fine
for a handful of new cities, slow if dozens are new at once. Each browser
also keeps its own copy in `localStorage` so it won't re-geocode on a repeat
visit.

To make lookups instant for *everyone*, periodically:

1. Open the site after adding new alumni/cities to the spreadsheet.
2. Let it finish geocoding (watch the status message top-right).
3. Click **Download updated cache.json** in the toolbar.
4. Commit that file over the existing `geocode-cache.json` in the repo.

From then on, new visitors load those cities from the cache instantly with
no geocoding wait.

## Editing the data

Just edit `alumni.xlsx` and push. No rebuild step — the page re-reads the
spreadsheet on every load. New cities get geocoded automatically the next
time someone visits (or you can pre-warm the cache yourself as above).

## Filters

The toolbar's Campus / Year / Major dropdowns filter which alumni are
counted — pin numbers and the stats bar update to match, and empty cities
disappear from the map.
