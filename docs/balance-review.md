# Ability balance review (first pass)

Made with `thugrats.balance()` (`src/dev/balance.js`). Every ability is tested **on its own**, with a fresh profile (no talents, gear, items or hero level-ups) and an unkillable hero standing still. Randomness is seeded.
- **Single:** one target with huge HP walks in from 6 m. Measures boss and titan damage.
- **Crowd:** 25 thugs with 250 HP each, topped back up as they die. Measures how fast the ability clears.
- **L1:** the ability as you first get it. **L8:** after 7 Rare upgrades, spread evenly over everything it can take.
- Numbers are damage per second that actually lands (overkill removed), over 40 s.
- **Power** = √(single ratio × crowd ratio). 1.0 is a typical ability. A specialist should be about 2–3× in its own column and low in the other. An ability that's above about 1.5× in **both** does everything.

**Not measured here:** buffs, defences and abilities that only fire on a condition (getting hit, a crowd building up, low HP). These show as "support / conditional" and need their own test of how much they add to another ability. Control (slows, stuns, fear) is not counted either, so control abilities only show their damage.

## Results
Medians at level 8: single 47 DPS, crowd 332 DPS. Ratios are against these (1.0 = median).

| Hero | Ability | Tags | L1 single | L1 crowd | L8 single | L8 crowd | Single ×med | Crowd ×med | Power |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| babyface | Sniper Rifle | gun projectile | 135 | 300 | 303 | 744 | 6.4 | 2.2 | 3.80 |
| babyface | Body Double | summon gun | 26 | 26 | 251 | 241 | 5.3 | 0.7 | 1.97 |
| babyface | Sawed-Off | gun projectile | 50 | 49 | 206 | 261 | 4.4 | 0.8 | 1.86 |
| babyface | Uzi | gun projectile | 31 | 31 | 190 | 183 | 4.0 | 0.6 | 1.49 |
| babyface | Trick Shot | gun projectile | 14 | 70 | 46 | 331 | 1.0 | 1.0 | 0.99 |
| babyface | Hit List | gun | 12 | 34 | 37 | 118 | 0.8 | 0.4 | 0.53 |
| babyface | Double Tap | gun | 29 | 24 | 79 | 54 | 1.7 | 0.2 | 0.52 |
| babyface | Flashbang | thrown control | 1 | 26 | 2 | 43 | 0.0 | 0.1 | 0.07 |
| babyface | Spotter | control | – | – | – | – | – | – | support / conditional |
| babyface | Silver Bullet | gun | – | – | – | – | – | – | support / conditional |
| babyface | Deep Breath | buff | – | – | – | – | – | – | support / conditional |
| boom | Bottle Rockets | explosive projectile | 36 | 458 | 254 | 1870 | 5.4 | 5.6 | 5.52 |
| boom | Stick of Dynamite | explosive thrown | 20 | 440 | 146 | 1711 | 3.1 | 5.2 | 4.00 |
| boom | Mortar Strike | explosive | 14 | 286 | 152 | 1233 | 3.2 | 3.7 | 3.47 |
| boom | Sticky Bomb | explosive | 25 | 480 | 67 | 1225 | 1.4 | 3.7 | 2.29 |
| boom | Firecrackers | explosive thrown | 7 | 158 | 62 | 1138 | 1.3 | 3.4 | 2.13 |
| boom | Toy Bazooka | explosive projectile | 24 | 337 | 70 | 992 | 1.5 | 3.0 | 2.11 |
| boom | RC Car Bomb | explosive vehicle | 13 | 214 | 57 | 845 | 1.2 | 2.5 | 1.76 |
| boom | Pipe Bomb | explosive thrown trap | 14 | 294 | 38 | 714 | 0.8 | 2.2 | 1.32 |
| boom | Napalm Jar | fire thrown | 12 | 258 | 36 | 734 | 0.8 | 2.2 | 1.30 |
| boom | C4 Charges | explosive trap | 14 | 237 | 40 | 479 | 0.9 | 1.4 | 1.11 |
| boom | The Big One | explosive aoe | 0 | 111 | 0 | 271 | 0.0 | 0.8 | 0.09 |
| boom | Detonator | explosive | – | – | – | – | – | – | support / conditional |
| ghost | Throwing Knives | projectile thrown | 37 | 106 | 180 | 650 | 3.8 | 2.0 | 2.74 |
| ghost | Shadow Step | melee execute | 40 | 467 | 94 | 1236 | 2.0 | 3.7 | 2.73 |
| ghost | Caltrops | control trap | 17 | 374 | 55 | 1049 | 1.2 | 3.2 | 1.92 |
| ghost | Shuriken Ring | orbit aura | 14 | 315 | 46 | 927 | 1.0 | 2.8 | 1.65 |
| ghost | Garrote | melee execute | 29 | 25 | 75 | 53 | 1.6 | 0.2 | 0.50 |
| ghost | Sleeping Gas | control thrown poison | 3 | 63 | 10 | 215 | 0.2 | 0.6 | 0.37 |
| ghost | Cardboard Decoy | summon | 2 | 79 | 5 | 156 | 0.1 | 0.5 | 0.22 |
| ghost | Poison Dart | projectile poison | 10 | 10 | 28 | 27 | 0.6 | 0.1 | 0.22 |
| ghost | Tripwire | trap control | 0 | 106 | 3 | 155 | 0.1 | 0.5 | 0.17 |
| ghost | Smoke Bomb | control buff | – | – | – | – | – | – | support / conditional |
| ghost | Cloak | buff | – | – | – | – | – | – | support / conditional |
| ghost | Curtain Call | execute aoe | – | – | – | – | – | – | support / conditional |
| lenny | Hired Goon | summon | 19 | 18 | 182 | 181 | 3.9 | 0.5 | 1.45 |
| lenny | Drive-By | vehicle | 5 | 104 | 44 | 589 | 0.9 | 1.8 | 1.29 |
| lenny | Hollow Point | gun projectile | 15 | 92 | 46 | 461 | 1.0 | 1.4 | 1.17 |
| lenny | Make It Rain | orbit aura | 6 | 140 | 23 | 514 | 0.5 | 1.5 | 0.87 |
| lenny | Snub-Nose .38 | gun projectile | 23 | 23 | 60 | 169 | 1.3 | 0.5 | 0.81 |
| lenny | Made Men | summon gun | 26 | 26 | 100 | 96 | 2.1 | 0.3 | 0.78 |
| lenny | Chicago Typewriter | gun projectile | 17 | 17 | 90 | 88 | 1.9 | 0.3 | 0.71 |
| lenny | Make an Example | aoe control | 9 | 77 | 24 | 204 | 0.5 | 0.6 | 0.56 |
| lenny | Hit Contract | gun execute | 19 | 16 | 56 | 37 | 1.2 | 0.1 | 0.36 |
| lenny | Protection Racket | aura control | 4 | 99 | 7 | 164 | 0.1 | 0.5 | 0.27 |
| lenny | Cement Shoes | thrown control | 2 | 53 | 5 | 111 | 0.1 | 0.3 | 0.19 |
| lenny | Frenzy | buff | – | – | – | – | – | – | support / conditional |
| prof | Robo-Nanny | summon science | 67 | 464 | 636 | 1912 | 13.5 | 5.8 | 8.83 |
| prof | Orbital Death Ray | science lightning | 19 | 352 | 52 | 1050 | 1.1 | 3.2 | 1.87 |
| prof | Pudding Blaster | projectile science | 29 | 189 | 82 | 575 | 1.7 | 1.7 | 1.74 |
| prof | Slime Puddle | science thrown control poison | 10 | 212 | 33 | 666 | 0.7 | 2.0 | 1.19 |
| prof | Acid Rain | science aoe poison | 10 | 194 | 32 | 674 | 0.7 | 2.0 | 1.18 |
| prof | Drone Swarm | orbit science aura | 7 | 173 | 29 | 637 | 0.6 | 1.9 | 1.09 |
| prof | Grand Experiment | science aoe | 10 | 193 | 18 | 700 | 0.4 | 2.1 | 0.90 |
| prof | Tesla Coil | lightning science | 13 | 50 | 39 | 189 | 0.8 | 0.6 | 0.69 |
| prof | Freeze Ray | beam science control | 9 | 83 | 20 | 261 | 0.4 | 0.8 | 0.58 |
| prof | Pocket Black Hole | science control | 4 | 96 | 14 | 332 | 0.3 | 1.0 | 0.55 |
| prof | Shrink Ray | beam science | 17 | 16 | 57 | 38 | 1.2 | 0.1 | 0.37 |
| prof | Cryo Field | defense science | – | – | – | – | – | – | support / conditional |
| tony | Little Brother | summon | 36 | 36 | 341 | 331 | 7.3 | 1.0 | 2.69 |
| tony | Bottle Smash | thrown | 30 | 215 | 139 | 595 | 3.0 | 1.8 | 2.30 |
| tony | Haymaker | melee | 27 | 316 | 74 | 764 | 1.6 | 2.3 | 1.90 |
| tony | Spinning Lariat | melee orbit aura | 13 | 289 | 49 | 969 | 1.0 | 2.9 | 1.74 |
| tony | Headlock | melee thrown control | 11 | 197 | 30 | 517 | 0.6 | 1.6 | 1.00 |
| tony | Bull Rush | melee | 8 | 108 | 19 | 197 | 0.4 | 0.6 | 0.49 |
| tony | Ground Pound | melee aoe control | 3 | 136 | 7 | 313 | 0.1 | 0.9 | 0.37 |
| tony | Folding Chair | melee control | 18 | 17 | 47 | 36 | 1.0 | 0.1 | 0.33 |
| tony | Clap Back | aoe control | 0 | 44 | 0 | 109 | 0.0 | 0.3 | 0.06 |
| tony | Juice Box Rage | buff | – | – | – | – | – | – | support / conditional |
| tony | Iron Belly | defense | – | – | – | – | – | – | support / conditional |

