# Roadway

A browser game about drawing roads for a growing city, in the spirit of Mini Motorways.
Plain HTML, CSS and JavaScript: no build step, no dependencies, nothing to install.

## How to play

Houses and buildings appear in matching colours. Draw roads between them, and cars drive
out to collect the pins waiting at each building. If a building has more than six pins
waiting, a red ring starts to fill. When a ring closes, the run is over.

At the end of every week you choose one of two loads of supplies.

| Item | What it does |
| --- | --- |
| Road tiles | One per square. Erase a road to get its tiles back. |
| Bridge / tunnel | Used when you drag a road straight across water / rock. |
| Motorway | A fast link that passes over everything between its two ends. |
| Roundabout | Cars merge instead of stopping. Good on a busy junction. |
| Signals | Release cars at a crossroads in batches. |

| Control | Mouse and keyboard | Touch |
| --- | --- | --- |
| Draw a road | Drag | Drag |
| Erase | Right-drag, or `E` | Eraser button |
| Motorway, roundabout, signals | `M`, `R`, `T` | Toolbar |
| Pause, normal, fast | `Space`, `1`, `2` | Top-right buttons |
| Zoom | Wheel (middle-drag to pan) | Pinch |

You can keep building while the game is paused. Best scores and settings are kept in your browser.

## Run it locally

The game uses JavaScript modules, so it needs a web server rather than a double-click on `index.html`:

```bash
npm start
```

Then open http://localhost:8080.

## Host it on GitHub Pages

1. In the repository, open **Settings → Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**.
3. Pick **main** and **/ (root)**, then **Save**.

The site is republished every time `main` changes.

## Working on it

`main` is what players see. Make changes on a branch and merge them into `main` when the tests pass:

```bash
npm test
```

The tests need Node 22 or newer. They cover building rules and refunds, car behaviour at each
kind of junction, random building under traffic, and full runs on every map by a computer player.

| File | Role |
| --- | --- |
| `js/config.js` | Tuning: speeds, timings, colours, board size |
| `js/maps.js` | The four maps |
| `js/network.js` | Road graph, routes and the curves through junctions |
| `js/sim.js` | Rules, cars and junction priority |
| `js/spawner.js` | Where and when houses and buildings appear |
| `js/render.js` | Canvas drawing and camera |
| `js/input.js` | Mouse, touch and drawing tools |
| `js/main.js` | Screens, toolbar and game loop |
| `js/autopilot.js` | Computer player for the menu backdrop and the tests |

The typeface is [Overpass](https://github.com/RedHatOfficial/Overpass), under the SIL Open Font License (`assets/fonts/OFL.txt`).
