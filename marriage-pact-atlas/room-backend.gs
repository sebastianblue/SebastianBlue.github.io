// Deploy as a Google Apps Script web app. Keep the invite hash, seed, and
// roster additions in Script Properties under PACT_INVITE_HASH, PACT_SEED,
// and PACT_ROSTER. The roster property has people and aliases fields.

function doGet() {
  return reply_({ ok: false, error: "Open the dashboard with your room invite to access scores." });
}

function doPost(event) {
  try {
    const data = event && event.postData && event.postData.contents;
    if (!data || data.length > 4096) return reply_({ ok: false, error: "Invalid request." });
    const input = JSON.parse(data);
    const store = PropertiesService.getScriptProperties();
    const expected = store.getProperty("PACT_INVITE_HASH");
    if (!expected || !safeKey_(input.code) || !equal_(hash_(input.code), expected)) {
      return reply_({ ok: false, error: "That room invite is invalid.", code: "invite" });
    }
    const editHash = safeKey_(input.editKey) ? hash_(input.editKey) : "";
    if (input.action === "read") return roomReply_(loadState_(store), editHash);
    if (["score", "link", "unlink", "request-name"].indexOf(input.action) < 0) {
      return reply_({ ok: false, error: "Unknown request." });
    }

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(8000)) return reply_({ ok: false, error: "The room is busy. Try again in a moment." });
    try {
      const state = loadState_(store);
      if (input.action === "score") saveScore_(input, state, store);
      if (input.action === "link") saveLink_(input, state, store, editHash);
      if (input.action === "unlink") removeLink_(input, state, store, editHash);
      if (input.action === "request-name") {
        requestName_(input, state, store);
        return roomReply_(state, editHash);
      }
      return roomReply_(loadState_(store), editHash);
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    return reply_({ ok: false, error: error.roomMessage || "The room couldn’t complete the request. Try again in a moment." });
  }
}

function reply_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(message) {
  const error = new Error(message);
  error.roomMessage = message;
  throw error;
}

function hash_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(function (byte) { return ((byte + 256) % 256).toString(16).padStart(2, "0"); })
    .join("");
}

function safeKey_(value) {
  return typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
}

