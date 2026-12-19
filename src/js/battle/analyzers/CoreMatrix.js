// Core Finder: simulated matchup profiles for robust core building
//
// For every Pokemon this module simulates its matchups against a list of threats:
// all 9 shield scenarios (0-2 shields per side) plus two stress tests:
//   lag:  our Pokemon starts at 90% HP while the opponent has two fast moves of energy banked (1v1 shields)
//   swap: our Pokemon switches in against an opponent holding 50 energy (1v1 shields)
// Profiles are cached per league, cup and threat list, so a search only has to simulate once per format.

var CoreMatrix = (function () {
	var caches = {};

	var SCENARIO_COUNT = 9; // index = ourShields * 3 + theirShields
	var LAG_HP = 0.9;
	var LAG_FAST_MOVES = 2;
	var SWAP_ENERGY = 50;

	function battleRating(pokemon, opponent){
		var rating = Math.floor(((pokemon.hp / pokemon.stats.hp) + ((opponent.stats.hp - opponent.hp) / opponent.stats.hp)) * 500);
		return Math.max(0, Math.min(1000, rating));
	}

	function profileKey(pokemon){
		var key = pokemon.speciesId + "|" + (pokemon.fastMove ? pokemon.fastMove.moveId : "");
		(pokemon.chargedMoves || []).forEach(function(move){
			key += "|" + (move ? move.moveId : "none");
		});
		if(pokemon.isCustom){
			key += "|" + pokemon.level + "-" + pokemon.ivs.atk + "-" + pokemon.ivs.def + "-" + pokemon.ivs.hp;
		}
		return key;
	}

	function Matrix(cp, cupName, threats){
		var self = this;
		var battle = new Battle();
		var profiles = {};

		battle.setCP(cp);
		if(cupName){
			battle.setCup(cupName);
		}

		this.cp = cp;
		this.cupName = cupName;
		this.threats = threats; // [{pokemon, weight}]

		function simulate(pokemon, opponent, ourShields, theirShields, options){
			options = options || {};

			battle.setNewPokemon(pokemon, 0, false);
			battle.setNewPokemon(opponent, 1, false);

			pokemon.setShields(ourShields);
			opponent.setShields(theirShields);
			pokemon.setStartHp(options.hp ? Math.floor(pokemon.stats.hp * options.hp) : 0);
			pokemon.setStartEnergy(0);
			opponent.setStartHp(0);
			opponent.setStartEnergy(options.opponentEnergy || 0);

			battle.simulate();

			var rating = battleRating(pokemon, opponent);

			pokemon.setStartHp(0);
			opponent.setStartEnergy(0);

			return rating;
		}

		// Simulate one Pokemon against every threat and return its profile

		this.simulateProfile = function(pokemon){
			var originalShields = pokemon.startingShields;
			var entries = [];

			for(var i = 0; i < self.threats.length; i++){
				var opponent = self.threats[i].pokemon;
				var opponentShields = opponent.startingShields;
				var scenarios = [];

				for(var ours = 0; ours <= 2; ours++){
					for(var theirs = 0; theirs <= 2; theirs++){
						scenarios.push(simulate(pokemon, opponent, ours, theirs));
					}
				}

				var lag = simulate(pokemon, opponent, 1, 1, {
					hp: LAG_HP,
					opponentEnergy: Math.min(100, opponent.fastMove.energyGain * LAG_FAST_MOVES)
				});
				var swap = simulate(pokemon, opponent, 1, 1, {opponentEnergy: SWAP_ENERGY});

				opponent.setShields(opponentShields);

				entries.push({
					threatId: opponent.speciesId,
					scenarios: scenarios,
					lag: lag,
					swap: swap
				});
			}

			pokemon.setShields(originalShields);

			return {
				key: profileKey(pokemon),
				speciesId: pokemon.speciesId,
				speciesName: pokemon.speciesName,
				pokemon: pokemon,
				statProduct: pokemon.stats.atk * pokemon.stats.def * pokemon.stats.hp,
				entries: entries
			};
		};

		// Return a cached profile or simulate a new one

		this.getProfile = function(pokemon){
			var key = profileKey(pokemon);

			if(! profiles[key]){
				profiles[key] = self.simulateProfile(pokemon);
			}

			return profiles[key];
		};

		this.hasProfile = function(pokemon){
			return !! profiles[profileKey(pokemon)];
		};

		// Simulate a list of Pokemon in small chunks so the page stays responsive

		this.buildProfiles = function(pokemonList, onProgress, onDone, chunkSize){
			var index = 0;
			var results = [];
			chunkSize = chunkSize || 4;

			function step(){
				var end = Math.min(pokemonList.length, index + chunkSize);

				for(; index < end; index++){
					try{
						results.push(self.getProfile(pokemonList[index]));
					} catch(e){
						console.log("Core Finder could not simulate " + pokemonList[index].speciesId, e);
					}
				}

				if(onProgress){
					onProgress(index, pokemonList.length);
				}

				if(index < pokemonList.length){
					setTimeout(step, 0);
				} else if(onDone){
					onDone(results);
				}
			}

			step();
		};
	}

	function threatKey(threats){
		return threats.map(function(threat){
			return profileKey(threat.pokemon);
		}).join(",");
	}

	return {
		SCENARIO_COUNT: SCENARIO_COUNT,
		profileKey: profileKey,

		// Return the cached matrix for a format, or create a new one

		getMatrix: function(cp, cupName, threats){
			var key = cp + "|" + cupName + "|" + threatKey(threats);

			if(! caches[key]){
				caches[key] = new Matrix(cp, cupName, threats);
			}

			return caches[key];
		}
	};
})();
