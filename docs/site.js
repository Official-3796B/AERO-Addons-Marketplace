"use strict";
(() => {
  const el = id => document.getElementById(id);
  const enc = new TextEncoder();
  const max = 8 * 1024 * 1024;
  let book, timer, generation = 0, current, loaded, wantedAnchor;
  const sectionLinks = new Map();
  const frame = el("page");
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

  async function readEnvelope() {
    const response = await fetch("library.pldoc", {cache:"no-store", redirect:"error", credentials:"omit"});
    if (!response.ok || Number(response.headers.get("content-length")) > max) throw Error();
    const stream = response.body.getReader();
    const data = new Uint8Array(max);
    let n = 0;
    try {
      while (true) {
        const {done, value} = await stream.read();
        if (done) break;
        if (value.length > max - n) throw Error();
        data.set(value, n);
        n += value.length;
      }
    } finally { await stream.cancel(); }
    if (n < 50 || new TextDecoder().decode(data.slice(0, 5)) !== "PLDO1") throw Error();
    return data.subarray(0, n);
  }

  async function decrypt(bytes) {
    const material = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveKey"]);
    bytes.fill(0);
    const blob = await readEnvelope();
    const key = await crypto.subtle.deriveKey({
      name:"PBKDF2", hash:"SHA-256", iterations:1000000, salt:blob.slice(5,21)
    }, material, {name:"AES-GCM", length:256}, false, ["decrypt"]);
    const clear = new Uint8Array(await crypto.subtle.decrypt({
      name:"AES-GCM", iv:blob.slice(21,33), additionalData:enc.encode("PLDO1:PlusLib:documentation"), tagLength:128
    }, key, blob.subarray(33)));
    try {
      const result = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(clear));
      if (!result.pages || !own(result.pages, "index.html")) throw Error();
      return result;
    } finally { clear.fill(0); }
  }

  function lock() {
    generation++;
    clearTimeout(timer);
    book = undefined;
    frame.onload = null; frame.srcdoc = "";
    el("reader").hidden = true;
    el("landing").hidden = false;
    el("results").replaceChildren();
    el("tabs").replaceChildren();
    el("page-select").replaceChildren();
    el("page-title").textContent = "";
    el("feature-tuning").hidden = true;
    sectionLinks.clear();
    current = loaded = wantedAnchor = undefined;
    el("search").value = el("secret").value = el("status").textContent = "";
    el("unlock").disabled = false;
  }
  function activity() {
    clearTimeout(timer);
    if (book) timer = setTimeout(lock, 15 * 60 * 1000);
  }
  function resolve(name, anchor = "") {
    const mapped = book?.aliases?.[name]?.[anchor];
    if (mapped && own(book.pages, mapped.page)) {
      return [mapped.page, mapped.anchor || ""];
    }
    return [name, anchor];
  }
  function targetKey(name, anchor = "") { return name + "#" + anchor; }
  function buildNavigation() {
    const groups = Array.isArray(book.navigation) ? book.navigation : [
      {title:"Documentation",items:Object.entries(book.pages).map(([page, data]) => ({page,label:data.title}))}
    ];
    el("tabs").replaceChildren();
    el("page-select").replaceChildren();
    sectionLinks.clear();
    for (const group of groups) {
      const heading = document.createElement("h2");
      heading.textContent = group.title;
      el("tabs").appendChild(heading);
      const menu = document.createElement("optgroup");
      menu.label = group.title;
      for (const item of group.items) {
        if (!own(book.pages,item.page)) continue;
        const key = targetKey(item.page,item.anchor || "");
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = item.label;
        b.onclick = () => show(item.page,item.anchor || "");
        el("tabs").appendChild(b);
        const option = document.createElement("option");
        option.value = key;
        option.textContent = item.label;
        menu.appendChild(option);
        sectionLinks.set(key,{button:b,option,item});
      }
      el("page-select").appendChild(menu);
    }
  }
  function active(name, anchor) {
    const key = targetKey(name,anchor);
    const selected = sectionLinks.get(key) || sectionLinks.get(targetKey(name));
    for (const {button} of sectionLinks.values()) button.removeAttribute("aria-current");
    if (selected) {
      selected.button.setAttribute("aria-current","page");
      el("page-select").value = selected.option.value;
    } else el("page-select").selectedIndex = -1;
    el("page-title").textContent = selected?.item.label || book.pages[name].title;
  }
  function show(name, anchor = "", historyMode = "push") {
    if (!book) return;
    [name,anchor] = resolve(name,anchor);
    if (!own(book.pages, name)) return;
    activity();
    el("results").hidden = true;
    el("search").value = "";
    active(name,anchor);
    if (historyMode !== "none") {
      const url = new URL(window.location.href);
      url.searchParams.delete("guide");
      url.searchParams.set("page",name);
      url.hash = anchor;
      if (url.href !== location.href) history[historyMode === "replace" ? "replaceState" : "pushState"](null,"",url);
    }
    const tuneButton = el("feature-tuning");
    tuneButton.hidden = !book.pages[name].html.includes('id="feature-tuning"');
    tuneButton.onclick = () => {
      if (!book || current !== name) return;
      frame.contentDocument?.getElementById("feature-tuning")?.scrollIntoView({block:"start"});
      activity();
    };
    wantedAnchor = anchor;
    if (current === name && loaded === name && frame.contentDocument?.body) {
      if (anchor) frame.contentDocument.getElementById(anchor)?.scrollIntoView();
      else frame.contentWindow.scrollTo(0,0);
      return;
    }
    if (current === name) return;
    current = name; loaded = undefined;
    frame.onload = () => {
      if (!book || current !== name) return;
      const doc = frame.contentDocument;
      loaded = name;
      // A single persistent navigation system, not nested sidebars stuck in the frame.
      const style = doc.createElement("style");
      style.textContent = ".topbar,.sidebar,.mobile-nav{display:none!important}.layout,.shell{display:block!important;min-height:0!important}.toc{display:none!important}.doc,.main{margin:0 auto!important;max-width:60rem!important;width:100%!important}.feature-tuning{border-top:1px solid #aab9ca;margin-top:2.5rem;padding-top:1rem}#feature-tuning{scroll-margin-top:1rem}";
      doc.head.appendChild(style);
      if (wantedAnchor) doc.getElementById(wantedAnchor)?.scrollIntoView();
      else frame.contentWindow.scrollTo(0,0);
      for (const event of ["pointerdown", "keydown", "scroll"]) doc.addEventListener(event, activity);
      for (const a of doc.querySelectorAll("a")) {
        const target = a.getAttribute("href") || "";
        a.removeAttribute("href");
        a.tabIndex = 0;
        a.setAttribute("role", "link");
        a.style.cursor = "pointer";
        const follow = () => {
          if (!book) return;
          if (/^https:\/\//i.test(target)) {
            window.open(target, "_blank", "noopener,noreferrer");
            return;
          }
          const url = new URL(target, "https://local.invalid/" + name);
          const path = url.pathname.slice(1);
          if (own(book.pages, path)) show(path, url.hash.slice(1));
        };
        a.addEventListener("click",follow);
        a.addEventListener("keydown", e => { if (e.key === "Enter") follow(); });
      }
      for (const b of doc.querySelectorAll("[data-copy]")) {
        b.addEventListener("click", async () => {
          const code = b.closest(".codebox")?.querySelector("code");
          if (!code) return;
          try {
            await navigator.clipboard.writeText(code.textContent);
            b.textContent = "Copied";
          } catch {
            const range = doc.createRange();
            range.selectNodeContents(code);
            doc.getSelection().removeAllRanges();
            doc.getSelection().addRange(range);
            b.textContent = "Copy selection";
          }
        });
      }
    };
    frame.srcdoc = book.pages[name].html;
  }
  function openRequested(historyMode) {
    if (!book) return;
    const requested = new URLSearchParams(window.location.search);
    const guide = requested.get("guide");
    const page = requested.get("page");
    const candidate = guide && /^[a-z][a-z0-9-]{0,39}$/.test(guide)
      ? (book.feature_routes?.[guide] || "reference/extensions/" + guide + "/README.md") : page;
    show(candidate && own(book.pages,candidate) ? candidate : "index.html", location.hash.slice(1),historyMode);
  }
  el("page-select").onchange = () => {
    const entry=sectionLinks.get(el("page-select").value);
    if (entry) show(entry.item.page,entry.item.anchor || "");
  };
  window.addEventListener("popstate", () => openRequested("none"));
  el("gate").onsubmit = async e => {
    e.preventDefault();
    if (el("unlock").disabled) return;
    const ticket = ++generation;
    const bytes = enc.encode(el("secret").value);
    el("secret").value = "";
    el("status").textContent = "Unlocking…";
    el("unlock").disabled = true;
    try {
      if (!bytes.length || bytes.length > 1024 || !window.isSecureContext) throw Error();
      const result = await decrypt(bytes);
      if (ticket !== generation) return;
      book = result;
      el("landing").hidden = true;
      el("reader").hidden = false;
      buildNavigation();
      openRequested("replace");
    } catch {
      if (ticket === generation) {
        lock();
        el("status").textContent = "Could not unlock. Check your password and connection.";
      }
    } finally { bytes.fill(0); }
  };
  el("home").onclick = () => show("index.html");
  el("tune").onclick = () => show("tune/index.html");
  el("lock").onclick = lock;
  window.addEventListener("pagehide", lock);
  el("search").oninput = () => {
    activity();
    const query = el("search").value.trim().toLowerCase();
    const list = el("results");
    list.replaceChildren();
    list.hidden = !query;
    if (!query || !book) return;
    for (const [name, page] of Object.entries(book.pages)) {
      if (!page.text.toLowerCase().includes(query)) continue;
      const b = document.createElement("button");
      b.textContent = page.title;
      b.onclick = () => show(name);
      list.appendChild(b);
    }
    if (!list.childElementCount) list.textContent = "No matches";
  };
  el("sdk").onclick = () => {
    if (!book) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(book.sdk), c => c.charCodeAt(0))]));
    link.download = "PlusLib-SDK-0.6.0.zip";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
})();
