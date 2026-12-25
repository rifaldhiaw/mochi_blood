# Mochi — Pet Life Design

Design notes for Mochi's stat → behavior wiring and the world around it.
Architecture rules live in [architecture.md](architecture.md); steering,
attention and pacing contracts in [pet-agency.md](pet-agency.md); Blood/FFI
details in [blood/project.md](blood/project.md).

Everything below is implemented except where marked as direction or an open
question.

## 1. Goal and pillars

Mochi should feel like it has a small life of its own that the player notices
and gently nudges. Liveliness comes from **places, rituals and readable
intentions**, not more meters or more states.

1. **Mochi initiates.** Watching (or leaving it alone) produces charming
   behavior; input is a nudge, not a remote control that erases personality.
2. **Soft failure only.** No unreachable goal dead-ends: Mochi settles for the
   next best thing and moves on.
3. **Places over treadmill.** The world has memorable, discoverable spots with
   rituals, not endless spawned filler.
4. **Readable before numeric.** Eyes, posture, speed, particles and voice carry
   the state; the HUD stays quiet.
5. **Every system owns its rules.** Data, rules, feedback and world content
   each have one home wired one way (see architecture.md).

Core loop: explore (curiosity) → notice something → small ritual → get tired →
nest → sleep → new morning. It must work both while the player steers Mochi
and in hands-off watch mode.

## 2. Needs model

Code today (`src/pet_needs.blood`): `NEED_HUNGER`, `NEED_ENERGY`,
`NEED_STRESS`, `NEED_AFFECTION`, `NEED_BOREDOM`, all read via `need_value` and
written only via `need_add`.

| Need | Timescale | Meaning | Rises | Falls |
|---|---|---|---|---|
| Energy | minutes | Physical readiness | Sleeping, resting, comfort spots | Moving, jumping, playing |
| Boredom | minutes | Pressure to seek novelty | Staying in one place | New spots, play, creatures, discoveries |
| Comfort | environment | Warm, dry, sheltered (today `NEED_STRESS` inverted) | Rain/snow/night without shelter, falling | Near fire/camp/spot, nest, daytime |
| Bond | session | Attachment to the player (today `NEED_AFFECTION`) | Petting, snacks, shared rituals, play | Very slowly with neglect; never a failure bar |

- Snacks (moths, berries, treats, forage) are a ritual that restores a little
  hunger, energy and bond; do not make the player babysit hunger.
- Sleep is deliberately slow: a nap at the nest takes tens of seconds, not a
  flicker. Sleep only happens at Mochi's home nest: a sleepy Mochi heads back
  home (running when energy is nearly or fully empty) and only curls up once
  it is there.
- HUD shows one mood word + subtle energy/comfort hints; tapping the pod
  cuddles. Mood flags drive the face and body.

## 3. One-way pipeline

```
world / input events → rw_pet.signal(pet, SIG_*) → process_signals → needs
  → compute_drives → action + target (pet.blood FSM) → intent/timers
  → Pet.events outbox → main.drain_events → Game.sfx / main reactions → JS
```

Rules (full list in architecture.md):

- External systems never write needs, pet state, mood or play sfx for Mochi.
  They queue `SIG_*` signals or read state.
- Needs are written only through `need_add` in `pet_needs.blood`.
- Drives read needs/world targets and never change state; the FSM executes the
  chosen intent and never changes needs.
- Feedback leaves through each subsystem's `events` outbox; `main.drain_events`
  merges them once per step. Game-level moments use `rw_sfx.emit` from `main`.

## 4. Drives and targets

`compute_drives` scores each drive; the highest wins (with a small bonus for
continuing the current action). Each drive picks a target, not just an action:

| Drive | Score source | Target / intent |
|---|---|---|
| snack | peckish + food nearby + `visit_cool == 0` | nearest snack item (walks via `approach`, never jumps edges) |
| sleep | low energy, night, nest proximity, rest intent | nest, else cosy spot, else in place |
| rest | stress/comfort + warm spot nearby | nearest comfort spot |
| play | toy/feather/ball nearby (or an intact leaf pile, lower weight) + energy | toy or pile, then pounce |
| explore | boredom pressure + energy | unvisited spot or friend (`PetSense.explore_x/y`) |
| idle | fallback | look around, breathe |

Navigation uses `rw_world` queries (`ground_at`, `support_below`,
`next_platform_in_dir`, `top_surface_at`, `platform_behind`,
`lowest_surface_y`) and the gap/jump states (`approach` + `update_crossing`).

## 5. Spots, discovery and the nest

- **Spots are deterministic world content** from platform coordinates + biome
  (`rw_spots.spot_of` / per-biome `pick_kind`), so culled/regenerated world
  matches. Kinds: `KIND_DEN`, `KIND_WARM`, `KIND_SHELTER`, `KIND_VIEW`,
  `KIND_TOY`, `KIND_SNACK`, `KIND_CREATURE`.
