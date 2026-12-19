// Core Finder calibration test
//
// Checks that the mirror score finds the historic Cresselia + Registeel core:
// with Cresselia (Psycho Cut, Grass Knot, Moonblast) as anchor and a classic Great League meta
// as threats, Registeel has to rank in the top 3 of the 200 best Great League Pokemon.
//
// Usage (from the repository root):
//   php -S 127.0.0.1:8099 -t <folder that contains this repository as "pvpoke">
//   node tests/core-finder/run.js [http://127.0.0.1:8099/pvpoke/src/]
// The site's WEB_ROOT is /pvpoke/src/, so the repository must be served under /pvpoke.

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const base = process.argv[2] || 'http://127.0.0.1:8099/pvpoke/src/';
const root = path.join(__dirname, '..', '..');

const CLASSIC_META = ['azumarill', 'medicham', 'altaria', 'skarmory', 'swampert', 'stunfisk_galarian', 'deoxys_defense', 'umbreon', 'bastiodon', 'venusaur', 'whiscash', 'lanturn', 'sableye', 'froslass', 'galvantula', 'toxicroak', 'vigoroth', 'politoed', 'haunter', 'stunfisk', 'dewgong', 'hypno', 'wigglytuff'];
const CANDIDATES = 200;
const EXPECTED_RANK = 3;

(async () => {
	const rankings = JSON.parse(fs.readFileSync(path.join(root, 'src/data/rankings/all/overall/rankings-1500.json')));
	const browser = await chromium.launch();
	const page = await browser.newPage();
	await page.goto(base + 'team-builder.php', {waitUntil: 'load'});
	await page.waitForFunction(() => { try { return GameMaster.getInstance().data.pokemon.length > 100 && typeof MirrorCoreAnalyzer !== 'undefined'; } catch(e){ return false; } }, null, {timeout: 60000});

	const result = await page.evaluate(({rankings, meta, count}) => {
		const battle = new Battle();
		battle.setCP(1500);
		const make = (id, moves) => {
			const p = new Pokemon(id, 0, battle);
			p.initialize(1500);
			p.selectMove('fast', moves[0]);
			p.selectMove('charged', moves[1], 0);
			p.selectMove('charged', moves[2] || 'none', 1);
			return p;
		};
		const threats = meta.map(id => {
			const r = rankings.find(x => x.speciesId == id);
			return {pokemon: make(id, r.moveset), weight: 1};
		});
		const matrix = CoreMatrix.getMatrix(1500, 'all', threats);
		const anchor = matrix.getProfile(make('cresselia', ['PSYCHO_CUT', 'GRASS_KNOT', 'MOONBLAST']));
		const candidates = rankings.slice(0, count).filter(r => r.speciesId.indexOf('cresselia') == -1).map(r => {
			try { return matrix.getProfile(make(r.speciesId, r.moveset)); } catch(e){ return null; }
		}).filter(Boolean);
		const ranked = MirrorCoreAnalyzer.rankPartners(anchor, candidates, threats);
		const index = ranked.findIndex(r => r.b.speciesId == 'registeel');
		const registeel = ranked[index];
		const leads = MirrorCoreAnalyzer.rankLeads([anchor, registeel.b], candidates, threats).slice(0, 5);
		return {
			rank: index + 1,
			top: ranked.slice(0, 10).map(r => `${r.b.speciesId} ${r.score.toFixed(1)} (mirror ${r.mirror.toFixed(0)}, corr ${r.correlation.toFixed(2)}, holes ${r.holes.length}, chains ${r.switchChains.toFixed(0)})`),
			holes: registeel.holes.map(h => h.id),
			leads: leads.map(l => `${l.profile.speciesId} ${l.score.toFixed(1)}`)
		};
	}, {rankings, meta: CLASSIC_META, count: CANDIDATES});

	await browser.close();

	console.log('Top 10 partners for Cresselia (classic meta):');
	result.top.forEach((line, i) => console.log(`  ${i + 1}. ${line}`));
	console.log(`Registeel rank: ${result.rank}, holes: ${result.holes.join(', ')}`);
	console.log(`Lead suggestions for Cresselia + Registeel: ${result.leads.join(', ')}`);

	if(result.rank > EXPECTED_RANK){
		console.log(`FAIL: Registeel should rank in the top ${EXPECTED_RANK}`);
		process.exit(1);
	}
	console.log('PASS');
})();
