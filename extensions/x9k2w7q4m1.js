// Archive extension. Catalogue data comes from the bundled JSON file in this repository.
var DB_URL = "https://raw.githubusercontent.com/Griffith9T/q7x4m9k2w8p1/main/data/database-v2.1.json";
var DB_CACHE = null;

function S(value) {
    return value === null || value === undefined ? "" : String(value);
}

function safeNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    var n = Number(value);
    return isFinite(n) ? n : null;
}

function loadDb() {
    if (DB_CACHE !== null) return DB_CACHE;
    var response = fetch(DB_URL, {
        headers: {
            "User-Agent": "Archive/1.0",
            "Accept": "application/json",
            "Cache-Control": "no-cache"
        }
    });
    var status = Number(response.status || 0);
    if (!response || response.ok === false || (status > 0 && (status < 200 || status >= 300))) {
        throw new Error("Catalogue data returned HTTP " + status);
    }
    var body = S(response.body);
    if (!body) throw new Error("Catalogue data returned an empty response");
    DB_CACHE = JSON.parse(body);
    return DB_CACHE;
}

function allTitles() {
    var db = loadDb();
    return db && db.titles ? db.titles : [];
}

function findTitle(titleId) {
    var id = S(titleId);
    var clean = id.split("::")[0];
    var titles = allTitles();
    for (var i = 0; i < titles.length; i++) {
        if (S(titles[i].id) === clean) return titles[i];
    }
    throw new Error("Title not found in catalogue");
}

function selectedCategory(filters) {
    var value = filters && filters.type;
    if (Array.isArray(value)) value = value.length ? value[0] : "";
    if (value && typeof value === "object") value = value.include && value.include[0] || "";
    var text = S(value).toLowerCase();
    if (text === "movie" || text === "movies") return "movie";
    if (text === "series" || text === "tv") return "series";
    return "all";
}

function titleCategory(t) {
    return t && t.type === "movie" ? "movie" : "series";
}

// Only titles the catalogue actually hosts have playback links. The rest are metadata-only
// rows; listing them would only offer episodes the player can never open.
function isHosted(t) {
    return !!(t && t.storage && t.storage.host &&
        t.file_template && Array.isArray(t.file_template.qualities) &&
        t.file_template.qualities.length > 0);
}

function toAnimeTitle(t) {
    var names = t.names || {};
    var epCount = safeNumber(t.total_episodes);
    if (epCount === null && t.type === "movie") epCount = 1;
    return AnimeTitle({
        id: S(t.id),
        englishName: S(names.en || t.id),
        originalName: S(names.en || t.id),
        year: safeNumber(t.year),
        type: t.type === "movie" ? "movie" : "tv",
        episodeCount: epCount,
        availableEpisodeCount: epCount,
        posterUrl: t.poster ? S(t.poster) : null,
        pageUrl: null,
        description: t.overview_fa ? S(t.overview_fa) : null,
        genres: Array.isArray(t.genres) ? t.genres : []
    });
}

function padEpisode(n, padding) {
    var s = String(n);
    var width = safeNumber(padding) || 2;
    while (s.length < width) s = "0" + s;
    return s;
}

function episodeNumbers(t) {
    if (t.type === "movie") return [1];
    if (t.episodes) {
        var keys = Object.keys(t.episodes);
        var nums = [];
        for (var i = 0; i < keys.length; i++) {
            var n = safeNumber(keys[i]);
            if (n !== null) nums.push(n);
        }
        nums.sort(function (a, b) { return a - b; });
        if (nums.length > 0) return nums;
    }
    var total = safeNumber(t.total_episodes) || 0;
    var out = [];
    for (var e = 1; e <= total; e++) out.push(e);
    return out;
}

function buildUrl(t, epNum, quality) {
    var ft = t.file_template || {};
    var host = S(t.storage && t.storage.host).replace(/\/+$/, "");
    var folder = t.storage && t.storage.folder !== undefined && t.storage.folder !== null ? S(t.storage.folder) : "";
    var file = S(ft.series_dots);
    if (t.type !== "movie") file += ".E" + padEpisode(epNum, ft.episode_padding);
    file += "." + quality + "." + S(ft.release || "WEB-DL") + ".FlixDrama." + S(ft.extension || "mp4");
    return host + (folder ? "/" + folder : "") + "/" + file;
}

