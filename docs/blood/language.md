# Language

Every program is `.blood` files backed by a store directory (`--db DIR`).
`blood map --sig std/FILE.blood` prints public signatures; `std/` is the source.

## A file, a namespace, a definition

`namespace` is dotted and applies until the next `namespace` or end of file. **No imports** —
use a qualified path to name a public definition. `@prelude` items (`Vec`, `Box`, `Option`,
`Result`, `Map`, `Set`, `Ordering`, `NotFound`, `Eq`, `Copy`, `Storable`, `Shared`, `Mutex`,
`Atomic`) resolve bare. `//` comments to end of line; `///` above a definition is its doc;
**`/* */` is refused**.

```blood
namespace shop.cart

/// A line item.
pub struct Line {
    sku: str
    qty: u64 = 1
}

@derive(Copy, Eq)
pub enum Status {
    Open
    Paid { at: u64 }
}

const MAX_LINES: u64 = 100

pub fn add(a: u64, b: u64) -> u64 { a + b }

/// Companion whose first parameter is the type is a method: `l.total()`.
pub fn Line.total(l: Line) -> u64 { l.qty * 3 }
```

Type arguments fill from arguments and expected type; write `Vec.with_capacity<Line>(8)` only
when nothing else fixes them. Constructors: `T.new`, `T.with_capacity(n)`, `T.from_*`; a
resource opens with `T.open`.

### Visibility

Write `pub` on items and `pub struct` fields other files use; `priv` on hidden items/fields
today (the parser still treats a bare top-level item as public; the planned rule is private by
default). Never leave new local helpers bare. Each package can declare `p.helper` once,
whatever the visibility; changing files/visibility does not allow a second declaration
(`duplicate_definition`). Locals may shadow top-level names; `Left.get`/`Right.get` differ.

- In `namespace p`, `helper()` can use a sibling file's `priv fn helper` in the same package
  and namespace. Another package cannot reach it by declaring `namespace p`.
- A public `p.helper` wins the qualified spelling. A private companion such as
  `priv fn Line.total` works only in its own file, even for `line.total()`.
- Inside a type, `priv` fields: construction, updates, struct patterns, writes and `mut`
  borrows stay at home (same package, bound directly in `p` or on `p.Code`). Plain reads can
  cross namespaces in the declaring package, but not into another user package.

## Ownership (Zero-RC, strict)

On 64-bit hosts `buf<T>` is a 24-byte `{ ptr, len, cap }` value; `Vec` wraps one buffer;
`Map` holds five plus a growth counter. `str` is 24 bytes and stores up to 23 bytes inline.
Heap storage has one owner; `.clone()` makes independent storage. No hidden refcounts/CoW.

- `let x: u64 = 0` is **mutable**; write no `let mut`.
- A parameter is a read borrow unless marked `mut` or `move`: `fn bump(mut n: u64)` is called
  `bump(mut n)`; a dot call supplies the receiver's `mut` itself (`v.push(x)`).
- To return an owner from a borrowed heap parameter, take it by `move` or call `.clone()`.
  Return `view T` to lend it instead; the caller must keep the lender alive.
- `for x in xs` borrows; `for x in mut xs` edits elements in place (don't alias/mutate `xs` in
  the body — `aliased_loop_source`); `for x in move xs` consumes a `Vec` and transfers items.
- Ownership is declared once per type: `@derive(Copy)` copies bitwise, `linear struct`/
  `linear enum` must be consumed once, anything else is affine (move or `.clone()`).
  Use `.clone()` to duplicate an owner, `.to_owned()` to own a view, nothing for `Copy`.
- `linear struct`/`linear enum` construction, variant calls and destructuring are sealed to
  the home package + exact stored namespace + trusted realm side (same rule for `std`,
  `blood`, `compiler` targets); outsiders need public constructors/consumers, else
  `privacy_violation`.
- Copy only when there are two owners; a local's last use moves it for free. Never copy a
  read-only view "just in case".
- Plain `<T>` on `fn`/`impl`/`trait` requires `Discard` (rejects linear args); write
  `<T: ?Discard>` to accept linear values and consume or return each one
  (`linear_not_consumed`). Generic `impl` blocks need their own `impl<T: ?Discard>`.
  Data headers (`struct`/`enum`) carry no implicit `Discard` — plain `<T>` already allows
  linear arguments such as `Option<std.os.Fd>`; `<T: Discard>` opts in. Failure types
  (`fails { E }`) must satisfy `Discard`.
- `@interior_mut` (one bare marker on a non-`Copy` struct) is for `std`/compiler realms only;
  apps use `std.sync` types.

### Views, loans, linear types

- **Owner** frees, `.clone()` duplicates; `.to_owned()` turns a `view str`/`view T` into an
  owner; a slice uses `.to_vec()`. **View**: read-only borrow (`let w = v[0]`); `view str` and
  `[T]` borrow storage, plain `str` owns, `-> view str` lends. **Holder** holds a view; the
  loan ends at its last use. A slice `s[a..b]` is a view even as `str`.
- No lifetime syntax: the checker tracks each view's **origins**.
- Rules: `move s` is gone until reassigned (`use_after_move`). A live view blocks writes to
  its place (`live_view`); sibling fields stay writable. `mut` call conflicts only with places
  the callee changes. `rows[i].n = ..` writes in place, `let r = rows[i]` views. `mut` place
  must be full at exit (`mut_place_empty`). Copy out of an element, never move
  (`move_from_index`). Returned views carry sources' origins; locals cannot escape
  (`view_escapes`). Arena slices stay inside their `provide { std.mem.Arena }` block
  (`region_escape_return`). `view T` field keeps its lender alive through holder move/clone.
  `Vec<view str>` accepted (`std.text.split_views`); `Vec<str>` never views. Closures are
  second-class (below). A view cannot outlive its lender's block.
