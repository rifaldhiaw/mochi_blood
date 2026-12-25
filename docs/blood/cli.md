# CLI, workflow, tests, packages, install

`blood --help` / `--help-all` / `blood VERB -h`. Piped output is compact.
`check`, `test` (without `--update`), and `build` preserve files byte-for-byte.
Non-test files run sibling `*_tests.blood` + 1-hop callers (widening if none match and none
were refused). A bare name picking `>500` tests, or widening by `>500`, needs `--all-reaching`
(or `BLOOD_TEST_ALL_REACHING=1`). Cache hits can lift the cap outside `--list`.

## Verbs

`blood [--db DIR] [--store-branch NAME] ...`

| Question | Command |
|---|---|
| Start, learn, inspect | `new [PATH] [--name PKG] [--lib \| --workspace]` / `guide [topic\|list]` / `show [--sig \| --docs \| --callers \| --expanded] SYM...` |
| Bind the checkout | `load DIR` (a plain load checks the whole checkout) |
| Types, ownership and lints | `check [PATH\|SYM...]` / `lint [--fix [--dry-run]] [--dead [--entry NAME]...] [NAME\|FILE...]` |
| Signatures and structure | `map [PATH\|GLOB...] [--sig] [--docs] [--all] [--deps] [--outline] [--kind fn\|type\|trait\|impl\|test]` |
| Tests | `test [TARGET...] [-k TEXT] [--all-reaching] [--list] [--dev \| --release] [--guard[=underflow]] [--seed N \| --seeds N\|START:COUNT \| --fuzz N\|Ns \| --replay TOKEN] [--trials N] [--shrink-probes N] [--engine vm\|native] [--trace] [--timeout SEC\|TEST=SEC]... [--show-output] [--update] [--slowest N]` |
| Build and measure | `build [ENTRY] [-o OUT] [--dev] [--emit exe\|dylib\|cdylib\|staticlib\|ir] [--target TRIPLE]` / `build --std-store DIR` / `run [--dev \| --release] [--symbols] [--target TRIPLE] [ENTRY \| FILE.blood] [-- ARGS...]` / `bench [-k SUBSTR] [--compare REF]` / `profile ENTRY [--alloc] [--heap-live] [--compare TAG\|PATH]` |
| Packages, cache, toolchains | `pkg add\|remove\|update\|lock\|fetch\|why\|info` / `cache prune [--max-gb N] [--dry-run]` / `toolchain install <ver>\|list\|default <ver>\|use <ver>` / `update [--check] [--offline]` / `daemon start\|stop\|status\|serve [--stdio]` / `lsp` |

Global flags: `--db`, `--store-branch` (not `test`), `--json`, `--color`, `--no-color`,
`--format=tty|compact|json`, `--frozen`, `--self-profile[-json]`, `--self-profile-trace`,
`--all-errors`. `BLOOD_DAEMON=1` opts into a resident daemon (`check`/`build`).
`BLOOD_STD_STORE=0` disables mounting the sealed `std-store`; an invalid explicit path fails
closed. `$BLOOD_CC` picks the C compiler (Clang 16+ needed).

## Workflow

```sh
blood load .                                          # once; .blood/store else .blood/store-main
blood test -k 'name' path/to/file_tests.blood         # inner loop; --help-all for all verbs
blood check compiler/own/ && blood lint compiler/own/ # finish gate (once at end)
blood build --dev blood.drive.main -o /tmp/blood-dev  # omit --dev for release self-build
```

- Verdicts auto-sync disk edits on the default branch unless `--frozen`.
- In this project: `blood test`, `blood check`, `blood lint`,
  `blood build rain_world --target wasm32-unknown-unknown --emit cdylib -o web/game.wasm`
  (see [project.md](project.md)).

## `blood test` details

- `TARGET...`: non-test file runs sibling `*_tests.blood` + 1-hop callers; `--all-reaching`
  widens.
- `-k TEXT`, `--exact`, `--list`: name filter; list only. `--tag A,B`, `--skip-tag A`.
- `--seeds START:COUNT` / `--seed S` (`--seeds COUNT` = `0:COUNT`; not with `--fuzz`/`--replay`);
  `--fuzz N|Ns` (VM candidates or timed search); `--replay TOKEN` (`bt1_` token).
- `--engine vm|native`: tape parameters and fibers need `vm`.
- `--dev` (default, `-O0`) / `--release` (`-O3`), with `--guard` (rejects `--fuzz`) or one
  of `--asan`, `--tsan`, `--ubsan` (not both). `--ubsan` checks only C/Objective-C; Blood
  checks its own arithmetic and bounds.
