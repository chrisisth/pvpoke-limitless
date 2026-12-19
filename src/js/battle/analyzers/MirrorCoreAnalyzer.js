// Core Finder: mirror score for robust cores
//
// Two Pokemon form a strong core when their matchup profiles are mirror images:
// the threats that beat one are beaten by the other, few threats beat both,
// and the answers still hold when something goes wrong (lag, a bad switch, a lost shield).
// Input profiles come from CoreMatrix.

var MirrorCoreAnalyzer = (function () {

	var LOSS = 480; // Average rating below this counts as a loss
	var COVER = 550; // Average rating at or above this counts as a clear answer
	var WIN = 500;

	// Weights of the partner score, calibrated on Cresselia + Registeel (see tests/core-finder)
	var WEIGHTS = {
		mirror: 0.35,
		opposition: 0.20,
		holes: 0.20,
		tolerance: 0.10,
		bulk: 0.15
	};

	function clamp(value, min, max){
		return Math.max(min, Math.min(max, value));
	}

	function sum(values){
		return values.reduce(function(total, value){ return total + value; }, 0);
	}

	// Summarize one simulated matchup

	function matchupStats(entry){
		var scenarios = entry.scenarios;
		var average = sum(scenarios) / scenarios.length;
		var worst = Math.min.apply(null, scenarios);
		var even = scenarios[4]; // 1 shield vs 1 shield
		var robust = 0.4 * average + 0.2 * even + 0.2 * entry.lag + 0.2 * worst;

		return {
			threatId: entry.threatId,
			average: average,
			worst: worst,
			even: even,
			evenTwo: scenarios[8], // 2 shields vs 2 shields
			lag: entry.lag,
			swap: entry.swap,
			robust: robust,
			safe: even >= 600 && entry.lag >= 500 && entry.swap >= 500 && average >= 550
		};
	}

	function statsByThreat(profile){
		var result = {};
		profile.entries.forEach(function(entry){
			result[entry.threatId] = matchupStats(entry);
		});
		return result;
	}

	// Weighted Pearson correlation of two rating vectors

	function weightedCorrelation(a, b, weights){
		var totalWeight = sum(weights);
		if(! totalWeight){
			return 0;
		}

		var meanA = 0;
		var meanB = 0;
		for(var i = 0; i < a.length; i++){
			meanA += a[i] * weights[i];
			meanB += b[i] * weights[i];
		}
		meanA /= totalWeight;
		meanB /= totalWeight;

		var covariance = 0;
		var varianceA = 0;
		var varianceB = 0;
		for(var i = 0; i < a.length; i++){
			covariance += weights[i] * (a[i] - meanA) * (b[i] - meanB);
			varianceA += weights[i] * Math.pow(a[i] - meanA, 2);
			varianceB += weights[i] * Math.pow(b[i] - meanB, 2);
		}

		if(! varianceA || ! varianceB){
			return 0;
		}

		return covariance / Math.sqrt(varianceA * varianceB);
	}

	// Share (by weight) of one member's losses that the other member answers clearly

	function counterCoverage(own, other, threats){
		var lossWeight = 0;
		var coveredWeight = 0;

		threats.forEach(function(threat){
			if(own[threat.id].average < LOSS){
				lossWeight += threat.weight;
				if(other[threat.id].average >= COVER){
					coveredWeight += threat.weight;
				}
			}
		});

		return lossWeight ? coveredWeight / lossWeight : 1;
	}

	// Percentile rank of a stat product within a pool of profiles

	function bulkRating(statProduct, pool){
		if(! pool || pool.length < 2){
			return 50;
		}
		var lower = pool.filter(function(profile){ return profile.statProduct < statProduct; }).length;
		return lower / (pool.length - 1) * 100;
	}

	// Answer to a threat: the better member by robust rating

	function bestAnswer(members, threatId){
		var best = null;
		members.forEach(function(member, index){
			var stats = member.stats[threatId];
			if(! best || stats.robust > best.stats.robust){
				best = {index: index, stats: stats};
			}
		});
		return best;
	}

	// Switch chains: for every pair of opposing back-line Pokemon, can one member beat the first
	// and the other member beat the second? This is the swap-back pattern that kept the opponent
	// locked in the switch timer.

	function switchChainScore(statsA, statsB, threats){
		var total = 0;
		var answered = 0;
		var broken = [];

		for(var i = 0; i < threats.length; i++){
			for(var n = i + 1; n < threats.length; n++){
				var first = threats[i].id;
				var second = threats[n].id;
				var weight = threats[i].weight * threats[n].weight;
				var ok = (statsA[first].robust >= WIN && statsB[second].robust >= WIN) || (statsA[second].robust >= WIN && statsB[first].robust >= WIN);

				total += weight;
				if(ok){
					answered += weight;
				} else{
					broken.push({ids: [first, second], names: [threats[i].name, threats[n].name], weight: weight});
				}
			}
		}

		broken.sort(function(a, b){ return b.weight - a.weight; });

		return {
			score: total ? answered / total * 100 : 0,
			broken: broken
		};
	}

	function normalizeThreats(threats){
		return threats.map(function(threat){
			return {
				id: threat.pokemon.speciesId,
				name: threat.pokemon.speciesName,
				weight: threat.weight || 1
			};
		});
	}

	// Analyze a pair of profiles. pool = all candidate profiles, used to rate bulk relative to the format.

	function analyzeDuo(profileA, profileB, threatList, pool){
		var threats = normalizeThreats(threatList);
		var statsA = statsByThreat(profileA);
		var statsB = statsByThreat(profileB);
		var weights = threats.map(function(threat){ return threat.weight; });
		var totalWeight = sum(weights);

		var correlation = weightedCorrelation(
			threats.map(function(threat){ return statsA[threat.id].average; }),
			threats.map(function(threat){ return statsB[threat.id].average; }),
			weights
		);

		var coverAB = counterCoverage(statsA, statsB, threats); // B answers A's counters
		var coverBA = counterCoverage(statsB, statsA, threats); // A answers B's counters
		var mirror = Math.sqrt(coverAB * coverBA) * 100;
		var opposition = (1 - correlation) / 2 * 100;

		var holes = [];
		var holeWeight = 0;
		var toleranceWeight = 0;
		var coverageRows = [];

		threats.forEach(function(threat){
			var a = statsA[threat.id];
			var b = statsB[threat.id];
			var best = Math.max(a.average, b.average);
			var status = "covered";

			if(best < LOSS){
				status = "hole";
				holes.push({id: threat.id, name: threat.name, weight: threat.weight, ratingA: a.average, ratingB: b.average});
				holeWeight += threat.weight;
			} else if(best < COVER){
				status = "close";
			}

			if(Math.max(a.lag, b.lag) >= WIN){
				toleranceWeight += threat.weight;
			}

			coverageRows.push({
				id: threat.id,
				name: threat.name,
				weight: threat.weight,
				a: a,
				b: b,
				status: status,
				answer: a.average >= b.average ? 0 : 1
			});
		});

		var holeScore = totalWeight ? (1 - holeWeight / totalWeight) * 100 : 0;
		var tolerance = totalWeight ? toleranceWeight / totalWeight * 100 : 0;
		var bulk = (bulkRating(profileA.statProduct, pool) + bulkRating(profileB.statProduct, pool)) / 2;
		var chains = switchChainScore(statsA, statsB, threats);

		var score = WEIGHTS.mirror * mirror
			+ WEIGHTS.opposition * opposition
			+ WEIGHTS.holes * holeScore
			+ WEIGHTS.tolerance * tolerance
			+ WEIGHTS.bulk * bulk;

		holes.sort(function(a, b){ return b.weight - a.weight; });

		return {
			a: profileA,
			b: profileB,
			score: clamp(score, 0, 100),
			mirror: mirror,
			correlation: correlation,
			opposition: opposition,
			coverAB: coverAB * 100,
			coverBA: coverBA * 100,
			holes: holes,
			holeScore: holeScore,
			tolerance: tolerance,
			bulk: bulk,
			switchChains: chains.score,
			brokenChains: chains.broken.slice(0, 10),
			rows: coverageRows
		};
	}

	// Rank partner candidates for one anchor profile

	function rankPartners(anchor, candidates, threatList){
		return candidates
			.filter(function(candidate){ return candidate.speciesId != anchor.speciesId; })
			.map(function(candidate){ return analyzeDuo(anchor, candidate, threatList, candidates); })
			.sort(function(a, b){ return b.score - a.score; });
	}

	// Rank leads for a fixed duo. A good lead wins many even-shield openings on its own
	// (fast move pressure, shield pressure) and loses only to threats the duo handles safely.

	function rankLeads(duo, candidates, threatList){
		var threats = normalizeThreats(threatList);
		var statsA = statsByThreat(duo[0]);
		var statsB = statsByThreat(duo[1]);
		var totalWeight = sum(threats.map(function(threat){ return threat.weight; }));

		return candidates
			.filter(function(candidate){
				return candidate.speciesId != duo[0].speciesId && candidate.speciesId != duo[1].speciesId;
			})
			.map(function(candidate){
				var stats = statsByThreat(candidate);
				var openingWeight = 0;
				var lossWeight = 0;
				var backedWeight = 0;

				threats.forEach(function(threat){
					var s = stats[threat.id];
					var opening = (s.even + s.evenTwo) / 2;

					if(opening >= WIN){
						openingWeight += threat.weight;
					} else{
						lossWeight += threat.weight;
						if(Math.max(statsA[threat.id].robust, statsB[threat.id].robust) >= 520){
							backedWeight += threat.weight;
						}
					}
				});

				var leadWins = totalWeight ? openingWeight / totalWeight * 100 : 0;
				var backed = lossWeight ? backedWeight / lossWeight * 100 : 100;

				return {
					profile: candidate,
					score: 0.55 * leadWins + 0.45 * backed,
					leadWins: leadWins,
					backed: backed
				};
			})
			.sort(function(a, b){ return b.score - a.score; });
	}

	return {
		LOSS: LOSS,
		COVER: COVER,
		WEIGHTS: WEIGHTS,
		matchupStats: matchupStats,
		analyzeDuo: analyzeDuo,
		rankPartners: rankPartners,
		rankLeads: rankLeads
	};
})();