- Call sites: `x: T` read borrow, `mut x: T` exclusive borrow, `move x: T` takes ownership.
  Direct arg-0 `mut` args evaluate first (`v.push(v.len())`), rest reserve.
- `Shared<T>`, `Channel<T>`/`Sink<T>`, `std.sys.Waker` use atomic RC. `Shared<T>` is linear
  (`release`, `try_unwrap_mutex`); call `x.share()` inside `fork { ... }`. Linear `Vec`:
  `Vec.new_linear<T>()`, `push_linear`/`pop_linear`, `drain_with`. Other linear types:
  `std.os.Fd`, `DirFd`, `Task<T, E>`, `kv.KvDb`, `Channel`, `Sink`.
- `Option<linear T>`: `if x is .Some(v)` borrows a named local unless `move x`; fresh
  temporaries move when unmatched variants carry no linear obligation; `let .Some(v) = x else
  { ... }` consumes an owned local. Nested linear payloads (`Option<Option<Fd>>`) need
  `match move x`.
- Swap/move without clone: `std.mem.take(mut x)`, `std.mem.replace(mut x, move v)`,
  `Vec.replace`, `Vec.take`. `move v[i]` is forbidden (`move_from_index`).
- **Clone ladder:** (1) borrow with `view`/`get_view`/`get_view_str`/`view_of`/`view_of_mut`,
  (2) `move` into a single-caller sink, (3) `.to_owned()`/`.to_vec()` for views, `.clone()`
  for owners. `as_*` borrows, `to_*` copies, `into_*` consumes, `from_*` constructs.
  Views don't keep buffers alive; reuse `Vec`/`Bytes` with `.clear()`.
- Keep `: view str` on string-slice `let` bindings (`let tail: view str = s[a..b]`) —
  without it synthesis may allocate an owned `str` for slices > 23 bytes.

## Types

Struct fields may declare defaults and be left out; `..old` copies the rest, `Row { next,
fields: 0 }` shorthands matching locals. Variant fields may have defaults too.

### Variant construction and patterns (Rules P and P′)

- **Tuple variants (P):** `enum Shape { Pt(u64, u64), Empty }` builds as `Shape.Pt(3, 4)` or
  `.Pt(3, 4)`; matches as `.Pt(x, y)` or `Pt(x, y)`.
- **Single-field named variants (P′):** the sole named field takes position `0` in calls and
  patterns: `.Some(x)`/`Option.Some(x)`, `.Ok(x)`/`Result.Ok(x)`, `.Err(e)`/`Result.Err(e)`,
  `Status.Paid(ts)`/`.Paid(ts)` (`Option.Some { value: x }` also compiles).
- **Multi-field named variants** keep braces: `.Note { tag: "ok", score: 1 }`. Unit variants
  take neither: `.None`, `Option.None`, `.Empty`.
- **Qualifiers:** in expressions bare `Some(x)`/`None`/`Ok(x)`/`Err(e)` are refused
  (`unbound_name`); prefix `.` when the expected type is known, or the enum name
  (`Option.Some(x)`, `Option<u64>.None`). In `match`, `is`, `let ... else` patterns all of
  `.Some(v)`, `Option.Some(v)`, bare `Some(v)`, `.Note { score, .. }` work.
- No positional rest in variant patterns: `Pt(a, ..)` is refused; write `Pt(a, _)`. Note `..`
  works in braced patterns (`.Note { score, .. }`).

```blood
struct Row { n: u64, tag: str = "" }
let a: Row = Row { n: 5 }
let b: Row = Row { n: 6, ..a }
let p: Option<u64> = .None
let q: Option<u64> = .Some(42)
```

- A struct cannot contain itself inline (`unsupported_type`); break the cycle with `Vec`,
  `Box`, etc. (`Option` alone is not enough).
- `Box<T>` (`std/mem/box.blood`): one heap value, one owner — `Box.new(x)`, `.get()`
  (`T: std.Clone` copy), `.view()`, `.set(x)`, `.take()`.
- `where` refines a type (`type Percent = u64 where self <= 100`) and traps at the
  constructor when broken. Over an unsigned base the checker proves the rule for a literal or
  a value guarded on its path (`if n <= 100 { .. }`); otherwise `type_mismatch` names the
  fix: `Percent(n)` traps, `Percent.check(n)` returns an `Option`.
- `requires cond` and `ensures { r => cond }` are **runtime** entry/exit contracts on free
  functions (pure, total `bool`; unsupported on trait/impl, service/layer, intrinsic ops).
  Failing `requires` traps `RequiresViolation` blaming the caller; failing `ensures` traps
  `EnsuresViolation` blaming the callee (skipped on `fail`). Trivial unsigned-literal
  violations may be rejected statically (`contract_violation_static`). Clauses also feed the
  bounds prover and LLVM optimizer.
- Tuples are `(a, b)`; read fields with `.0`/`.1` or `match p { (a, b) => .. }`.

## Control flow

`if` is an expression. `for` may carry `else` for when it finds nothing; `return` works
anywhere inside. `while` and `while expr is Pattern` exist. Stateful `loop` passes typed
state with `continue(..)`.

```blood
fn first_even(xs: Vec<u64>) -> u64 {
    for i in 0..xs.len() {
        if xs[i] % 2 == 0 { return xs[i] }
    }
    0
}

fn sum_to(n: u64) -> u64 {
    loop (i: u64 = 0, acc: u64 = 0) {
        if i > n { break acc }
        continue(i + 1, acc + i)
    }
}
```

- Stateful `loop` cannot fall through with unit; arity must match (`loop_arity_mismatch`,
  `loop_fallthrough`). A loop that only continues and has no `break`/`return` is refused
  (`infinite_loop_without_type`). A `break` value is the loop's value; bare `break`/`return`
  yield `()`.
- `match` and `catch` arms accept a guard `pat if cond => ...`. Guards must be pure and
  read-only — no assignment, mutation, move, `defer`, `fail`, or `needs` calls
  (`invalid_pattern_guard`). No range or slice patterns; use a guard (`n if n <= 9 =>`).
