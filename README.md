# Mountain King

A 3D mountain truck simulator that runs in the browser, on phones and computers. Haul cargo along single-lane Himalayan cliff roads, through hairpins, tunnels, fog, storms and snow.

![A cargo truck crossing a mountain bridge](docs/screenshot.jpg)

## Play

- **No setup:** open `dist/mountain-king.html`. The whole game is in that one file.
- **From source:** run `npm start` and open the address it prints. It also prints one for your phone on the same Wi-Fi. No install or build step is needed.
- **Host it:** upload the repository to any static host, such as GitHub Pages.

## Controls

| | Keyboard | Touch |
|---|---|---|
| Accelerate | W or Up | Go pedal |
| Brake | S or Down | Brake pedal |
| Reverse | S or Down once stopped | R, then Go |
| Steer | A, D or Left, Right | Arrow buttons |
| Handbrake | Space | P |
| Camera, horn, pause | C, H, P or Esc | Top right buttons |
| Headlights, back to checkpoint | L, R | Automatic, pause menu |

## What is in it

- Seventeen routes of 0.8 to 2 km, each with three delivery jobs: five from a 6.6 m forest road to a 4.6 m snow road with 23% grades, then three thin ones of 4.0, 3.5 and 3.1 m, then six extreme narrow paths from 2.7 m down to 1.3 m of tarmac, then three roads made of two separate wheel tracks, down to 0.3 m each (the trucks are 2.26 to 2.46 m wide)
- Four trucks with their own size, power, grip and turning circle
- Chase, cabin, bumper and cinematic cameras
- Fuel, truck and cargo damage, brake fade, checkpoints, rockfalls, safe-driving score and star ratings
- Weather that changes along the way, and sound made entirely in code

## Code

| Path | What it does |
|---|---|
| `src/routes.js`, `src/trucks.js` | Routes, jobs and truck specifications. Start here to change the game. |
| `src/road.js`, `src/terrain.js` | Road layout and the mountain shaped around it |
| `src/physics.js`, `src/run.js` | Truck physics, and the rules of a delivery |
| `src/world.js`, `src/truckModel.js`, `src/sky.js`, `src/effects.js`, `src/textures.js` | Graphics |
| `src/main.js`, `src/ui.js`, `src/input.js`, `src/cameras.js`, `src/audio.js` | Game shell, menus, controls, cameras and sound |

Three.js is the only library, and is included in `vendor/`.

```
npm install          # only needed for the commands below
npm test             # plays every route with every truck in the simulation
npm run test:browser # plays through a mobile browser; needs Playwright
npm run build        # rebuilds dist/mountain-king.html and version.json; run it before every push
npm run vendor       # refreshes vendor/ from node_modules
```
