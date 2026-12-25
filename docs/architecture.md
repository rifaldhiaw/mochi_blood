# Architecture — mochi_blood

Small files, one owner concept each, one-way frame flow. Every source file starts with a
contract block (`owns / reads / writes / invariants`). Folder = namespace (`src/world` →
`rw_world`); modules never reach into each other's internals, they call the owner's `pub` API
or push a typed event.

## Frame pipeline

Host (`web/js/main.js`) calls `frame(handle, dt, out)` each animation frame. `src/app/step.blood`
`frame_step` accumulates `dt` and runs `step_fixed` at a fixed 60 Hz (at most 4 catch-up steps).
One fixed step:

1. `rw_host.pump` drains queued `push_input` events: key/touch/pointer edges → UI hit regions
   (from the previous drawn frame) → `UiAction`s, world taps, move/jump state (`InputFrame`).
2. `apply_input` + `step_timers` (`src/app/flow.blood`): debug/menu keys, UI actions, day wish
   open/lapse, clock tick, watch drift timer, onboarding tip timers.
3. `step_world` (`src/app/step.blood`): respawn/fall check, `world_update` (loads the ±1 chunks
   around the player), player physics (`rw_player.update`), camera follow, `sync_biome` (retune
   creatures/weather + banner when the band changes).
4. `step_wish`, `step_tips`: deterministic day wish, onboarding tips.
5. `step_entities` (`src/app/entities.blood`): items update/pickups, creatures update, spot
   discovery, typed `GameEvent`s (cues, pet signals, toasts, memory) drained into owners.
6. `build_sense` + `step_pet`: `PetSense`, pet FSM (`rw_pet.update_pet`), sleep/nest morning roll,
   fx update, home goals.
7. `step_finish`: weather particles + UI timeline.

Then `draw_frame` (`src/render/frame.blood`) selects the blended palette for the player's band
position and emits one packed byte stream into the command buffer: sky/backdrop → ridge crest →
platforms/decor/props/camps → spot markers → house → wish beacon → creatures → items → Mochi (+
sleeper) → fx → weather → biome veil → HUD → overlays. HUD widgets register hit regions in the
same pass. The byte buffer is copied into the host `out` slice and returned.

## Ownership table