- `match` must be exhaustive (`non_exhaustive_match`); a wildcard covers the rest.
  `@derive(Eq, Ord)` compares tags first.
- `is` tests a pattern (variant, literal/const, nested, `|`, `..` rest) and binds payload for
  the true branch: `if d is Door.Open { d.since } else { 0 }`, `if x is .Some(v) { v } else
  { 0 }`, `k is .Left | .Down`. `is` binds tighter than `??`, so write `(a ?? .None) is
  .Some(_)`. Caveats: keep `is` on the left of `&&` when binding (`if x is .Some(v) && cond`);
  negated `||` patterns that bind a payload are rejected; `if mut ... is ...` is unsupported.
- `if x is .Some(v)` / `while next() is .Some(v)` replace 2-arm `match` → bool. `let .Some(v)
  = x else { ... }`; the `else` block must diverge (`let_else_falls_through`); refutable
  `let` without `else` is `refutable_let`. `for ... else` yields a value only with `else`
  (`for_break_value_without_else`).
- `x += 1`, `-=`, `*=`, `/=`, `%=`, `|=`, `&=`, `^=`, `<<=`, `>>=` work on locals and `mut`
  places.

## Failures

Declare failures a function propagates in its `fails` row; tests infer their rows. `?`
passes a failure up, and on an `Option`/`Result`-shaped value returns `.None`/`.Err(e)` early
when the enclosing function returns the same enum. `??` turns any failure or `.None` into a
default (right-associative: `a ?? b ?? c` is `a ?? (b ?? c)`).

```blood
@derive(Copy, Show) struct TooBig { n: u64 }

fn checked(n: u64) -> u64 fails { TooBig } {
    if n > 100 { fail TooBig { n } } else { n }
}

fn use(x: u64) -> u64 {
    let a = try { checked(x)? } catch { TooBig { .. } => 100 }
    a + (checked(x) ?? 100)
}

pub fn main() -> u8 needs { std.sys.Stdio } {
    try { let _ = checked(200)?; 0 } catch { e => { std.sys.Stdio.eprintln("app: $e"); 1 } }
}
```

- `fail .NotFound`, `fail .Bad { code: 42 }`, `fail .Bad(42)` infer the type from the unique
  `fails` variant. A `fail` of an unnamed type is `undeclared_failure`; an unhandled failure
  is `unhandled_failure`. `fails` entries must be struct/enum error types satisfying
  `Discard` (`invalid_error_type`).
- `try f()`, or `try { .. }` with no `catch`, turns one error type into `Result<T, E>`.
- `try { .. } catch { .. }`: a `catch` must cover every failure the body can raise, or end
  with `_ => ?` / `_ => v`; name an enum error's variant (`Error.NotFound`, not a bare/leading
  dot variant in `catch` arms). `|` joins alternative patterns within one error type or
  across distinct error types (matching bindings). `catch` arms for impossible failures are
  `unreachable_catch_arm`.
- A last arm `e => ...` catches the rest. If that's one error type, `"$e"` prints it (needs
  `Show`). If several, `e` can only be re-raised (`fail e`), so give each type its own arm:
  `std.sys.IoError { path, kind } => ...`.
- Prefer naming expected error types and re-propagating the rest with `_ => ?`:
  `SilentCatch` and `EmptyCatchSwallow` warn on catch-alls that drop the failure (or return
  `()`/`""`).
- `main` returns `()` or its `u8` exit status; uncaught failure prints `blood failure:` and
  exits 1. A `main` ends in a `try` that prints a real message.

### defer and errdefer

```blood
fn write_line(path: str, line: str) -> () needs { std.sys.Fs } fails { std.sys.IoError } {
    let fd: std.os.Fd = std.sys.Fs.open(path, std.sys.OpenHow.Truncate)?
    defer std.sys.Fs.close_quiet(move fd)
    std.sys.Fs.write_all(fd, line)?
}
```

- `defer action` runs reverse on fallthrough, `return`, `?`, `fail`, `break`, `continue`;
  traps skip defers. `errdefer action`/`errdefer { .. }` runs only on failure and cannot fail.
- `defer close(move fd)?` propagates on normal exit; an existing failure wins during
  unwinding. Jumping out of a defer action (including `?` early return) is `jump_out_of_defer`.
- Cleanup errors must be handled locally before returning a linear value
  (`linear_not_consumed`).

## Services (effects)

Anything outside the program is a service named in `needs`; `provide` supplies the layer.
Program entries and tests can wire host layers; helpers need authority for host services
they provide (`service_wiring`). A top-level export with empty `needs` in a local FFI-enabled
package can wire them within its package ceiling.

```blood
test "fixed clock starts at zero" {
    provide { std.sys.Clock.Fixed } {
        assert std.sys.Clock.now() == 0
    }
}
```

- Signature order: `fn f(x: T) -> U needs { S } fails { E }`. `needs` names services or
  bundles, never layers/values/fns (`effect_kind_mismatch`). `fails` names error types.
- Write single-service layers bare (`provide { std.sys.Clock.Fixed }`, `provide {
  std.sys.Stdio.Null }`); reserve `Service = Layer` for disambiguation. A multi-name list
  (`provide { std.os.Libc, std.sys.Clock.Fixed }`) and a bundle (`provide { std.sys.Host }`)
  both work; `needs { ... }` accepts bundles directly.
- Inside one `provide { ... }`, distinct-service dependencies are topologically sorted in
  any order, stateful layers dropped in reverse construction order. Same-service wrapping
  layers (`layer S.Wrap: S needs { S }`) chain left-to-right above the non-wrapping base
  regardless of base position. Middleware stacks such as `provide { S.Live, S.Auth, S.Log }`
  need no nesting; `S.Log` sits closest to the body.
