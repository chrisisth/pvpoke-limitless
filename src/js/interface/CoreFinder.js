// Core Finder: finds partners that form a robust, mirror-image core with the selected Pokemon
//
// 1 Pokemon selected  -> ranks partners by mirror score
// 2 Pokemon selected  -> analyzes the duo and suggests leads
// 3 Pokemon selected  -> the first Pokemon is treated as the lead, the other two as the core
//
// The first search in a format simulates the candidate pool (CoreMatrix). Afterwards results
// update immediately whenever the team changes.

function CoreFinder(options){
	var self = this;
	var gm = GameMaster.getInstance();
	var getTeam = options.getTeam;
	var getBattle = options.getBattle;

	var CANDIDATE_COUNT = 200;
	var LIST_LENGTH = 25;

	var $list = $(".core-finder-list");
	var $detail = $(".core-finder-detail");
	var $status = $list.find(".core-finder-status");
	var $results = $list.find(".core-finder-results");
	var $progress = $list.find(".core-finder-progress");
	var $runButton = $list.find(".core-finder-run");

	var state = {
		formatKey: null,
		matrix: null,
		threats: null,
		candidates: null,
		building: false,
		partners: [],
		selectedIndex: 0
	};

	// Loader object for GameMaster callbacks
	var loader = {
		displayRankingData: function(){
			if(state.pendingRun){
				state.pendingRun = false;
				self.run();
			}
		}
	};

	function escapeHtml(text){
		return String(text).replace(/[&<>"']/g, function(c){
			return {"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"}[c];
		});
	}

	function getFormat(){
		var battle = getBattle();
		var $option = $(".format-select option:selected");
		return {
			cp: battle.getCP(),
			cup: battle.getCup().name,
			metaKey: $option.attr("meta-group")
		};
	}

	function formatKey(format){
		return format.cp + "|" + format.cup + "|" + format.metaKey;
	}

	// Make sure ranking and meta group data is loaded; returns false while loading

	function ensureData(format){
		var rankingKey = format.cup + "overall" + format.cp;

		if(! gm.rankings[rankingKey]){
			state.pendingRun = true;
			gm.loadRankingData(loader, "overall", format.cp, format.cup);
			return false;
		}

		if(format.metaKey && ! gm.groups[format.metaKey]){
			state.pendingRun = true;
			gm.loadGroupData(loader, format.metaKey);
			return false;
		}

		return true;
	}

	function createPokemon(battle, speciesId, fastMove, chargedMoves){
		var pokemon = new Pokemon(speciesId, 1, battle);
		pokemon.initialize(battle.getCP());

		if(fastMove){
			pokemon.selectMove("fast", fastMove);
		}
		if(chargedMoves && chargedMoves.length){
			pokemon.selectMove("charged", chargedMoves[0], 0);
			pokemon.selectMove("charged", chargedMoves[1] || "none", 1);
		}

		return pokemon;
	}

	// Threats = the format's meta group, weighted 0.5 to 2 by ranking score

	function buildThreats(format, battle){
		var rankings = gm.rankings[format.cup + "overall" + format.cp];
		var group = format.metaKey ? gm.groups[format.metaKey] : null;
		var entries = [];

		if(! group || ! group.length){
			group = rankings.slice(0, 40).map(function(r){
				return {speciesId: r.speciesId, fastMove: r.moveset[0], chargedMoves: r.moveset.slice(1, 3)};
			});
		}

		group.forEach(function(entry){
			try{
				var pokemon = createPokemon(battle, entry.speciesId, entry.fastMove, entry.chargedMoves);
				var ranking = rankings.filter(function(r){ return r.speciesId == entry.speciesId; })[0];
				entries.push({pokemon: pokemon, score: ranking ? ranking.score : 0});
			} catch(e){
				console.log("Core Finder skipped threat " + entry.speciesId, e);
			}
		});

		var scores = entries.map(function(entry){ return entry.score; });
		var min = Math.min.apply(null, scores);
		var max = Math.max.apply(null, scores);

		return entries.map(function(entry){
			var relative = max > min ? (entry.score - min) / (max - min) : 1;
			return {pokemon: entry.pokemon, weight: 0.5 + 1.5 * relative};
		});
	}

	function buildCandidates(format, battle){
		var rankings = gm.rankings[format.cup + "overall" + format.cp];
		var list = [];

		rankings.slice(0, CANDIDATE_COUNT).forEach(function(r){
			try{
				list.push(createPokemon(battle, r.speciesId, r.moveset[0], r.moveset.slice(1, 3)));
			} catch(e){
				console.log("Core Finder skipped candidate " + r.speciesId, e);
			}
		});

		return list;
	}

	// Apply the team builder's shadow and XL options to the candidate profiles

	function allowedCandidates(team){
		var allowShadows = $(".team-option .check.allow-shadows").hasClass("on");
		var allowXL = $(".team-option .check.allow-xl").hasClass("on");
		var teamIds = team.map(function(pokemon){ return pokemon.speciesId; });

		return state.candidates.filter(function(profile){
			var pokemon = profile.pokemon;
			if(teamIds.indexOf(pokemon.speciesId) > -1){
				return false;
			}
			if(! allowShadows && pokemon.speciesId.indexOf("_shadow") > -1){
				return false;
			}
			if(! allowXL && pokemon.needsXLCandy && pokemon.needsXLCandy()){
				return false;
			}
			return true;
		});
	}

	// Start or refresh a search

	this.run = function(){
		var team = getTeam();
		var format = getFormat();

		if(! team.length){
			showIdle();
			return;
		}

		if(! ensureData(format)){
			$status.text("Loading rankings...");
			return;
		}

		var key = formatKey(format);

		if(state.formatKey != key || ! state.candidates){
			if(state.building){
				return;
			}

			var battle = new Battle();
			battle.setCP(format.cp);
			battle.setCup(format.cup);

			state.formatKey = key;
			state.threats = buildThreats(format, battle);
			state.matrix = CoreMatrix.getMatrix(format.cp, format.cup, state.threats);
			state.candidates = null;
			state.building = true;

			var pool = buildCandidates(format, battle);

			$runButton.hide();
			$progress.show();
			$status.text("Simulating " + pool.length + " Pokemon against " + state.threats.length + " meta threats. This runs once per format.");

			state.matrix.buildProfiles(pool, function(done, total){
				$progress.find("span").css("width", (done / total * 100) + "%");
			}, function(profiles){
				state.candidates = profiles;
				state.building = false;
				$progress.hide();
				self.run();
			});

			return;
		}

		render(team);
	};

	// Called by the team builder whenever the selected team changes

	this.onTeamChange = function(){
		var format = getFormat();

		if(! getTeam().length){
			showIdle();
		} else if(state.candidates && state.formatKey == formatKey(format)){
			self.run();
		} else if(! state.building){
			showReady();
		}
	};

	function showIdle(){
		$status.text("Add one or two Pokemon to find partners that cover each other's counters.");
		$runButton.hide();
		$results.html("");
		$detail.find(".core-finder-detail-content").html("");
		$detail.addClass("empty");
	}

	function showReady(){
		$status.text("The first search in this format simulates the top " + CANDIDATE_COUNT + " Pokemon. This takes a few seconds.");
		$runButton.show();
		$results.html("");
	}

	// Render results for the current team

	function render(team){
		var candidates = allowedCandidates(team);
		var profiles = team.map(function(pokemon){ return state.matrix.getProfile(pokemon); });

		$runButton.hide();
		$detail.removeClass("empty");

		if(team.length == 1){
			state.partners = MirrorCoreAnalyzer.rankPartners(profiles[0], candidates, state.threats).slice(0, LIST_LENGTH);
			state.selectedIndex = Math.min(state.selectedIndex, state.partners.length - 1);
			$list.find("h3").text("Safe Core Partners");
			$status.text("Partners for " + team[0].speciesName + ", ranked by how well they cover each other's counters.");
			renderPartnerList();
			renderDetail(state.partners[state.selectedIndex], candidates, true);
		} else{
			var duo = team.length == 2 ? [profiles[0], profiles[1]] : [profiles[1], profiles[2]];
			var analysis = MirrorCoreAnalyzer.analyzeDuo(duo[0], duo[1], state.threats, candidates);
			var leads = MirrorCoreAnalyzer.rankLeads(duo, candidates.concat(team.length == 3 ? [profiles[0]] : []), state.threats);

			$list.find("h3").text("Lead Suggestions");
			if(team.length == 2){
				$status.text("Leads that win the opening and lose only to threats the duo handles.");
			} else{
				$status.text(team[0].speciesName + " is treated as the lead, " + team[1].speciesName + " and " + team[2].speciesName + " as the core.");
			}
			renderLeadList(leads, team);
			renderDetail(analysis, candidates, false);
		}
	}

	function metricBar(value, title){
		var width = Math.max(0, Math.min(100, value));
		return "<span class=\"core-finder-bar\" title=\"" + escapeHtml(title) + "\"><span style=\"width:" + width + "%\"></span></span>";
	}

	function addButton(profile){
		var pokemon = profile.pokemon;
		return "<button type=\"button\" class=\"core-card-add core-finder-add\" pokemon=\"" + escapeHtml(pokemon.speciesId) + "\" alias=\"" + escapeHtml(pokemon.aliasId || pokemon.speciesId) + "\" title=\"Add " + escapeHtml(pokemon.speciesName) + " to the team\" aria-label=\"Add " + escapeHtml(pokemon.speciesName) + " to the team\">+</button>";
	}

	function renderPartnerList(){
		var html = "<div class=\"core-finder-table\"><div class=\"core-finder-row header\"><span>#</span><span>Partner</span><span title=\"Mirror score, 0 to 100\">Score</span><span title=\"Share of each other's counters the pair answers\">Mirror</span><span title=\"Meta threats neither Pokemon beats\">Holes</span><span title=\"Share of threats with an answer that holds under lag\">Lag</span><span title=\"Stat product percentile\">Bulk</span><span></span></div>";

		state.partners.forEach(function(partner, index){
			html += "<div class=\"core-finder-row" + (index == state.selectedIndex ? " selected" : "") + "\" data-index=\"" + index + "\" role=\"button\" tabindex=\"0\">";
			html += "<span>" + (index + 1) + "</span>";
			html += "<span class=\"name\">" + escapeHtml(partner.b.speciesName) + "<small>" + escapeHtml(partner.b.pokemon.generateMovesetStr()) + "</small></span>";
			html += "<span class=\"score\">" + Math.round(partner.score) + "</span>";
			html += "<span>" + metricBar(partner.mirror, "Mirror " + Math.round(partner.mirror)) + "</span>";
			html += "<span class=\"holes" + (partner.holes.length ? " has-holes" : "") + "\">" + partner.holes.length + "</span>";
			html += "<span>" + metricBar(partner.tolerance, "Lag tolerance " + Math.round(partner.tolerance) + "%") + "</span>";
			html += "<span>" + metricBar(partner.bulk, "Bulk percentile " + Math.round(partner.bulk)) + "</span>";
			html += "<span>" + addButton(partner.b) + "</span>";
			html += "</div>";
		});

		html += "</div>";
		$results.html(html);
	}

	function renderLeadList(leads, team){
		var currentLead = team.length == 3 ? team[0].speciesId : null;
		var html = "<div class=\"core-finder-table leads\"><div class=\"core-finder-row header\"><span>#</span><span>Lead</span><span title=\"Lead score, 0 to 100\">Score</span><span title=\"Share of 1v1 and 2v2 openings won\">Openings</span><span title=\"Share of the lead's losses the duo handles\">Backed</span><span></span></div>";

		leads.slice(0, LIST_LENGTH).forEach(function(lead, index){
			var isCurrent = lead.profile.speciesId == currentLead;
			html += "<div class=\"core-finder-row" + (isCurrent ? " selected" : "") + "\">";
			html += "<span>" + (index + 1) + "</span>";
			html += "<span class=\"name\">" + escapeHtml(lead.profile.speciesName) + (isCurrent ? " (your lead)" : "") + "<small>" + escapeHtml(lead.profile.pokemon.generateMovesetStr()) + "</small></span>";
			html += "<span class=\"score\">" + Math.round(lead.score) + "</span>";
			html += "<span>" + metricBar(lead.leadWins, "Openings won " + Math.round(lead.leadWins) + "%") + "</span>";
			html += "<span>" + metricBar(lead.backed, "Losses backed by the duo " + Math.round(lead.backed) + "%") + "</span>";
			html += "<span>" + (team.length < 3 ? addButton(lead.profile) : "") + "</span>";
			html += "</div>";
		});

		html += "</div>";
		$results.html(html);
	}

	function ratingClass(rating){
		if(rating >= 600){ return "win"; }
		if(rating >= 500){ return "close-win"; }
		if(rating >= 400){ return "close-loss"; }
		return "loss";
	}

	function ratingCell(stats){
		var title = "Average " + Math.round(stats.average) + ", worst shield scenario " + stats.worst + ", 1v1 shields " + stats.even + ", with lag " + stats.lag + ", switching in vs 50 energy " + stats.swap;
		return "<td class=\"rating " + ratingClass(stats.average) + "\" title=\"" + escapeHtml(title) + "\">" + Math.round(stats.average) + (stats.safe ? " <span class=\"safe\" title=\"Safe: holds with lag and on a switch\">&#10003;</span>" : "") + "</td>";
	}

	function renderDetail(analysis, candidates, showLeads){
		var $content = $detail.find(".core-finder-detail-content");

		if(! analysis){
			$content.html("<p>No partners found.</p>");
			return;
		}

		var nameA = escapeHtml(analysis.a.speciesName);
		var nameB = escapeHtml(analysis.b.speciesName);
		var html = "<div class=\"core-finder-detail-header\"><h3>" + nameA + " + " + nameB + "</h3><span class=\"core-finder-score\" title=\"Mirror score\">" + Math.round(analysis.score) + " / 100</span></div>";

		html += "<div class=\"core-finder-metrics\">";
		html += "<div><b>" + Math.round(analysis.coverAB) + "%</b><span>of " + nameA + "'s counters beaten by " + nameB + "</span></div>";
		html += "<div><b>" + Math.round(analysis.coverBA) + "%</b><span>of " + nameB + "'s counters beaten by " + nameA + "</span></div>";
		html += "<div><b>" + analysis.correlation.toFixed(2) + "</b><span>matchup correlation (negative = mirror image)</span></div>";
		html += "<div><b>" + analysis.holes.length + "</b><span>holes: threats neither beats</span></div>";
		html += "<div><b>" + Math.round(analysis.tolerance) + "%</b><span>threats answered even with lag</span></div>";
		html += "<div><b>" + Math.round(analysis.switchChains) + "%</b><span>back lines answered by a swap-back</span></div>";
		html += "</div>";

		// Coverage heatmap

		var order = {hole: 0, close: 1, covered: 2};
		var rows = analysis.rows.slice().sort(function(a, b){
			if(order[a.status] != order[b.status]){
				return order[a.status] - order[b.status];
			}
			return b.weight - a.weight;
		});

		html += "<h4>Who covers whom</h4>";
		html += "<div class=\"table-container\"><table class=\"core-finder-heatmap\" cellspacing=\"0\"><thead><tr><th>Threat</th><th>" + nameA + "</th><th>" + nameB + "</th><th>Status</th></tr></thead><tbody>";
		rows.forEach(function(row){
			var status = row.status == "hole" ? "Hole" : (row.status == "close" ? "Close" : "Covered by " + (row.answer == 0 ? nameA : nameB));
			html += "<tr class=\"" + row.status + "\"><td>" + escapeHtml(row.name) + (row.weight >= 1.5 ? " <small title=\"Top meta threat\">&#9733;</small>" : "") + "</td>" + ratingCell(row.a) + ratingCell(row.b) + "<td class=\"status\">" + status + "</td></tr>";
		});
		html += "</tbody></table></div>";
		html += "<p class=\"core-finder-note\">Average battle rating over all 9 shield scenarios. Hover a cell for the worst case, lag and switch-in results. &#10003; = safe win.</p>";

		// Broken switch chains

		if(analysis.brokenChains.length){
			html += "<h4>Back lines that break the swap-back</h4><ul class=\"core-finder-chains\">";
			analysis.brokenChains.slice(0, 5).forEach(function(chain){
				html += "<li>" + escapeHtml(chain.names[0]) + " + " + escapeHtml(chain.names[1]) + "</li>";
			});
			html += "</ul>";
		}

		// Leads for a partner suggestion

		if(showLeads){
			var leads = MirrorCoreAnalyzer.rankLeads([analysis.a, analysis.b], candidates, state.threats).slice(0, 5);
			html += "<h4>Leads for this core</h4><ul class=\"core-finder-leads\">";
			leads.forEach(function(lead){
				html += "<li><span>" + escapeHtml(lead.profile.speciesName) + "</span><small>wins " + Math.round(lead.leadWins) + "% of openings, " + Math.round(lead.backed) + "% of its losses backed</small></li>";
			});
			html += "</ul>";
		}

		$content.html(html);
	}

	// Events

	$runButton.on("click", function(e){
		e.preventDefault();
		self.run();
	});

	$list.on("click keydown", ".core-finder-row[data-index]", function(e){
		if(e.type == "keydown" && e.key != "Enter" && e.key != " "){
			return;
		}
		if($(e.target).closest(".core-finder-add").length){
			return;
		}
		e.preventDefault();
		state.selectedIndex = parseInt($(this).attr("data-index"));
		$list.find(".core-finder-row").removeClass("selected");
		$(this).addClass("selected");
		renderDetail(state.partners[state.selectedIndex], allowedCandidates(getTeam()), true);
	});

	$(".format-select").on("change", function(){
		state.selectedIndex = 0;
		setTimeout(self.onTeamChange, 0);
	});

	showIdle();
}