function qualityValue(label) {
    var m = S(label).match(/(\d{3,4})/);
    return m ? parseInt(m[1], 10) : -1;
}

function toPlayerLinks(t, epNum) {
    if (!t.storage || !t.storage.host) return [];
    var ft = t.file_template || {};
    var qualities = [];
    if (Array.isArray(ft.qualities) && ft.qualities.length > 0) {
        qualities = ft.qualities.slice();
    } else if (t.episodes && t.episodes[String(epNum)]) {
        var keys = Object.keys(t.episodes[String(epNum)]);
        for (var k = 0; k < keys.length; k++) {
            var q = keys[k].split("_")[0];
            if (qualities.indexOf(q) < 0) qualities.push(q);
        }
    }
    qualities.sort(function (a, b) { return qualityValue(b) - qualityValue(a); });
    var translation = null;
    if (Array.isArray(ft.subtitle_types) && ft.subtitle_types.length > 0) translation = S(ft.subtitle_types[0]);
    var links = [];
    for (var i = 0; i < qualities.length; i++) {
        links.push({
            url: buildUrl(t, epNum, S(qualities[i])),
            type: "DIRECT_MP4",
            quality: S(qualities[i]),
            headers: {},
            playerName: "Archive",
            translation: translation,
            segments: [],
            videoId: null
        });
    }
    return links;
}

var Provider = {
    search: function (requestJson) {
        var request = JSON.parse(S(requestJson));
        var offset = Math.max(Number(request.offset || 0), 0);
        var limit = Math.min(Math.max(Number(request.limit || 20), 1), 60);
        var category = selectedCategory(request.filters || {});
        var query = S(request.query).trim().toLowerCase();
        var titles = allTitles();
        var records = [];
        for (var i = 0; i < titles.length; i++) {
            var t = titles[i];
            if (!isHosted(t)) continue;
            if (category !== "all" && titleCategory(t) !== category) continue;
            if (query) {
                var names = t.names || {};
                var hay = (S(names.en) + " " + S(names.fa)).toLowerCase();
                if (hay.indexOf(query) < 0) continue;
            }
            records.push(t);
        }
        return records.slice(offset, offset + limit).map(toAnimeTitle);
    },

    latest: function (limit) {
        var count = Math.min(Math.max(Number(limit || 20), 1), 60);
        var titles = allTitles();
        var out = [];
        for (var i = 0; i < titles.length && out.length < count; i++) {
            if (isHosted(titles[i])) out.push(toAnimeTitle(titles[i]));
        }
        return out;
    },

    getById: function (id) {
        return toAnimeTitle(findTitle(id));
    },

    getSettings: function () {
        return {
            sortOptions: [{ id: "created", title: "Recently added" }],
            filters: [{
                id: "type",
                title: "Content type",
                type: "select",
                options: [
                    { id: "movie", title: "Movies" },
                    { id: "series", title: "TV Series" }
                ]
            }]
        };
    },

    getPlaybackGroups: function (titleId) {
        var t = findTitle(titleId);
        if (!isHosted(t)) throw new Error("This title has no playable source in the catalogue");
        var nums = episodeNumbers(t);
        var episodes = [];
        for (var i = 0; i < nums.length; i++) {
            episodes.push({
                id: S(t.id) + "::e" + nums[i],
                number: nums[i],
                title: t.type === "movie" ? "Full movie" : "Episode " + nums[i]
            });
        }
        return [{
            id: S(t.id) + "::group",
            title: t.type === "movie" ? "Movie" : "Episodes",
            episodes: episodes,
            qualityLabel: null
        }];
    },

    getPlayerLinks: function (titleId, groupId, episodeId) {
        var t = findTitle(titleId);
        if (!isHosted(t)) throw new Error("This title has no playable source in the catalogue");
        var epNum = 1;
        var marker = S(episodeId).lastIndexOf("::e");
        if (marker >= 0) {
            var n = safeNumber(S(episodeId).substring(marker + 3));
            if (n !== null) epNum = n;
        }
        return toPlayerLinks(t, epNum);
    }
};