- `provide { std.sys.Host }` charges capabilities lazily per stateless member demanded
  (Fs, Clock, Process, Net, Unix, Dns, Poll, Signals, Env, Stdio, Tty, Random, TlsRoots; not
  `std.os.Libc` or `std.tasks.*`). Prefer the narrowest `std.sys.*` service.
- Names: ordinary implementations `Service.Impl` (both `UpperCamelCase`, wrappers `S.Wrap`);
  `.Live` production, `.Memory` in-memory, other suffixes name behavior (`.Fixed`, `.Null`,
  `.Test`, `.Sim`, …). Generated adapter layers take their derive target as owner
  (`layer ApiTodos.App` implements `http.App`).
- A service may name its default layer, and a bundle groups layers:

```blood
pub service Greeter default Greeter.Plain { fn greet(name: str) -> str; }
pub layer Greeter.Plain: Greeter { fn greet(name: str) -> str { "hi $name" } }
pub bundle Quiet = { std.sys.Clock.Fixed, Greeter.Plain }
```

  A `main` with `needs { Greeter }` gets `Greeter.Plain` automatically. A test still writes
  `provide { Quiet } { .. }` or swaps its own layer.
- Default-layer auto-wiring applies only to a non-private, non-generic, parameterless
  top-level `main` (or `<ns>.main` with lowercase final segment; never `Type.main`,
  `@export`, `@c_fn`) in a root package; it covers non-zero-op services with non-generic,
  stateless, parameterless, infallible default layers within the capability ceiling (never
  `Unsafe`). Tests and needs-free local-`ffi` `@export`/`@c_fn` roots wire host layers with
  `provide { ... }`. Non-`main` helpers must declare matching `needs`.
- **Forwarding layers:** `layer S.Wrap: S needs { S } { fn op(...) { ... } .. }` overrides a
  subset of ops; trailing `..` delegates omitted non-`priv` ops to outer `S`, never `priv`
  ops. Target must be one nonempty, non-foreign Blood service also in `needs` (with `..`,
  multiple targets fail `layer_service_mismatch`). Without `..`, bridging distinct services
  needs explicit method bodies; duplicate op names across targets fail `duplicate_definition`.
- **Stateful layers:** `layer S.Impl(params): S fails { .. } { let x: T = ...; defer ..;
  errdefer .. }` — params are `view`/`move` (never `mut`: `layer_captures_borrow`), header
  `fails` bounds initialization, `let` steps evaluated in order on the `provide` frame
  (dropped LIFO), each `defer`/`errdefer` is one direct non-generic call (no block/nested
  args), `errdefer` cannot fail, linear `let` state must be consumed exactly once. Layer ops
  may narrow or omit the op's `fails` row, never widen it. `provide` emits a deferred release
  on exit for untaken linear `std.sync.{Shared, Mutex}` `let` fields and `move` state params
  (`Atomic<T>` is affine; `Channel`/`Sink`/other linear state needs an explicit `defer`).
- `Shared<Mutex<T>>` with linear `T`: use `Shared.release_mutex_with(move s) { move value =>
  ... }` to consume `T` on the last release, or `Shared.try_unwrap_mutex(move s) ->
  Result<T, Shared<Mutex<T>>>` (`.Ok(value)` when uniquely owned; traps if poisoned/locked).
- A service is an open interface, for pure code too: a library asks with `needs { S }`, and
  any package can write a `layer`.
- Common codes: `missing_provider`, `ambiguous_provider`, `provider_cycle`,
  `layer_service_mismatch`, `layer_captures_borrow`, `privacy_violation`.

## Closures

Second-class: pass the literal directly as a call argument. It cannot be stored in a local
or a field, and a closure literal cannot name a failure set (a closure *type* can only
forward `fails E`).

Canonical syntax (`v0.0.17`+) uses brace closures and arrow types; legacy pipe literals
(`|x| ...`), pipe/fat-arrow types (`|T| -> R`, `(T) => R`), and `ensures |r| cond` still parse.

- **Literals and trailing calls:** pass `{ x => body }` in argument position, or write a
  final closure argument as a same-line trailing closure outside parentheses, dropping
  redundant `()` when a binder header is present (`xs.filter { x => x.ok }`, `f<u64> { x =>
  x + 1 }`, `v.row("tools", gap: 8.0) { v => v }`). Struct literals (`Thing { a, b }`) have no
  depth-0 `=>`; a newline before `{` does not attach a trailing closure. Inside `if`,
  `while`, `match`, `for` headers, parenthesize the callback or call: `if xs.any({ x => x > 0
  }) { ... }` or `if (xs.any { x => x > 0 }) { ... }`.
- **Zero-argument closures:** prefer `retry() { refresh() }` (or `retry() {}`) for trailing
  calls; paren-free `retry { => refresh() }` also parses; `{ => refresh() }` is required in
  argument position (`schedule({ => refresh() })`). `{ refresh() }` is an ordinary eager
  block; bare `retry { refresh() }` is rejected.
- **Binders and return types:** parameters default to read borrows. Unannotated params
  (`{ v => ... }`, `{ _ => ... }`) inherit `mut` when the expected binder is `mut`; `move`
  stays explicit; explicit `: T` stays immutable unless `{ mut x: T => ... }` or `{ move x: T
  => ... }`. Named `fn` callbacks stay explicit. Omit `-> R` normally; with an explicit
  return type parenthesize the params: `{ (x: T) -> R => body }`, `{ (x) -> R => body }`,
  `{ () -> R => body }` (unparenthesized `{ x -> R => ... }` is rejected). Inside
  brace-closure parameter types `(A, B)` is always a tuple; use `->` for callback-typed
  parameters.
- **Closure types:** `A -> B` = one bare read-borrow parameter, right-associative (`A -> B ->
  C` is `A -> (B -> C)`; write `(A -> B) -> C` to take a closure). Keep zero, multi, tuple
  and modified parameters parenthesized: `() -> R`, `(A, B) -> R`, `((A, B)) -> R`, `(mut T)
  -> R`, `(move T) -> R`. `view` and `dyn` bind tighter than bare `->` (`view [T] -> R` is
  `(view [T]) -> R`); `fn(A) -> B` is a function pointer (`fn(A) -> B -> C` is `fn(A) -> (B
  -> C)`). Optional clauses appear in order `from { ... }` then `fails E`, attaching to the
  rightmost `->` without parens; unbraced `from x` stays on the enclosing `fn` signature.
