# Core Finder (Team Builder)

The Core Finder panel in the Team Builder searches for partners that form a robust, mirror-image core with the selected Pokemon, following the concept "Teambuilder für sichere Cores" (19.12.2026).

## How it works

1. **Matchup matrix** (`src/js/battle/analyzers/CoreMatrix.js`): every candidate is simulated against the format's meta group in all 9 shield scenarios plus two stress tests. Lag test: our Pokemon starts at 90% HP, the opponent has two fast moves of energy banked (1v1 shields). Safe-swap test: our Pokemon switches in against an opponent holding 50 energy (1v1 shields). Results are cached per league, cup and threat list for the page session.
2. **Robust rating** (`MirrorCoreAnalyzer.matchupStats`): 40% average, 20% 1v1 scenario, 20% lag test, 20% worst scenario. A win is "safe" when the 1v1 scenario reaches 600, lag and swap stay above 500 and the average is at least 550.
3. **Mirror score** (`MirrorCoreAnalyzer.analyzeDuo`), 0 to 100:
   - 35% mirror: share of A's counters (average below 480) that B answers clearly (550+), and the reverse, combined as a geometric mean
   - 20% opposition: weighted correlation of both rating profiles, negative is better
   - 20% holes: weighted share of threats neither Pokemon beats
   - 10% lag tolerance: weighted share of threats with an answer that stays above 500 in the lag test
   - 15% bulk: stat product percentile within the candidate pool
   - Switch chains (shown, not scored): share of opposing back-line pairs where one member beats the first threat and the other beats the second.
4. **Leads** (`MirrorCoreAnalyzer.rankLeads`): 55% share of 1v1 and 2v2 openings won, 45% share of the lead's losses the duo answers robustly.

## Decisions on the open questions

| Question | Decision | Why |
| --- | --- | --- |
| Test cases | Cresselia + Registeel against a classic Great League meta, Registeel must rank top 3 (`tests/core-finder/run.js`) | Only confirmed reference so far; more duos can be added to the test |
| Classic meta list | 23 Pokemon from the 2019/2020 Great League meta, using today's movesets and move stats | No historic game data in the repo |
| Moveset variants of candidates | Not searched; candidates use their recommended ranking moveset, selected Pokemon use the chosen moveset | Keeps the first search at about 10 to 20 seconds |
| Leagues | All formats with rankings; threats come from the format's meta group, weighted 0.5 to 2 by ranking score | Same code works for every format |
| Two selected Pokemon | Analyze the duo and suggest leads | Matches the lead + safe swap pattern |
| Three selected Pokemon | First Pokemon is the lead, the other two are the core | Team order already means lead first in GBL |
| Web Worker | Not used; the matrix is simulated in small chunks on the page with a progress bar | The battle engine depends on GameMaster and jQuery, which a worker cannot load without a larger refactor |
| Partner pool | Top 200 of the format's rankings, honoring the Shadow and XL options | Same pool the concept was tested with |

## Calibration test

```
php -S 127.0.0.1:8099 -t <folder containing this repository as "pvpoke">
node tests/core-finder/run.js
```

Current result: Registeel ranks 2nd behind Coalossal; holes are Galarian Stunfisk and Galvantula.