## What stands out
1. **Upgrades that add more projectiles multiply everything else.** On Bottle Rockets, Mortar, Throwing Knives, Firecrackers and Bottle Smash, the extra rockets, shells, knives, crackers or shards stack with damage % and recharge %. So these grow 4–7× by level 8, while single-hit abilities grow 2–3×.
2. **Summons snowball.** Duration and recharge upgrades push a summon toward always being out. Extra-summon upgrades then double or triple it. Hired Goon, Little Brother and Body Double go from below average at level 1 to 4–7× single-target at level 8. Robo-Nanny is already 4.5× at level 1 and 13× single-target at level 8, the strongest ability in the game by far.
3. **A few abilities are top tier from the moment you pick them:**
   - Sniper Rifle: 9.6× single-target at level 1.
   - Shadow Step and Sticky Bomb: 3–4.5× crowd at level 1.
4. **Single-target specialists don't specialise enough.** Hit Contract, Garrote, Double Tap, Folding Chair, Shrink Ray, Poison Dart and Hit List deal almost nothing to crowds, which is fine. But their single-target damage is only about average (0.6–1.7×), so they lose to the guns and summons at their own job.
5. **Control abilities do almost no damage.** That includes Cement Shoes, Flashbang, Tripwire, Cardboard Decoy, Protection Racket, Sleeping Gas and Ground Pound. Some of that is fine, since their value is the control, but they're at 0.1–0.4 Power, low enough to feel like dead picks.

