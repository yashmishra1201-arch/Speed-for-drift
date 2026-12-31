# Drift For Speed · North Shore

![Drift For Speed — Oracle Red Bull Racing F1 showroom landing screen](public/images/drift-for-speed-banner.jpg)

A browser-based 3D mountain drifting game powered by **Three.js**, **TypeScript**, and **WebRTC (PeerJS)** — featuring a 3D car selection showroom, 5 detailed 3D vehicles, dynamic weather, and **4-player online multiplayer** with synchronized F1 starting lights.

## Features

- **5 Playable 3D Vehicles:** Porsche 911 GT3 RS (992 Weissach), Nissan GT-R GT1, Ford GT40 Mk. I, BMW M4 Competition (G82), and 1991 Mazda 787B.
- **3D Showroom Garage:** Rotate around each car in a Need for Speed–style garage, trigger the engine start cinematic, and drop straight onto Mount Fuji.
- **4-Player Multiplayer + F1 Starting Lights:** Click **Multiplayer** in the Garage to **Host Room** (gets a 6-character starter code) or **Join** a friend's code. Launch together on a **2×2 staggered grid** with a synchronized 5-red-light countdown gantry.
- **Dynamic Weather & Cameras:** Press **T** to cycle weather (`Clear`, `Sunset`, `Night`, `Fog`, `Rain`) and **V** to switch exterior cameras (`Chase`, `Close`, `Bumper`, `Cinematic`).

## Controls

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Accelerate | W or ↑ | Right trigger |
| Steer | A / D or ← / → | Left stick |
| Brake or reverse | S or ↓ | Left trigger |
| Handbrake | Space | Bottom face button |
| Nitro | Shift | Right bumper |
| Camera view | V | — |
| Weather | T | — |
| Open Garage | G | — |
| Recover / Retry | R / Shift + R | — |

## Development

Built with TypeScript, Vite, Three.js, and PeerJS.

To play locally, clone the [GitHub repository](https://github.com/yashmishra1201-arch/Speed-for-drift). With Node.js 22.18+ installed, run:

```bash
npm ci
npm run dev
```

Then open [Drift For Speed](http://127.0.0.1:5173/).

## Deploying to Vercel

- **Build Command:** `npm run build`
- **Output Directory:** `dist/client`

[MIT License](LICENSE) © 2026 Yash Mishra