function equal_(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  let different = 0;
  for (let index = 0; index < left.length; index++) {
    different |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return different === 0;
}

function nameKey_(name) {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function pairKey_(a, b) {
  return "PAIR_" + hash_(JSON.stringify([nameKey_(a), nameKey_(b)].sort()));
}

function linkKey_(name) {
  return "LINK_" + hash_(nameKey_(name));
}

function roster_(seed, settings) {
  const approved = new Map();
  const names = seed.pairs.flatMap(function (pair) { return [pair.a, pair.b]; })
    .concat(settings.people || []);
  for (const name of names) {
    const key = nameKey_(name);
    if (!approved.has(key)) approved.set(key, name);
  }
  const lookup = new Map(approved);
  for (const [alias, canonical] of Object.entries(settings.aliases || {})) {
    const target = approved.get(nameKey_(canonical));
    const key = nameKey_(alias);
    if (target && !lookup.has(key)) lookup.set(key, target);
  }
  return { names: Array.from(approved.values()).sort(function (a, b) { return a.localeCompare(b); }), lookup: lookup };
}

function canonical_(name, roster) {
  return typeof name === "string" ? roster.lookup.get(nameKey_(name)) : undefined;
}

function requireName_(name, roster) {
  const approved = canonical_(name, roster);
  if (!approved) fail_("Choose a name from the room roster or request a missing name.");
  return approved;
}

function sameScore_(a, b) {
  if (a.score === b.score) return true;
  if (a.approximate === b.approximate) return false;
  const rounded = a.approximate ? a : b;
  const exact = a.approximate ? b : a;
  return rounded.score === Math.floor(exact.score);
}

function gatherPair_(groups, pair, roster, verified) {
  const a = canonical_(pair.a, roster);
  const b = canonical_(pair.b, roster);
  if (!a || !b || a === b) return;
  const key = pairKey_(a, b);
  const entry = { a: a, b: b, score: pair.score, approximate: pair.approximate === true, source: pair.source };
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push({ pair: entry, verified: verified });
}

function loadState_(store) {
  const values = store.getProperties();
  if (!values.PACT_SEED) fail_("The room is still being set up.");
  const seed = JSON.parse(values.PACT_SEED);
  const roster = roster_(seed, JSON.parse(values.PACT_ROSTER || "{}"));
  const groups = new Map();
  const links = new Map();
  let requests = 0;
  for (const pair of seed.pairs) gatherPair_(groups, pair, roster, true);
  for (const key of Object.keys(values).sort()) {
    if (key.startsWith("PAIR_")) gatherPair_(groups, JSON.parse(values[key]), roster, false);
    if (key.startsWith("LINK_")) {
      const link = JSON.parse(values[key]);
      const name = canonical_(link.name, roster);
      if (name) {
        if (!links.has(name)) links.set(name, []);
        links.get(name).push({ key: key, link: link });
      }
    }
    if (key.startsWith("NAME_REQUEST_") && !canonical_(JSON.parse(values[key]).name, roster)) requests++;
  }

  const pairs = new Map();
  const disputed = new Set();
  for (const [key, records] of groups) {
    const verified = records.find(function (record) { return record.verified; });
    const best = records.find(function (record) { return !record.pair.approximate; }) || records[0];
    if (records.every(function (record) { return sameScore_(best.pair, record.pair); })) {
      pairs.set(key, best.pair);
    } else {
      disputed.add(key);
      if (verified) pairs.set(key, verified.pair);
    }
  }
  return { seed: seed, roster: roster, pairs: pairs, disputed: disputed, links: links, requests: requests };
}

function primaryLink_(name, entries) {
  const key = linkKey_(name);
  return entries.find(function (entry) { return entry.key === key; }) || entries[0];
}

function roomReply_(state, editHash) {
  const seed = state.seed;
  const links = [];
  for (const [name, entries] of state.links) {
    const link = primaryLink_(name, entries).link;
    links.push({ name: name, url: link.url, editable: equal_(link.editHash, editHash) });
  }
  links.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return reply_({ ok: true, room: {
    title: seed.title,
    method: seed.method + " Each person has one name in the room roster. Conflicting or unrecognized submissions are held for review.",
    roster: state.roster.names,
    pairs: Array.from(state.pairs.values()),
    officialMatches: seed.officialMatches,
    links: links,
    posts: seed.posts || []
  } });
}

function saveScore_(input, state, store) {
  const a = requireName_(input.a, state.roster);
  const b = requireName_(input.b, state.roster);
  if (a === b) fail_("Pick two different people.");
  const score = input.score;
  if (!Number.isFinite(score) || score < 0 || score > 100 || Math.abs(score * 100 - Math.round(score * 100)) > 1e-6) {
    fail_("Enter a score from 0 to 100 with up to two decimals.");
  }
  const approximate = input.approximate === true;
  if (approximate && !Number.isInteger(score)) fail_("Enter just the whole number when the decimal is hidden.");

  const key = pairKey_(a, b);
  if (state.disputed.has(key)) fail_("This pair has conflicting scores awaiting review.");
  const prior = state.pairs.get(key);
  if (prior) {
    if (prior.score === score && (!prior.approximate || approximate)) return;
    if (!sameScore_(prior, { score: score, approximate: approximate })) {
      fail_("This pair already has a different reported score.");
    }
    if (approximate) return;
  } else if (state.pairs.size >= 800) {
    fail_("The room has reached its score limit.");
  }
  const source = prior ? prior.source + " · Room confirmation" : "Room submission";
  store.setProperty(key, JSON.stringify({
    a: a, b: b, score: score, approximate: approximate, source: source, submittedAt: new Date().toISOString()
  }));
}

function saveLink_(input, state, store, editHash) {
  const name = requireName_(input.name, state.roster);
  const url = typeof input.url === "string" ? input.url.trim() : "";
  if (!/^https:\/\/stanford\.marriagepact\.com\/checkmate\/[a-zA-Z0-9_-]{6,120}$/.test(url)) {
    fail_("Paste your Stanford Marriage Pact Checkmate URL.");
  }
  if (!editHash) fail_("Couldn’t create an edit key. Reload the room and try again.");
  if (input.consent !== true) fail_("Confirm that this is your link and you want to share it.");
  const entries = state.links.get(name);
  const prior = entries && entries.find(function (entry) { return equal_(entry.link.editHash, editHash); });
  if (entries && !prior) fail_("That name already has a link. Use the browser that added it to make changes.");
  if (!entries && state.links.size >= 100) fail_("The room has reached its link limit.");
  const key = prior ? prior.key : linkKey_(name);
  store.setProperty(key, JSON.stringify({ name: name, url: url, editHash: editHash }));
}

function removeLink_(input, state, store, editHash) {
  const name = requireName_(input.name, state.roster);
  const entries = state.links.get(name);
  if (!entries) return;
  const prior = primaryLink_(name, entries);
  if (!equal_(prior.link.editHash, editHash)) {
    fail_("Use the browser that added this link to remove it.");
  }
  store.deleteProperty(prior.key);
}

function requestName_(input, state, store) {
  const name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 70 || /[<>\x00-\x1F]/.test(name)) fail_("Enter the name as it appears in Slack.");
  const listed = canonical_(name, state.roster);
  if (listed) fail_("That person is already listed as " + listed + ".");
  const key = "NAME_REQUEST_" + hash_(nameKey_(name));
  if (store.getProperty(key)) return;
  if (state.requests >= 60) fail_("Name requests are full. Check with the room organizer.");
  store.setProperty(key, JSON.stringify({ name: name, requestedAt: new Date().toISOString() }));
}
