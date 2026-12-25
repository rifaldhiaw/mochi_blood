# project.md — rain_world (this repo)

A Rain World–inspired 2D game. Blood code in `src/` compiles to WebAssembly
(`web/game.wasm`); `web/main.js` drives it from the browser and draws a flat canvas command
stream in `web/index.html`. Toolchain: Blood **v0.0.22** (`~/.blood/bin/blood`), `wasm-ld`
(Clang), a browser. No third-party Blood packages (`deps` is empty); no C sources.

Blood language map starts at [README.md](README.md). Unfamiliar Blood concepts:
[new-to-me.md](new-to-me.md). Game architecture rules: [architecture.md](../architecture.md).
Pet-life design: [pet-life-design.md](../pet-life-design.md). Current steering/attention
contract and handoff: [pet-agency.md](../pet-agency.md).

## Commands (v0.0.22)

```sh
blood check                                  # types + ownership, 1 s when cached
blood test                                   # inline tests in src/main.blood
blood test -k 'watch mode' src/main.blood    # filter
blood lint                                   # no allow list needed (no blood-lint.json)
blood build rain_world --target wasm32-unknown-unknown --emit cdylib -o web/game.wasm
cd web && python3 -m http.server 8000        # must be http(s); fetch('game.wasm') fails on file://
```

The wasm build takes a few seconds; the output must export `memory`, `blood_alloc`,
`blood_free`, and every `@export` name in `package.blood`. `blood test` exits `2` when a
filter matches nothing.

### Known current state (compiler v0.0.22)

`blood check`, `blood lint` (no allow list) and all tests pass. Compiler forms already
cleared here: `let` (not `let mut`) for mutable locals, `std.num.min` (no `u64.min`),
cross-file helpers such as `rw_input.release_touch`, sibling `priv fn` calls within one
namespace (`draw*.blood`, `hud*.blood`, `pet*.blood`), and the `rw_world.warm_windows`
callers passing `mut rng` at the call site.

## Layout

