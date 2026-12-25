# FFI, C ABI and WebAssembly

`extern service`, `@export`/`@c_fn` and `std.os.Libc` need `ffi: Ffi { symbols: [...] }` in
`package.blood` (exact names or a trailing `*`). List Obj-C selectors/classes,
`"_Block_copy"` for `@objc_block`, and `"@indirect"` (never matched by `*`). For
`std.os.Libc` alone: `Ffi {}`. External FFI deps (even indirect) need
`Dep { allow_ffi: true }` or a root `Grant { via, allow_ffi: true }`; list callbacks in
`allow_callbacks`. With `allow_ffi`, `main` or tests can `provide` a direct dep's service
without `ffi`.

C build: `Ffi.{common,macos,linux,windows}` are `Link`s with `c_sources`, `include_dirs`,
`c_flags`, `libs`, `lib_dirs`, `frameworks` or `ld_flags`.

## Imports: `extern service`

`extern service Name { fn op(p: T) -> R = "c_symbol"; }`

- `[T]`/`mut [T]` map to `(ptr, size_t)`; `@ptr [T]`/`Option<[T]>` map to a flat `T *`
  (`None` -> `NULL`).
- Flat `@repr(C)` structs/tagged enums: `s: S` is `const S *`, `mut s: S` is `S *`, `move s:
  S` passes by value (`NSRange`); `@repr(transparent)` passes by value unless `mut`; returns
  by value (`@export` too). Union fields share offset 0; writing through inaccessible private
  fields/variants needs `std.Unsafe`.
- `std.ffi.CStr`: NUL-terminated `const char *`; `c"..."` static; `from_str`/`from_bytes`
  need `std.mem.Arena`, fail `std.Malformed` on NUL. A null `CStr` traps on entry including
  wasm32 — use `Option<CStr>` if nullable.
- `fails { std.os.Errno }`: a negative result fails with errno.
- `std.ffi.{Ptr, MutPtr}`: `from_raw`/`read`/`write`/arithmetic need `std.Unsafe` (local
  `ffi` only); `raw`/`null`/`is_null` don't. `CSize.from_u64`/`to_u64`.
- Handles (`@objc`/`@objc_class`/`@objc_super`, `Option<Handle>` for nullable C pointers):
  `@repr(transparent) struct Handle { priv raw: u64 }` (`priv` required; `pkg/objc` or
  one-`priv`-variant `u64` enum).
- `@objc_block("once"|"repeatable") fn mk(f: A -> R) -> objc.ObjcBlock<fn(A) -> R>`
  (`OnceBlock` for `"once"`, no `fails`): closure parameter, `fn(...)` type argument. Linear
  64-bit Darwin heap block; release via `objc.block_release`/`once_block_release`
  (`BlockSys`, `DarwinBlockRuntime`); `"once"` traps on reuse. Captures copyable values
  (`"once"` also moves owned; no borrows/`mut`/`linear`/pinned/atomics/align > 16); may run
  off-thread.

## Exports: `@export`, `@c_fn`

`@export("f") pub fn f(s: [u8], mut e: [u8]) -> i32`: non-generic, no `fails`, `needs` only
non-`@indirect` `extern service`s. Wire `provide { L }` in a needs-free local-FFI export
(nest `std.Unsafe` if needed).

- `[T]`/`mut [T]`: `(ptr, size_t)`; `(NULL, 0)` is empty, `(NULL, n>0)` traps; `mut` slices
  must be disjoint. No slice returns: use `Ptr<u8>` + `mut u32`, or pack a `u64`.
- Only `@c_fn` callbacks marked `signal_safe: true` can be signal handlers; `@c_fn("sym",
  signal_safe: true)` traps bypass trap reporting, `longjmp` unwind and the `--cdylib`
  firewall (lower to `SIGTRAP`/`SIGILL`); opening `provide`/task scopes or adding `@budget`
  inside is `extern_signature`; shared Blood callees are not checked for async-signal safety.
