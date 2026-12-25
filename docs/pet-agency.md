# Mochi — steering, attention and pacing contract

Architecture rules live in [architecture.md](architecture.md); pet-life direction in
[pet-life-design.md](pet-life-design.md). This contract is enforced by code and tests in the
`src/pet/` folder (`state.blood`, `update.blood`, `needs.blood`, `signals.blood`, `lead.blood`,
`gaze.blood`, `mood.blood`, `sense.blood`). Keep it true when behavior changes.

## 1. Mental model

Mochi is one body with three separate questions each frame:

| Layer | Owner | Question | Writes |
|---|---|---|---|
| Steering | `src/pet/lead.blood` (`Lead`) | Who picks movement right now? | `Lead.mode` (Auto/Walk/Linger), binary `ai_control_factor`, clears intent |
| Intention | `src/pet/update.blood` FSM + `src/pet/needs.blood` + `src/pet/signals.blood` | What does Mochi want to do? | `state`, `intent_*`, `decision_counter` |
| Attention | `src/pet/gaze.blood` (`Gaze`) | What catches Mochi's eye? | `gaze`, `Player.look_x/y`, facing from velocity, `PetTurn` cue |

The FSM never writes gaze. Gaze never writes intent, state, or velocity. The player steers
Mochi directly and attention keeps running during that walk.

Frame order in `rw_pet.update_pet` (`src/pet/update.blood`):
1. `process_signals` (`src/pet/signals.blood`) — inbox → needs/mood/state/cues; may pause and cool visits.
2. Cooldown timers (`call_timer`, `visit_cool`, `play_cool`).
3. `update_lead` → returns `autonomous`; only then may decisions/FSM run.
4. Needs, place/boredom timers.
5. State update (wander/explore/crossing/pounce/seek/play/sleep/shock).
6. `update_comfort` + `update_needs`.
7. `update_gaze`.
8. `ease_mood(pet.mood, compute_mood_params(...), dt)`.

Player physics (`rw_player.update`) runs earlier in the same step (`app/step.blood`
`step_player`) and consumes the previous frame's `intent_*`. `step_player` vetoes a queued AI
jump/buffer on the first guided frame and calls `consume_intent` when physics took the AI intent.

## 2. Steering contract (`src/pet/lead.blood`)

| Mode | Meaning | `ai_control_factor` | FSM runs? |
|---|---|---|---|
| `Auto` | Mochi chooses | `1.0` | yes |
| `Walk` | user is giving move/jump input (`steer_active`) | `0.0` | no |
| `Linger` | user let go; pause before Mochi's plans resume | `0.0` | no |

- `pet_new()` starts in `Auto` with factor `1.0`.
- Steering input → `Walk` immediately. First input cancels any AI state (except `Shocked`) to
  `Idle`, clears intent, emits `PetMrrp` only if waking from sleep.
- Release → `Linger` for `LEAD_LINGER_TIME` (1.2 s, expires on the ground only), then `Auto`
  with `decision_counter = 0.9`.
- `lead_take` is called by watch mode (`set_watch`) and wish-kept memory: straight to `Auto`,
  intent reset.
- **`ai_control_factor` is binary ownership in the game** (watch mode passes zero steering and
  forces factor 1.0; manual steering passes 0.0).

## 3. Attention contract (`src/pet/gaze.blood`)

Typed `GazeKind`: `Scan`, `Creature`, `Moth`, `Toy`, `Food`, `Warm`, `Path`, `Rustle`.

- `Gaze.cue` is a world point (scan cues are body-relative directions). `hold` is dwell,
  `lock` prevents rapid switching, `ignore_kind` + `ignore_timer` rest a kind for 2.4 s.
  `gaze_notice` forces immediate re-evaluation after a signal.
- `sights()` scores candidates: `priority - 0.32 * d² / range²`; outside range or within 2 px
  ignored. Ranges/priorities: creature 330 @ 1.0; moving ball 300 @ .98; treat 240 @ .95;
  drifting feather 260 @ .89; berry 220 @ .83; warm 210 @ .74 at night/wet else .5; moth 235 @
  .68; forage 170 @ .6; intact leaf pile 200 @ .58; resting toy ~.48–.56.
