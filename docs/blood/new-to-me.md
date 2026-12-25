# What is new / unfamiliar in Blood

For an agent that has not written Blood before: the concepts here are the ones most likely
to be unfamiliar or to differ from mainstream languages. Read this once before editing
Blood code; details live in the linked docs.

## Compiler and project model (new to almost everyone)

- **Store-backed, incremental compiler.** Every project has a `.blood/store` (else
  `.blood/store-main`) directory holding a query cache. `blood test` skips tests whose
  results can't have changed; `blood check`/`build` reuse prior results. Disk edits
  auto-sync on the default branch unless `--frozen`. Don't hand-edit `.blood/`.
- **The compiler answers questions.** `blood map --sig 'std.text.*'` prints signatures,
  `blood show --docs <sym>` prints docs, `blood show <Type>` prints fields/variants,
  `blood guide <topic>` prints an offline reference card, `blood --help-all` lists every
  flag. Use these instead of guessing APIs or trusting stale markdown.
- **Pre-alpha, zero back-compat.** Syntax and std APIs change between releases with no
  shims. Installed here: `blood 0.0.22`. Docs in this folder are a v0.0.22 snapshot of
  `github.com/anomalyco/blood` (`skills/blood/` + `docs/`).
- **No package imports inside files.** Files declare `namespace foo` and call public items
  through qualified paths (`rw_world.platform_new(...)`); `@prelude` names (`Vec`, `Option`,
  `Map`, `Ordering`, `NotFound`, …) resolve bare. Dependencies live in `package.blood`.
- **Everything is `.blood` files** — manifests (`package.blood`, `workspace.blood`), config
  (`blood-lint.json`), tests (`test "..." { ... }` inline or `*_tests.blood`).

## The type and ownership model

- **Zero-RC value layout.** On 64-bit, `buf<T>` is a 24-byte `{ ptr, len, cap }`; `str` is 24
  bytes with up to 23 bytes stored inline (SSO); `Box<T>` is 8 bytes; `Vec`/`Map` wrap a
  single buffer. There is no hidden reference counting, no copy-on-write, no garbage
  collector. `.clone()` is an explicit deep copy; a local's last use moves it for free.
- **Three ownership kinds, declared once on the type:** `@derive(Copy)` copies bitwise;
  `linear struct`/`linear enum` must be consumed exactly once; everything else is affine
  (move or `.clone()`). Writing `copy struct` is old syntax; `Clone` cannot be derived (it is
  structural).
- **Parameters borrow by default.** `x: T` is a read borrow, `mut x: T` exclusive, `move x:
  T` takes ownership — and the modifier must be written at the **call site** too
  (`f(mut x)`, `f(move x)`), except that a dot call supplies its receiver's `mut`
  automatically (`v.push(x)`).
- **`let` is mutable by default.** `let mut` is rejected (`old_syntax`); a binding becomes
  immutable only when borrowed as a view.
- **No lifetime parameters, but loan checking.** Views (`view T`, `[T]`, `s[a..b]`) are
  borrows whose "origins" the checker tracks. Views do not keep their lender alive; a live
  view blocks writes to its place. `-> view T` lends a return value; `.to_owned()` turns a
  view into an owner; `.clone()` duplicates an owner.
- **Generic bounds `?Discard`** accept linear values: plain `<T>` on `fn`/`impl`/`trait`
  requires discardability, `<T: ?Discard>` opts into linear, and the body must consume or
  return each one. Data types (`struct`/`enum`) already accept linear args with plain `<T>`.
- **Refined types and contracts.** `type Percent = u64 where self <= 100` traps at the
  constructor when broken (`Percent.check(n)` returns `Option`); `requires cond` /
  `ensures { r => cond }` are runtime contracts on free functions that also feed the bounds
  prover and optimizer.

## Effects, services and failures

- **Effects are in the signature, and resolved at compile time.**
  `fn f(x: T) -> U needs { std.sys.Fs } fails { MyError }`. `needs` names services (an
  interface for anything outside the program — file system, clock, randomness, network),
  `fails` names error types.
- **Services are wired with `provide`.** `provide { std.sys.Clock.Fixed } { ... }` inside a
  `main` or test swaps the implementation (in-memory filesystem, fixed clock, deterministic
  tasks). `provide` topologically sorts distinct-service dependencies and drops stateful
  layers in reverse order; wrapping layers stack left-to-right above the base. Bundles such
  as `std.sys.Host` group layers; `std.sys.Host` charges capabilities lazily per member used.
  A `main` with a `needs { S }` and no `provide` gets `S`'s declared default layer.
