# Decisions — mochi_blood rebuild

Irreversible or architecture-shaping decisions only.

- **Package name `mochi_blood`, toolchain pinned `0.0.22`.** Build contract stays
  `blood build mochi_blood --target wasm32-unknown-unknown --emit cdylib --opt=z -o web/game.wasm`;
  `package.blood` uses `src: "."` so `tools/*.blood` are part of the package and runnable via
  `blood run tools.<name>.main` without a second package.
- **One namespace per folder** (`rw_app`, `rw_core`, `rw_world`, `rw_player`, `rw_pet`,
  `rw_content`, `rw_ui`, `rw_render`, `rw_audio`, `rw_save`, `rw_host`). Sibling files share the
  namespace; cross-folder calls are `pub`. Tests are colocated `*_tests.blood`.
- **ABI v1:** `open_game`, `close_game`, `set_view`, `push_input` (packed input kinds),
  `frame(handle, dt, out: [u8]) -> bytes`, `profile_save/load` (UTF-8 JSON),
  `audio_state` (mix bits), `audio_scene` (biome/period/night/watch bits),
  `take_audio(mut out: [u8])` (12-byte records: u32 code, f32 pan, f32 gain), `state_hash`.
  `audio_scene` is an extra tiny export so `audio_state` can keep 8-bit volume fields.
- **Packed draw stream:** every command is `[u8 op, u8 aux, u16 payload_len, payload...]` with
  little-endian f32/u32 fields; colors are 0xAARRGGBB. `tools/gen_protocol.blood` emits op
  codes, fixed payload sizes, input kinds, key codes, SFX map and bits from the same Blood
  definitions; `src/render/cmd_tests.blood` locks fixed payload sizes.
- **Renderer strategy:** Canvas 2D with same-color fill batching, cached color CSS strings,
  cached gradient strips (offscreen canvas), cached radial glow sprites, cached cloud Path2D +
  gradients, and cached rendered text bitmaps. No WebGL/offscreen backdrop caches yet; Blood
  culls to the view and the stream is renderer-agnostic.
- **World:** chunks are pure hash-seeded functions of `(seed, cx)`, each 4200px wide aligned to
  one biome band, with boundary bridges owned by the chunk to the right (flush tiling, gaps ≤ 44px,
  rises ≤ 44px). Resident chunks are center ±1; a 24-entry LRU avoids regeneration. Flattened
  platforms are sorted by x and queried through a 128-bucket sorted index (`src/core/grid.blood`).
  The home platform is a fixed fixture inside chunk 0; emergent nests live in the spot book only
  because chunk geometry regenerates identically.
- **Pet:** the proven pipeline (signals → needs → drives → FSM → events) is kept, with typed
  `Signal`, `Need`, `PetState`, `PetAction`, `GazeKind`, `LeadMode`, `Intent`. `Lead` mode `Auto`
  replaces the old `Self` variant (`Self` is a keyword in Blood).
- **UI:** one-pass layout/draw/hit in the same call; hit regions carry their `UiAction` and are
  resolved on the next step (one frame of latency); keyboard focus cycles focusable regions with
  Tab and triggers with Enter; clicking outside a panel issues `ClosePanel`. New panels need no
  `host/input.blood` changes. `UiState`/`Regions` are Copy values (3KB copies per frame are
  allocation-free and cheap).
- **Audio:** baked WAVs (22050 Hz SFX, 16000 Hz ambience loops + a 4 s music pad) synthesized by
  `tools/bake_audio.blood` (`blood run --release tools.bake_audio.main -- web/assets`). Ambience
  file list is `city/meadow/grove/shore/aurora` + `music`.
- **Save:** Profile JSON v1 (`@derive(std.Json)`) with `version`; `profile_decode` migrates
  version 0 (`legacy` 62-word float array from the old game's localStorage key) via
  `src/save/migrate.blood`. JS only stores the string under `mochi_blood_profile_v1` and imports
  `rain_world_profile_v1` once when the new key is absent.
- **No size/command budgets:** the earlier `./dev` wrapper, budget files and benchmark scripts
  were removed so polish is never capped; the game builds with plain `blood` commands and visual
  fidelity is the priority. `blood-lint.json` allows `large_copy_struct`, `bool_param_flag`,
  `unwired_export` (intentional Copy UI/index values, explicit boolean flags in small APIs, and
  public helpers kept for tests/tools).
- **Visual parity:** HUD, dial, dock, hint bar, panels, overlays, props, creatures, items,
  biome backdrops, weather and world art mirror the rain_world reference; Mochi keeps the old
  body/head spring pose constants, shape and eye expressions 1:1 (`src/render/actors.blood`,
  `src/player/anim.blood`). Text is drawn directly via `fillText` for crisp rendering.
- **PWA icons:** copied from the original project's baked PNGs; no SVG/PNG bake tool yet
  (`bake_icons` is not present, so icon drift is not generated).
- **PWA offline:** service worker precaches the shell; `web/js/audio.js` warms the audio cache
  after the first user gesture via a `WARM` message.
- **No external packages:** zero Blood deps; verify/fuzz uses `std.Tape` property tests plus the
  Node wasm harness.