- When a callee accepts an inline callback forwarding `fails E` (e.g.
  `std.sync.Shared.with_mutex`), the closure body may use `fail` and `?` directly; the
  enclosing function declares/handles them.
- A second-class callback parameter can be passed directly to another compatible callback
  slot by view (`fn ordered(mut xs: [u64], cmp: (u64, u64) -> std.Ordering fails E) fails E {
  xs.sort_by(cmp)? }`).
- `fork { ... }` rejects closure calls inline (move them into a named `fn`).

```blood
fn twice<T>(x: T, f: T -> T from { f }) -> T { f(f(x)) }
v.sort_by { a, b => b.n.cmp(a.n) }
v.sort_by { (a: Row, b: Row) -> Ordering => b.n.cmp(a.n) }
retry() { refresh() }
schedule({ => refresh() })
```

## Derives, traits, patterns

`@derive(Copy, Eq, Ord, Hash, Show, Default, std.Draw, bind.Pack, cli.Command, abi.C,
abi.Metal)` writes the impls from the type (`@derive(abi.C)` also works on `extern service`
and `@export` fns; `@derive(Copy)` is the structural marker on a struct or enum). A
hand-written switch over the same enum drifts.

- Do **not** put `Clone`/`std.Clone` in `@derive(...)` (`derive_attr`) and do not write an
  explicit `impl std.Clone` (`unsupported_type`): `.clone()` is built in and `std.Clone` is
  structural — a non-linear, non-`@interior_mut` type is `Clone` when its fields are `Clone`;
  inside generic code, `T` needs a `std.Clone` or `std.Copy` bound. Views and slices are a
  borrowing exception (clone the reference without requiring `Clone` on the referent; `mut`
  references are not `Clone`). Explicit impls are also refused for structural markers
  `std.Copy`, `std.Discard`, `std.Storable`, `std.Portable`, `std.Shareable`.
- `==`/`!=` dispatch through `std.Eq` and `< <= > >=` through `std.Ord` — the only operator
  traits. Arithmetic (`+ - * / %`, bitwise, logical, unary) are non-overloadable built-ins,
  and there is no `as` cast: write `x.to_u64()`, `x.to_i64()`, `x.to_u8()`.
- `@derive(std.Json)` (encode/decode), `@derive(http.Api)` (router + client from `service`),
  `@derive(sql.Row)`, `@derive(sql.Table)`, `@derive(sql.Params)`, `@derive(cli.Command)`,
  `@derive(std.SoA)` (column store `{T}.SoA` with `.View`/`.Ref`/`.Iter`, `new`,
  `with_capacity`, `push`, `pop`, `swap_remove`, `set`, `len`, `is_empty`, `reserve`,
  `clear`, `truncate`, `Default`), `@derive(std.Draw)`, `@derive(bind.Pack)`,
  `@derive(abi.C)`, `@derive(abi.Metal)`, `@derive(std.Json, Eq, Show)`, generic `Eq`/`Show`.
- Trait impls: `impl Trait for Type { ... }`; `orphan_impl` if neither trait nor uncovered
  local head type is in this package; `overlapping_impl` for unifiable `Self`; no blanket
  `impl<T> Trait for T` (`blanket_impl`) — write a helper `fn Trait.helper<T: Bound>(x: T)`
  or a default method (`impl<T> Trait for Vec<T>` keeps a head).
- `@deriver(f)` with `quote { .. }` writes repeating derive families.

## Text and bytes

In a string, `$name` inserts a variable and `${expr}` any expression (type needs `Show`):

- Bare names start with a letter or `_` and stop at a character no name can have:
  `"$user.name"` is `user` then `.name`; write `"${user.name}"`. Also `"${a}y"`, not `"$ay"`.
- `$scope`, `$in`, `$view`, `$self`, `$_x` name variables. Keywords (`"$if"`) and `"$_"` are
  refused; for a variable named `if`, write `"${r#if}"`.
- `$$` is a dollar (`"$$name"` → text `$name`; `"$$${n}"` → `$` then `n`). `\$` isn't an
  escape. A `$` before anything else is plain text (`"5$"`, `"$5"`).
- `str` is UTF-8 text. Build in place with `push`, `push_u64`, `push_i64` and format literals
  `"hi $name (${n + 1})"`. Raw strings `r"..."`/`r#"..."#` are verbatim (no escapes or
  interpolation); `"""` block strings require a newline after the opener, strip the closing
  line's indentation, and still interpolate. There is **no `+` on strings** and no `$`
  interpolation in a byte literal.
- Char literals `'\n'`, `'\r'`, `'\t'`, `' '`, `','`, `'"'`, `'\\'`, `'0'`, `'\0'`, `'\''`
  are ASCII code points typed by their slot like any integer (`let c: u8 = ','`); values
  above 127 rejected; no `b'x'`. With no slot (`'a'.to_u64()`) it is `untyped_literal` —
  bind it first (`let gap: u8 = '?' - ' '`).
- `b"AB\x00"` is a fixed array `[u8; 3]`, filling `[u8; N]` or `Vec<u8>`. `[T; N]`
  literals, `const`s, locals, `str`, `Vec<T>` and `std.bytes.Bytes` auto-borrow to `[T]`/
  `[u8]` parameters with no `.view_of()` or arena; `mut [T; N]` coerces to `mut [T]`.
  Slicing a `str`, `[T]`, `[T; N]` or `Vec<T>` takes one or both bounds (`a[0..2]`, `a[..2]`,
  `a[1..]`, `b"AB"[..]`, `v[1..]`); an open end is the base's length, the base runs once,
  `s[i..]` keeps the UTF-8 boundary check.
