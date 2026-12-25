# mochi_blood — cozy cloud-garden game (Blood → Wasm → Canvas 2D)

Mochi the pet lives in a five-biome valley: walk, hop, discover spots, keep daily
wishes, fill the keepsake book, and warm up the house. Blood v0.0.22 compiles `src/`
to WebAssembly; native ES modules in `web/js/` draw the packed command stream on a 2D
canvas. No third-party dependencies, no C sources, no runtime synth.

## Commands

```sh
blood check
blood lint
blood test
blood test -k 'name'
blood build mochi_blood --target wasm32-unknown-unknown --emit cdylib --opt=z -o web/game.wasm
blood run --release tools.bake_audio.main -- web/assets
blood run --release tools.gen_protocol.main > web/protocol.generated.js
python3 -m http.server 4173 --bind 127.0.0.1 --directory web   # play (Run / .freemilk/launch.json uses this)
node scripts/shot.mjs /tmp/shot.png http://127.0.0.1:4173/ key:Digit2 wait:700
```

`blood` lives at `~/.blood/bin/blood` (pinned `toolchain: "0.0.22"` in `package.blood`).

## Task router

| Task | Edit here |
|---|---|
| Add a wish / goal / tip / toast kind | `src/content/wishes.blood`, `src/content/goals.blood`, `src/content/strings.blood` (exhaustive `match` lists remaining sites) |
| Tune a biome palette, weather or ring | `src/content/biomes.blood`, `src/content/palettes.blood` |
| Add an item, creature or spot kind | `src/content/items.blood`, `src/content/creatures.blood`, `src/content/spots.blood` (+ icons in the matching UI panel) |
| Change chunk generation / streaming | `src/world/chunk.blood` (pure hash-seeded), `src/world/platform.blood` (LRU + grid) |
| Tune physics or jumping | `src/player/player.blood` (`player_tests.blood` covers landing/jumping) |
| Tune pet needs, drives, FSM, gaze, mood, lead | `src/pet/needs.blood`, `src/pet/signals.blood`, `src/pet/update.blood`, `src/pet/gaze.blood`, `src/pet/mood.blood`, `src/pet/lead.blood`; invariants in `docs/pet-agency.md` |
| Add or change a HUD panel | new file in `src/ui/panels/` + one `Panel` variant in `src/ui/view.blood` + dispatch in `src/render/hud.blood`; `src/host/input.blood` stays untouched (regions carry actions) |
| Change HUD layout or theme | `src/render/hud.blood`, `src/ui/widgets.blood`, `src/ui/theme.blood` |
| Visual polish: sky, backdrop, world, props, house, actors, weather | `src/render/*.blood`, `web/js/renderer.js` |
| Add a draw primitive | `src/render/cmd.blood` (Op + emitter + payload test), then `web/js/renderer.js` and regenerate `web/protocol.generated.js` |
| Add a sound cue | `src/content/cues.blood` (`SfxId` + `ALL_SFX` + `sfx_sample`), recipe in `tools/bake_audio.blood`, regenerate WAVs |
| Change save fields or migration | `src/save/profile.blood`, `src/save/migrate.blood`; fixtures in `src/save/profile_tests.blood` |
| Touch/keyboard/gamepad input | `src/host/input.blood` (bindings table), `web/js/input.js` |
| Save/local time/PWA/audio host | `web/js/storage.js`, `src/host/device.blood`, `web/js/pwa.js`, `web/js/audio.js` |
| Frame pipeline order or game events | `src/app/step.blood`, `src/app/flow.blood`, `src/app/entities.blood`, `src/app/events.blood` |

## House rules

1. **Typed enums over bitsets.** No new `u32` flag masks or kind constants; adding a variant should break exhaustive `match` sites so the compiler lists the work. Storage masks in `src/save/collect.blood` are behind a typed API.
2. **One namespace per folder** (`rw_app`, `rw_core`, `rw_world`, `rw_player`, `rw_pet`, `rw_content`, `rw_ui`, `rw_render`, `rw_audio`, `rw_save`, `rw_host`). Cross-folder calls are `pub`; sibling files share the namespace.
3. **Determinism:** sim is a pure function of `(state, input tape, seed)`. No wall-clock or OS randomness in `src/`; host time enters via `push_input` events; RNG is hash-seeded per `(seed, chunk, purpose)`.
4. **Do not edit generated files by hand:** `web/protocol.generated.js`, `web/assets/sfx/*.wav`, `web/assets/ambience/*.wav`, `web/game.wasm`.
5. **Toolchain pinned:** `toolchain: "0.0.22"`. No new deps; std derives only (`Copy, Eq, Show, std.Json`); compiler workarounds stay isolated with a comment.
6. **Visual fidelity first:** match or exceed the reference `rain_world` project; Mochi stays 1:1.

## Blood reference

Offline v0.0.22 reference lives in `docs/blood/` (start at [README.md](docs/blood/README.md)):
[language.md](docs/blood/language.md), [std.md](docs/blood/std.md), [ffi-wasm.md](docs/blood/ffi-wasm.md),
[pitfalls.md](docs/blood/pitfalls.md), [cli.md](docs/blood/cli.md), [new-to-me.md](docs/blood/new-to-me.md),
[packages.md](docs/blood/packages.md). Ask the compiler when unsure: `blood guide <topic>`,
`blood map --sig '<pattern>'`, `blood show --docs <sym>`.

Must-know Blood v0.0.22: `let x = 1` is mutable (no `let mut`); params borrow unless `mut`/`move`
at both signature and call site; `pub` cross-namespace, `priv` file/sibling only; exhaustive
`match`; no `as` casts (`.to_u64()`); no `str + str` (interpolate `"$a$b"`); no `/* */` comments;
an enum/struct holds only `Copy` fields to derive `Copy` (no `str`); `@export` fns cannot fail.

Other docs: [architecture.md](docs/architecture.md), [pet-agency.md](docs/pet-agency.md),
[decisions.md](docs/decisions.md), [pet-life-design.md](docs/pet-life-design.md).
