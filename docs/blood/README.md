# Blood language reference — entry

Compact, offline reference distilled from the upstream Blood skill
(`github.com/anomalyco/blood`, `skills/blood/SKILL.md` + `references/` + `docs/guide/`,
snapshot **v0.0.22**). Prefer these docs; when in doubt ask the installed compiler:
`blood guide <topic>`, `blood map --sig '<pattern>'`, `blood show --docs <sym>`.

> **Pre-alpha:** no back-compat before 1.0. Crypto (`std.crypto`, `std.hash` BLAKE3,
> `pkg/bls`, `pkg/jwt`, `pkg/kzg`, `pkg/merkle`, `pkg/secp256k1`) and TLS (`pkg/tls`,
> `pkg/tls/io`, `pkg/http/tls`) are unaudited — not for production.
>
> Store-backed: `.blood/store` else `.blood/store-main` (`--db DIR` / `$BLOOD_DB`).
> Verdicts auto-sync disk edits on the default branch unless `--frozen`.

## Doc map

| Doc | Contents |
|---|---|
| [language.md](language.md) | Files/namespaces, visibility, types & variants, ownership/Zero-RC, control flow, failures, services/layers, closures, derives & patterns, text/bytes, numbers, tests, idioms & naming |
| [std.md](std.md) | Exact `std` everyday signatures, `@prelude`, `Option`/`Result`, `std.json`/`std.path`/`std.test`, package catalog, lookup commands |
| [cli.md](cli.md) | All verbs and flags, workflow, tests flags, packages/toolchain, JSON diagnostics, install |
| [ffi-wasm.md](ffi-wasm.md) | `extern service`, `@export`/`@c_fn`, `abi.C`, `bind.Pack`, builds, WebAssembly rules |
| [pitfalls.md](pitfalls.md) | Runtime traps, checker diagnostic codes, silent-clone defaults, visibility traps, what Blood lacks |
| [new-to-me.md](new-to-me.md) | Blood-only concepts a new agent has not seen before (read this first if Blood is new to you) |
| [packages.md](packages.md) | Evaluating/adding `pkg/*` deps (`--dry-run`, `blood map`), package cache, what we tried (`gpu`, `ui`) and why |
| [project.md](project.md) | This repo (`rain_world`): layout, FFI/JS contract, build/test, gotchas |

`blood guide list` covers the same ground interactively:
`overview std language ownership effects bytes packages concurrency testing ui perf ffi style naming traps`.

## Workflow

- **Inner loop:** edit, then `blood test` (skip `check`/`lint`; only selected tests and
  what they reach are checked — untested code such as `main()` may be skipped).
- **Finish gate (once at end):** `blood check` + `blood lint` (plus `blood build` for binaries).
- `blood test` exits `2` on zero matches. Piped output is compact. `check`, `test`
  (without `--update`), and `build` preserve files byte-for-byte.

## Write this

| Write | Not |
|---|---|
| `pub` exported items/fields; `priv` hidden | bare new items |
| `@derive(Copy)` / `linear struct` | `copy struct` |
| `let i: u64 = 0`; `i += 1` | `let mut` |
| `loop (i: u64 = 0) { ... continue(i + 1) }` | `recur(..)` |
| `provide { std.mem.Arena } { .. }` | `region { .. }` |
| `s.len()`, `v.len()`, `m.len()` | `s.len` |
| `get_view` / `get_cloned` (`get` fails, `[i]` traps) | `v.get(i)?` |
| `dbg(expr)` (stderr; banned in external deps) | ad-hoc prints |
| `std.sys.Stdio.write_out(s)?` (in `Host`) | `std.os.print` (needs FFI) |
| `pub fn main() -> u8`: the exit status | `std.os.exit(1)` (needs FFI) |
| `std.os.args()[0]`: the first argument, not the program's name | `std.os.args()[1]` |
| `.Some(x)`, `.None`, `.Ok(x)`, `.Err(e)` | `Option.Some { value: x }` |
| `f() catch { E { .. } => v }`, `f() ?? v` | `catch { _ => () }` |
| `f(mut x)`, `f(move x)` (dot `mut` is automatic) | `f(x)` for `mut`/`move` |
| `fn f(x: T) -> U needs { S } fails { E }` | `needs`/`fails` before `-> U` |
| `if x is .Some(v)`, `let .Some(v) = x else { return }` | 2-arm `match` -> `bool` |
| `std.u64.MAX`, `fail .NotFound` | `u64::MAX`, `fail MyErr.NotFound` |
| `'\n'`, `x + 1`, `[]`, `Map.new()` (omit inferred types) | `10u8`, `Vec.new<T>()` |
| `x.to_u64()`, `"hi $name (${u.age + 1})"`, `s.push(t)` | `as`, `"$u.age"`, `+` on `str` |
| `for i in 0..n`, `1..=n`; `match` guards `x if ...` | typed binder / range patterns |
| `xs.filter { x => x.ok }`, `A -> B`, `ensures { r => r > 0 }` | `\|x\|`, `\|A\| -> B` |

Closures (`v0.0.17`+): `retry() { ... }` for 0-arg; parens in `if`/`while`/`match`/`for`
headers ([language.md](language.md#closures)). `@prelude` (`Vec`, `Option`, `Map`,
`Ordering`, `NotFound`) resolves bare. Idioms: `std.mem.take`/`replace`, `Vec.replace`/`take`,
`errdefer`/`defer`, `@ptr` FFI slices, `std.bytes.validate_utf8`, `to_str()` already owns,
`r"..."`/`"""`, `@overflow(wrap)` for wrapping math only, `@budget(max_heap_allocs: 0)` in test
wrappers, `.clear()` loop reuse. Omit trailing `;`.

## Where to read next

| Need | Read |
|---|---|
| One topic, offline | `blood guide packages\|ffi\|effects\|bytes\|concurrency\|testing\|ui\|perf` |
| A `std` function | [std.md](std.md) first, then `blood map --sig 'std.text.*'` or `blood map --sig 'std.*gzip*'` |
| How one definition behaves | `blood show --docs std.sys.run_bytes std.time.parse_rfc3339`; plain `blood show` on a type shows fields/variants |
| What a package offers | its `README.md` under `pkg/`, or `blood map --sig 'csv.*'` once added |
| A whole program | `examples/` in the Blood repo |
| Language rules, errors, surprises | [language.md](language.md), [pitfalls.md](pitfalls.md), `blood guide traps` |
| Style and naming | `blood guide style\|naming` ([language.md](language.md#idioms-prefer--avoid)) |