- `--trace TEST|TOKEN`: one VM case verdict, frames, last 256 events.
- `--show-output`, `--slowest N`, `--last`, `--failed`, `--update` (may alter sources).
- `--timeout SEC|TEST=SEC`, `--trials N`, `--shrink-probes N`.
- Env: `BLOOD_TEST_TIMEOUT_MS`, `BLOOD_TEST_VM=1` (VM lane for pure tests),
  `BLOOD_TEST_CC=clang|libllvm`, `BLOOD_TEST_COHORT=0|1`, `BLOOD_TEST_ALL_REACHING=1`,
  `BLOOD_TEST_PROFILE=1`, `BLOOD_NO_VERDICT_CACHE=1` (bypass cached verdicts).
- **No matching test exits `2`.** Piped output is compact. `--json` output shapes are
  described in [pitfalls.md](pitfalls.md#json-diagnostics-and-cli-refusals).

## Performance: `blood profile` / `blood bench`

Measure first: same machine, one change, old and new interleaved.

| Question | Command |
|---|---|
| Which `blood` stage is slow? | `--self-profile` (`--self-profile-json`, `--self-profile-trace FILE`) |
| Where does my program spend time? | `blood profile ENTRY --lines`; `--callers SUBSTR` |
| What does a function compile to? | `blood profile ENTRY --fn SUBSTR --asm` |
| What allocates / is live at exit? | `--alloc`, `--heap-live` |
| Traps/spills left? | `--static`; `--prove` counts checks before LLVM |
| Did it get slower? | `--save TAG`, then `--compare TAG`: exits 2 if instructions, allocs or copies rise |
| Which of two programs is faster? | `--against CMD` (`--runs` even, 6+) |

`blood bench [-k SUBSTR] [--samples N] [--hw] [--save TAG] [--compare REF]` runs every public
`bench_*` function (`mut b: std.perf.Bencher -> u64`, no `needs`/`fails`/`requires`/type
params); a `needs` declaration exits 1 (`unsupported_service_needs`).

```blood
pub fn bench_sum(mut b: std.perf.Bencher) -> u64 {
    let acc: u64 = 0u64
    while b.step() { acc = acc.wrapping_add(1u64) }
    acc
}
```

- Budgets: `@budget(max_steps: .., max_heap_allocs: .., max_buffer_copies: ..)` — error in
  `const`, runtime trap in `fn` (`step_budget_exceeded`, `heap_budget_exceeded`,
  `buffer_copy_budget_exceeded`). Budgets stop inlining; put them on a private test wrapper.
- `@overflow(wrap)` per function wraps `+ - *`, unary `-`, masks shift counts; `MIN / -1`,
  `MIN % -1` still trap; `@overflow(trap)` is the default.
- Hints: `@inline`, `@inline(always)`, `@inline(never)`, `@cold` (never pair `@cold` with
  `@inline`; `@cold`/`@inline(never)`/`@target_feature` refused on `@intrinsic`).
- SIMD `std.simd.*.load_slice`/`store_slice`; on x86-64-v3 prefer two `u8x32` with
  `boolx32.bitmask()` over `u8x64`; avoid `pdep`/`pext` on AMD Zen 1/2.
- `BLOOD_THREADS` (`1..=4096`) sets `PoolTasks` width; `BLOOD_JOBS` compiler workers;
  `BLOOD_OBJ_CACHE=0` disables object cache. Runtime checks `BLOOD_RT_SCRUB`,
  `BLOOD_RT_NOCACHE`, `BLOOD_RT_GUARD`, `BLOOD_LOCKDEP` stay env-selectable in `--release`.
- `blood build --lto thin`, `--opt 3`, `--pgo generate` then `--pgo use=merged.profdata`.

## Packages, workspace, toolchain

- `package.blood`: only `name` is required; fields `entry`, `src`, `version`, `deps`,
  `test_deps`, `grants`, `caps`, `ffi`, `trust`, `batches`, `unloaded`, `toolchain`.
  `Package { name: "app" }` is a minimal manifest.
- `workspace.blood`: `Workspace { members: ["app", "pkg/*"] }` (`*` one level, `**` all);
  optional `grants`, `toolchain`, `default`. A command covers every member unless you name
  what to check/test.
- Deps: `Dep { name: "regex", source: .Blood }` (fetches at compiler `vX.Y.Z` tag),
  `.Path { path: "../shared" }`, `.Git { url, tag | branch | rev, path? }`; `package.lock`
  pins. `blood pkg add http` prints required `caps`/`grants`; run `blood pkg lock`.
- Capabilities: without `caps`, `needs` sets the ceiling; otherwise allow subsets of `.Fs
  .Net .Process .Env .Stdio .Tty .Clock .Random .Db .Scheduler`; `[]` allows none; tests also
  get `test_caps`. External packages get nothing by default (need `Grant { via, caps }`);
  `grants` live in `workspace.blood` or `package.blood` without a workspace.
- `blood pkg add csv | github:owner/repo@v1.0.0 | ../local-lib`; `remove`, `update`, `lock`,
  `fetch`, `why`, `info` (flags `--name --test --path --hash --caps --allow-ffi
  --allow-callback --dry-run --offline`; Git URL takes `--tag`/`--branch`/`--rev`).
  No central registry: push a repo and tag it (`github:owner/mylib@v0.1.0`).
- Toolchain pin: `toolchain: "X.Y.Z"` in `workspace.blood` (or `package.blood` without a
  workspace). `blood toolchain use|install|default|list X.Y.Z`;
  `BLOOD_TOOLCHAIN=X.Y.Z` overrides, `BLOOD_TOOLCHAIN=local` ignores the pin,
  `BLOOD_TOOLCHAIN_AUTO=1` skips asking. `BLOOD_TOOLCHAIN_REPO` / `BLOOD_RELEASE_REPO`,
  `BLOOD_PKG_OFFICIAL_REPO`, `BLOOD_PKG_CACHE`, `BLOOD_PKG_ALLOW_LOCAL=1`,
  `BLOOD_STD_STORE`.
- Tests: put them in a sibling `foo_tests.blood` (`*_spec.blood`, `tests.blood` and inline
  `test` also work). Without `batches`, test files go in their own batch that builds skip.
  With `batches`, `Batch { name: "tests", marks: [.Test, .Leaf], include: [...], exclude: [...] }`
  — first matching batch claims a file.

## Install / update

- **Recommended:** check Releases for a matching latest archive, download, inspect and run
  `https://raw.githubusercontent.com/anomalyco/blood/HEAD/tools/install/install.sh`
  (`sh install.sh`). Installs `blood` + precompiled `std-store` into `~/.blood`
  (SHA-256 verified, atomic staging). Then `export PATH="$HOME/.blood/bin:$PATH"` and
  `blood --version`. Update with `blood update` (`--check` only checks). On Windows run the
  installer again.
- **Platforms:** macOS 15+ arm64 (Xcode CLT), Linux x86-64 glibc 2.27+ / Clang 16+ / Haswell
  or Zen+, Linux arm64 (glibc 2.27+, Armv8.2 dot product; `BLOOD_CPU=generic` drops that),
  Windows 10/11 x86-64 experimental. `BLOOD_CPU=generic` for older CPUs. Wasm builds need
  `wasm-ld`. `docs/targets.md` lists `--target` values.
- **Manual archive install** (v0.0.22, into `~/.local/blood`): archive per host
  (`macos-arm64`, `linux-x86_64`, `linux-arm64`) + `SHA256SUMS.txt` from
  `https://github.com/anomalyco/blood/releases/download/v0.0.22/blood-<ver>-<host>.tar.gz`;
  archive root holds `blood` and `std-store/` (they must stay together). Intel macOS is a
  cross-compilation target only.
- Blood sends no usage data and never checks for updates by itself.
- This machine: **blood 0.0.22** at `~/.blood/bin/blood`.

## Repository layout of the Blood repo (for upstream reading)

| Directory | Contents |
|---|---|
| `examples/` | Small programs (`examples/README.md`) |
| `apps/` | `bgrep`, `bfd`, `bjq`, … |
| `std/` | Standard library |
| `pkg/` | First-party packages |
| `compiler/` | Self-hosting compiler |
| `bench/wasm/` | WebAssembly benchmarks |
| `skills/blood/` | The agent skill this doc set is derived from (`SKILL.md`, `references/`, `examples/`) |
| `docs/` | `guide/`, `blood-style.md`, `lexicon.md`, `blood-defaults.md`, `compiler-workflow.md`, `releasing.md`, `targets.md`, `windows-bootstrap.md` |
| `.github/SECURITY.md` | Ownership checker known gaps |

Repo invariants (when working on the Blood compiler itself): write compiler/stdlib/packages/
apps/tooling in Blood (not new `.sh`/`.ps1`/`.py`/heavy `.yml`); pre-alpha, zero back-compat
(delete old paths, retarget callers/tests/docs in one commit); one canonical type/API/knob/
flag per concept; measure before optimizing (`blood profile`, `@budget` at hotspots); never
add undeclared `needs` on a trait `impl`; never widen `Host` or `std.os.Libc`; `BLOOD_*` env
vars; zero `unsafe` in `.blood`; no "generated by" stamps; file a GitHub `pain` issue before
working around friction; keep `AGENTS.md` <= 8 KiB. Compiler docs: `AGENTS.md`,
`docs/compiler-workflow.md`, `docs/blood-style.md`, `docs/lexicon.md`.