- **Memory** (`rw_spots.Book`): bounded known-spot records + nest. Persisted in
  the profile; re-injected into streaming via `rw_spots.ensure_nest_platform`.
- **Discovery ritual**: visible/sound cue → Mochi perks up → short pause, small
  bond tick, sometimes a trinket. Discovery is the reward; no inventory.
- **Home from the first frame**: the origin den in Rainy City is pre-discovered
  and made Mochi's home (`main.establish_home` → `discover_near` +
  `rw_spots.make_nest` + keepsake-book place, cleared so there is no unread
  ping). It is drawn as a warm little house with a pitched roof, timber trim,
  a lit round attic window, a chimney, and an open arched doorway with a bed
  and hanging lamp inside (`draw_spots.blood draw_nest`); discoveries stud the
  door arch with trinket beads and kept wishes twinkle above the roof. Keepsake
  tiers dress it further (tier 1 amber blanket, second pillow, doormat and
  chimney smoke; tier 2 teal blanket and eave string lights; tier 3 potted
  plant and porch lantern). `note_sleep_near` still forms an
  emergent nest at a cozy spot slept in often enough for saves without a home;
  one nest at a time, re-injected into streaming via
  `rw_spots.ensure_nest_platform`.

## 6. Behavior rules

- **Sleep**: low energy → dozy body language → sleep drive rises → walk to
  nest, else cosy spot, else sleep lightly in place. Nest sleep is sheltered
  and restores energy fastest. Tapping the home house while Mochi is on the
  home spot tucks Mochi into bed (`rw_pet.tuck_in`: sleep state held for
  `TUCK_HOLD` before AI decisions, purr via `SIG_NEST_SLEEP`); tapping Mochi
  still cuddles, moving wakes it, and at the nest through the night the clock
  rolls to morning (`SIG_WAKE_UP` wakes Mochi with a hop, hearts and the
  "Good morning" toast). While Mochi sleeps at the home spot a breathing
  blanket and drifting z's are drawn over the bed (`draw_nest_sleeper`).
- **Comfort**: rain/snow/night push Mochi toward shelter/warmth; cosy spots
  trigger purr/smile.
- **Play**: chase/pounce toys (`ST_PLAY`/`ST_POUNCE`) with `play_cool` and
  edge checks; drains energy, raises bond.
- **Exploration**: purposeful direction rather than random pacing; unreachable
  targets fall back softly; gaps crossed only via `update_crossing`.
- **Signals**: `SIG_CALL` interrupts explore/seek gently; `SIG_OFFER` clears
  cooldowns so a placed snack/toy pings Mochi; cuddle raises bond and lowers
  stress.
- **Watch mode**: hands-off; intentions cycle Roam (drives/explore, slow biome
  drift), Stay (quiet nearby), Nap (back to the home nest). Biome travel stays via
  the menu tray/keys; physical travel via spots is an open question.

## 7. World content and determinism

- Persistent/discoverable content (spots, nest, trinkets, props) is derived
  from biome + platform coordinates by pure seeded functions so it survives
  culling.
- Transient ambient life (moths, leaves, weather particles, biome leaf/sea-grass/snow
  piles that scatter when Mochi crashes into them) may spawn around the player and stay
  out of persistent memory.
- Creatures spawn per biome and on discovered hangout spots; greeting is a
  friendly two-way beat feeding pet senses.

## 8. Feedback and persistence

- Mood flags map to eye/head/body/sway tells in `draw_player` and
  `anim.fx_update`; pose weights ease through `ease_mood`.
- Voice cues stay action-driven through the outbox → `rw_sfx` → JS
  `SFX_CUES`, one cue per meaningful beat with repeat gates.
- Profile (`rain_world_profile_v1` in localStorage): version, spot records,
  nest, bond. Unknown/old data is ignored and the game starts fresh.

## 9. Tuning and open questions

- Spot hit rates per platform length: tune by playing City.
- Should snack offering be a tray item only, or also a direct tap verb?
- How much autonomy in companion mode: check-in distance, call priority.
- Physical biome travel via spots (tray/keys are the shortcut today).
- Whether sleeping at night should roll to morning in companion mode too.

## 9b. Day wishes, keepsakes and the valley ring (gameplay revamp)

The soft-failure-only pillar was relaxed in favour of a cozy goal loop:

- **One wish a day.** Each day opens one deterministic wish (`rw_wish.begin_day`,
  seeded by day/biome/kept count): find a kind of place, say hi to the local
  critter, nibble the local forage, or leave a lantern/campfire glowing. The
  first wish of a fresh game is always a greeting. A wish fades at night if
  not kept — it never fails, and the next morning always brings a fresh one.