| State / rules | Owner file(s) | Notes |
|---|---|---|
| Root `Game` struct, new/reset, profile adapters, state digest | `src/app/state.blood` | Holds subsystem structs only; `state_digest` drives replay goldens |
| Frame accumulator + step orchestration, physics, travel/respawn | `src/app/step.blood` | `frame_step`, `step_fixed`, `step_player`, `travel_biome` |
| Input→flow glue: UI actions, timers, wish, goals, world taps | `src/app/flow.blood` | Only place `keep_wish` grows kept count |
| Items/creatures/spots/pet/sleep per frame | `src/app/entities.blood` | Maps pickups/greetings/discoveries to signals + keepsakes |
| Typed event queue | `src/app/events.blood` | Reused `Vec<GameEvent>` cleared in place |
| Clock, speed presets, local-time sync | `src/app/clock.blood` | Pure value; host pushes time via `push_input` |
| Memory cutscene, toast/tip/banner timers, watch timers | `src/app/cutscene.blood` | Memory phases None→In→Hold→Out→None |
| Wasm exports (thin adapters) | `src/app/main.blood` | `open_game`, `close_game`, `set_view`, `push_input`, `frame`, `profile_save/load`, `audio_state`, `audio_scene`, `take_audio`, `state_hash` |
| Math, Color, Rect | `src/core/math.blood` | Pure helpers; `pack()` emits 0xAARRGGBB |
| Hash / xorshift Rng | `src/core/rng.blood` | `mix64`, `hash_words`, `hash01`, `Rng` |
| Bounded little-endian byte writer | `src/core/pack.blood` | Backing `Pack` for draw/audio output |
| Sorted-interval bucket index | `src/core/grid.blood` | `grid_build`/`grid_start` over sorted platforms |
| Platform + World chunk cache | `src/world/platform.blood` | 24-chunk LRU; flattened sorted `plats` + grid rebuild |
| Deterministic chunk generation | `src/world/chunk.blood` | Pure `chunk_gen(seed, cx)`; one 4200px biome band per chunk |
| Geometry queries | `src/world/query.blood` | `top_surface_at`, `support_below`, `next_in_dir`, `visible_range` |
| Props | `src/world/props.blood` | Pure per-platform/biome prop placement |
| Spot book, discovery, emergent nest | `src/world/fixtures.blood` | Records capped at 8; home plate fixture |
| Player physics + AI input | `src/player/player.blood` | Manual xor AI blend; nearby-platform collisions |
| Camera follow + coordinate mapping | `src/player/camera.blood` | Reduced motion zeroes sway |
| FX particles, hop/squash/blink | `src/player/anim.blood` | Fixed pools; footstep cues |
| Pet struct/state machine/transitions | `src/pet/state.blood`, `src/pet/update.blood` | FSM never writes gaze |
| Needs, drives, comfort, rest | `src/pet/needs.blood` | `need_add` is the only clamped write path |
| Signals queue + process_signals | `src/pet/signals.blood` | All interaction side-effects in one place |
| Steering ownership (`Lead`) | `src/pet/lead.blood` | Binary ownership; linger 1.2s on ground |
| Attention/gaze | `src/pet/gaze.blood` | Tracks by kind + proximity; never writes intent/state |
| Mood params + mood word | `src/pet/mood.blood` | Tells switch at once; pose weights ease |
| World knowledge (PetSense, Intent) | `src/pet/sense.blood` | Carries coordinates, never indices |
| Biome ring, looks, weather kinds | `src/content/biomes.blood` | Band math, blend/edge/crest |
| Time palettes | `src/content/palettes.blood` | City stop table; per-biome look cycles; `Period` |
| Item kinds/state/placement | `src/content/items.blood`, `src/content/items_sim.blood` | Fixed capacities; motion + spawns |
| Creatures | `src/content/creatures.blood` | One kind per biome; greet cool-down |
| Spot kinds + `spot_for_rect` | `src/content/spots.blood` | Pure hash per platform rect/biome |
| Day wish state | `src/content/wishes.blood` | One active wish/day; day 1 is always a friend |
| Home goals ladder | `src/content/goals.blood` | Derived from kept wishes + keepsake total |
| Player-facing copy | `src/content/strings.blood` | Static strings keyed by content enums |
| `SfxId` catalog + `CueList` | `src/content/cues.blood` | Wire code = index in `ALL_SFX` |
| One-pass UI contract (Panel, UiAction, Regions, UiState) | `src/ui/view.blood` | Regions registered in draw order; last hit wins |
| Theme roles + contrast | `src/ui/theme.blood` | `ink`/`plate` contrast checked in tests |
| Widgets, tray geometry, zero-alloc numbers | `src/ui/widgets.blood` | Digit-by-digit `text_num` |
| Vector glyphs | `src/ui/icons.blood` | Primitives only |
| Panels | `src/ui/panels/*.blood` | journal, items, map, sound, time, goal, hints |
| Draw stream writer + Op catalog | `src/render/cmd.blood` | Header `[u8 op, u8 aux, u16 len, payload]` |
| Render orchestration | `src/render/frame.blood` | Layer order, memory zoom, byte copy-out |
| Sky/backdrop/ridge | `src/render/sky.blood` | Culled, presence-thinned details |
| Platforms/decor/props/camps | `src/render/world.blood` | Uses `visible_range`; batched same-color fills |
| Actors: Mochi, creatures, items, fx | `src/render/actors.blood` | Stage-culled |
| Spot markers + wish beacon | `src/render/spots.blood` | Known sigils; near shimmer for unknown |
| Home house + sleeper overlay | `src/render/house.blood` | Tiers add decoration only |
| Weather state + drawing | `src/render/weather.blood` | Fixed particle pools; retuned per biome |
| HUD pods/dock/panels dispatch | `src/render/hud.blood` | Registers regions while drawing |
| Overlays (memory, banner, toast, tip, tomorrow, debug) | `src/render/overlay.blood` | Non-interactive except memory dismiss |
| Audio outbox, settings, ABI bits | `src/audio/events.blood` | 12-byte packed events (code, pan, gain) |
| Keepsake book | `src/save/collect.blood` | Typed note_* API over internal masks |
| Profile JSON v1 + Progress | `src/save/profile.blood` | `@derive(std.Json)`; encode/decode/apply |
| Legacy 62-word migration | `src/save/migrate.blood` | Version 0 float words → v1 |
| Host device flags/view rect | `src/host/device.blood` | Touch/reduced motion/local time/view |
| Key bindings, input queue, pump | `src/host/input.blood` | `KEY_BINDINGS` table drives JS `KEYCODES` |
| Native tools | `tools/gen_protocol.blood`, `tools/bake_audio.blood`, `tools/bench_sim.blood` | Run with `blood run --release` |
| Web host | `web/index.html`, `web/js/main.js`, `web/js/renderer.js`, `web/js/audio.js`, `web/js/input.js`, `web/js/storage.js`, `web/js/pwa.js`, `web/sw.js`, `web/manifest.webmanifest` | Native ES modules; no bundler |
| Screenshot harness | `scripts/shot.mjs` | Headless Chrome CDP capture of the local server |

## Message patterns

- **Signals (inbox):** interactions queue `rw_pet.Signal` values on `Pet.signals` through the
  typed `GameEvent.PetSignal` queue; `process_signals` in `src/pet/signals.blood` applies them
  once at the top of `rw_pet.update_pet`. Needs change only through `need_add`.
- **Outboxes:** subsystem steps return `Copy` out structs (`PlayerOut`, `FxOut`, `CreatureOut`,
  `CueList`, `PickupList`); the app layer maps them into `GameEvent`s (cues, signals, toasts,
  memory start, biome banner) which `drain_events` applies in one place.
- **UI actions:** panels register `HitRegion`s with their `UiAction`; `host/input` resolves
  pointer/focus to an action; `app/flow.apply_ui_action` calls owner APIs. New panels add no
  input code.
- **Render stream:** Blood emits a packed byte stream; `web/js/renderer.js` decodes it with
  batched same-color fills and caches (colors, gradient strips, glow sprites, cloud paths)
  and draws text directly with `fillText` so it stays crisp at any DPR. Culling happens in Blood.

## Determinism and performance

Chunks are pure functions of `(seed, cx)` with 4200px bands aligned to the biome ring; the
resident set is the 3 chunks around the player plus a 24-entry LRU cache, flattened into a
sorted `Vec<Platform>` rebuilt only when the loaded set changes. Queries use the bucket index.
The sim/rng streams live inside subsystem structs (`Rng`, `rng_state`, `rng_attention`, ...).
Item/particle pools use fixed capacities preallocated at startup; text numbers are drawn digit
by digit; draw commands are dropped past the 128KB buffer cap. Visual fidelity is the
priority over any size or command count target.

## Tests

Colocated `*_tests.blood` files cover pure rules; whole-flow tests live in
`src/app/main_tests.blood` (wish keeping, memory moment, morning roll, respawn, determinism,
random-input fuzz via `std.Tape`). Run `blood test` for the whole suite and `blood lint` for
the lint pass.