## Proposed first-pass changes
Targets: most abilities land at 0.6–1.8 Power at level 8. Specialists are 2–3× in their own column. Nothing is above about 2.5× in both.

**Tone down**
| Ability | Now | Proposed | Why |
|---|---|---|---|
| Robo-Nanny | damage 16, Robots max 5 | damage 8, Robots max 3 | 8.8 Power, top of every column |
| Bottle Rockets | damage 20, +2 rockets per roll | damage 14, +1 rocket per roll | 5.5 Power; rocket count multiplies everything |
| Stick of Dynamite | damage 28, Extra Stick max 4 | damage 20, max 3 | 4.0 Power at a 1.4 s recharge |
| Sniper Rifle | damage 62 | damage 44 | 9.6× single at level 1 |
| Mortar Strike | +2 shells per roll | +1 shell per roll | 3.5 Power, grows 4.6× |
| Throwing Knives | +2 knives per roll | +1 knife per roll | 2.7 Power, grows 5.8× |
| Shadow Step | damage 40 | damage 30 | 3.6 Power at level 1 |
| Little Brother / Body Double / Hired Goon | extra summons max 4 | max 3 | 4–7× single at level 8 |
| Bottle Smash | damage 22 | damage 18 | 2.3 Power, good at both |

**Bring up: single-target specialists** (target about 2.5× single)
| Ability | Now | Proposed |
|---|---|---|
| Hit Contract | damage 190, recharge 10 s | damage 300, recharge 8 s |
| Garrote | damage 70 | damage 110 |
| Double Tap | damage 34 | damage 52 |
| Folding Chair | damage 120 | damage 200 |
| Shrink Ray | damage 75 | damage 130 |
| Poison Dart | damage 8 | damage 18 |
| Hit List | damage 90 | damage 140 |

**Bring up: control abilities** (keep the control, raise the damage to about 0.5 Power)
| Ability | Now | Proposed |
|---|---|---|
| Cement Shoes | damage 16 | damage 36 |
| Flashbang | damage 10 | damage 30 |
| Tripwire | damage 20 | damage 45 |
| Cardboard Decoy | damage 40 | damage 90 |
| Protection Racket | damage 4 | damage 8 |
| Sleeping Gas | damage 6 | damage 12 |
| Ground Pound | damage 34 | damage 50 |

After a pass, rerun `thugrats.balance()`. Anything still outside the band gets a second, smaller nudge.

## What was applied