- Tracking is by **kind + nearest point within 38 px of the previous target**, never by index.
- A different cue takes over after `lock` only when its score exceeds `SWITCH_MARGIN` (.16).
  A cue scoring ≥ .55 may interrupt a scan; quieter cues wait for dwell end. Persistent cues
  end after `hold`, rest, and return to scanning. When the player is steering at speed
  (`|vx| > 80`), sight ranges shrink to 75% and dwells are brief (.62–.95 s).
- Scanning idles over the shoulder 33%, up 26%, down 19%, else forward-side (1.1–2.3 s); moving
  glances back ~18% (.38 s), else forward-side (.8–1.5 s) with a little vertical drift.
- `update_gaze` turns `facing` toward velocity when `|vx| > 15`, then smooths `look_x/y` at 9/s.
  Sleep/shock hold a relaxed downward look; `Gap`/`JumpAcross`/`Pounce` look at a path point.
  `gaze_engaged()` excludes `Path`/scan; `gaze_exciting()` limits to creature/toy/rustle.

**Adding a cue:** add a `GazeKind` variant (compiler lists `match` sites), one `offer_cue` in
`sights()`, wording if needed, one test in `src/pet/gaze_tests.blood`. Do not touch intent or
state from gaze code.

## 4. Pacing and navigation (`src/pet/update.blood`, `src/pet/needs.blood`)

- `pause_here` = `Idle` + 1.6–3.4 s decision delay. Discoveries/greetings/crossings end in a
  pause. `visit_cool` (4.2–7.6 s) suppresses eat/rest/explore (not play; `Offer` clears it and
  `play_cool`). `call_timer` rolls 4–6 s on `Call`. `state_wait` rolls gap telegraph
  (0.48–0.86 s), wander walk cap (2.4–4.8 s), pounce anticipation (0.12–0.24 s) and food-search
  give-up (3.6–6.4 s); `play_timer`/`play_cool` roll 3.2–5.6 s / 9–14 s.
- Wander includes brief hops (~24% of walks), capped at `state_wait`. Pounce fires only from
  `Wander`, on ground, with `play_cool == 0`; uses custom jump intent, never writes `vx`.
- `distance_to_edge` samples the real supporting roof (`support_below` at the feet).
- `approach` walks toward a target and enters `Gap` at a real edge when the target is beyond.
  Crossing: `Gap` waits `state_wait`, asks `rw_world.next_in_dir` (near lip, 185 px, ±130),
  rejects stay/call, roofs < 60 px wide, rises > 90 px or `rise > 45 && span > 125`.
  `JumpAcross` aims 48 px inset from the lip, chooses a custom jump by span/rise, counts only
  landing inside `[target_px, target_px + target_pw]` as success; timeout 1.8 s pauses.
  `explore_after_jump` resumes `Explore` only after a good landing.
- **Sleep happens only at the home nest.** `rest_target` returns the nest when it exists;
  `Sleep` outside the nest becomes `SeekComfort`; sleep holds until energy is full (1.0),
  ignoring hunger and `Call`; only player steering, `WakeUp`, or a fall/shock wakes early.
  Below `SLEEPY_ENERGY` (0.32) Mochi heads home; below `HOME_RUN_ENERGY` (0.24) `home_pace` is
  1.0 (also at zero energy).
- Watch nap: `sense.prefer_rest` sleeps at the nest, or seeks it once (`visit_cool` prevents churn).

## 5. Invariants (tests in `src/pet/*_tests.blood`)

- No blended control: `ai_control_factor` is binary ownership in the game.
- FSM never sets gaze; gaze never sets intent/state/velocity.
- Landing success checks `target_px..target_px + target_pw`, never `on_ground` alone.
- `next_in_dir` measures near-lip distance.
- Gaze targets are never stored by item vector index.
- Mood easing stays in the mood pipeline, not in FSM or input timers.
- `need_add` is the single clamped write path for needs; signals apply once in queue order.
- Home nest is discovered at the origin in a new game; an emergent nest needs two cozy sleeps
  at a discovered cozy spot.

## 6. Finish gate

```sh
blood check
blood test
blood lint
# play: Run / .freemilk/launch.json serves web/ on http://127.0.0.1:4173
```
