# Climb Profile

A dependency-free web visualizer that renders a cycling climb as a 3D
**axonometric elevation profile** — color-coded by gradient, with a distance
axis, elevation axis, legend, and SVG/PNG export. No build step, no libraries;
just three static files.

![Climb Profile — Grand Colombier](https://img.shields.io/badge/demo-open%20index.html-1261A0)

## Run it

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server 4173
# then visit http://localhost:4173
```

## Your own climb data

The chart reads an array of `{ km, grade }` segments. Provide data three ways
(highest precedence first):

1. **`window.CLIMB_DATA`** — set it before `app.js` loads.
2. **`?data=...` URL param** — plain JSON or base64-encoded JSON. A shared link
   overrides the page's baked-in data.
3. **Inline** — the `<script type="application/json" id="climb-data">` block in
   `index.html`.

```json
{
  "name": "Grand Colombier",
  "startElevation": 305,
  "segments": [
    { "km": 1.0, "grade": 5.8 },
    { "km": 1.0, "grade": 7.4 },
    { "km": 0.7, "grade": 6.2 }
  ]
}
```

`startElevation` (meters, optional) makes the elevation axis show true altitude
instead of relative gain.

## Live controls

A panel under the chart adjusts the visualization in real time — vertical
exaggeration, camera yaw/pitch/roll, ribbon depth, platform height, grid
spacing, and label/legend toggles. All defaults live in the `CONFIG` object at
the top of `app.js`.

## Files

- `index.html` — page shell, control mount, embedded default data
- `styles.css` — page and control-panel styling
- `app.js` — projection, rendering, controls, and export (all inline SVG)