- Slices allocated inside `provide { std.mem.Arena } { .. }` (e.g. `std.slice.new`) live only
  inside that block.
- `std.bytes.Bytes` is the growable byte buffer for hot loops: `Bytes.new()`,
  `Bytes.with_capacity(n)`, `Bytes.zeroed(n)`, `push_byte`, `push_bytes`, `push_str`,
  `push_u{16,24,32,64}_{le,be}`, `push_u64`/`push_i64` (decimal text), `to_str`,
  `to_str_range`, `into_vec`, `from_vec` (`Bytes.from_vec(move v)`), `view_span`,
  `view_range`, `slice_mut(from, to)`, `resize(new_len, fill)`, `clear`, `consume`;
  `Bytes.into_str(move b)` validates and reuses storage. Decode non-UTF-8 with
  `std.text.from_utf8_lossy(bytes)`.
- `[u8]` has no `.slice(i, j)`; range-index it (`d[a..b]`), or `Bytes.view_span`/
  `view_range` on `Bytes`. `[u8]` has `std.bytes` dot-calls (`d.find_byte(0, d.len(), '\n')`).
- `str` popcount/length: `len()` is a method on `str`, `[T]`, `[T; N]`, `Vec`, `Map`
  (`s.len()`, `xs.len()`, `v.len()`); the older field form `s.len` still parses on `str` and
  slices (and is a `u64` field on `std.sys.Stat`). `v[i]` borrows and traps `bounds_check` out
  of range; `v.get(i)?` clones or fails `NotFound`.
- `std.bytes.Reader` (borrows `[u8]`, zero-alloc `Copy`): `new`, `u8()`, `u{16,32,64}_{le,be}`,
  `take(n) -> Option<[u8]>`, `skip`, `pos`, `remaining`. `Writer`: `new`/`with_capacity`,
  `push_*`, `view_of`, `into_vec`. `bind.Pack` is the one binary codec (canonical unsigned
  varints for `u16`/`u32`/`u64`; ZigZag for signed).
- `std.text`: `show<T:Show>(T)`, `join(Vec<str>,str)`, `push_u64`/`push_i64`, `from_utf8`,
  `from_utf8_slice`, `.chars()`, `.is_char_boundary`, `.floor_char_boundary`, `decode_char`.

## Numbers, operators, lengths

- `/` truncates toward zero; `%` takes the left operand's sign.
- `+ - *`, unary `-`, `MIN / -1`, `MIN % -1`, division by zero, and a shift at or past the
  width are **checked by default in dev and release** (`blood build` optimizes by default,
  `--dev` unoptimized; `--release` accepted by `build`/`run`/`profile`/`test`; `run`/`test`
  default to `--dev` / `-O0`). Overflow checks stay on in every mode. `checked_add`/
  `checked_div` fail instead; `wrapping_add` wraps on purpose. `@overflow(wrap)` wraps integer
  `+ - *` and negation and masks shift counts; `/` and `%` stay checked.
- Compound assignment works on locals and `mut` places.
- Integer-to-integer `to_*()` conversions (distinct signed/unsigned 8/16/32/64-bit types)
  keep the low bits when narrowing, preserve the bit pattern at equal width, and widen by
  **source** signedness (signed sign-extends, unsigned zero-extends). Unchecked; never trap.
  For a signed field in the low `bits` of `x: u32` (`1 <= bits <= 32`): `let sh: u32 = 32 -
  bits` then `(x << sh).to_i32() >> sh.to_i32()`.
- `f32`/`f64` `to_*()` to ints truncate toward zero and **saturate** without trapping (NaN →
  0, infinities clamp, negative → unsigned clamps to 0). `to_i32_sat()`/`to_u32_sat()` make
  saturation explicit. Check `is_nan()` and range if a format needs conversion errors.
- `x.rotate_left(n)`/`rotate_right(n)` (`std/bits.blood`) accept signed/unsigned 8–64-bit
  ints with `n` the same type; counts reduced modulo width, never trap; negative signed `n`
  rotates the opposite direction. `x.reverse_bits()` reverses all bits without trapping.
  `x.swap_bytes()` is unsigned-only (`u8`, `u16`, `u32`, `u64`; not signed).
- Precedence, tightest first, left-associative except right-associative `??` and `=`: `-x !x
  ~x`, `* / %`, `+ -`, `<< >>`, `&`, `^`, `|`, `< <= > >=`, `== !=`, `is`, `&&`, `||`, `??`,
  `=`.
- Binary operators require matching operand types with two implicit widening rules over
  unsigned ints (`u8`, `u16`, `u32`, `u64`; **no `usize`**): comparisons zero-extend the
  narrower side, and shifts with an unsigned left operand zero-extend a narrower unsigned
  shift count. Arithmetic, bitwise `&`/`^`/`|`, and signed operands do not widen implicitly.
- `|x| ..` and `-x` written against the operand start a new statement; put a space between
  the operator and its operand (`- x` / `| x`) to continue the line.
- `len()` is a method on `str`, `[T]`, `[T; N]`, `Vec`, `Map`.

## Tests

`test "what it checks" { assert <bool> }` beside the code (sibling `*_tests.blood` files also
work; tests in `*_tests.blood` allow `provide` and `?`). Every `assert` is one check;
failures list which failed with concrete value diffs (e.g. `"one" != "two"`; `<value not
shown>` only when unrenderable).

- Attributes: `@tag("slow")`, `@skip("why")`, `@timeout(ms: 500)`, `@target(os: "macos")`
  (or `linux`, `windows`, `wasm`); `@budget(max_steps: ..)`, `@budget(max_heap_allocs: 0)`.
- `(seed: u64)` runs seeds 0..7; `mut t: std.Tape` / `mut random: std.Tape` enables VM
  shrinking (`random.pick(1000)`, `t.draw<T>()`, `uint_span`, `vec`). `blood test` prints a
  `--replay` command on failure.
