# Blood packages — evaluating and adding deps

Offline notes for a fresh agent: how to check a package before touching
`package.blood`, what we already evaluated, and what the results mean for this repo.

Full catalog list: `blood guide packages`; everyday `std` signatures and the
package catalog: [std.md](std.md). Upstream package READMEs live in the Blood repo
under `pkg/<name>/README.md` and are cached locally once fetched (see below).

## Inner loop (no manifest edits needed)

```sh
blood pkg add <name> --dry-run          # resolves + prints caps/grants/allow-ffi needs
blood pkg add <name>                    # edits package.blood, creates package.lock
blood map --sig '<name>.*'              # public API of everything the dep exposes
blood show --docs '<name>.<symbol>'     # one symbol's docs
blood pkg info <name>                   # only after it is a dependency
```

- `--dry-run` is the cheapest probe. It fetches and resolves, prints the exact
  `Dep { ... }` it would write, and touches no files.
- If the dry-run prints `authority approval required`, the dep needs
  `--allow-ffi` and/or `--allow-callback <symbol>` — that means native C sources/libs;
  it will not build for `wasm32-unknown-unknown` without a matching toolchain.
- After adding, the dependency source is unpacked under the repo store at
  `.blood/pkgs/<sha256>/` (gitignored). Open its `README.md` first; that is the
  authoritative usage reference, fresher than `docs/blood/std.md`.
- `blood pkg add` creates `package.lock`. If you decide against the dep, revert
  `package.blood` **and** delete `package.lock` so the tree stays clean.
- `blood pkg add` accepts `.Blood` (compiler tag), `github:owner/repo@tag`, or a local
  path. There is no central registry.

## Packages we already evaluated (compiler v0.0.22, tag 0d7ddcf)

### `gpu` — no backend, contracts only

`blood pkg add gpu --dry-run` → clean (no ffi). Modules: `handles` (linear
buffer/texture/shader/pipeline/pass/encoder handles + usage masks), `service` (the
`service Gpu` contract with typestate pass transitions and explicit `Fence`
submission), `layout` (row pitch / clipped boxes), `lease` (fence-exact reclamation),
`ring` (per-frame bump allocator), `cache` (LRU + binary cache envelope), and a
`Gpu.Sim` test layer (`provide { Gpu.Sim }`). Its README states backend drivers —
Metal, D3D12, Vulkan/wgpu, browser WebGPU — live **outside** the package.

**Use it for:** designing a GPU-host abstraction in pure Blood (resource lifetime,
frame rings, simulation tests), or if a native/WebGPU host is ever written.
**Not useful for:** giving the browser a renderer — it rasterizes nothing and has no
wasm/browser backend. We reverted it.

### `ui` — native window toolkit (needs FFI)

`blood pkg add ui --dry-run` →
`Dep { name: "ui", source: .Blood, allow_ffi: true, allow_callbacks: ["blood_ui_live_relayout_cb"] }`.
It pulls `ui.tokens`, `ui.handoff`, `ui.render_plan`, `ui.authority` and `abi`.
Contents worth knowing: `ui.View` immediate-mode layout (`col`/`row`/`text`/`button`/
`canvas`), `ui.Style`, `ui.canvas` (triangle-based vector `Ctx`: `line`, `quad_bezier`,
`arc`, `ring`, `tri`, styled strokes, `begin`/`set_clip`), `ui.engine` tri instances,
`ui.kit`, and platform hosts under `ios/`, `host/`, `gpu/`.

**Reality check:** the fetched package has **no `web/` directory** (the README links
`web/README.md` for `ui.web`, but the snapshot omits it), and it requires C sources
(13 sources, 21 libs, wgpu-native) — so it is a native-only path here and would need
`--allow-ffi` plus a working C/GPU toolchain. Porting this canvas-2D game to
`ui.canvas` would be a renderer rewrite, not a drop-in. We reverted it.

### Other visual/media packages (catalog only, not tried)

`color`, `image`, `shader`, `materials`, `motion`, `noise`, `audio` — listed by
`blood guide packages`; probe each with `--dry-run` + `blood map --sig` before adding.

## What this means for rain_world

- Keep `package.blood` dependency-free for the game build; the web target needs
  `WebAssembly.instantiate(bytes, {})` with zero imports (`main.js`), so any
  C-backed package breaks it.
- The HUD material (see `src/hud.blood` `Chrome` / `glass_plate`) is built only from
  existing draw-command primitives, so it stays portable if the JS host is replaced.
  Do not add new host-only opcodes for a visual; if true backdrop blur is ever
  needed, the pure-Blood path is a Blood rasterizer behind the same command stream.
- The experimental JS-backed liquid-glass patch (backdrop blur + refraction, opcode
  15 in `draw_cmd.blood` + `drawGlass` in `main.js`) is saved locally as
  `.context/liquid-glass.patch`; it is not part of the build.
