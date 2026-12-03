(() => {
  "use strict";

  const endpoint = $("room-script").dataset.endpoint;
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/.test(endpoint)) return;

  const invitePattern = /^[0-9a-f]{40}$/;
  const linkPattern = /^https:\/\/stanford\.marriagepact\.com\/checkmate\/[a-zA-Z0-9_-]{6,120}$/;
  const slackPost = /^https:\/\/stanfordimprovisors\.slack\.com\/archives\/[A-Z0-9]+\/p\d+(?:\?thread_ts=\d+\.\d+)?$/;
  const inviteKey = "pact-atlas-room-invite";
  const deviceKey = "pact-atlas-link-editor";
  const namePickers = document.querySelectorAll("[data-roster]");
  let invite = "";
  let signature = "";
  let rosterSignature = "";
  let lastName = "";
  let sequence = 0;
  let applied = 0;
  let generation = 0;
  let refreshing = false;

  function getStorage(store, key) {
    try { return window[store].getItem(key) || ""; } catch { return ""; }
  }

  function putStorage(store, key, value) {
    try {
      if (value) window[store].setItem(key, value);
      else window[store].removeItem(key);
    } catch { /* The room still works without web storage. */ }
  }

  let editorKey = getStorage("localStorage", deviceKey);
  if (!invitePattern.test(editorKey)) {
    editorKey = Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    putStorage("localStorage", deviceKey, editorKey);
  }

  const nameKey = (name) => name.trim().replace(/\s+/g, " ").normalize("NFKC").toLowerCase();

  async function api(code, action, fields = {}) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ ...fields, editKey: editorKey, code, action }),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error("Couldn’t reach the room. Try again in a moment.");
    const result = await response.json();
    if (!result.ok) {
      const error = new Error(result.error || "Couldn’t open the room.");
      error.kind = result.code;
      throw error;
    }
    return result.room;
  }

  function openDialog(id) {
    const dialog = $(id);
    dialog.querySelector("[data-form-status]").textContent = "";
    dialog.showModal();
  }

  function openScore(name = "") {
    const form = $("score-form");
    form.reset();
    form.elements.a.value = lastName;
    form.elements.b.value = name;
    openDialog("score-dialog");
  }

  function readLinks(links, posts) {
    const directory = new Map();
    for (const entry of Array.isArray(posts) ? posts : []) {
      if (typeof entry.name === "string" && slackPost.test(entry.url)) {
        directory.set(nameKey(entry.name), { name: entry.name, url: entry.url, direct: false });
      }
    }
    for (const entry of Array.isArray(links) ? links : []) {
      if (typeof entry.name === "string" && linkPattern.test(entry.url)) {
        directory.set(nameKey(entry.name), { name: entry.name, url: entry.url, direct: true, editable: entry.editable === true });
      }
    }
    return [...directory.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  function showLinks(links) {
    $("link-empty").hidden = Boolean(links.length);
    $("link-list").replaceChildren(...links.map(({ name, url, direct, editable }) => {
      const row = element("li");
      const link = element("a", name);
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", direct ? "Open Checkmate for " + name : "Open " + name + "’s Checkmate post in Slack");
      if (!direct) link.append(element("span", "Slack", "link-source"));
      const add = element("button", "Add score", "plain");
      add.type = "button";
      add.setAttribute("aria-label", "Add a score with " + name);
      add.addEventListener("click", () => openScore(name));
      row.append(link, add);
      if (editable) {
        const remove = element("button", "Remove", "plain");
        remove.type = "button";
        remove.setAttribute("aria-label", "Remove your link for " + name);
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          try {
            apply(await send("unlink", { name }));
            $("room-status").textContent = "Your Checkmate link was removed.";
          } catch (error) {
            $("room-status").textContent = error.message;
            remove.disabled = false;
          }
        });
        row.append(remove);
      }
      return row;
    }));
  }

  function showRoster(people) {
    const roster = [...new Set(people)].sort((a, b) => a.localeCompare(b));
    const next = JSON.stringify(roster);
    if (next === rosterSignature) return;
    rosterSignature = next;
    for (const select of namePickers) {
      const selected = select.value;
      select.replaceChildren(
        new Option(select.options[0].textContent, ""),
        ...roster.map((name) => new Option(name, name))
      );
      select.value = roster.includes(selected) ? selected : "";
    }
  }

  function apply({ room, ticket, epoch }) {
    if (epoch !== generation || ticket < applied) return;
    applied = ticket;
    const next = JSON.stringify(room);
    if (signature !== next) {
      const data = normalize(room, "simps-room.json");
      const links = readLinks(room.links, room.posts);
      setData(data, "room", Boolean(signature));
      showRoster(Array.isArray(room.roster) ? room.roster : [...data.people, ...links.map(({ name }) => name)]);
      showLinks(links);
      signature = next;
    }
    $("checkmate-links").hidden = false;
    $("room-toolbar").hidden = false;
    $("room-toggle").textContent = "Leave room";
    $("import-status").textContent = "Scores added here appear for everyone in the Simps room.";
    $("import-status").dataset.error = "false";
  }

  async function send(action, fields) {
    if (!invite) throw new Error("Open the invite link to join the room.");
    const epoch = generation;
    const ticket = ++sequence;
    const room = await api(invite, action, fields);
    if (epoch !== generation) throw new Error("The room was closed.");
    return { room, ticket, epoch };
  }

  async function join(code) {
    const clean = code.trim().toLowerCase();
    const epoch = ++generation;
    if (!invitePattern.test(clean)) throw new Error("Paste the room code from your invite.");
    const ticket = ++sequence;
    const room = await api(clean, "read");
    if (epoch !== generation) return;
    invite = clean;
    putStorage("sessionStorage", inviteKey, clean);
    signature = "";
    apply({ room, ticket, epoch });
  }

  function leave(toFile) {
    generation++;
    invite = "";
    signature = "";
    lastName = "";
    putStorage("sessionStorage", inviteKey, "");
    $("room-toggle").textContent = "Join room";
    $("room-toolbar").hidden = true;
    $("checkmate-links").hidden = true;
    $("link-list").replaceChildren();
    showRoster([]);
    $("room-status").textContent = "";
    if (toFile) return;
    setData(normalize(demo, "demo.json"), "demo");
    $("import-status").textContent = "Viewing fictional data. Open a results JSON file or join the Simps room.";
    $("import-status").dataset.error = "false";
  }

  async function refresh(announce) {
    if (!invite || refreshing) return;
    refreshing = true;
    try {
      apply(await send("read"));
      if (announce) $("room-status").textContent = "Scores refreshed.";
    } catch (error) {
      if (error.kind === "invite") leave(false);
      if (announce && invite) $("room-status").textContent = error.message;
    } finally {
      refreshing = false;
    }
  }

  function formHandler(id, onSubmit) {
    $(id).addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector('[type="submit"]');
      const status = form.querySelector("[data-form-status]");
      submit.disabled = true;
      status.textContent = "Saving…";
      try {
        await onSubmit(new FormData(form));
        form.closest("dialog").close();
        form.reset();
      } catch (error) {
        status.textContent = error.message || "Try again in a moment.";
      } finally {
        submit.disabled = false;
      }
    });
  }

  formHandler("join-form", (values) => join(values.get("code")));
  formHandler("score-form", async (values) => {
    const a = values.get("a").trim();
    const b = values.get("b").trim();
    apply(await send("score", { a, b, score: Number(values.get("score")), approximate: values.has("approximate") }));
    lastName = a;
    $("room-status").textContent = "Score saved.";
  });
  formHandler("link-form", async (values) => {
    const name = values.get("name").trim();
    apply(await send("link", { name, url: values.get("url"), consent: values.has("consent") }));
    lastName = name;
    $("room-status").textContent = "Checkmate link shared with the room.";
  });
  formHandler("name-form", async (values) => {
    apply(await send("request-name", { name: values.get("name") }));
    $("room-status").textContent = "Name request saved for review.";
  });

  for (const button of document.querySelectorAll("[data-close]")) {
    button.addEventListener("click", () => button.closest("dialog").close());
  }
  for (const button of document.querySelectorAll("[data-request-name]")) {
    button.addEventListener("click", () => {
      button.closest("dialog").close();
      openDialog("name-dialog");
    });
  }
  $("room-toggle").hidden = false;
  $("room-toggle").addEventListener("click", () => invite ? leave(false) : openDialog("join-dialog"));
  $("add-score").addEventListener("click", () => openScore());
  $("share-link").addEventListener("click", () => {
    const form = $("link-form");
    form.reset();
    form.elements.name.value = lastName;
    openDialog("link-dialog");
  });
  $("refresh-room").addEventListener("click", () => refresh(true));
  document.addEventListener("pact:open-file", () => leave(true));
  setInterval(() => { if (!document.hidden) refresh(false); }, 60000);

  function openInvite(restoreSession) {
    const fragment = new URLSearchParams(location.hash.slice(1));
    const fromURL = fragment.get("room");
    if (fromURL) history.replaceState(null, "", location.pathname + location.search);
    const code = fromURL || (restoreSession ? getStorage("sessionStorage", inviteKey) : "");
    if (!code || code === invite) return;
    const expected = generation + 1;
    $("import-status").textContent = "Opening the Simps room…";
    join(code).catch((error) => {
      if (generation !== expected) return;
      putStorage("sessionStorage", inviteKey, "");
      $("import-status").textContent = error.message || "Couldn’t open the Simps room. Try again.";
      $("import-status").dataset.error = "true";
    });
  }
  window.addEventListener("hashchange", () => openInvite(false));
  openInvite(true);
})();