- `assert` uses the built-in check in tests or with `std.test.Asserts` via `needs`/lexical
  `provide`; otherwise it traps. Helpers: `std.test.assert_eq(label, got, want)`,
  `fail_msg(label)`.
- Test layers: `provide { std.sys.MemFs }` keeps `Fs` in memory; `std.sys.Clock.Fixed`/
  `Clock.Test`, `Stdio.{Null,Capture}`, `Env.Test`, `Random.Fixed`, `Fs.Empty`;
  `std.r#test.TempDir` (linear) `new()`, `with_prefix(p)`, `new_in`, `.path()`, `.join(rel)`,
  `close(move t)`, `keep(move t) -> str`; `std.test.TempDir.with_prefix("t")?` +
  `defer std.test.TempDir.close_quiet(move t)`.
- Property/model testing via `pkg/verify`: `verify.property(seed:, trials:) { mut t => ... }`,
  `verify.check`, `verify.compare`, `verify.spec<M, S, A>(model)` with `explore`,
  `liveness`, `conform`, `linearizable`, `verify.simulate`, `Proof<A>` verdicts
  (`.Proved`, `.Bounded`, `.Sampled`, `.Violated`, `.Unknown`).
- `dbg(expr)` returns the value and prints to stderr on native (discarded on Wasm; stripped
  in `--release` with `warning[dbg_in_release]`); banned in external deps (`dbg_in_external`)
  unless shadowed — deps use `needs { std.Log }`.

## Idioms (Prefer → Avoid)

| Prefer | Avoid | Note |
|---|---|---|
| `.Some(x)`, `.None`, `.Ok(x)`, `.Err(e)` | `Option.Some { value: x }` | Rule P′ |
| `match x { .Some(v) => v, .None => 0 }` | named-field patterns | bare `Some(v)`/`None` work in patterns |
| `if x is .Some(v)` / `k is .A \| .B` | 2-arm `match` → bool | guards: `r is .Ok(v) && v > 0` |
| `while step() is .Some(v) { ... }` | `loop { match ... }` | also `while (try v.pop()).ok() is .Some(x)` |
| `let .Some(v) = x else { return }` | `let Option.Some { value: v } = ...` | leading-dot/bare/qualified all work |
| `x += 1` etc. | `x = x + 1` | all compound assignments |
| `'\n'`, `','`, `'"'` | `10u8`, `44u8`, `34u8` | char literals take the slot's int type |
| `x + 1`, `x == 0`, `16_777_216` | `x + 1u64`, ... | omit suffixes when type flows |
| `Vec`, `Option`, `Result`, `Map`, `Set`, `Ordering` | `std.Vec`, ... | `@prelude` items |
| `pub fn`, `pub struct` exports; `priv` hidden | bare new helper | planned visibility rule |
| `@derive(Copy)` | `copy struct`/`copy enum` | |
| `let i: u64 = 0` | `let mut i: u64 = 0` | `let mut` rejected (`old_syntax`) |
| `continue(i + 1, acc)` | `recur(i + 1, acc)` | stateful `loop` |
| `provide { std.mem.Arena } { .. }` | `region { .. }` | arena slices confined |
| `s.len()`, `xs.len()`, `v.len()` | `s.len` | field form legacy |
| `v.get_view(i)`, `m.get_view(k)`, `.get_cloned(..)` | `v.get(i)?` when absence is normal | view vs clone |
| `dbg(expr)` | hand-written prints | stderr, returns value |
| `for i in 0..n` / `for x in xs` | typed binders | also comprehensions `[e * 2 for e in v]` |
| `[]` / `Map.new()` | `Vec.new<T>()` / `Map.new<K, V>()` | `[:]` is refused |
| `return` / `break` | `return ()` / `break ()` | bare exits return `()` |
| `s.trim()`, `a.eq(b)`, `b[i..j]` | `std.text.trim(s)`, ... | dot-calls on `str`, `[T]`, `[u8]`, `buf<T>`, scalars |
| `std.path.join/normalize/relative`, `OsPath` | `"$dir/$name"` | `resolve` follows symlinks |
| `std.json.Cursor.new(bytes)` + `.field(k)?` | hand-written JSON scanner | strict RFC 8259, alloc-free; `as_str()` owned, `as_str_raw()` zero-copy |
| `std.sys.IoKind.WouldBlock` | `code == 11` / raw errno | `std.sys.io_of` maps |
| `std.os.target() is .Linux` | `target_os() == 0u8` | no `wasm()` helper |
| `xs.filter { x => x.ok }`, `A -> B` | `\|x\| x.ok`, `\|A\| -> B` | brace closures, arrow types |
| `1..=n` | `1..n + 1` | inclusive range |
| `for x in xs { .. }` | index loop | unless you need the index |
| `m.get(k) ?? d` | `match m.get_cloned(k) { .. }` | both clone on a hit |
| `load(p) catch { NotFound {} => d, _ => ? }` | `catch { _ => d }` | handle expected, pass rest |
| `.Open => a, .Closed \| .Locked => b` | `_ => b` | compiler shows matches to revisit |
| `errdefer close(move h)` | manual catch-close-fail | cleanup beside open |
| `v[i..j]`, `bytes.view_span(span)` | `v.slice(i, j)` just to read | `Vec.slice` copies |
| `m.get_view(k)`, `m.get_view_str(part)` | `(try m.get(k)).ok()` | lend for reads |
| `if move x is .Some(v) { keep(move v) }` | `if x is .Some(v) { keep(v.clone()) }` | own and hand on |
| `std.mem.take(mut v[i].notes)`, `std.mem.replace` | clone-then-clear | storage moves, no copy |
| `b.to_str()?` | `b.to_str()?.clone()` | already owned |
| `std.bytes.validate_utf8(d)?` | `let _ = std.bytes.to_str(d)?` | check shouldn't build a string |
| `e.kind is .WouldBlock` | error code numbers | portable |
| `std.time.Duration` | `wait_ms: u64` | type carries unit |
| `std.u64.MAX` | huge literal | readable |
| `@ptr a: [T]`, `std.ffi.Ptr<T>` | `a: u64` | pointer type says what it points to |
| `with_*` steps on a shared default | mutating a shared base | `Copy` receiver borrows; owning uses `move` |
| `Vec.with_capacity<T>(n)` | realloc in loops | reuse with `.clear()` |