- Native `staticlib`/`cdylib` entries (except `signal_safe`) return zero on trap. Check
  `blood_last_trap_code()` immediately on the same thread (0 = success).
- `extern service` flat record params: bare `x: S` lowers to `const S *`, `mut x: S` to `S *`,
  `move x: S` passes by value.

## `abi.C`, `bind.Pack`, `@repr`

`@repr(C)` structs/unions and `@repr(C, uN|iN)` payload enums are ABI shapes.

```blood
@repr(C) @derive(abi.C, Copy)
pub struct Quad {
    rect: simd<f32, 4>
    color: u32
}
```

- `abi.C.c_decl(Option<Quad>.None)` -> C11; `abi.c_header("TYPES_H", [d1, d2])` joins them.
- `@derive(abi.C)` on a non-generic `fn`/`extern service` -> `C_for_<name>() -> str`
  (`@export` name).
- `@derive(bind.Pack)`: `v.pack(mut out)`, `bind.reader(b)?`, `bind.Pack.unpack(b, mut r)?`,
  `bind.finished(b, r)?`.
- Layout attrs: `size_of<T>()`, `align_of<T>()`, `@align(N)`, `@repr(transparent)`,
  `@repr(C, uN|iN)`, `std.sync.CachePadded<T>`, `f16`.

## Builds

`blood build`:

- `PKG --emit cdylib --emit-header out.h -o libfoo.so`: shared lib, hidden runtime.
- `PKG --emit staticlib --target ios-arm64 -o libfoo.a`: Apple arm64 per slice, Linux
  x86-64/arm64 (glibc/musl; not Android).
- `app.tick --dev --emit dylib --state-type app.State -o tick.dylib`: hot-reload for an
  `--export-rt` host.
- Apple targets: `ios-arm64`, `ios-sim-arm64`, `maccatalyst-arm64`, `tvos`/`visionos`/
  `watchos` + `-arm64`/`-sim-arm64`. SDKs via `BLOOD_IOS_SDK`, `BLOOD_XROS_SIMULATOR_SDK`, …
- `--emit-header` roots `@export`s; declares `blood_thread_enter`/`leave`,
  `blood_last_trap_code`/`msg`, `blood_cdylib_last_trap` (`--rt-prefix NAME` renames).
- `--emit ir` / `--emit-ir` strip `std.dbg` even with `--dev`.

## WebAssembly

`blood build app.main --target wasm32-wasip1 -o app.wasm` (or
`--target wasm32-unknown-unknown --emit cdylib`, `--export-memory`).

- One thread (`Tasks.width() == 1`; `PoolTasks` runs inline). WASI (`wasm32-wasip1`):
  `std.sys.Stdio` only. Freestanding `wasm32-unknown-unknown` has no `Stdio`.
- SIMD128 on by default (`BLOOD_CPU=-mno-simd128` off). Linker `wasm-ld` (`$BLOOD_WASM_LD`).
- Wasm `ld_flags`: `--allow-undefined`, `--export-memory`, `-L<dir>` (`-pthread` and
  `-Wl,-rpath,<dir>` are native-only). Wasm `common: Link { ld_flags: ["--allow-undefined"] }`
  needs its own package.
- Imports come from `extern service` + `ffi.symbols`.
- Buffers: `[T]`/`mut [T]` or `Option<Ptr<T>>`/`MutPtr` + `CSize`. JS side: `u32` is a
  **signed** i32 (`x >>> 0`), `u64` is `BigInt`; refresh typed-array views after
  `memory.grow`.
- Scratch memory: `e.blood_alloc(n, 16) >>> 0` (0 fails), `e.blood_free(p, n)`; call
  `__wasm_call_ctors()` once if exported.
- This project's own wasm contract (exports, handle pattern, draw-command stream) is in
  [project.md](project.md#js--wasm-contract).