- **Pulling, not ordering.** A kept wish adds a gold star keepsake to the home
  and feeds the home goal ladder (`rw_goals`: keep 2 wishes → amber blanket +
  second pillow + doormat + chimney smoke; add 3 keepsakes to the book → teal
  blanket + eave string lights; keep 5 wishes → potted plant + porch lantern;
  kept-wish stars twinkle above the roof),
  and the moment itself is a cutscene-style memory shot: the world clock pauses,
  the HUD hides behind letterbox bars, the camera zooms in to 1.85× centring
  Mochi: one happy hop + heart burst on the way in, then Mochi keeps living in
  the zoomed frame — the pet AI runs, Mochi pauses, smiles and looks over the
  wish target with the natural gaze cues, then resumes pottering about while
  the camera follows, until the hold times out (4 s; 2.2 s in watch mode) or
  the player taps / presses a fresh key to zoom back out (the clean frame is
  meant for sharing later);
  a beacon marks the target spot/critter/forage in the world, the HUD strip
  shows the wish text with a direction chevron and distance, and Mochi's own
  explore drive prefers the wish in watch mode.
- **Tomorrow hook.** Falling asleep at home at night shows a quiet "Tomorrow" card for
  the last seconds before dawn: the next home goal with its progress (or the finished
  dream home), the upgrade it unlocks, and a fresh wish waiting at dawn. The card rides
  `Game.tomorrow_timer`/`tomorrow_day` and clears on the morning wake roll.
- **Keepsake book.** `rw_collect` records firsts across four categories —
  places (7 kinds), critters (5), snacks (5 biomes), playthings (6 tray items)
  — shown as pips in the journal panel (`PANEL_JOURNAL` on the dock, with an
  unread ping). It persists in the profile (`PROFILE_WORDS = 62`, version 4).
- **Valley ring.** Biomes are x-bands (`rw_biome.BAND_SPAN = 4200`, home City
  around the origin): walking far enough in one direction crosses into the next
  biome on its own; the map tray (and debug B/N) fast-travels Mochi to the
  nearest band of that biome, and watch-mode drift walks the ring onward. The
  crossing mixes two ideas: the palette colour-blends across the edge
  (`BLEND_HALF = 720`) and the platform foreground morphs between the two
  biomes there (bodies opaque with the arriving one on top at `mix`,
  decor/props/spots crossfading), while the backdrop is diegetic: buildings/
  trees/peaks fade one by one toward the edge, a terrain ridge crest rises at
  the band edge itself (`CREST_ZONE = 560`) to hide the swap like cresting a
  hill, then the new biome's band and silhouettes grow back in over
  `EDGE_ZONE = 440` px. Only one biome's backdrop draws at a time, so they
  never overlap.
  Sky extras, ambient life and weather follow the same presence fade. A loaded
  profile greets the player back with a "Welcome back" toast and a new day's
  wish.
- **Player menu vs debug overlay.** The player UI only carries cozy verbs: move/hop,
  cuddle, call, watch, Journal, Items, Map, Sound, plus the read-only time dial, the
  home goal card under the vitals pod (tap it and the same container grows out of the
  card's top-left corner into the `PANEL_GOALS` home goal tray explaining the three goals
  and the house upgrade each one unlocks, folding back on close) and wish/tips cards. Simulation controls moved into a hidden debug overlay (Backquote/F1
  or holding the time dial): time period jumps (1–5), day speed cycle (T), biome
  stepping (B/N), restart (R), hide HUD (H), controls card (K) and live pet/clock/world
  readouts. The day runs at `TIME_SPEED_NORMAL` by default, synced to the device clock at real-world rate. First-run tips
  (`TIP_MOVE` → `TIP_WISH` → `TIP_HOME` → `TIP_JOURNAL` → `TIP_GOAL` → `TIP_TRAVEL`) show once each
  and are remembered in the profile (`PROFILE_WORDS = 62`, version 4).

## 10. Where things land

| Concern | File(s) |
|---|---|
| Pet signals, needs API, drives, sleep/rest rules | `src/pet_needs.blood` |
| Pet FSM, senses, intents, crossing, status text | `src/pet.blood` |
| Steering ownership, attention, mood | `src/pet_guide.blood`, `src/pet_gaze.blood`, `src/pet_mood.blood` |
| Day wish, keepsakes, home goals/tiers | `src/wish.blood`, `src/collect.blood`, `src/goals.blood`, rendered by `src/draw_spots.blood`, strip/journal in `src/hud.blood` |
| Deterministic spots + home record | `src/spots.blood`, rendered by `src/draw_spots.blood` |
| World geometry, streaming, deterministic seeds | `src/world.blood`, `src/props.blood` |
| Item domain (snacks/toys/placeables/pickups) | `src/ambient.blood` |
| Creatures | `src/creature.blood` |
| Orchestration, exports | `src/main.blood` |
| Input verbs / HUD | `src/input.blood`, `src/hud*.blood` |
| Rendering / animation | `src/draw*.blood`, `src/anim.blood` |
| Audio cues | `src/sfx.blood` + `web/main.js` `SFX_CUES` |