**Summons are now a permanent crew.** This covers Hired Goon, Made Men, Little Brother, Body Double and Robo-Nanny.
- Once you own the ability, its helpers stay out for the whole job. Every 4 s the ability checks the crew is complete, which also keeps the "on fire" pairings working.
- Their upgrades are now Damage and Attack Speed (+15%). One more helper only comes from a **Legendary** roll.
- A crew never goes past **3** (`CREW_MAX`). One hero never has more than 6 crew helpers out (`CREW_TOTAL`), and never more than 10 helpers of any kind (a hard limit in `spawnGoon`).
- Talent and gear text that used to say "lasts longer" now gives attack speed instead. Affected: Button Men, Long-Life Batteries, Carnival Crew 2-piece, Robotics Fair 2-piece and Rolodex.
- Robot Uprising now sets off its 5× self-destruct blast every 10 s, instead of when the robot expires.
- Body Double's Stand-In talent still calls in a 4 s temporary double.
- Robo-Nanny damage went from 16 to 6. Its L8 numbers are now 1.8× single and 2.1× crowd, down from 13.5× single.

**Contraband (titan rewards)**
- The bundle is gentler: percent upgrades are ×1.5 a common roll (was ×2) and damage is ×2 (was ×3).
- Count upgrades add at most +1. Crews get none, so they only grow from Legendary rolls.
- Kill-refund twists can give back at most **half a recharge per cast**. Affected: Freight Train, Blink Dagger, Encore, Monster Truck and the rest.
  - Bull Rush with its Contraband went from a chain that never ended to 0.5× single / 1.3× crowd.
- The "+1 more summon" twists became procs:
  - Twin Brothers: kills blast.
  - Stunt Double: kills ricochet.
  - Robo-Nanny 2.0: zaps arc.
- Smaller twists: Monster Truck refund 1 s → 0.5 s, Burning Rubber 40% → 25%, Steel Chair 35% → 20%, Tandem Warhead 60% → 30%, Ion Cannon 40% → 25%, Creeping Barrage +2 shells → +1.
- With Contraband, an ability's power is now usually 1.5–3× what it is without. The biggest remaining nukes:
  - Bazooka, RC Car and Death Ray: about 8× the crowd median, which is close to wiping the test pack every cast.
  - Sniper Rifle: about 8× single.
  - These stay big on purpose, as titan rewards.

**Number changes**
- **Toned down:**
  - Bottle Rockets 20 → 11 damage, +1 rocket per roll.
  - Stick of Dynamite 28 → 16, Extra Stick max 3.
  - Sniper Rifle 62 → 34.
  - Mortar and Throwing Knives +1 per roll.
  - Throwing Knives 16 → 13.
  - Shadow Step 40 → 30.
  - Bottle Smash 22 → 18.
  - RC Car extra cars max 3.
- **Single-target buffs:**
  - Hit Contract 190 → 300 damage, cooldown 10 → 8 s.
  - Garrote 70 → 110.
  - Double Tap 34 → 52.
  - Folding Chair 120 → 200.
  - Shrink Ray 75 → 130.
  - Poison Dart 8 → 18.
  - Hit List 90 → 140.
  - Trick Shot 30 → 38.
- **Control buffs:**
  - Cement Shoes 16 → 36.
  - Flashbang 10 → 30.
  - Tripwire 20 → 45.
  - Decoy 40 → 90.
  - Protection Racket 4 → 8.
  - Sleeping Gas 6 → 12.
  - Ground Pound 34 → 50.

**Identity check after the changes** (L8, × the first-pass median):

| Hero | Leans | Best single target | Best crowd |
|---|---|---|---|
| Lenny | crew and guns | Made Men 2.9 | Drive-By 1.8 |
| Tony | brawler | Little Brother 2.8 | Spinning Lariat 2.9 |
| Boom | crowd | Mortar 2.2 | Sticky Bomb 3.7 |
| Ghost | both, via traps and execute | Throwing Knives 2.7 | Caltrops 3.2 |
| Babyface | single target | Sawed-Off 4.2 | Sniper Rifle 1.9; Trick Shot 1.2, 3.8 with Contraband |
| Prof | crowd | Shrink Ray 2.0 | Death Ray 3.2 |

- Every hero has at least one answer for crowds and one for single targets.
- Babyface stays the weakest in crowds. That's on purpose: Trick Shot and the Rifle's pierce are the crowd route.
- Still weak, but these are support abilities and their value isn't damage: Flashbang, Clap Back, The Big One (it waits for a crowd), Tripwire and Cement Shoes.

## Not covered yet
- Buffs, defences and conditional abilities. Frenzy, Juice Box Rage, Smoke Bomb, Cloak, Deep Breath, Spotter, Iron Belly, Cryo Field, Detonator, Curtain Call, Silver Bullet, Clap Back and The Big One need a test that measures how much they add to another ability, or that recreates their trigger.
- Talents, gear sets and items. Those multiply on top of these numbers, so the base layer gets balanced first.
