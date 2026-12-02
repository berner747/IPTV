# Borderfall

A real-time territory-conquest strategy game for the browser. Claim a starting
patch of land, expand into the wilderness, grow your army, and overrun rival
nations by land and sea. Play solo against up to 40 bots, or online with friends
in lobbies (bots can fill the map in multiplayer too).

## Run it

```bash
npm install
npm start
```

Open http://localhost:3000. Single player works right away. For multiplayer,
everyone opens the same server URL: one player clicks **Create lobby** and shares
the invite link or 5-letter code, the others join, and the host presses **Start**.
Public lobbies also show up under **Open games** on the menu.

To play over the internet, deploy the server anywhere that runs Node 18+ (or
use the included `Dockerfile`) and put it behind HTTPS. The client automatically
uses `wss://` when the page is served over HTTPS. The port comes from `PORT`.

```bash
docker build -t borderfall .
docker run -p 3000:3000 borderfall
```

## How to play

| Action | Control |
| --- | --- |
| Pick start (first 12 s) | Click land |
| Expand / attack | Click neutral land or a neighbour |
| Naval invasion | Click land across the water, or right-click / Shift+click to force a boat |
| Attack strength | Slider, `1`–`0`, `Q`/`E`, Shift+wheel |
| Build City / Fort | `C` / `F` (or toolbar), then click your land |
| Retreat all attacks | `R` (troops in the field come back at half strength) |
| Center on you | `Space` |
| Pan / zoom | Drag, wheel, pinch |
| Pause / speed (solo) | `P`, toolbar 1× 2× 4× |

- **Troops** regrow fastest at about half of your maximum. Land and cities raise
  the maximum.
- **Attack cost** depends on terrain (plains < hills < mountains) and on how
  densely the defender is garrisoned. Forts double the defence within 6 tiles.
- **Gold** comes from land and cities and pays for buildings. Each building of
  the same type costs more than the last.
- **Win** by holding 80% of all land or by being the last nation standing.

## Architecture

```
shared/   deterministic game simulation (used by browser; imported by server for constants)
  rng.js      seeded PRNG + hashing
  mapgen.js   procedural maps: continents, pangaea, archipelago
  sim.js      game rules: spawning, growth, attacks, boats, buildings, bot AI
server/   Node HTTP + WebSocket server: static files, lobbies, turn relay
public/   client: canvas renderer, input, HUD, menus
test/     node:test suites for the simulation and the server
```

Multiplayer uses **deterministic lockstep**. The server never simulates the game.
Every 100 ms it broadcasts a numbered turn holding all player commands
("intents") received since the last turn. The server stamps each intent with the
sender's player id. Every client applies the same turns to the same seeded
simulation, so all clients compute an identical world.

The simulation only uses integer math and IEEE-exact operations, so it stays the
same across browsers. Clients send a state hash every 100 ticks, and the server
warns everyone if those hashes ever disagree. Single player runs the same
simulation with a local turn clock, which is how pause and speed-up work.

## Tests

```bash
npm test
```

The tests check that map generation is deterministic, that two simulations fed
the same intents stay hash-identical, that spawning, expansion and intent
validation work, and that a bot game reaches a winner. They also run the server
through static serving, path traversal, a lobby create/join/start, and turn
relay with pid stamping.

## Limitations

- Players can't reconnect to a game in progress. A disconnected player's nation
  stays on the map but goes idle.
- There are no alliances, nukes or trade yet. The simulation's `applyIntent` and
  `step` are where new mechanics would go.
