# Orbital Chess

A personal chess app built around the Orbital set by daviddavid. Live at **chess.daviddavid.world**.

- The 3D pieces come straight from `Orbital_chess_set.3dm`. Round parts (rings, hubs, sphere, spines) are revolved from their exact Rhino profiles. The other parts are reduced meshes.
- One side is brushed aluminium and the other is a light wood. You can swap which one plays White in Settings.
- The opponent is Stockfish 19 (lite, single-threaded WASM), running in the browser. Its strength goes from 400 (beginner) up to full strength, with a "Magnus" setting near 2830.
- Each game is saved and reviewed by Stockfish for accuracy, blunders, mistakes and inaccuracies, with an eval graph. Progress is tracked with an estimated rating.
- The library holds 3,865 named openings (Lichess, CC0), classic games, and Fischer's *My 60 Memorable Games* (main lines only). You can import PGN text or files, or a whole Lichess study. With a Lichess token you also get the masters database.
- All data stays in the browser. Use Record → Export to save it as JSON or PGN.

## Run locally

Any static server works, for example:

    python3 -m http.server 8000

## Hosting

The site is static, served by GitHub Pages from the root of `main`. `CNAME` points it to chess.daviddavid.world.

## Files

    index.html, css/, js/       the app (plain ES modules, no build step)
    assets/meshes.json          non-round piece meshes (from the Rhino file)
    assets/profiles.json        revolve profiles for the round parts
    data/openings.json          Lichess openings with position keys
    data/games.json             classic games and the Fischer collection
    vendor/                     three.js, chess.js, cannon-es, stockfish.js
    tools/                      scripts that rebuild assets and data from sources

## Credits and licences

Stockfish (GPLv3) via stockfish.js · three.js (MIT) · chess.js (BSD-2) · cannon-es (MIT) · lichess-org/chess-openings (CC0) · Fischer main lines from the curso-r/chess package.