| File | Namespace | Role |
|---|---|---|
| `src/main.blood` | `rain_world` | `Game` struct (single owner of all state), `new_game`, `step` (delegates to `step_clock`/`step_panels`/`step_world`/`step_player`/`update_camera`/`extend_world`, maps item pickups and creature greetings to `rw_pet.signal`), `drain_events`, all `@export` wasm entry points, all `test` blocks |
| `src/wish.blood` | `rw_wish` | the day's wish: `Wish` (`WISH_PLACE`/`WISH_FRIEND`/`WISH_SNACK`/`WISH_GIFT`), `begin_day` (one deterministic wish per day per seed/biome), `place_target`, `cue_pos` (world position to seek), `label`, `match_*`, `keep` (keepsake + flash), `lapse_night` |
| `src/collect.blood` | `rw_collect` | Mochi's keepsake book: `Collect` bitmasks for places (7), critters (5), snacks (5) and placed playthings (6), `note_*` firsts, unread `fresh` flag, `pack_a`/`pack_b`/`collect_unpack` for the profile, journal pips |
| `src/goals.blood` | `rw_goals` | home goal ladder: `Goal`, `goal_for` (tier 1 keep 2 wishes, tier 2 add 3 keepsakes to the book, tier 3 keep 5 wishes), `stage_of`/`tier_of`/`progress` derived from kept wishes + keepsake-book total (no extra profile word), `title`/`reward`/`home_name` copy |
| `src/world.blood` | `rw_world` | platforms, layers, spawn windows, building/platform culling (`cull_platforms -> Span`), shared geometry queries (`Spot`, `ground_at`, `support_below`, `next_platform_in_dir`, `top_surface_at`, `platform_behind`, `lowest_surface_y`); `platform_new` spreads roof window columns across the full platform width with equal side margins; city rooftop lamps and wild surface-decor runs use width-derived ceilings (no fixed item cap); `platform_nest` marks the restored home-nest platform so `cull_platforms` never measures the streaming frontier from it (no unstreamed hole toward home) |
| `src/player.blood` | `rw_player` | player state/physics + `KEY_*` input bit constants |
| `src/pet.blood` | `rw_pet` | pet state machine/actions (`ST_*` incl. `ST_EXPLORE`, `ACT_*`, `PetSense` with nest/explore/rest/friend targets, `update` pipeline, `consume_intent`, gap/jump crossing via `update_crossing`, `status_text`, `tuck_in` with `TUCK_HOLD`) |
| `src/pet_guide.blood` | `rw_pet` | steering ownership (`LEAD_SELF`/`LEAD_WALK`/`LEAD_LINGER`, `Lead`, `lead_input_active`, `lead_take`, `update_lead`): manual input overrides immediately, release lingers 3.2 s, `ai_control_factor` is binary ownership |
| `src/pet_gaze.blood` | `rw_pet` | independent attention layer (`Gaze`, `GazeCue`, `GAZE_*`, `sights`, cue scores/tracking, scan anchors, `update_gaze`, `gaze_notice`, `gaze_engaged`, `gaze_status`); writes only `look_x/y`, facing from velocity and `PET_TURN` |
| `src/pet_needs.blood` | `rw_pet` | one-way pet pipeline: `NEED_*` + `need_value`/`need_add`, `SIG_*` incl. `SIG_DISCOVER_SPOT`/`SIG_NEST_SLEEP`/`SIG_WAKE_UP` (wakes a sleeping pet) + `signal`/`process_signals`, place/boredom tracker, `Drives` + `compute_drives`, sleep/rest/comfort rules |
| `src/pet_mood.blood` | `rw_pet` | `MoodParams`, mood tables, `lerp_mood`, `ease_mood`, `compute_mood_params` |
| `src/spots.blood` | `rw_spots` | deterministic world spots (`spot_of` from platform coords + biome, per-biome `pick_kind` weights, `KIND_*`), `Book` spot memory + home nest, `discover_near`, `pick_explore_target`, `pick_rest_spot`, `note_sleep_near`, `make_nest`, `ensure_nest_platform`, profile `book_write`/`book_read` |
| `src/ambient.blood` | `rw_ambient` | item system: moths, balls, berries, campfires, glow lanterns, feathers, moon cookies, biome forage, transient biome leaf piles (`Pile`, `pile_new`, `nearest_pile`, scatter on contact); item ids/names (`ITEM_*`, `item_for_row`, `item_name`), `place_item`, `collect_pickups` |
| `src/creature.blood` | `rw_creature` | per-biome encounter creatures (`KIND_*`: pigeon, bunny, squirrel, crab, snow fox): spawn, wander, friendly greeting hop and greet counter; `spawn_at` for discovered hangout spots, `nearest_friend` as a pet curiosity target |
| `src/props.blood` | `rw_props` | deterministic per-platform biome props (shops/trees/cabins/huts/lodges, windmill, palms, pines) via `prop_at` |
| `src/anim.blood` | `rw_anim` | player FX / idle-time animation |
| `src/biome.blood` | `rw_biome` | five biomes (`CITY`, `MEADOW`, `GROVE`, `SHORE`, `AURORA`) + weather kinds and `weather_is_wet` (rain/snow harshness); valley ring of biome bands along x (`BAND_SPAN` 4200, `band_of_x`, `biome_at_x`, `band_center`, `nearest_biome_center`) with home (`CITY`) around the origin; the ring wraps in both directions (no clamp at band 0) |
| `src/palette.blood` | `rw_palette` | time-of-day palettes (`period_index`, `palette_at_biome`) |
| `src/sky.blood` | `rw_sky` | sky/background state |
| `src/weather.blood` | `rw_weather` | rain/petals/leaves/sea/snow particles |
| `src/draw.blood` | `rw_draw` | `draw_frame(g, mut out: [f32]) -> u64`: frame orchestration, world/actor drawing (`draw_platforms`, `draw_player`, items, camps) |
| `src/draw_cmd.blood` | `rw_draw` | draw-command stream emitters + `CMD_WORDS = 16`; mirrors the opcode table in `web/main.js` |
| `src/draw_biome.blood` | `rw_draw` | per-biome backdrop layers (city/meadow/grove/shore/aurora) |
| `src/draw_props.blood` | `rw_draw` | platform props drawn in-world: shops, trees, cabins, huts, lodges, windmill, palms, pines |
| `src/draw_terrain.blood` | `rw_draw` | platform surface details: festoon lights, trailing vines, tiles and terrain strata (strata and its darkening gradient tile the full visible platform depth) |
| `src/draw_spots.blood` | `rw_draw` | world spot markers: discovery shimmer, known-spot sigils, Mochi's home house (`draw_nest`: roof, lit window, arched doorway with bed, trinket beads, roof wish stars, keepsake tiers) and the tucked-in sleeper overlay (`draw_nest_sleeper`) |
| `src/draw_sky.blood` | `rw_draw` | sky life, sun/moon, aurora ribbons, shore ocean, weather + ambient particles |
| `src/hud.blood` | `rw_hud` | HUD layout + drawing: vitals pebble, time dial, icon dock, bottom item/biome/sound/time/journal/goal trays, the bottom-left home goal card, toast, dynamic touch joystick |
| `src/hud_icons.blood` | `rw_hud` | vector glyphs (vitals, dock icons, sun/moon, pace) + `arc` segment helper |
| `src/hud_text.blood` | `rw_hud` | vector text metrics + text emit helpers (`text`, `text_width`, `char_factor`) |
| `src/input.blood` | `rw_input` | input bit state, keyboard/pointer/touch events, `Input.events` UI sound outbox |
| `src/sfx.blood` | `rw_sfx` | one-shot SFX event bit constants + `emit(mut g, bit)` |
| `src/mathx.blood` | `rw_math` | `Rng`, `clampf` and small math helpers |
| `src/ui_kit.blood` | `rw_ui_kit` | shared UI drawing helpers |
| `web/index.html` | — | canvas + loading status + PWA manifest/touch-icon links + update banner |
| `web/main.js` | — | wasm loader, input mapping, draw-command renderer, camera/view transform, service-worker registration/update banner |
| `web/sw.js` | — | service worker: offline precache (`rain-world-shell`) + `SKIP_WAITING` update handshake |
| `web/manifest.webmanifest` | — | PWA manifest (standalone, theme colors, icons in `web/icons/`) |
| `web/icons/*.png`, `web/apple-touch-icon.png` | — | PWA/app touch icons (192, 512, maskable 512, 180), drawn by `web/icons/render_icons.py` (hand-coded vector math, no deps; rerun it to regenerate) |
| `web/game.wasm` | — | build output (regenerate, don't hand-edit) |

## Conventions in this repo

- Each file is one `namespace`; `main.blood` is `namespace rain_world`, feature files are
  `namespace rw_<file>`. Files that split one subsystem keep the namespace prefix and share
  the same namespace (`draw*.blood` → `rw_draw`, `hud*.blood` → `rw_hud`, `pet*.blood` →
  `rw_pet`), so a sibling file's `priv fn` is callable by short name. Cross-namespace calls
  use the qualified name (`rw_world.platform_new`, `rw_palette.period_index`), types as
  `rw_world.Platform`.
- All mutable game state lives in `rain_world.Game`; subsystem functions take
  `mut g: rain_world.Game` or their own `mut` subsystem structs (`mut g.pet`, `mut p_pet`,
  `mut inp: Input`, `mut rng: rw_math.Rng`). Functions that cross namespaces must be
  `pub fn`.
- Small value types derive `Copy` (`@derive(Copy) pub struct Input`). Big structures stay
  affine and are moved/passed `mut`; no `linear` types are used in the game code.
- Existing code writes explicit numeric suffixes (`0u32`, `42u64`, `0.016`, `1.0 / 60.0`)
  and `for i in 0..3u64`; keep this local style when editing near it — don't mass-rewrite
  suffixes (the compiler accepts omitted ones when the slot fixes the type).
- Constants are `pub const UPPER_SNAKE: T = ...` at the top of the file.
- Tests live inline in `src/main.blood` (`test "sentence" { assert ... }`), construct
  `new_game(seed)` and step with `step(mut g, dt, keys)`. Feature files keep their own focused
  tests too. No `provide` layers are needed in the current tests.
- No `blood-lint.json`: `blood lint` reports 0 findings without an allow list (`Look` and
  `Palette` are affine, not `Copy`). Prefer fixing a new finding over adding an
  allow entry.
- Struct fields are written bare (accessible across the package today, as the compiler
  currently treats bare fields as package-public). `ui_kit.Col` is the one struct that marks
  fields `pub`; if a future compiler makes fields private by default, cross-file fields will
  need `pub`.

## JS ↔ wasm contract

`package.blood` declares the FFI symbols; each one is an `@export` on a `pub fn` in
`src/main.blood`. Add both places when adding an export.

| Export | Signature (Blood) | Notes |
|---|---|---|
| `open_game` | `(width: f32, height: f32) -> u64` | returns a `std.hot` box handle holding `Game`; the two args are accepted for the host contract and ignored (logical space is fixed at 960×600) |
| `close_game` | `(handle: u64) -> bool` | `std.hot.try_box_drop<Game>(handle)` |
| `set_view` | `(handle: u64, vx: f32, vy: f32, vw: f32, vh: f32, touch: u32) -> bool` | camera visible rect in logical coords + touch mode |
| `key_event` | `(handle: u64, code: u32, down: u32) -> bool` | JS key codes mapped in `web/main.js` |
| `pointer_event` | `(handle: u64, id: u32, phase: u32, x: f32, y: f32) -> bool` | phase 0 down, 1 move, 2 up (logical coords) |
| `audio_state` | `(handle: u64) -> u32` | persistent bitfield: bit 0 master sound on, bits 1..3 biome index (0..4), bit 4 watch mode, bit 5 night, bits 6..8 time period + 1 (0 unknown; 1 dawn, 2 day, 3 afternoon, 4 dusk, 5 night) |
| `audio_mix` | `(handle: u64) -> u32` | persistent mix: bits 0..7 ambience volume (0..255), bits 8..15 sfx volume, bit 16 master on, bit 17 ambience on, bit 18 sfx on; JS polls it each frame |
| `take_sfx` | `(handle: u64) -> u32` | returns and clears the pending one-shot SFX event mask (`rw_sfx.*` bits in `src/sfx.blood`); JS drains it every frame into `SFX_CUES` in `web/main.js` |
| `take_sfx2` | `(handle: u64) -> u32` | second SFX word (`Game.sfx2`), for cues added after word 1 filled all 32 bits; JS `SFX_CUES` entries for it carry `word: 2` |
| `profile_save` | `(handle: u64, mut out: [f32]) -> u32` | writes the fixed 62-word profile into the JS slice (`rw_spots.PROFILE_WORDS`): spot-book header + 8 records + nest + bond + wish keepsakes/day + keepsake book + onboarding-tips mask; returns word count or 0 if the buffer is too small |
| `profile_load` | `(handle: u64, data: [f32]) -> bool` | restores the spot book (discovered records + nest), bond, wish keepsakes/day, keepsake book and onboarding-tips mask from a profile slice; returns false on wrong length/version so old/corrupt data is ignored |
| `set_motion` | `(handle: u64, reduced: u32) -> bool` | toggles reduced-motion mode (camera sway off); `web/main.js` follows `prefers-reduced-motion: reduce` and updates on change |
| `set_local_time` | `(handle: u64, progress: f32) -> bool` | device wall-clock time as a fraction of the day (0 = midnight); `web/main.js` pushes it at start and every second so the time panel's Sync button can snap game time to local time |
| `frame` | `(handle: u64, dt: f32, mut out: [f32]) -> u32` | steps the game, fills the draw buffer, returns command count |

- **Handle pattern (every export except `open_game`/`close_game`):** the `u64` handle is an
  opaque `std.hot` box id. Move the state out, register a `defer` that puts it back, work on
  it, return. If the handle is invalid return `false`/`0`:
  `let .Some(g) = std.hot.try_box_take<Game>(handle) else { return false }` then
  `defer { std.hot.box_put<Game>(handle, move g) }`. `frame` does the same and returns
  0 if the box is gone. Keep the `defer` immediately after the bind so early returns still
  restore the state.
- **Draw stream:** `frame` receives `out` as a pointer/length slice (`[f32]` from JS:
  `e.blood_alloc(outCap * 4, 16) >>> 0`, `outCap = 524288`). `draw_frame` writes `n`
  commands of 16 `f32` each, indexed as `out[base + k]` (`CMD_WORDS = 16` in
  `src/draw_cmd.blood`). Opcodes understood by `web/main.js` `drawCommands`:
  0 gradient rect (`x,y,w,h, r1,g1,b1,a1, r2,g2,b2,a2`), 1 rect, 2 circle, 3 triangle
  (`x1,y1,x2,y2, color, x3,y3`), 4 radial glow, 5 line (`x1,y1,x2,y2, color, width`),
  6 ellipse, 7 quadratic curve (`x1,y1, cx,cy, x2,y2, color, width`), 8 circle stroke,
  9 transform push (`tx,ty,rot,sx,sy`), 10 transform pop, 11 cloud silhouette
  (`centerX,baselineY,width,height,lightRGB,alpha,shadeRGB,shape`), 12 rounded-rect fill
  (`x,y,w,h,radius, color`), 13 rounded-rect stroke (`width, color`), 14 vector text
  (`x,y,size,weight 0..3, color, six packed char pairs` = up to 12 ASCII bytes per
  command; `rw_hud.text` splits longer strings and advances by measured glyph widths).
  15 alpha group push (`a`: multiplies the alpha of every command until the matching
  16 alpha group pop; nested groups multiply; the host keeps an alpha stack separate from
  the transform save/restore stack so a transform pop restores the group alpha in effect;
  `draw_frame` uses it to crossfade whole biome groups during a biome transition — see
  "Biome bands and travel").
  **Any new opcode must be added in both `src/draw_cmd.blood` (emitter) and `web/main.js`.**
  If a command buffer fills, `emit_start` silently drops the command (returns `n`).
- **JS numbers:** wasm `u32` arrives as a signed i32 — use `>>> 0`; `u64` handles are
  `BigInt` in JS; `[f32]` slices arrive as `(ptr, len)` with `len` in elements. Refresh any
  `Float32Array` view after `memory.grow` (the current code re-creates it each frame from
  `e.memory.buffer`).
- **Boot order in `web/main.js`:** fetch `game.wasm`, `WebAssembly.instantiate(bytes, {})`
  (no imports), call `e.__wasm_call_ctors()` if present, `blood_alloc` the output buffer,
  `open_game(960, 600)`, `requestAnimationFrame` loop calling `frame(handle, dt, outPtr,
  outCap)`. `dt` is clamped in JS (`Math.min(0.05, ...)`) and again in `frame` to `0..0.05`
  before `step` (tests call `step` directly with larger `dt`).
- **Logical space:** fixed `W = 960`, `H = 600`; JS fits the canvas by cover scale
  `max(cw/W, ch/H)` then clamps the visible logical width to `MIN_VIEW_W..MAX_VIEW_W`
  (`360..960` in `web/main.js`), so portrait phones zoom out instead of cropping into a
  narrow strip. The stage stays bottom-aligned; any extra room above is filled with the
  stage's top sky colour and the HUD may draw into it (no frame clip). The visible logical
  rect goes to `set_view`. HUD is drawn by Blood into the same command stream, so it scales
  with the logical space; touch UI (`touchMode = 1`) is driven by pointer events: a touch
  on the left half spawns the joystick at that point (`Input.joy_ox/joy_oy`) and a tap on
  the right half jumps (no fixed joystick or jump button visuals).
- **Key codes** (`KEYCODES` in `web/main.js` → `src/input.blood`): arrows 1001–1004, KeyA
  65, KeyD 68, KeyW 87, Space 32, KeyV 86 (watch mode), KeyC 67 (call Mochi), KeyX 88
  (cycle watch intention Roam/Stay/Nap), KeyM 77 (sound), Escape 27 (close/wake).
  **Debug-only keys** (act only while `Game.debug_open`; see the debug overlay below):
  Backquote 192 / F1 112 (toggle the overlay), Digit1–5 49–53 (Numpad1–5 map to the
  same; jump to morning/noon/afternoon/evening/night), KeyT 84 (cycle day speed
  Normal→Fast→Slow→Pause), KeyB 66 / KeyN 78 (travel to the next/previous biome band),
  KeyR 82 (restart), KeyH 72 (hide HUD), KeyK 75 (toggle the controls card). Bit meanings
  live in `src/player.blood` (`KEY_*`). Watch mode (`V`, or the dock's eye button / top chip) hands
  control to the pet AI, hides the HUD pods, and shows the current intention in the top
  chip: `Roam` (drives/explore spots, auto-drifts to the next biome every 78 s), `Stay`
  (quiet near the current spot, no drift) and `Nap` (seeks a cozy spot or the nest and
  sleeps; drift paused); press `X` to cycle and wake on V/Esc or a tap of the top chip.
  `C` calls Mochi: it interrupts explore/seek states, perks up with an mrrp and lingers
  calmly for a few seconds (`SIG_CALL`). Placing a snack/toy from the tray also pings
  Mochi with a trill (`SIG_OFFER`). The WebAudio soundscape in `web/main.js` is
  generated locally and follows `audio_state` (biome, watch, night, time period) and
  `audio_mix` (master/ambience/sfx toggles and volumes). Each biome has its own ambience
  bed profile (city rain + traffic hum, meadow breeze + birds/crickets, grove leaves +
  gusts/owl, shore tide swell + gulls/bell, aurora wind + crystal shimmer) that shifts with
  the time of day (dawn/day/afternoon/dusk/night); ambience is trimmed under the sfx bus so
  one-shot cues stay clear.
- **PWA / update flow:** `web/manifest.webmanifest` + `web/sw.js` make the app
  installable and offline-capable. The service worker precaches `index.html`, `main.js`,
  `game.wasm`, the manifest and icons into `rain-world-shell`, then serves same-origin
  files network-first with HTTP revalidation (`cache: 'no-cache'`) and falls back to the
  cache offline, so a redeployed file is picked up on the next load without any version
  bump. `web/main.js` `setupPwa()` detects updates in two ways: a new service worker in
  `registration.waiting` / `updatefound` (sw.js changed), or a periodic shell check of
  `index.html + main.js + game.wasm` (HTTP `ETag`/`Last-Modified`/`Content-Length` via
  HEAD, falling back to a SHA-256 of the bytes; `?check=<ts>` no-store, run at start, on
  visibility/online and every 5 min) differing from the signature loaded at start. Either
  way the app learns about it: the `#update` banner in `web/index.html` appears, `window`
  fires `pwa:update-available`, and `window.pwaUpdate` exposes `{ available, apply() }`.
  The banner / `apply()` reloads into the new version (first asking a waiting worker to
  `SKIP_WAITING` and waiting for `controllerchange`, with a 2.5 s reload fallback). First
  installs do not show the banner. Icons are generated by `python3 web/icons/render_icons.py`
  (edit the scenes there and rerun; it rewrites all four PNGs).
- **Pet pipeline (signals in, events out, one need API):** world/UI interactions
  queue a bit with `rw_pet.signal(mut pet, SIG_*)` (`SIG_EAT_*`, `SIG_CUDDLE`,
  `SIG_CREATURE_MET`, `SIG_FALL`, `SIG_RESPAWN`, `SIG_DISCOVER_SPOT`,
  `SIG_NEST_SLEEP`, `SIG_WAKE_UP`, `SIG_CALL`, `SIG_OFFER`); `process_signals` in
  `src/pet_needs.blood` applies them once at the top of `rw_pet.update` using
  `need_add`, which is the only clamped write path for needs. Drives read needs via
  `need_value` and produce scores; the FSM in `src/pet.blood` only executes the
  chosen action; HUD (`hud.blood`) and mood (`pet_mood.blood`) read through
  `need_value` too. Interaction sites and the FSM never mutate needs directly.
  Feedback leaves through `Pet.events`, drained once by `main.drain_events`.
  Item rules follow the same ownership rule: ids/names/`place_item`/`collect_pickups`
  live in `rw_ambient`; `input.blood` places via `place_item`, `main.blood` maps the
  pickup mask to pet signals.
- **Pet agency (steering + attention + pacing):** full contract in
  [pet-agency.md](../pet-agency.md). Movement ownership is `rw_pet.Lead` in
  `src/pet_guide.blood`: any move/jump input takes `LEAD_WALK` immediately (cancels
  AI state/intent, wakes a sleeper with mrrp, physics receives manual keys with factor
  0); release enters `LEAD_LINGER` (3.2 s on ground) then `LEAD_SELF`. `step_player`
  vetoes a queued AI jump/buffer on the first guided frame. Watch mode (`V`) passes
  zero movement keys and forces the AI selector; `set_watch_mode(true)` calls
  `lead_take`. Looking is independent (`src/pet_gaze.blood`): `update_gaze` scores
  live world cues from items and `PetSense.friend`, tracks by kind + proximity (never
  index), uses hold/lock/rest timers, scans around body facing, and writes only `gaze`,
  `Player.look_x/y`,
  velocity-facing, and `PET_TURN`. The FSM never writes gaze; gaze never writes
  intent/state. Mood pose weights ease through `ease_mood`. `pause_here`, `visit_cool`,
  `play_cool` and `call_timer` pace reactions; `approach` + `update_crossing` use the real roof edge
  (`distance_to_edge`) and `rw_world.next_platform_in_dir` near-lip distance. Draw
  keeps the original velocity head rotation; `anim` restores the full springy
  head lean and look offsets with no neck clamp so head and body can separate
  expressively.
- **Sound event flow (one catalog, one drain, one table):** `src/sfx.blood` (`rw_sfx`) is the
  single list of one-shot cue bits (powers of two). Subsystem logic sets its cue at the
  action site on its own outbox: `Player.events` (jump/double jump/land in `rw_player.update`),
  `Pet.events` (state transitions, voice, quick turn, signal-driven interaction and cosy cues
  in `rw_pet`), `Items.events` (ball bounce/nudge in `rw_ambient`; word-2 cues such as
  `LEAF_RUSTLE` ride `Items.events2` → `rw_sfx.emit2` → `Game.sfx2` → `take_sfx2`, because
  word 1's 32 bits are full), `PlayerFx.events`
  (feather-light running footsteps on the run cycle and the soft stop cue in
  `rw_anim.fx_update`), `Creatures.events` (creature calls), `Input.events` (UI taps and
  tray open/close/select). `drain_events` in `main.blood` merges the six outboxes into
  `Game.sfx` once per `step`; game-level moments (watch, respawn, fall, time keys; biome
  changes are silent — banners only)
  call `rw_sfx.emit(mut g, bit)` directly from `main.blood`. `take_sfx` drains
  `Game.sfx` to JS each frame, where
  `web/main.js` `SFX_CUES` holds one entry per cue keyed by the same name with the same `bit`,
  a per-cue gate, and a synth (`sfxTone`/`sfxNoise`/`sfxPurr`/`sfxChime`); `playSfxBits`
  respects the sound toggle/volume and skips repeats inside the gate. Mochi's voice is
  action-driven, never random-timed: sleep/seek-comfort → hum, wake/seek-food/fall shock →
  mrrp, play/pounce → trill, respawn/cosy rest/cuddle → purr, quick look reversal →
  `PET_TURN` whoosh (0.9 s cooldown in `Pet.turn_cool`).
- **Debug overlay vs player menu:** `Game.debug_open` (`toggle_debug` in `main.blood`) is
  the single dev-only overlay, drawn by `hud.blood draw_debug_panel` (`debug_rect`) over or
  without the HUD. Opened by Backquote/F1 or by holding the time dial for 1 s
  (`rw_input.tick_hold`, `Input.dial_hold*`), which is also how touch devices reach it.
  While open it swallows play clicks (only the dial and the time tray respond: a dial tap
  toggles `time_open`), and enables the simulation keys listed under "Key codes" (1–5, T,
  B/N, R, H, K). The panel shows live clock/place/Mochi needs/wish/book/world readouts and
  the key legend. Player menu only holds cozy verbs: move/hop, call (C), watch (V/X),
  journal, items, map, sound.
- **Onboarding tips:** `Game.tip` (`TIP_MOVE`, `TIP_WISH`, `TIP_HOME`, `TIP_JOURNAL`,
  `TIP_GOAL`, `TIP_TRAVEL`) + `tip_timer` + `seen` bitmask; `main.step_tips` shows one
  short line at a time (move → wish → home → book → first kept wish's home goal → new
  land), `step_clock` fades it, `hud.blood draw_tip`
  draws the card (`tip_text` switches the move line for touch mode). Each tip is marked in
  `Game.seen` when shown and persisted (`PROFILE_SEEN_WORD`), so it never repeats.
- **Biome bands and travel (diegetic edge transition):** the valley is a ring of biome bands along
  x (`rw_biome.band_of_x` / `biome_at_x`, `BAND_SPAN` 4200 px, home `CITY` around the origin,
  band aligned so the start area sits well inside it; the ring wraps both ways, so far left
  and far right keep looping biomes with full scenery). `rw_biome.blend_at_x(x)` returns
  `Blend { prev, cur, mix }` for the colour blend (mix 0.5 at the edge → 1.0 at `BLEND_HALF`
  720 px inside), and `rw_biome.edge_fade(x)` returns the scenery presence (0 at the edge →
  1.0 at `EDGE_ZONE` 440 px inside, so the open gap around an edge stays tiny). `main.step` calls `sync_biome` after world stepping:
  it copies `prev`/`mix` onto `Game.biome_prev` / `Game.biome_mix`, and when the band's
  biome changes it calls `cross_biome` — switching `Game.biome` at the edge, banner toast,
  sfx, `weather_fade = 0`, immediate `rw_weather.retune` + `rw_creature.retune`, warm
  windows for CITY. `rw_draw.draw_frame` blends colour
  (`rw_palette.blend_palette(pal_prev, pal_cur, mix)`) for sky, terrain, weather tint
  and HUD, and while `mix < 0.999 && prev != biome` it morphs the platform foreground
  between the two biomes: platform bodies draw the leaving biome solid then the arriving
  biome on top at `mix` (identical geometry, no sky bleed), decor/props/spots crossfade
  at `1 - mix` / `mix` (alpha groups), camps/creatures/items use the blended palette and
  the current biome. A terrain ridge (`draw_ridge_crest`, `rw_biome.nearest_edge` /
  `CREST_ZONE = 560`) rises at the band edge itself: its world position is the boundary x
  projected through the camera, its height follows `Edge.crest` (1 at the edge → 0 at
  `CREST_ZONE`), drawn between the backdrop layers and the platforms in blended terrain
  colours so it hides the backdrop swap and hides the open gap while Mochi crests it. The
  backdrop stays diegetic instead of crossfaded: backdrop layers get
  `presence = edge_fade(player.x)` and each detail (building/tree/peak/island/lantern/
  hill, via `detail_alpha` in `draw_biome.blood`) owns a hash threshold so it thins out
  one by one approaching an edge — buildings become rare, then empty — and the band fade
  (`density * 2.4`) and the new biome's silhouettes grow back in after crossing; sky
  extras (aurora/shore ocean), ambient life, weather (`weather_fade * (0.22 + 0.78 *
  ramp(mix))`) and clouds fade on the same presence. Map travel (`travel_biome` /
  `set_biome`) is still an instant warp behind the `biome_fade` veil with `biome_prev =
  biome`, `biome_mix = 1`, `weather_fade = 1`; watch-mode drift calls it too. Spots,
  props and critters stay keyed on `Game.biome`, so a band always regenerates the same
  content.
- **Day wish loop:** `rw_wish.Wish` holds the day's wish (one per day). `main.step_wish`
  lapses it at night, opens a fresh deterministic one on the next day
  (`begin_day`, gated by `day_open`), and consumes `Items.placed`. Kept wishes
  (`keep_wish`) bump `Wish.kept`, fire `SIG_WISH_KEPT`, show the toast, add a
  gold star above the roof (`draw_spots.blood`), and feed the home goal ladder
  (`rw_goals.stage_of` → `step_goals` → `Game.home_tier`: keep 2 wishes → amber
  blanket + doormat + chimney smoke, add 3 keepsakes to the book → teal blanket
  + eave lights, keep 5 wishes → plant + porch lantern). Keeping a wish
  plays a cutscene-style "memory" moment (`Game.memory_phase`: `MEM_IN` 0.7 s
  ease → `MEM_HOLD` → `MEM_OUT` 0.5 s; `memory_k` is the 0..1 envelope;
  `dismiss_memory` reverses from the current value). `keep_wish(g, fx_x, fx_y)`
  also stores the wish target's world position in `mem_focus_x/y` (spot
  coords, nearest critter, forage spot, or `Items.placed_x/y` for a placed
  gift). During it: the world clock, watch drift, toast/tip timers pause
  (`step_clock`); the joy beat is a single `rw_anim.fx_hop` + double `fx_pet`
  heart burst fired at keep while `MEM_IN` zooms in. Mochi stays ALIVE during
  the moment — `keep_wish` calls `rw_pet.lead_take`, `step_player` passes zero
  drive keys but `ai_factor` 1.0 (pet keys are zeroed too), so the pet AI keeps
  running: `SIG_WISH_KEPT` is in the `process_signals` pause-beat list, so
  Mochi pauses, smiles, clears a bad mood and the gaze layer naturally looks
  over the wish target (critter/food/toy/warm cues), then resumes pottering
  around inside the zoomed frame (no forced look/mood overrides). The camera
  transform re-centres on Mochi's current position each frame, so the close-up
  follows. `MEM_HOLD` closes itself after `MEM_HOLD_MAX` (4.0 s; 2.2 s in
  watch mode) or early on a tap / fresh key, then `MEM_OUT` returns control.
  `draw_frame` eases an affine
  transform (interpolated from identity, no jump) zooming to 1 + `MEM_ZOOM`
  (1.85×) and centring Mochi near the middle of the frame, restoring before the
  HUD; `hud.blood draw_memory_hud` hides the whole HUD and draws letterbox bars
  plus a "Wish kept" caption and a "Tap or press any key to continue" hint
  (the clean frame is meant for sharing later). Dismiss with a pointer tap
  (`input.pointer_event` intercepts while `memory_phase != 0`) or any fresh key
  edge (`step_memory` compares `keys & ~memory_keys`, so a key held through the
  keep does not skip it); watch mode closes on its own after `MEM_WATCH_HOLD`
  (2.2 s). The wish draws on
  `discover_near` spots, `creatures.greeted`, `PICKUP_FORAGE` and placed items;
  `rw_wish.cue_pos` gives its world beacon and HUD chevron/distance, and the pet
  AI's explore target prefers it (`seekable` kinds). `draw_wish_cue` in
  `draw_spots.blood` renders the beacon; `hud.blood draw_wish_pill` renders the
  strip under the vitals pod and in watch mode.
- **Home from the start:** `establish_home` (called by `new_game` and `reset`)
  takes the origin den (`spot_of(platforms[0], biome)` = `KIND_DEN`), discovers
  it, calls `rw_spots.make_nest` and notes the place in the keepsake book
  (`rw_collect.note_place` then `clear_new`, so no unread ping). `read_profile`
  restores the home den when an older save has no nest. `draw_spots.blood`
  renders it as a warm little house (~3× Mochi): pitched roof with shingles,
  fascia, chimney smoke, ridge star finial, timber trim, lit round attic
  window, star name plaque, and an open arched doorway with a bed, pillows,
  framed landscape picture and hanging lamp inside; discoveries add trinket
  beads around the door arch and kept wishes twinkle above the roof slopes.
  Home goal tiers dress the bed blanket and add a doormat and chimney smoke
  (1), teal blanket and eave string lights (2), and a potted plant and porch
  lantern (3); `Game.home_tier` is kept in sync by `step_goals` from the goal
  ladder (`rw_goals.stage_of` over kept wishes and the keepsake book). `draw_nest_sleeper` (called from `draw_frame` right after
  `draw_player`) draws the breathing blanket, cuff, paws and drifting z's while
  Mochi sleeps at the home spot. Tapping the
  house (`input.nest_at` → `tuck_at_nest`) while Mochi is on the home spot
  calls `rw_pet.tuck_in` (sleep state + `TUCK_HOLD` 3.4 s before AI decisions,
  `SIG_NEST_SLEEP` purr); tapping Mochi itself (`player_tap_hit`) still cuddles,
  movement wakes a sleeping Mochi through `update_lead`, and `SIG_WAKE_UP`
  wakes it on the morning roll (`TOAST_MORNING` + hop + hearts). Sleep only
  happens on the home nest: `rw_pet.rest_target` always returns the nest,
  `ACT_SLEEP` away from it becomes `ST_SEEK_COMFORT`, and a sleeper elsewhere
  wakes on the next decision. At the nest sleep holds until energy is full
  (1.0), ignoring hunger and `SIG_CALL`; only the player moving Mochi or
  `SIG_WAKE_UP` wakes it early. Under `SLEEPY_ENERGY` (0.32) the sleep drive
  pulls Mochi home; under `HOME_RUN_ENERGY` (0.24) `home_pace` runs at full
  pace and stays there at zero energy. The `TIP_HOME`
  line tells the player the house is home and can be tapped to tuck in.
- **Keepsake book (journal):** `rw_collect.Collect` records firsts (places 7,
  critters 5, snacks 5, playthings 6) with an unread `fresh` ping on the dock's
  journal button (`DOCK_COUNT = 6`, `journal_button_rect`, `PANEL_JOURNAL`).
  `main.step` and `step_wish` call `rw_collect.note_*` at discovery/greeting/
  forage/placement sites; `hud.blood draw_journal_tray` shows the pips.
- **Profile persistence (spots/nest/bond/wish/book/tips):** `rw_spots.book_write` / `book_read` encode the
  spot book as a fixed float layout (version 4, record count, discovered records by platform
  coords + biome, nest platform + biome); `main` adds the bond word at
  `rw_spots.PROFILE_BOND_WORD`, wish kept/day (`PROFILE_WISH_KEPT_WORD`/`PROFILE_WISH_DAY_WORD`),
  the two keepsake-book words (`PROFILE_COLLECT_A_WORD`/`PROFILE_COLLECT_B_WORD`) and the
  onboarding-tips bitmask (`PROFILE_SEEN_WORD`).
  Loading a saved profile fires the "Welcome back" toast. JS (`web/main.js`) stores the exact 32-bit patterns as a JSON
  array of u32s under localStorage key `rain_world_profile_v1`, calls `profile_load` after
  `open_game` when a valid profile exists, and persists every 4 s plus on visibility
  hidden/pagehide/beforeunload via `profile_save` into a small `blood_alloc` scratch buffer.
  `window.rainWorldProfile` exposes `{ save(), clear() }`. Invalid/short/old profiles are
  ignored and the game starts fresh.
- **Home goal HUD:** `hud.blood goal_card_rect` / `draw_goal_card` draw a quiet top-left
  card directly under the vitals pod (`y = vitals.y + vitals.h + 4`, same `x` and width as
  the pod; `vitals_width` is 140 max and shrinks to stay clear of the time dial on narrow
  views; the day's wish pill sits under the card via `wish_pill_y`, keeping the bottom
  corners clear for the touch joystick/jump zones). It shows a house mark,
  `HOME GOAL n/3`, the current goal title (`rw_goals.card_title`, short enough for the
  narrow card) and its progress bar; at stage 3 it reads `HOME COMPLETE` + `A dream home`.
  The old pet status line (`notable_status` / `status_text` pill) was removed from the HUD
  so this column fits a phone's top-left above the dense toast (`y = 154`). Tapping it (`input.handle_click`) opens
  `Game.goals_open` → `PANEL_GOALS` (`goals_tray_rect`, `draw_goals_tray`), a tray that
  explains the progression: one row per `rw_goals` tier with its requirement, its house
  reward and progress/Done, the current row highlighted, plus a footer line about keeping
  wishes and filling the keepsake book. The tray opens out of its goal card entry like the
  dock's collapse/expand: one shared container plate (glass + gold rim) morphs its rect
  between `goal_card_rect` and `goals_tray_rect` on the normal `panel_from`/`panel_cur`
  timeline while the card body fades out and the tray body fades in inside it; closing
  folds the same container back into the card, and `panel_visible_rect` returns the
  morphing rect so hit tests follow the animation. The tray is anchored to the card's
  left and top edges (same `x`, same `y`), so it only expands right and downward out of
  its entry instead of re-centering like the bottom trays. The opening timeline is split
  72/28: the plate (and `panel_visible_rect`) finishes expanding to the full tray rect in
  the first 72% while the card fades out, and only then do the tray rows (and their
  progress bars) fade in over the settled container; closing reverses it (tray content
  leaves first, plate folds back, card fades in last). Tray title/reward/subtitle/footer
  text sizes scale down to the tray width on narrow screens. The card steps aside while any
  tray or placement banner is open, in watch/clean view, and while the expanded dock would
  overlap it (narrow screens, `rects_overlap(dock_rect, goal_card_rect)`); tapping outside
  or Esc closes the tray.
- **Tomorrow card (night hook):** while Mochi sleeps at home at night, the first
  sleeping frame of the night sets `Game.tomorrow_timer` (`TOMORROW_CARD_TIME` 3.4 s,
  guarded by `Game.tomorrow_day` so it shows once per night) and `step_clock` fades it;
  the morning roll clears it before `TOAST_MORNING`. `hud.blood draw_tomorrow_card` draws
  a centered card: "Tomorrow", the next home goal with progress (or home complete), the
  upgrade it warms up, and "A fresh wish will be waiting at dawn."
- **HUD interaction (no modal overlays):** top-left mood pod (a single mood word from
  `rw_pet.mood_word` — Content/Curious/Cosy/Dozy/Peckish/Bored/Sleepy/Playful/Uneasy — plus
  subtle energy and comfort hint bars; tapping the pod cuddles Mochi; the home goal card
  sits right under it with the wish pill below the card), top-right read-only time dial (progress arc + sun/moon +
  period + biome; a short tap does nothing for the player; the pace glyph only shows in
  debug), and the collapsible icon dock (`DOCK_COUNT = 5`, `DOCK_W = 218`): **Journal**
  (`journal_button_rect`, unread dot while `rw_collect.has_new`), **Items**
  (`items_button_rect`), **Watch** (`watch_button_rect`), **Map/travel**
  (`biomes_button_rect`; the biome tray is drawn as the valley ring: connected orbs, the
  current biome highlighted, a home badge on the nest biome or City before a nest exists,
  and the "Walk to cross - tap to travel" line), **Sound** (`sound_button_rect`; the
  speaker shows a slash when master is off or both channels are off). Items and map open as
  bottom trays (`item_slot_rect` / `biome_slot_rect`): tap a slot to pick/travel, tap
  outside or Esc to close. The day pace defaults to `TIME_SPEED_NORMAL`, which follows the device clock at real-world rate (one day = 24 h, `REAL_CYCLE`); Pause/Slow/Fast are manual pacing that break sync until Normal or Sync is used again. The speaker opens the sound tray: two stacked channel
  cards (`Ambience`, `Effects`), each with its own toggle switch and full-width volume
  slider (press and drag the slider; `sound_drag` tracks the pointer;
  `sound_row_toggle_rect` / `sound_row_slider_rect` are the hit rects). `M` still toggles
  the master mute without a tray control. The time dial toggles the time tray
  (`PANEL_TIME`): a `Local time` card showing the device clock (`local_clock_text`)
  whose tap syncs `Game.time_progress` to `Game.local_progress`
  (`rain_world.sync_local_time`, fed by the `set_local_time` export, which keeps
  the clock on local time by default via `rain_world.note_local_time`), and a
  `Time speed` card with four preset chips (`Pause`/`Slow`/`Normal`/`Fast` →
  `Game.time_speed`, hit rects `rw_hud.time_speed_rect`); `T` still toggles
  fast/slow. On every view size the dock folds away behind a small `...` toggle
  (`dock_toggle_rect`, `Game.dock_open`, `rw_hud.dock_collapsed`) under the time dial at
  the top-right; tapping it expands the dock row (`dock_rect` / `dock_button_at`)
  anchored to that toggle, with `Game.dock_anim` morphing the pill and sliding its five
  icons out one by one from the toggle (keys first, then sound, watch, items, biomes).
  Every dock item shares one behaviour (`activate_dock` / `dock_hit` in
  `input.blood`): exactly one menu is active, tapping another dock icon swaps the
  active tray in place, keys toggles the bottom shortcut bar (`Game.hints_open`, off
  by default) as another exclusive menu, and watch mode is the exception that leaves
  the HUD for the watch chip. Tapping outside the active tray dismisses it and folds
  the dock (Esc does the same); selecting an item/slot inside a tray keeps the dock
  open. All bottom-panel content (shortcuts row, items/biomes/sound/time/journal/goal trays) is drawn
  in `draw_bottom_panel` from one transition timeline owned by `main.blood`:
  `panel_target_id(g)` turns the open booleans into a `rw_hud.PANEL_*` target and
  `step_panels` advances `Game.panel_from` → `Game.panel_cur` with a single
  `panel_anim` at `PANEL_RATE` (rapid retargets keep the outgoing side that is still
  visible). `hud.blood` reads only that timeline: `panel_stage` stages glass then body
  on open and body then glass on close (pure fades in place), while a panel-to-panel
  switch morphs one plate between the two `panel_rect` layouts and hands bodies off
  through `panel_out_alpha` / `panel_in_alpha` with a zero-overlap gap — the shortcut
  pill uses the same path as the trays. Input dismiss tests (`handle_tray_click`,
  `handle_sound_click`, `handle_hint_click`) use `rw_hud.panel_visible_rect` — the
  plate rect as currently drawn — and clicks inside the dock plate keep both dock and
  panel open.
  `hud_icons.blood` holds the vector glyphs.

## Where to change what

- Gameplay/physics/pet/AI/weather/biome rules: the relevant `src/rw_*` file; the frame
  loop orchestration in `src/main.blood` `step` (and its `step_*` helpers).
- World streaming: `extend_world`/`cull_platforms` re-anchor `first_x/first_y/last_x/last_y`
  from the surviving `Span`, and `update_layer` culls far buildings and refreshes the layer
  anchors, so walking back regenerates instead of leaving a gap. `gen_prev` (leftward
  streaming) uses the same vertical band as `gen_next` (`ground_y - 150..+ 60`) and scales
  its wide gaps by `calc_max_gap(new_y - last_y)` (capped at 0.60 of the jump arc), so
  walking left over any distance stays fully connected and jumpable.
- New visual element: add emit calls in `src/draw.blood` (or `draw_biome.blood` /
  `draw_sky.blood` for backdrops and weather), a matching emitter in `src/draw_cmd.blood` +
  opcode in `web/main.js` if needed, and a test in `src/main.blood` if it changes state.
- New HUD/panel: `src/hud.blood` (layout + drawing, rects exported for `input.blood`),
  glyphs in `src/hud_icons.blood`, text via `src/hud_text.blood`, emitted through `draw.blood`.
  Keep HUD taps handled in `input.blood` (`handle_click` / `handle_tray_click`).
  HUD colours/materials come from `rw_hud.chrome(pal)` (`Chrome`: plate fill, rim/spec,
  tracks, ink, glow) — route new widgets through it instead of literals. `glass_plate`
  builds the glass look from existing draw primitives only (no host opcode), so the HUD
  stays portable if the JS renderer is replaced. Adding `pkg/*` deps: see
  [packages.md](packages.md).
- New pet mood/behaviour: pipeline rules in `docs/architecture.md`; steering changes
  in `src/pet_guide.blood`; new sights/cues in `src/pet_gaze.blood` (`GAZE_*` +
  `sights` + `gaze_status`); add a `SIG_*` bit and handler branch in
  `src/pet_needs.blood` for external effects, new need ids/rates and drive scores in
  the same file, state transitions and `approach`/crossing logic in `src/pet.blood`,
  mood tables in `src/pet_mood.blood`. The pet reads the world through `PetSense`
  (night, idle time, nest/explore/rest/friend targets) and sees platforms/items
  through the slices passed to `update`. See [pet-agency.md](../pet-agency.md) for the
  invariants and small next tasks.
- Day wish / keepsakes: `src/wish.blood` (`rw_wish`) owns the wish draw, matching,
  cues and lapses; `src/collect.blood` (`rw_collect`) owns the keepsake masks.
  Call sites and visuals live in `main.blood` (`step_wish`, `keep_wish`),
  `draw_spots.blood` (`draw_wish_cue`, nest keepsakes/tiers) and `hud.blood`
  (`draw_wish_pill`, `draw_journal_tray`). New collectible → add a mask/count in
  `rw_collect` and a `note_*` call at the event site.
- Biome travel: `rw_biome` band helpers + `main.travel_biome` / `sync_biome`.
- Spots and nest: `src/spots.blood` (`rw_spots`) owns deterministic `spot_of(plat, biome)` content and the `Game.spots` (`Book`) memory (discovered records + home nest). `main.blood` seeds the town home via `establish_home`/`make_nest`, discovers spots on proximity (`SIG_DISCOVER_SPOT`), records sleep starts (`note_sleep_near`, emergent nest forms after `NEST_SLEEP_COUNT` cozy sleeps → `SIG_NEST_SLEEP`), tucks Mochi in on a house tap (`rw_pet.tuck_in`), rolls night to morning at the nest (`NEST_MORNING_SLEEP` → `SIG_WAKE_UP` + `TOAST_MORNING`), and `extend_world` re-injects the nest platform via `ensure_nest_platform`. `draw_spots.blood` renders spot cues and the home house/sleeper overlay (`draw_nest`/`draw_nest_sleeper`). Design notes in `docs/pet-life-design.md` §5.
- Biome encounter creatures: `src/creature.blood` (`rw_creature`: one `KIND_*` per biome, names, spawn/flee logic, `greeted` counter) and `draw_creatures` in `src/draw.blood`.
- Platform props: `src/props.blood` (`rw_props.prop_count` / `prop_at`, deterministic from platform x/y/w, biome `KIND_*`, camp-clear check) drawn by `draw_props` in `src/draw_props.blood` (called from `draw_platforms`).
- Placeable/forage items: `src/ambient.blood` owns item definitions (`ITEM_*`, `item_name`, `item_for_row`), `place_item` and `collect_pickups`, plus updaters (and the transient biome leaf piles that scatter on contact, `Pile`/`nearest_pile`); tray layout/icons in `src/hud.blood`; placement clicks in `src/input.blood` call `rw_ambient.place_item`; `main.blood` maps the `collect_pickups` mask to `rw_pet.signal`; rendering in `src/draw.blood`.
- Onboarding / debug: new tip → add `TIP_*` + text branch in `hud.blood tip_text` and a
  trigger condition in `main.step_tips`; new debug control → gate on `g.debug_open` in
  `main.blood`/`input.blood` and add a row/legend item to `draw_debug_panel`.
- New input: `KEY_*` bit in `src/player.blood`, mapping in `src/input.blood` + key table in
  `web/main.js` (test in `src/main.blood` via `step(mut g, dt, key_bit)`).
- New sound cue: add the const in `src/sfx.blood` (next free power of two; word 1 is full, so
  newer cues go in the word-2 section and are emitted with `rw_sfx.emit2` / set on
  `items.events2`), set that bit at
  the action site (`p.events`/`pet.events`/`items.events`/`fx.events`/`creatures.events`/`input.events` in the owning subsystem,
  or `rw_sfx.emit(mut g, rw_sfx.X)` in `main.blood` for game-level moments; pet interaction
  cues belong in the `process_signals` handler in `src/pet_needs.blood`, not at the call site),
  then add one
  `SFX_CUES` entry in `web/main.js` keyed by the same name with the same `bit` (plus
  `word: 2` for a word-2 cue), a `gap`
  (repeat gate in seconds) and a `play` synth. `drain_events`, `take_sfx` and `playSfxBits`
  need no changes.
- New export: `@export("name") pub fn ...` in `src/main.blood` + symbol in `package.blood`
  `ffi.symbols` + call in `web/main.js`.

When done: `blood check` + `blood lint`, `blood test`, rebuild `web/game.wasm`, and verify
the page loads (serve `web/` over http).
