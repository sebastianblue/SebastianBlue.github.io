// Deploy as a Google Apps Script web app. Keep the invite hash and seed
// in Script Properties under PACT_INVITE_HASH and PACT_SEED.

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
    if (input.action === "read") return reply_({ ok: true, room: loadRoom_(store) });
    if (["score", "link", "unlink"].indexOf(input.action) < 0) {
      return reply_({ ok: false, error: "Unknown request." });
    }

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(8000)) return reply_({ ok: false, error: "The room is busy. Try again in a moment." });
    try {
      const room = loadRoom_(store);
      if (input.action === "score") saveScore_(input, room, store);
      if (input.action === "link") saveLink_(input, room, store);
      if (input.action === "unlink") removeLink_(input, room, store);
      return reply_({ ok: true, room: loadRoom_(store) });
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
  return name.normalize("NFKC").toLowerCase();
}

function pairKey_(a, b) {
  return "PAIR_" + hash_(JSON.stringify([nameKey_(a), nameKey_(b)].sort()));
}

function linkKey_(name) {
  return "LINK_" + hash_(nameKey_(name));
}

function cleanName_(value, room) {
  const candidate = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!candidate || candidate.length > 70 || /[<>]/.test(candidate)) fail_("Enter a name between 1 and 70 characters.");
  const key = nameKey_(candidate);
  const names = room.pairs.flatMap(function (pair) { return [pair.a, pair.b]; })
    .concat(room.links.map(function (link) { return link.name; }));
  return names.find(function (name) { return nameKey_(name) === key; }) || candidate;
}

function loadRoom_(store) {
  const values = store.getProperties();
  if (!values.PACT_SEED) fail_("The room is still being set up.");
  const seed = JSON.parse(values.PACT_SEED);
  const pairs = new Map();
  const links = [];
  for (const pair of seed.pairs) pairs.set(pairKey_(pair.a, pair.b), pair);
  for (const key of Object.keys(values)) {
    if (key.startsWith("PAIR_")) pairs.set(key, JSON.parse(values[key]));
    if (key.startsWith("LINK_")) {
      const link = JSON.parse(values[key]);
      links.push({ name: link.name, url: link.url });
    }
  }
  links.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return {
    title: seed.title,
    method: seed.method + " Members can add Checkmate scores and share their own links.",
    pairs: Array.from(pairs.values()),
    officialMatches: seed.officialMatches,
    links: links,
    posts: seed.posts || []
  };
}

function saveScore_(input, room, store) {
  const a = cleanName_(input.a, room);
  const b = cleanName_(input.b, room);
  if (nameKey_(a) === nameKey_(b)) fail_("Pick two different people.");
  const score = input.score;
  if (!Number.isFinite(score) || score < 0 || score > 100 || Math.abs(score * 100 - Math.round(score * 100)) > 1e-6) {
    fail_("Enter a score from 0 to 100 with up to two decimals.");
  }
  const approximate = input.approximate === true;
  if (approximate && !Number.isInteger(score)) fail_("Enter just the whole number when the decimal is hidden.");

  const key = pairKey_(a, b);
  const otherName = nameKey_(b);
  const firstName = nameKey_(a);
  const prior = room.pairs.find(function (pair) {
    const one = nameKey_(pair.a);
    const two = nameKey_(pair.b);
    return (one === firstName && two === otherName) || (two === firstName && one === otherName);
  });
  if (prior) {
    if (prior.score === score && (!prior.approximate || approximate)) return;
    if (approximate && !prior.approximate && Math.floor(prior.score) === score) return;
    if (!prior.approximate || approximate || Math.floor(score) !== prior.score) {
      fail_("This pair already has a different reported score.");
    }
  } else if (room.pairs.length >= 800) {
    fail_("The room has reached its score limit.");
  }
  const source = prior ? prior.source + " · Room confirmation" : "Room submission";
  store.setProperty(key, JSON.stringify({ a: a, b: b, score: score, approximate: approximate, source: source }));
}

function saveLink_(input, room, store) {
  const name = cleanName_(input.name, room);
  const url = typeof input.url === "string" ? input.url.trim() : "";
  if (!/^https:\/\/stanford\.marriagepact\.com\/checkmate\/[a-zA-Z0-9_-]{6,120}$/.test(url)) {
    fail_("Paste your Stanford Marriage Pact Checkmate URL.");
  }
  if (!safeKey_(input.editKey)) fail_("Couldn’t create an edit key. Reload the room and try again.");
  if (input.consent !== true) fail_("Confirm that this is your link and you want to share it.");
  const key = linkKey_(name);
  const prior = store.getProperty(key);
  const editHash = hash_(input.editKey);
  if (prior && !equal_(JSON.parse(prior).editHash, editHash)) fail_("That name already has a link. Use the browser that added it to make changes.");
  if (!prior && room.links.length >= 100) fail_("The room has reached its link limit.");
  store.setProperty(key, JSON.stringify({ name: name, url: url, editHash: editHash }));
}

function removeLink_(input, room, store) {
  const name = cleanName_(input.name, room);
  if (!safeKey_(input.editKey)) fail_("Use the browser that added this link to remove it.");
  const key = linkKey_(name);
  const prior = store.getProperty(key);
  if (prior && !equal_(hash_(input.editKey), JSON.parse(prior).editHash)) {
    fail_("Use the browser that added this link to remove it.");
  }
  if (prior) store.deleteProperty(key);
}