- **Stateful layers** look like bodies with `let` steps and `defer`/`errdefer` cleanup on the
  `provide` frame; forwarding layers (`layer S.Wrap: S needs { S } { .. }`) override a
  subset of ops and delegate the rest with `..`.
- **`?` works on failures *and* on `Option`/`Result`.** `??` turns a failure or `.None` into
  a default (right-associative). `try { ... } catch { E { .. } => ... }` handles failures;
  the `catch` must cover every failure the body can raise or end in `_ => ?`/`_ => v`. `fail
  .NotFound` infers the error type. `catch` arms name the error type/variant explicitly
  (`Error.NotFound`), not a bare leading-dot variant.
- **`defer`/`errdefer` run on structured exits** (return, `?`, `fail`, `break`, `continue`),
  LIFO; traps skip defers. Jumping out of a defer action (`?` early return) is an error.
- **`std.os.Libc` is outside `std.sys.Host`**; use granular `std.sys.*` services instead of
  widening capabilities.

## Syntax that surprises

- **Variant rules P/P′:** single-field named variants take positional arguments (`.Some(x)`,
  `.Ok(v)`, `.Err(e)`, `.Paid(ts)`); multi-field named variants keep braces (`.Note { tag:
  "ok", score: 1 }`); unit variants take nothing. In expressions bare `Some(x)` is refused —
  use `.Some(x)` when the type is known or `Option.Some(x)`. In patterns (`match`, `is`,
  `let ... else`) `.Some(v)`, `Option.Some(v)`, and bare `Some(v)` all work.
- **`is` patterns that bind:** `if x is .Some(v) { v } else { 0 }`, `k is .A | .B`, guards
  `pat if cond =>`. `is` binds tighter than `??`. `let .Some(v) = x else { return }` requires
  the `else` to diverge (`let_else_falls_through`).
- **`loop` carries typed state:** `loop (i: u64 = 0, acc: u64 = 0) { ... continue(i + 1, acc
  + i) }`. `recur(...)` is gone; a loop with no `break`/`return` is refused. `for` has an
  `else` for "found nothing".
- **Second-class closures:** pass closure literals directly as call arguments
  (`xs.filter { x => x.ok }`, `v.sort_by { a, b => b.n.cmp(a.n) }`, trailing closures). They
  cannot be stored in locals or fields; capturing closures are not storable values. Zero-arg
  trailing closures are `retry() { ... }`; in argument position `{ => refresh() }`. Closure
  types use arrows: `A -> B` for one bare read-borrow param, `(A, B) -> R`, `() -> R`.
  Parenthesize callbacks inside `if`/`while`/`match`/`for` headers.
- **`as` casts do not exist** — write `.to_u64()`, `.to_i64()`, `.to_u8()`. Integer `to_*`
  conversions are unchecked and widen by the source's signedness; float-to-int saturates.
- **No `usize`** — indices/lengths are `u64` (narrower unsigned indices widen implicitly).
  No `String`/`Substring` (`str` + `std.bytes.Bytes`). No `/* */` comments. No `+` on `str`
  (use `"hi $name (${n + 1})"` or `push`). No `b'x'`. Char literals take their slot's
  integer type. No range/slice patterns.
- **Integer arithmetic traps by default in dev and release** (overflow, division by zero,
  out-of-range shift); `@overflow(wrap)` opts a function into wrapping `+ - *` and masked
  shifts. Checks stay on even in release.
- **Checked by default, and `blood build` optimizes unless `--dev`.** `run`/`test` default to
  `--dev`.

## Code generation and attributes

- **`@derive(...)` is the one AST extension point** — `@derive(Copy, Eq, Ord, Hash, Show,
  Default, std.Draw, bind.Pack, cli.Command, abi.C, abi.Metal)`, plus big DSLs:
  `@derive(std.Json)` (encode/decode), `@derive(http.Api)` (router + client from a `service`
  block), `@derive(sql.Row/sql.Table/sql.Params)`, `@derive(std.SoA)` (column store with
  `.View`/`.Ref`/`.Iter`), `@derive(std.Name)`. A custom `@deriver(f)` with `quote { .. }`
  writes new derive families.
- **Attribute surface:** `@overflow(wrap)`, `@budget(max_steps/max_heap_allocs/
  max_buffer_copies)`, `@inline`/`@inline(always)`/`@inline(never)`, `@cold`, `@repr(...)`,
  `@align(N)`, `@target(os: "...")`, `@export("name")`, `@c_fn(...)`, `@prelude`,
  `@interior_mut` (std/compiler only), `@tag/@skip/@timeout` on tests, `@deriver`.
