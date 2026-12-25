# Pitfalls: traps, diagnostics, hidden clones, what Blood lacks

A syntax error, refused check, trap or CLI error: what it means and the fix. For checker
error codes see [Checker diagnostics](#checker-diagnostics) below; for CLI/JSON shapes see
[JSON diagnostics and CLI refusals](#json-diagnostics-and-cli-refusals).

## Runtime traps

A trap shows in `blood test` as one failed row
(`fail 101 blood trap: bounds_check in #<fn hash> (expr N)`); a native binary exits 101 or 1.
A run that traps names the expression and values it had.

- `integer_overflow`: `+`, `-`, `*`, unary `-` are checked in dev **and** release.
  `@overflow(wrap)` wraps these and masks shift counts; signed `MIN / -1` and `MIN % -1` still
  trap. Use `checked_add` or `wrapping_add` per operation.
- `division_by_zero` (also under `@overflow(wrap)`); `shift_out_of_bounds` (checked shifts by
  the bit width or more; checks `rhs < width`).
- `bounds_check`: `v[i]`/`xs[i]` past the end. Use `v.get(i)?` for a failure instead.
- `requires_violation`/`ensures_violation`: runtime contracts failed; `requires` blames the
  caller and call site, `ensures` blames the callee (`ensures` skipped on `fail`).
- `assertion_failed`: an `assert` was false. Production assertions trap without a test
  service; test diagnostics can show operands.
- Ownership traps (`compiler/bir/types.blood`): `empty_read` (read of storage never written),
  `use_after_free`, `double_free`, `change_under_view` (view used after a conflicting write
  or move). The checker rejects escaping arena allocations before execution
  (`region_escape_return`).
- Budgets: `step_budget_exceeded`, `heap_budget_exceeded`, `buffer_copy_budget_exceeded`
  enforce `max_steps`, `max_heap_allocs`, `max_buffer_copies`. A zero alloc budget is a runtime
  check: statically heap-clean single-unit leaves emit no deadline frame (and stay eligible
  for automatic inline hints — not guaranteed: weight, coldness, param shape and other
  budgets also count); calling an external/cross-unit helper forces
  `function_counts_heap_calls` true, emitting a TLS/TLV (`@__blood_heap_deadline`)
  save/restore frame and suppressing `InlineAttr.Auto`'s size-heuristic inline hints. Put
  `@budget(max_heap_allocs: 0)` on a private test wrapper or outer loop, not on a hot
  inner-loop leaf that crosses units, copies/swaps an owner, or may charge the heap counter.
- `@c_fn("sym", signal_safe: true)`: traps in the body or C-ABI entry checks bypass
  `@__blood_trap_*` reporting, `longjmp` unwind and the `--cdylib` firewall, lowering to
  `@llvm.trap()`/`unreachable` (`SIGTRAP`/`SIGILL` on POSIX; native executables still install
  a default crash-trace handler unless disabled). `provide`/task scopes/`@budget` are rejected
  with `extern_signature`. Shared Blood callees are not checked for async-signal safety.
- **No guaranteed tail-call elimination:** tail calls (including mutual recursion) can
  overflow the stack on unbounded dispatch; use a stateful `loop` with `continue(...)` when
  bounded stack use is required.
- **`std.sys.Net.send` on a non-blocking socket** can send part of `bytes` then fail
  `std.sys.IoError` (`IoKind.WouldBlock`) without saying how much went out. Use
  `send_from(fd, tx: std.bytes.Bytes, from: u64) -> u64` (returns bytes sent; `0` when
  `from == tx.len()`, fails `IoKind.Invalid` when `from > tx.len()`), advance `from` and retry
  after readiness; still fails `WouldBlock` when the buffer is full.
- **HashDoS on unseeded maps** (`std.Map`, `std.Set`, `std.OrderedMap`): deterministic
  unseeded hash; adversarial keys degrade to O(n). Use `std.SecureMap<K, V>` (keyed
  SipHash-1-3; `std.SecureMap<T, ()>` for sets) for untrusted input.
- A native `main` may declare `fails { .. }`; an uncaught failure prints `blood failure: ..`
  and a trace to stderr, then exits 1.

## Common syntax/checker/CLI refusals

A file with a syntax error stops at the first refusal (one diagnostic per typo, unclosed
delimiter reported once at its opener). A checker refusal can report multiple errors with
locations and optional fixes. A binding whose initializer failed keeps its declared type;
`[lower] unsupported construct: callee_facts` means a callee was refused — fix the root
fault first, not its echoes.

| Code / message | Fix |
|---|---|
| `syntax_error`: Blood has no `/*` block comments | use `//` lines or `///` doc above a definition |
| `` `region` is a keyword; use `r#region` `` | legacy `region`/`recur` are reserved; write `r#region`/`r#recur` |
| `untyped_literal` | annotate the binding (`let x: u64 = 5`) or write `5u64`; make an earlier use state it |
| `loop_arity_mismatch` | pass every loop state value, in order |
| `unbound_name`, `dot_call`: `<name> is not bound; did you mean <near>?` | a near name is bound (typo, case, old name); hint lists up to 3 |
| `.copy()` is retired | use `.clone()`, `.to_owned()` (views), or drop it on `std.Copy` |
| `--frozen needs an accepted head; run blood check first` | run `blood check` without `--frozen`, or verify `--db`/`$BLOOD_DB` |
| `duplicate_definition` | one name declared twice in a scope: rename or delete one |
| `second_class_closure` | pass the literal directly at the call; drop the local/field |
| `unsupported:closure` (also closure calls inline in `fork { ... }`) | pass a closure literal at a call site, or move `Shared.with`/`with_mutex` calls in `fork` into a named `fn` |
| `trailing brace closure cannot be written unparenthesized in a condition`/`for`/`match` header | parenthesize: `if f({ x => ... }) { ... }` or `if (f { x => ... }) { ... }`; zero-arg trailing closure: `retry() { ... }` or `retry { => ... }` |
| `infinite_loop_without_type` | give the `loop` a `break` or `return` path |
| `moved_read_param` | a read param cannot be stored/returned/passed as owned: `move` it or copy the value |
| `region_escape_return` | a `[T]` slice or `buf` view outlived its `provide { std.mem.Arena } { .. }`: build the value inside or return an owned copy |
| `old_syntax`: `` `let mut` was removed `` | write `let`; locals are mutable until borrowed |
| `syntax_error`: `` `region` is a keyword `` | `r#region` |
| `std.sys.Stat`: `st.len` is a `u64` field | read it without parentheses (unlike `.len()` on `str`/`Vec`/`Map`/slices) |
| default-layer auto-wiring only on top-level `main` | non-`main` helpers need matching `needs`; tests/`@export` write `provide` |

## Silent-clone defaults & ownership traps

Several `std` collection methods carry a `std.Clone` bound under the shortest name and
allocate or clone on every call (the pinned list lives in `tools/std-silent-clone-ratchet.tsv`
in the Blood compiler repo). Prefer a borrowing or moving method unless you need an owned copy:

| Clones or allocates | Prefer | Notes |
|---|---|---|
| `Vec.append_cloned(mut v, more)` | `Vec.append_move(mut v, move more)` / `Vec.append_copy(mut v, more)` | `append_cloned` clones each item (`Vec.append` retired); `append_move` steals in O(1) when `v` is empty (skip `with_capacity` on `v`); `append_copy` bulk-copies `Copy` items |
| `Vec.slice(v, from, to)` | `v.view_of()[from..to]` / `v.slice_mut(from, to)` | `Vec.slice` allocates a new `Vec<T>`; `[T]` has no `.slice` method — range-index |
| `v.get(i)` | `v.get_view(i)` or `v[i]` | `get` clones and fails `NotFound`; `get_view` -> `Option<view T>`; `v[i]` borrows (traps out of bounds) |
| `v.find(pred)` | `v.find_index(pred)` or `for x in v` | `find` clones the first match |
| `v.filter(keep)` | `v.retain(keep)` or a `for` loop | `filter` clones every kept item into a new `Vec` |
| `Map.get`, `get_str`, `lookup`, `lookup_str`, `lookup_bytes` | `m.get_view(k)`, `m.get_view_str(key)` | returns `Option<view V>`; no `get_view_bytes` yet (`contains_bytes` checks membership without cloning) |
| `Map.keys`, `values`, `entries` | `m.keys_view()`, `m.values_view()`, `m.values_view_mut()`, `m.for_each`, `m.into_entries()` | clone into a new `Vec`; `into_entries` consumes `move m` |
| `OrderedMap.get`, `at_index` (`key_at`, `value_at`, `keys`, `values`, `entries`) | `m.get_view(k)`, `m.key_view_at(i)`, `m.value_view_at(i)`, `m.for_each`, `m.into_entries()` | all default to cloning `K`, `V`, or both |
| `s.items()` | `s.items_view()` or `s.for_each` | `items` clones into a `Vec<T>` |

More ownership traps:

- **`.get()` vs `.append()` receivers:** `std.buf.get<T>(b, i) -> T` borrows and traps
  `bounds_check` (no clone); `std.Vec.get<T: std.Clone>(v, i) -> T fails { NotFound }` clones
  on hit. `std.json.Value.get(v, key)`/`Value.at(v, i)` clone on hit; prefer
  `Value.get_view(v, key)`/`Value.at_view(v, i)` (`Option<view Value>`).
  `http.ClientHeaders.get(h, name) -> Option<str>` returns the first ASCII
  case-insensitive match decoded as UTF-8 (`None` if absent or that value is invalid UTF-8 —
  never skips to a later value); `get_bytes` returns raw octets. Non-`Vec` `.append` methods
  (e.g. `http.ClientHeaders.append`) are not `Vec.append_cloned`.
- **Worked JSON wrapper clone audit:** matching `std.json.Value.Object { keys, values }`
  (`buf<str>`, `buf<Value>`) and comparing `keys.get(i) == key` (or indexing a slice) borrows
  with zero clone (`std.buf.get`), whereas `obj.get(key)?` on `obj: std.json.Value` — even
  hidden in a thin wrapper — clones the whole matched subtree (use `get_view(key)`, or read
  `values.get(i)` / `std.json.Cursor`).
- **Redundant `.clone()` on `to_str()`:** `b.to_str()?`, `std.bytes.to_str(d)?`,
  `std.bytes.to_str(d) ?? ""` already return an owned `str`; don't `.clone()` them.
- **Borrowed keys:** `contains`, `contains_str`, `contains_bytes`, `remove`, `shift_remove`
  already borrow their key — don't `.clone()` keys passed to them.
- **Temporary `.view_of()` bindings:** bind the owning `Vec` to a `let` local before
  borrowing its `.view_of()` slice or passing it across calls.
- **Keep `: view str` on string-slice `let` bindings:** `let tail: view str = s[a..b]` (or
  `s[a..]`) — without it synthesis yields an owned `str` (may allocate for slices > 23 bytes).
  Helpers already returning `view str` (`.trim_view()`) don't need it.
- **Guarded trailing pop:** after reading `v[last_idx]`, prefer infallible
  `v.truncate(last_idx)` over `let _ = try v.pop()`.
- **In-place truncation and FIFO draining:** `std.bytes.Bytes.truncate(mut b, len)` keeps the
  first `len` bytes and retains capacity (no-op when `len >= b.len()`). To drain a `Vec` FIFO,
  call `v.reverse()` then `v.pop()` instead of O(n) `v.remove(0)` shifts
  (`remove_front_in_loop`).
- **`match move` on non-`Copy` `Result`/`Option`:** plain `match` borrows the scrutinee; use
  `match move` when consuming a `linear` payload or moving out of an `Option` where `is`/
  `let ... else` is rejected. Non-`Copy` `Result` and some owned-enum payloads can still
  behave as borrows under `match move` (`view_escapes` if moved out). When you need both a
  `Copy` field and a moved struct, read the `Copy` field into a `let` first.
- **Indexed slot recycling:** `move v[i]` is forbidden; prefer `std.Vec.replace(mut v, i,
  move x)` and `std.Vec.take(mut v, i)` over `push(empty)` + `swap_remove(i)` (O(1), zero-copy,
  `fails { std.NotFound }`). `Vec.take` accepts `?Discard` defaults (such as `Option<T>`);
  `Vec.replace` drops `x` on `NotFound` and requires `Discard` — for in-bounds indices or
  `linear` elements call `std.mem.replace(mut v[i], move x)` directly (traps `bounds_check`).
- **Clone-elimination ladder:** (1) `std.mem.{replace, swap, take}` over `let x = v.clone(); v
  = []`, (2) `Vec.append_move` over `v.append_cloned(dead)`, (3) `Option<view V>`/
  `Map.get_view`/`Map.push_entry` (for `Map<K, Vec<T>>`) over `get_cloned`, (4) push +
  `truncate(saved)` scope guards over `scope.clone()` in recursive traversals.
- **Slicing large `const` arrays:** eligible read-only slices/index reads of baked `const`
  fixed arrays (no interior mutability, module `const` trap, mutation, whole move/read or
  lending slot/ownership annotation) read directly from `.rodata` via a GEP with no stack
  copy. Writable slices, unbaked arrays, trap cases and mutated/interior-mutable/moved/lending
  slots keep a stack copy.
- **`for x in vec` inside `defer { ... }`:** can trigger `aliased_loop_source` when the
  enclosing scope mutates `vec` (e.g. `.push(...)`), because `check_loop_sources` tracks one
  `LoopSource` local. Use an index loop `for i in 0u64..vec.len()` or drain with `while (try
  vec.pop()).ok() is .Some(x)` (`Vec.pop` returns `T fails { std.NotFound }`).
- **No `// hand:` comment stamps** on unavoidable clones — remove the clone or file a GitHub
  `pain` issue.
- **Bare `fn` is public (`unwired_export`):** in binary packages, `blood lint` flags bare
  `fn` and `pub fn` helpers reached only by tests with `unwired_export`; mark test-only
  helpers `priv fn` (sibling test files in the same package and namespace call `priv fn`
  directly by short name).
- **Private associated methods from sibling files:** `priv fn Type.method(...)` is visible
  only in its own file — calling `Type.method(x)`/`x.method()` from a sibling file in the
  same namespace fails (`no trait impl providing ...`). Use a free `priv fn helper(...)`
  instead (free `priv fn` resolves in same-package same-namespace siblings).
- **Huge single-function sequential blocks:** split dozens of independent `{ ... }` blocks
  out of one giant `test` into separate `test` functions for per-function compile/lint/test
  work and concurrency.
- **`assertless_test` helper naming:** a `test` with no `assert`/`fail`/`?` or call to a
  name starting with `assert`/`expect`/`check`/`verify` is flagged (`assertless_test`), and
  it follows same-file helpers transitively. Prefix cross-file assertion helpers with one of
  those words.
- **`str.clear()` taints `Pure` tests to `HostEffectful`:** `std.text.clear` calls
  `std.rt.str_clear`, outside `blood.link.RT_HELPERS`, demoting reachable tests to
  uncacheable `HostEffectful`. In pure code start a fresh local `let fbuf: str = ""` (<= 23
  bytes stays inline SSO) or reuse `std.bytes.Bytes` (`Bytes.clear` only sets `b.len = 0`).
- **Prelude sweep shadowing:** when stripping redundant `std.` prefixes, skip namespaces
  declaring local `Vec`, `Box`, `Option`, `Result` types (they shadow `@prelude`).
- **Stale cached word in codecs/scanners:** after advancing `at` on a short match, reload
  the peeked word `w` at the new `at` instead of reading stale `w & 255`.
- **Heap counters are cumulative, not live RSS:** `std.perf.heap_allocs()`, `heap_bytes()`,
  `buffer_copies()` are monotonic per-thread counters; compare deltas across a window.
- **`@target` pruning is per function:** mismatched OS branches are pruned during LLVM
  emission; an `@export`/`@c_fn` outside the current target's mask becomes a trap, and a
  `@target` foreign call still reachable on the wrong OS is refused at emit (`BodyGap`).

## Omissions — what Blood does not have

No imports; no arithmetic operator overloading (`==`/`!=` via `std.Eq`, `< <= > >=` via
`std.Ord` are the only operator traits); no `as` casts; no `/* */` comments; no `let mut`; no
`usize` (use `u64`); no `String`/`Substring` (`str` + `std.bytes.Bytes`); no `b'x'`; no `+` on
`str`; no `$` interpolation in byte literals; no `Vec.first()`/`last()`/`iter()`/`Map.iter()`
(use `v.get_view(0)`/`v.get(0)?`/`for x in v`/`m.for_each(...)`/`m.for_each_mut(...)`); no
`Vec.append` (retired); no positional rest in variant patterns (`Pt(a, ..)` refused — write
`Pt(a, _)`); no range/slice patterns (use `match` guards); no `std.collections`; no
`b"..."`-style `s[a..b]` owned slice (`.clone()`/`.to_owned()`); `std.Binary` replaced by
`@derive(bind.Pack)`.
- **Bodiless op lender elision (`from { ... }`):** on bodiless `trait` or non-foreign
  `service` operations, a written `from` row on the result stays verbatim (writing an empty
  `from` clause on a `view`/slice return is rejected). When omitted, a reference-holding
  return borrows nothing if zero non-callable parameters can lend, the sole such parameter if
  one can, or the unique non-`move` `Self` parameter on a `trait` op if several can;
  otherwise it is ambiguous and requires `from { <param> }`.
- No guaranteed tail-call elimination (see traps).

## Checker diagnostics

`blood.Name` derives the spelling of each code (`Code.TypeMismatch` → `type_mismatch`). Full
list from `compiler/ir/codes.blood` (declaration order):

| Code | Raised when / fix |
|---|---|
| `store_error` | store refused a read/write — retry, report if it repeats |
| `internal_error` | compiler invariant broke (a Blood bug) — report with the definition |
| `unsupported_def_kind` | wrong kind here (a `test` used by code, non-layer in `provide`) — use fn/const/type/layer |
| `unsupported_type` | type not supported here/backend — use scalar, struct, enum, slice, buf, `str` |
| `unsupported_pattern` | pattern not taken here — write variant, literal, binding or `_` |
| `invalid_intrinsic_signature` | intrinsic signature mismatch or used outside `std` — match documented signature |
| `type_mismatch` | two types disagree — make both one type, give literals a typed slot |
| `invalid_operator` | no such operator for a type — use the method/conversion named |
| `unknown_field` | field/variant the type does not declare — spell a declared one |
| `missing_struct_field` | literal leaves out a field with no default — write it or give a default |
| `extra_struct_field` | literal writes an undeclared field — delete it |
| `invalid_index_type` | signed/non-integer index or slice bound — index with `u64` (`u8`/`u16`/`u32` widen) |
| `invalid_place` | write/`mut` call on a non-place — assign to local/field/`v[i]` |
| `cannot_mutate_immutable_borrow` | write through a read borrow — take `mut` or copy first |
| `sealed_field_write` | write to a sealed field from outside its home — add a method in the type's namespace |
| `move_from_index` | moving out of an index place — copy, remove/swap, or `std.mem.take`/`replace` |
| `invalid_inout_argument` | `mut` argument not a place — pass a local, field or `v[i]` |
| `aliased_call_arguments` | two args of one call reach the same `mut` root — compute one into a local |
| `aliased_loop_source` | loop source also written in its body — iterate a copy, or index |
| `use_after_move` | value used after move — move once or copy before |
| `region_escape_return` | slice/view returned out of its `Arena` block — return an owned value or stay inside |
| `region_escape_assign` | slice assigned to a name outside its `Arena` block — bind inside the block |
| `region_escape_loop_control` | slice carried out of a loop by `break`/`continue`, or `break`/`continue` in a closure leaving an enclosing loop — carry an owned value or move the jump out |
| `worker_violation` | thread worker takes/returns something that cannot cross threads — pass scalars/owned values |
| `totality_violation` | a function that may not return does — make every path diverge or return |
| `contract_violation_static` | trivially broken unsigned `requires` literal/widening bound, disjoint unsigned `where` range, or `mut`/`move` inside a contract clause — fix the law or the call |
| `loop_arity_mismatch` | `continue(..)` arity differs from loop state — pass every state, in order |
| `loop_break_type_mismatch` | `break` values of different types in one loop — make every break one type |
| `for_break_value_without_else` | `for` yields a value on `break` but has no `else` — add `else` or bare `break` |
| `loop_fallthrough` | a `loop` branch neither continues nor breaks — end every branch in one |
| `infinite_loop_without_type` | loop only continues, no exit to give it a type — add `break` or `return` inside |
| `non_exhaustive_match` | `match` missing a case — cover it or add `_` |
| `unreachable_match_arm` | earlier arm already covers — delete or reorder |
| `invalid_const_expression` | non-constant `const` initializer — use literals, consts, const-callable fns |
| `argument_arity_mismatch` | wrong argument count — match the signature |
| `convention_mismatch` | read/`mut`/`move` convention disagrees with the argument — write `mut x`/`move x` at the call or drop it |
| `linear_copy` | copying a `linear` value — move it; sink it exactly once |
| `linear_not_consumed` | a `linear` value never consumed — pass it on or close it |
| `service_wiring` | `provide` capability the fn cannot hold, or call with no provider — list in `needs` or provide at a root |
| `layer_service_mismatch` | layer provided for a different service — provide a layer of that service |
| `layer_captures_borrow` | `provide` wiring captures a borrow — give the layer an owned value |
| `missing_provider` | a layer in `provide { ... }` needs an unprovided service — add a layer in the same `provide` or declare `needs` one level up |
| `ambiguous_provider` | two providers for the same service — provide one |
| `provider_cycle` | providers need each other — remove the cycle |
| `invalid_error_type` | `fails` entry not an error type — name a struct or enum |
| `unhandled_failure` | failure not handled/declared — catch it or add to `fails` |
| `undeclared_failure` | `fail` of a type not in the signature — add it to `fails` |
| `unreachable_catch_arm` | catch arm the body cannot raise — delete it or fix the body |
| `untyped_literal` | bare literal with no type — annotate the binding or write `1u64` |
| `literal_out_of_range` | literal outside its type's range — widen the type or fix the value |
| `trait_impl` | trait used with no impl — add `@derive` or `impl` |
| `derive_attr` | `@derive` refused for this type — read the message; remove only `Clone`/`std.Clone` (explicit `impl std.Clone` refused), keep valid `Copy` |
| `type_argument` | generic type args missing/ambiguous — write them at the call or give a typed slot |
| `dot_call` | `.method()` no companion/trait provides — find owner with `blood map --sig` |
| `second_class_closure` | closure kept in a local/field — pass the literal directly as a call argument |
| `extern_signature` | `extern` signature the ABI refuses — match the C shape |
| `refutable_let` | `let` pattern that can miss with no `else` — add `else` or use `match` |
| `let_else_falls_through` | `let ... else` block does not diverge — end in `fail`, `break` or `continue` |
| `unbound_name` | name nothing declares, or private name outside its home — fix spelling/full path |
| `unclosed_delimiter` | `(`, `[` or `{` with no partner — close it |
| `old_syntax` | form Blood replaced (e.g. an `as` cast, `let mut`) — write the form the message names |
| `unterminated_string` | string literal with no closing quote — close it |
| `duplicate_definition` | one name declared twice in a scope — rename or delete one |
| `not_built_yet` | construct that parses but is not implemented — use the shape named |
| `live_view` | write/move conflicts with a live loan — bind `.clone()`, take `mut`, restructure |
| `call_aliases` | call's arguments alias one another — compute into a local first |
| `view_escapes` | view stored/returned/passed where it outlives its lender — copy it or return `-> view T` |
| `copy_of_handle` | copy of a value holding a reference that is not copyable — move it or `.clone()` the owner |
| `mut_place_empty` | `mut` place empty when needed or on exit — refill before use and on every exit |
| `ownership_uncertified` | ownership could not be proven — state the copy or move named |
| `syntax_error` | parser could not read tokens — fix the form at the caret |
| `not_copyable` | copy of a non-copy value: `.clone()`/`.to_owned()` on `T` with no `std.Clone` bound, or `[x; n]` of a non-`Copy` type — add a `std.Clone` bound, `.clone()` an owning value, or `@derive(Copy)` |
| `reserved_copy` | user method named `copy` — rename: `copy` and `clone` are the language's |
| `moved_read_param` | moving out of a read param — write `move` on the param or copy it |
| `invalid_repr` | `@repr` the type cannot take — match the shape `@repr` requires |
| `jump_out_of_defer` | jump out of a `defer` action, incl. `?` early return — let the body fall through |
| `effect_kind_mismatch` | `needs` entry not a service — name a service or bundle (never layer, value, plain fn) |
| `loop_move_capture` | closure in a loop captures a value the loop moves — copy it or restructure |
| `block_expand` | `provide`/`defer`/`scope` expansion refused — read the inner fault |
| `missing_runtime` | program calls runtime the link found none of — write as fn or move to a .blood file the build loads |
| `emit` | build could not emit/link (body gap, duplicate unit, failed cc) — fill the gap, rename the duplicate, or fix the C named |
| `manifest_refused` | `package.blood` unreadable/malformed — fix the manifest named |
| `typed_hole` | typed hole (`?N: Type` or `$name`) reached — message carries expected type and in-scope locals; write the value or `blood check FILE` |
| `invalid_copy` | `@derive(Copy)` type has a field that can never copy (`str`, `buf<T>`, `Vec<T>`) — drop `Copy` or change the field |
| `orphan_impl` | `impl` defines neither the trait nor an uncovered local head type here — move the impl or wrap the foreign type |
| `overlapping_impl` | two `impl`s of the same trait unify `Self` — remove/narrow one so `Self` types are disjoint |
| `invalid_pattern_guard` | guard assigns, mutates, moves, defers, fails or calls a `needs` fn — keep it pure/read-only; move the effect into the arm |
| `test_engine_unavailable` | selected engine cannot run this test — drop `--engine` or use `--engine vm` for tape/fiber tests |
| `blanket_impl` | blanket `impl<T> Trait for T` (bounded or not) overlaps every impl — write `fn Trait.helper<T: Bound>(x: T)` or a default method (`impl<T> Trait for Vec<T>` keeps a head) |
| `privacy_violation` | code outside a type's package/namespace/realm constructs/matches/calls a `priv` or `linear` sealed member — use a `pub` constructor/helper in its home namespace |
| `sealed_field_read` | private field read without the declaring package's authority or the std/compiler bridge — read through a `pub` method in the type's namespace |
| `dbg_in_external` | external dependency calls `dbg`/`std.dbg` — remove it, or accept `needs { std.Log }` and use `std.Log` |

## JSON diagnostics and CLI refusals

- **Checker/source-load reports:** `blood --json check`, `blood --json load .` (and checker
  or source-load diagnostics from `--json build`, and pre-lint source-load/check refusals
  from `--json lint`) emit `{ ok: bool, diagnostics: Vec<str> }` with sorted compact rendered
  diagnostic strings — no separate `code`/`span`/`fix` fields.
- **Query-engine host refusals** (workspace discovery, manifest failures):
  `{ route: "query-v2", ok: false, error: "workspace_refused", message }`, exit 1, no
  `diagnostics`.
- **Earlier refusals, exit 2, smaller shapes:** outside a project under default store
  selection (`--db` absent, `$BLOOD_DB` unset/empty, no existing `.blood/` store),
  `blood --json check` (and other store-opening verbs except `load` and standalone `--profdata`
  profiles) emits `{"ok":false,"error":"no_project","message":"..."}` with no `route`.
  Past that, `blood --json build` without `ENTRY` reads the nearest enclosing `package.blood`
  first and returns only `{"ok":false,"error":"..."}` on missing/unreadable/malformed
  manifest or missing `entry:`. `blood --json load` requires a directory.
- **CLI parse errors and retired-verb refusals** (e.g. omitting `DIR` on `load`:
  `{"ok":false,"error":"missing_operand","message":"load requires DIR","verb":"load"}`) exit
  2 with no `diagnostics`, using `{"ok":false,"error":"<code>","message":"..."}` plus optional
  `"verb"` and `"flag"`. `error` is a snake_case code such as `missing_command`,
  `unknown_command`, `retired_command`, `unknown_flag`, `missing_value`, `missing_operand`,
  `extra_operand`, `bad_operand`; `"flag"` appears on `unknown_flag` and `missing_value`.
- **Lint findings:** `blood --json lint` emits its own schema with structured `findings` and
  `diagnostics` (`ws.Diagnostic`) objects.

## Lint rules (from `blood-style.md`; check `blood lint -h` for the live list)

`blood lint` caches per-definition checks; warnings gate, advice guides review. Suppress a
rule with `{"allow":["<rule>"]}` in manifest-root `blood-lint.json` (this repo currently
needs none and has no `blood-lint.json`). `--fix` edits only files its targets name (FILE|DIR|PKG or bare whole
tree); directories are paths, never symbols.

| Rule | Scope and action |
|---|---|
| `wildcard_enum_match` (warning) | name every case of closed dispatch enums in production `compiler/` (group with `\|` or bind fallback by name) |
| `checked_arith_in_wrap_helper` (advice) | `@overflow(wrap)` inlines a same-file `@inline` helper with unproved checked trap op — mark helper wrap or trap |
| `loop_transient_buffer` (advice) | loop-local growing `Vec`/`Bytes` reallocates each pass — allocate outside and clear/refill |
| `discarded_allocating_call` (advice) | discarding an allocating result — use it or avoid it |
| `unused_needs` (advice) | written `needs { S }` never reached — drop or let local `provide` cover |
| `unused_fails` (advice) | written `fails { E }` never escapes body — drop it |
| `large_copy_struct` (advice) | concrete `@derive(Copy)` over 64 bytes exact layout — generics skipped |
| `unused_pure_result` (advice) | discarded pure non-unit return — bind `let _ = ...` intentionally |
| `unchecked_hash_mul` (warning) | trapping multiply by large odd mixing constant with `^`/`>>` — use `@overflow(wrap)`/`.wrapping_mul`/trap |
| `redundant_overflow_wrap` (advice) | non-`@inline`, non-generic `@overflow(wrap)` with no wrap op/inline callee — drop it (floats, `/`, `%` ignore it) |
| `silent_try_discard` (advice) | discarded `try` Result outside cleanup/tests — use `?`, `catch`, or log |
| `remove_front_in_loop` (advice) | `Vec.remove(0)` in a loop is O(n²) — index, drain back, `swap_remove(0)`, or ring buffer |
| `swappable_str_params` (advice) | 4+ consecutive non-`mut` `str` params (excluding `mut out`) — group in struct/newtype |
| `redundant_is_before_match` (advice) | `if x is .Variant { match x }` with no `else`/intervening statement — bind in `is` or match once |

Naming rules (`compiler/lint/std_naming.blood`, skipping `blood`/`blood.*`): warnings
`lex_stutter_error`, `derive_output_concat`; advice `banned_knob_name`,
`error_other_variant`, `multi_letter_generic`, `endian_suffix_missing`, `retired_std_alias`,
`lex_stutter_type`, `lex_banned_suffix`, `lex_of_prefix`, `lex_make_constructor`. Today they
check public items in non-test `std/` and `pkg/`; `{"lexicon": true}` in `blood-lint.json`
opts a repo into ten of them across all paths. No formatting/size lints.