- **State a fact once:** derive, or one `const` table (`[T]`/`[T; N]` for constants), not a
  hand switch. **Make illegal states unrepresentable** (`enum` over bool pairs; refined
  types; `priv` fields + validating companion; closed `fails` sets; `Option` over sentinels).
- **Effects at the edges:** keep transformations pure; I/O behind services wired at entry or
  test; state preconditions with `requires lo <= hi`.
- **Docs/names/tests:** `///` only where name/types don't say it; one `assert` per fact;
  tests are sentences with real data. Names: `UpperCamel` types/variants, `snake_case`
  fns/fields, `SCREAMING_SNAKE_CASE` consts. No stutter (`csv.parse_row`, not `parse_csv`);
  companion names `Owner.Companion`; error types `Error`/`Owner.Error`/`FooError` (never
  `*Err`); `Options` = per-call defaults, `Config` = stateful setup; `as_*` borrows, `to_*`
  copies, `into_*` consumes, `from_*` constructs; `_view`/`_cloned` are today's names, `.clone()`
  is explicit; predicate methods `contains`, `is_open`, `len`, `is_empty`; getters are bare
  nouns (`timeout()`, not `get_timeout()`); `try_*` only for immediate non-blocking attempts;
  no file-scope Hungarian prefixes; outer `mut out` first, `*_into`/`pack` put `mut out` last.

## Live today (feature checklist)

- **Slices & bytes:** `[T; N]` literals/`const`s, `str`, `Vec<T>`, `Bytes` auto-borrow to
  `[T]`/`[u8]`; `mut [T; N]` coerces to `mut [T]`; open/bounded slicing and `[u8]` dot-calls
  (`blood guide bytes`).
- **Resources & files:** linear `std.os.{Fd, DirFd}` and `std.ReadMap` (`Fs.{mmap_ro_os,
  mmap_ro_fd}`, `std.os.mmap_ro`), `BorrowedFd`, `Fs.write_atomic`, symlink-safe
  `std.os.remove_all`.
- **Layout, SIMD, FFI & derives:** `size_of<T>()`, `align_of<T>()`, `@align(N)`,
  `std.sync.CachePadded<T>`, `@repr(C|transparent|uN|iN)` and `@repr(C, uN|iN)`, `f16`,
  `std.simd`, WASM32 `--target`, `--emit cdylib`/`staticlib` with `--emit-header`, derives
  listed above.
- **WASM32:** single-threaded (`Tasks.width() == 1`; `PoolTasks` runs inline).
  `--target wasm32-unknown-unknown` (freestanding) or `wasm32-wasip1` (`wasm32-wasi`, `wasi`,
  `wasip1`; supports `std.sys.Stdio` I/O). SIMD128 defaults on (`BLOOD_CPU=-mno-simd128`
  disables). Linker `wasm-ld` (`$BLOOD_WASM_LD`).
- **Native UI:** `pkg/ui/app` (`ui.app.run`, `ui.app.Runner`) desktop, `ui.App<Msg>` via
  `ui.ios.Surface<Msg>`/`ui.web.Surface<Msg>` for iOS/Wasm, shared `pkg/ui` (`ui.Scene.step`,
  `ui.Window`, `ui.FakeShell`, `ui.kit.*`); `pkg/tui` over `pkg/terminal`; scoped builders
  (`blood guide ui`).
- **Concurrency & verification:** `scope`/`all`/`race`/`race_ok`/`fork`, `PoolTasks` and
  `Tasks.Deterministic` (`par_map`, `par_for`, `par_for_chunks_mut`, `par_map_dynamic`),
  linear `Task<T, E>`, `CancelToken`, `std.sync.{Shared, Mutex, WaitFlag}`, `std.Tape` +
  `@derive(std.Draw)`, `pkg/verify`, typed holes `?N: Type`, `blood test --trace`/`--fuzz`.
- **Concurrency guide essentials:** task code `needs { std.tasks.Tasks }`; provide
  `std.tasks.PoolTasks` in `main`/test; `scope { ... }` joins on exit, `fork { expr }` →
  linear `Task` (`join`, `join_ok`, `cancel`); `all` fails and cancels siblings; `race`
  cancels on first result, `race_ok` waits for first success; `with_timeout(d)` cancels,
  joins, fails `std.tasks.Timeout`; `Channel` linear MPMC FIFO (`new(cap)` 0=unbounded,
  `send`/`recv`/`try_send`/`try_recv`, `close`, `release`, `close_drain`, `into_vec`), Sinks
  `ch.sink()`, `Sink.share`, `Sink.close`, `Sink.release`; `Mutex<T>` (`new`, `with { mut v =>
  .. }`, `into_inner`; re-entry/poison trap, unlocks on failure); `Atomic<T>` (`load`, `store`,
  `fetch_add`, `compare_exchange`, `std.sync.Ordering`); `Shared<T>` linear atomic-RC
  (`new`, `share()` in `fork`, `with`, `new_mutex`, `with_mutex`, `release*`); workers reach
  only shareable services/state; `blood test --engine vm` runs deterministic `Tasks` on
  fibers.

## Etiquette

One statement per line (`;` optional, even on `namespace`); `{}` parses as `{ () }`; types,
variants, traits and services are `UpperCamel`, everything else `snake_case`. State a fact
once: derive it or use one `const` table before writing a switch twice. A keyword used as a
name needs `r#` (`r#region`, `r#recur`, `r#if`, `r#test`).