- **`main` returns an exit status**: `pub fn main() -> u8 needs { ... }`. `std.os.args()[0]`
  is the first argument (not the program name). `dbg(expr)` prints to stderr and returns the
  value (stripped in release; banned in external deps — use `std.Log`).

## Testing and verification (unusual depth)

- **`test "sentence" { assert ... }` blocks** sit beside code or in `*_tests.blood`. Every
  `assert` is one check with concrete value diffs; no matching test exits `2`.
- **Tests inject services** with `provide { std.sys.MemFs }`, `provide { std.sys.Clock.Fixed
  }`, `std.sys.Stdio.Capture`, `provide { std.tasks.Tasks.Deterministic }`, etc. `std.sim.NetEnv`
  gives in-memory sockets; `std.r#test.TempDir` is a linear temp directory helper.
- **Property tests with shrinking:** `test "x" (seed: u64, mut random: std.Tape)` runs seeds
  0..7 and shrinks failures (`random.pick(n)`, `t.draw<T>()`, `--replay`, `--fuzz`).
- **Model checking (`pkg/verify`)** explores every reachable state of a finite model
  (`verify.property`, `verify.check`, `verify.compare`, `verify.spec<M, S, A>`, `explore`,
  `liveness`, `conform`, `linearizable`, `Proof` verdicts).
- **Compile-time verification tools:** typed holes `?N: Type` / `$name` (report expected type
  and locals), `@budget(max_heap_allocs: 0)` wrappers to prove zero-allocation, `blood test
  --trace` on the VM.
- **Incremental test skipping** means editing one function only reruns relevant tests;
  `--all-reaching` widens; `BLOOD_NO_VERDICT_CACHE=1` bypasses cached verdicts.

## Structured concurrency

- **`scope { ... }` joins on exit; `fork { ... }` returns a linear `Task<T, E>`;**
  `Task.join(move t)`, `join_ok`, `cancel`. `all` cancels siblings on first failure; `race`
  cancels siblings on first result; `race_ok` waits for first success; `with_timeout(d)`
  cancels, joins, fails `std.tasks.Timeout`.
- **Task code needs `std.tasks.Tasks`**; provide `std.tasks.PoolTasks` for OS threads (inline
  on wasm32 where `Tasks.width() == 1`), or `std.tasks.Tasks.Deterministic` on VM fibers
  (`blood test --engine vm`).
- **`std.sync` primitives are linear handles:** `Channel` (`send`/`recv`/`try_send`/
  `try_recv`, `release`/`close_drain`/`into_vec`), `Sink`, `Shared` (atomic RC, `.share()`
  inside `fork`), `Mutex` (`with { mut v => ... }`), `Atomic<T>` (`fetch_add`,
  `compare_exchange`, `Ordering`), `WaitFlag`. Workers may only touch shareable services and
  state.

## Project-specific patterns you will meet in this repo

- **`std.hot` box handles across the wasm boundary.** `open_game` returns
  `std.hot.box_new<Game>(...)` as a `u64` handle; every exported function takes the handle,
  does `let .Some(g) = std.hot.try_box_take<Game>(handle) else { return ... }` and
  `defer { std.hot.box_put<Game>(handle, move g) }` so the state is moved out for the call
  and put back afterwards; `close_game` uses `std.hot.try_box_drop<Game>(handle)`. This is
  how a `linear`/owned `Game` crosses an FFI call without global state. (`std.hot` also has
  `with_box_mut`/`try_with_box_mut(raw, f)` taking a closure, but `@export` bodies cannot
  declare `fails`/store closures, so the repo uses the explicit take + `defer` put pattern.)
- **Wasm exports** are declared in `package.blood` under `ffi: Ffi { symbols: [...] }` and
  marked `@export("name")` on `pub fn`s with a C-compatible signature (`[f32]` out buffers
  become `(ptr, len)`).
- **JS sees `u32` as a signed i32** (`x >>> 0`) and `u64` handles as `BigInt`; it must call
  `__wasm_call_ctors()` once and refresh views after `memory.grow`.
- `@export` fns cannot be generic, cannot declare `fails`, and `needs` may only name
  non-`@indirect` `extern service`s. All game logic lives under `pub fn` functions called
  from these exports and from `test` blocks.

See [project.md](project.md) for the concrete file layout and build commands.
