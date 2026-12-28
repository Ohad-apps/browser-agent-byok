// Browser Agent BYOK - content script.
// Builds a numbered snapshot of interactive elements (accessibility-style:
// role + accessible name) and executes one action at a time by ref number.
(() => {
  if (window.__browserAgentByokInstalled) return;
  window.__browserAgentByokInstalled = true;

  const SELECTOR = [
    "a[href]", "button", "input", "textarea", "select", "summary",
    "[role='button']", "[role='link']", "[role='textbox']",
    "[role='checkbox']", "[role='radio']", "[role='tab']",
    "[role='menuitem']", "[role='option']", "[contenteditable='true']",
    "[onclick]", "[tabindex]:not([tabindex='-1'])"
  ].join(",");

  let refs = new Map();

  // ---------- visual indicator (fake cursor + highlight only) ----------
  let visualEnabled = true;
  try {
    chrome.storage?.local.get(["visual"], (v) => { visualEnabled = v?.visual !== false; });
    chrome.storage?.onChanged.addListener((changes) => {
      if (changes.visual) {
        visualEnabled = changes.visual.newValue !== false;
        if (!visualEnabled) hideOverlay();
      }
    });
  } catch { /* storage unavailable: default on */ }

  let overlay = null;
  function ensureOverlay() {
    if (overlay && document.contains(overlay.root)) return overlay;
    const root = document.createElement("div");
    root.id = "browser-agent-byok-overlay";
    root.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:system-ui,sans-serif;";
    root.innerHTML = `
      <style>
        @keyframes ba-pulse { 0%{box-shadow:0 0 0 0 rgba(118,185,0,.55)} 100%{box-shadow:0 0 0 14px rgba(118,185,0,0)} }
        @keyframes ba-ripple { 0%{transform:translate(-50%,-50%) scale(.3);opacity:.9} 100%{transform:translate(-50%,-50%) scale(2.4);opacity:0} }
        @keyframes ba-scan { 0%{top:0} 100%{top:100%} }
      </style>
      <div data-ba="scan" style="display:none;position:absolute;left:0;right:0;height:3px;background:linear-gradient(90deg,transparent,#76b900,transparent);animation:ba-scan 1.1s ease-in-out infinite alternate;"></div>
      <div data-ba="box" style="display:none;position:absolute;border:3px solid #76b900;border-radius:8px;background:rgba(118,185,0,.12);animation:ba-pulse .8s ease-out infinite;transition:all .45s ease;">
        <span data-ba="label" style="position:absolute;left:-3px;top:-26px;background:#76b900;color:#101408;font-size:12px;font-weight:700;padding:2px 8px;border-radius:6px;white-space:nowrap;max-width:60vw;overflow:hidden;text-overflow:ellipsis;"></span>
      </div>
      <div data-ba="ripple" style="display:none;position:absolute;width:36px;height:36px;border:3px solid #76b900;border-radius:50%;animation:ba-ripple .55s ease-out forwards;"></div>
      <div data-ba="cursor" style="position:absolute;left:50%;top:40%;width:26px;height:26px;transition:left .5s ease,top .5s ease;filter:drop-shadow(0 2px 4px rgba(0,0,0,.45));">
        <svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2 L20 12 L12.5 13.5 L16 21 L12.8 22.6 L9.4 15 L4 19 Z" fill="#76b900" stroke="#101408" stroke-width="1.4"/></svg>
      </div>`;
    document.documentElement.appendChild(root);
    overlay = {
      root,
      scan: root.querySelector('[data-ba="scan"]'),
      box: root.querySelector('[data-ba="box"]'),
      label: root.querySelector('[data-ba="label"]'),
      ripple: root.querySelector('[data-ba="ripple"]'),
      cursor: root.querySelector('[data-ba="cursor"]')
    };
    return overlay;
  }
  function hideOverlay() { overlay?.root.remove(); overlay = null; }
  // No separate floating status popup: thinking/status live only in
  // the side terminal below.
  function showPill(_text) { /* status goes to the terminal */ }
  function hidePillSoon(_ms) { /* status goes to the terminal */ }

  // ---------- side terminal (thinking + status + chat + summary) ----------
  // One panel docked to the side of the page. The agent tab appends
  // lines to chrome.storage.local "terminalFeed"; this script renders
  // them (so the feed survives navigation). Writing here sends an
  // instruction to the agent: mid-run it is read at the next step,
  // otherwise it starts a new task.
  let term = null;
  let termUserCollapsed = false;
  const seenLineIds = new Set();

  function ensureTerminal() {
    if (term && document.contains(term.host)) return term;
    const host = document.createElement("div");
    host.id = "browser-agent-byok-terminal";
    host.style.cssText = "position:fixed;top:0;right:0;height:100dvh;z-index:2147483646;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; font-family: system-ui, sans-serif; }
        #launcher {
          position: fixed; right: 14px; bottom: 14px; z-index: 2;
          background: #101408; color: #fff; border: 1px solid #76b900;
          border-radius: 999px; padding: 9px 16px; font-size: 13px;
          font-weight: 700; cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,.35);
        }
        #launcher .dot { display: none; width: 8px; height: 8px; border-radius: 50%;
          background: #76b900; margin-left: 6px; vertical-align: middle; }
        #launcher.unread .dot { display: inline-block; }
        #panel {
          display: none; flex-direction: column; height: 100dvh;
          width: min(340px, 88vw); background: rgba(16,20,8,.97); color: #e8eaed;
          border-left: 1px solid #76b900; box-shadow: -6px 0 24px rgba(0,0,0,.4);
        }
        #panel.open { display: flex; }
        header { display: flex; align-items: center; gap: 8px; padding: 10px 12px;
          border-bottom: 1px solid rgba(118,185,0,.4); }
        header b { font-size: 13px; flex: 1; }
        header span { font-size: 11px; color: #9aa0a6; }
        header button { background: none; border: 1px solid rgba(255,255,255,.25);
          color: #fff; border-radius: 6px; padding: 3px 9px; cursor: pointer; font-size: 12px; }
        #workers { display: none; grid-template-columns: 1fr 1fr; gap: 6px;
          padding: 8px 10px; border-bottom: 1px solid rgba(118,185,0,.4); }
        #workers.show { display: grid; }
        .wcard { text-align: left; background: rgba(255,255,255,.05); color: #e8eaed;
          border: 1px solid rgba(255,255,255,.18); border-left: 4px solid #76b900;
          border-radius: 8px; padding: 6px 8px; cursor: pointer; min-width: 0; }
        .wcard .wname { display: flex; align-items: center; gap: 5px;
          font-size: 11.5px; font-weight: 700; white-space: nowrap;
          overflow: hidden; text-overflow: ellipsis; }
        .wcard .wdot { width: 8px; height: 8px; border-radius: 50%; flex: none;
          background: #9aa0a6; }
        .wcard.running .wdot { animation: ba-pulse-dot 1s ease-in-out infinite alternate; }
        @keyframes ba-pulse-dot { from { opacity: .35; } to { opacity: 1; } }
        .wcard .wstate { font-size: 10px; text-transform: uppercase;
          letter-spacing: .04em; color: #9aa0a6; }
        .wcard .wcurrent { font-size: 11.5px; color: #c4c9cf; margin-top: 2px;
          display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
          overflow: hidden; word-break: break-word; }
        #feed { flex: 1; overflow-y: auto; padding: 10px 12px; display: flex;
          flex-direction: column; gap: 8px; font-size: 13px; line-height: 1.45; }
        .line { white-space: pre-wrap; word-break: break-word; }
        .line .who { display: block; font-size: 10px; text-transform: uppercase;
          letter-spacing: .05em; color: #9aa0a6; margin-bottom: 2px; }
        .line.thinking { color: #c9e7a3; font-style: italic; }
        .line.status { color: #c4c9cf; }
        .line.user { background: rgba(118,185,0,.16); border-radius: 8px; padding: 6px 8px; }
        .line.summary { border: 1px solid #76b900; border-radius: 10px; padding: 8px 10px;
          background: rgba(118,185,0,.1); }
        .line.error { border: 1px solid #fca5a5; border-radius: 10px; padding: 8px 10px; }
        .line a { color: #a5d66d; }
        footer { display: flex; gap: 8px; padding: 10px 12px;
          border-top: 1px solid rgba(118,185,0,.4); }
        #input { flex: 1; min-width: 0; resize: none; border-radius: 8px;
          border: 1px solid rgba(255,255,255,.3); background: #1e2128; color: #fff;
          padding: 8px; font-size: 13px; }
        #send { background: #76b900; color: #101408; border: none; border-radius: 8px;
          padding: 0 16px; font-weight: 700; cursor: pointer; font-size: 13px; }
      </style>
      <button id="launcher" type="button" title="Open the agent terminal">Open terminal<span class="dot"></span></button>
      <section id="panel" aria-label="Browser agent terminal">
        <header>
          <b>Browser Agent</b><span>terminal</span>
          <button id="stop" type="button" title="Stop this tab's agent">Stop</button>
          <button id="collapse" type="button" title="Close terminal (reopen with the Open terminal button)">×</button>
        </header>
        <div id="workers" aria-label="All parallel tabs"></div>
        <div id="feed"></div>
        <footer>
          <textarea id="input" rows="2"
            placeholder="Write to the agent… @2 targets Tab 2, writing here targets this tab"></textarea>
          <button id="send" type="button">Send</button>
        </footer>
      </section>`;
    document.documentElement.appendChild(host);
    term = {
      host,
      launcher: shadow.querySelector("#launcher"),
      panel: shadow.querySelector("#panel"),
      workers: shadow.querySelector("#workers"),
      feed: shadow.querySelector("#feed"),
      input: shadow.querySelector("#input")
    };
    term.launcher.addEventListener("click", () => openTerminal(true));
    shadow.querySelector("#collapse").addEventListener("click", () => {
      termUserCollapsed = true;
      term.panel.classList.remove("open");
      term.launcher.style.display = "block";
    });
    shadow.querySelector("#stop").addEventListener("click", () => {
      chrome.runtime.sendMessage({ source: "browser-agent-byok", type: "user-stop" }, () => void chrome.runtime.lastError);
      appendLine({ kind: "status", text: "Stop requested for this tab." });
    });
    // All-tabs status bar: one card per parallel tab, tap to jump there.
    term.workers.addEventListener("click", (e) => {
      const card = e.target.closest?.("[data-tab-id]");
      if (!card) return;
      chrome.runtime.sendMessage(
        { source: "browser-agent-byok", type: "focus-tab", tabId: Number(card.dataset.tabId) },
        () => void chrome.runtime.lastError
      );
    });
    const send = () => {
      const text = term.input.value.trim();
      if (!text) return;
      term.input.value = "";
      appendLine({ kind: "user", text });
      chrome.runtime.sendMessage(
        { source: "browser-agent-byok", type: "user-instruction", text },
        (res) => {
          if (chrome.runtime.lastError || !res?.ok) {
            appendLine({ kind: "error", text: "Could not reach the agent. Open the agent tab from the extensions menu, then try again." });
          } else {
            appendLine({ kind: "status", text: res.note || "Sent. The agent reads it at the next step." });
          }
        }
      );
    };
    shadow.querySelector("#send").addEventListener("click", send);
    term.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
    });
    // Render the stored feed (survives navigation) and follow updates.
    try {
      chrome.storage?.local.get(["terminalFeed", "agentRunning", "workerStates"], (v) => {
        renderWorkers(v?.workerStates || []);
        for (const line of v?.terminalFeed || []) appendLine(line, true);
        if (v?.agentRunning) openTerminal(false);
        else if ((v?.terminalFeed || []).length) term.launcher.classList.add("unread");
      });
      chrome.storage?.onChanged.addListener((changes) => {
        if (changes.workerStates) renderWorkers(changes.workerStates.newValue || []);
        if (changes.terminalFeed) {
          for (const line of changes.terminalFeed.newValue || []) appendLine(line);
        }
        if (changes.agentRunning?.newValue) openTerminal(false);
      });
    } catch { /* storage unavailable */ }
    return term;
  }

  // One card per parallel tab at the top of the terminal, so whichever
  // page you are watching, you see what every tab is doing right now.
  function renderWorkers(states) {
    const t = ensureTerminal();
    t.workers.innerHTML = "";
    t.workers.classList.toggle("show", states.length > 0);
    for (const w of states) {
      const done = ["done", "error", "stopped"].includes(w.status);
      const card = document.createElement("button");
      card.type = "button";
      card.className = `wcard${done ? "" : " running"}`;
      card.style.borderLeftColor = w.color || "#76b900";
      if (w.tabId != null) card.dataset.tabId = String(w.tabId);
      card.title = w.task || "";
      const name = document.createElement("span");
      name.className = "wname";
      const dot = document.createElement("span");
      dot.className = "wdot";
      dot.style.background = done
        ? (w.status === "done" ? "#2f9e44" : "#e03131")
        : (w.color || "#76b900");
      name.append(dot, document.createTextNode(w.label || `Tab ${w.n}`));
      const state = document.createElement("div");
      state.className = "wstate";
      state.textContent = `${w.status}${w.step ? ` · step ${w.step}/${w.maxSteps}` : ""}`;
      const current = document.createElement("div");
      current.className = "wcurrent";
      current.textContent = w.result || w.current || w.task || "";
      card.append(name, state, current);
      t.workers.append(card);
    }
  }

  function openTerminal(byUser) {
    const t = ensureTerminal();
    if (byUser) termUserCollapsed = false;
    if (!byUser && termUserCollapsed) { t.launcher.classList.add("unread"); return; }
    t.panel.classList.add("open");
    t.launcher.style.display = "none";
    t.launcher.classList.remove("unread");
    t.feed.scrollTop = t.feed.scrollHeight;
  }

  const WHO = { thinking: "Thinking", status: "Agent", user: "You", summary: "Summary", error: "Error" };
  function appendLine(line, restoring = false) {
    if (!line || !line.text) return;
    if (line.id) {
      if (seenLineIds.has(line.id)) return;
      seenLineIds.add(line.id);
    }
    const t = ensureTerminal();
    const div = document.createElement("div");
    div.className = `line ${line.kind || "status"}`;
    if (line.color) {
      div.style.borderLeft = `3px solid ${line.color}`;
      div.style.paddingLeft = "7px";
    }
    const who = document.createElement("span");
    who.className = "who";
    who.textContent = line.label
      ? `${line.label} · ${WHO[line.kind] || "Agent"}`
      : (WHO[line.kind] || "Agent");
    div.append(who);
    // Linkify URLs in summaries so found items are tappable.
    const parts = String(line.text).split(/(https?:\/\/[^\s)]+)/g);
    for (const part of parts) {
      if (/^https?:\/\//.test(part)) {
        const a = document.createElement("a");
        a.href = part; a.textContent = part; a.target = "_blank"; a.rel = "noreferrer";
        div.append(a);
      } else div.append(document.createTextNode(part));
    }
    t.feed.append(div);
    while (t.feed.children.length > 200) t.feed.firstChild.remove();
    t.feed.scrollTop = t.feed.scrollHeight;
    if (!restoring && (line.kind === "summary" || line.kind === "error")) openTerminal(false);
    else if (!t.panel.classList.contains("open")) t.launcher.classList.add("unread");
  }

  // Show the launcher as soon as the page loads so the terminal is
  // reachable before a run starts, and can always be reopened after
  // closing it. If the page removes our host, bring it back.
  if (document.body) ensureTerminal();
  else document.addEventListener("DOMContentLoaded", () => ensureTerminal(), { once: true });
  setInterval(() => {
    if (!term || !document.contains(term.host)) {
      term = null;
      seenLineIds.clear();
      ensureTerminal();
    }
  }, 2000);
  function moveCursorTo(x, y) {
    if (!visualEnabled) return;
    const o = ensureOverlay();
    o.cursor.style.left = `${x}px`;
    o.cursor.style.top = `${y}px`;
  }
  async function pointAt(el, labelText) {
    if (!visualEnabled) return;
    const o = ensureOverlay();
    const r = el.getBoundingClientRect();
    o.box.style.display = "block";
    o.box.style.left = `${r.left - 4}px`;
    o.box.style.top = `${r.top - 4}px`;
    o.box.style.width = `${r.width + 8}px`;
    o.box.style.height = `${r.height + 8}px`;
    o.label.textContent = labelText;
    moveCursorTo(r.left + Math.min(r.width / 2, 60), r.top + r.height / 2);
    showPill(labelText);
    await new Promise((res) => setTimeout(res, 650));
  }
  function rippleAt(el) {
    if (!visualEnabled) return;
    const o = ensureOverlay();
    const r = el.getBoundingClientRect();
    o.ripple.style.display = "block";
    o.ripple.style.left = `${r.left + Math.min(r.width / 2, 60)}px`;
    o.ripple.style.top = `${r.top + r.height / 2}px`;
    o.ripple.style.animation = "none";
    void o.ripple.offsetWidth;
    o.ripple.style.animation = "";
    setTimeout(() => { if (overlay) overlay.ripple.style.display = "none"; }, 600);
  }
  function clearBoxSoon() {
    setTimeout(() => { if (overlay) overlay.box.style.display = "none"; }, 900);
  }


  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  }

  function accessibleName(el) {
    const labelledBy = el.getAttribute("aria-labelledby");
    let name = "";
    if (labelledBy) {
      name = labelledBy.split(/\s+/)
        .map((id) => document.getElementById(id)?.innerText || "")
        .join(" ").trim();
    }
    if (!name) name = el.getAttribute("aria-label") || "";
    if (!name && el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label) name = label.innerText || "";
    }
    if (!name) name = el.innerText || el.value || el.placeholder || el.title || el.alt || "";
    return name.replace(/\s+/g, " ").trim().slice(0, 120);
  }

  function roleOf(el) {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const t = (el.type || "text").toLowerCase();
      if (t === "checkbox" || t === "radio") return t;
      if (t === "submit" || t === "button" || t === "reset") return "button";
      return "textbox";
    }
    if (el.isContentEditable) return "textbox";
    return tag;
  }

  function snapshot() {
    if (visualEnabled) { const o = ensureOverlay(); o.scan.style.display = "block"; showPill("Reading page structure..."); setTimeout(() => { if (overlay) { overlay.scan.style.display = "none"; } hidePillSoon(600); }, 900); }
    refs = new Map();
    const elements = [];
    const seen = new Set();
    for (const el of document.querySelectorAll(SELECTOR)) {
      if (elements.length >= 200) break;
      if (seen.has(el) || !visible(el)) continue;
      if (el.closest("#browser-agent-byok-overlay, #browser-agent-byok-terminal")) continue;
      seen.add(el);
      const ref = elements.length + 1;
      refs.set(ref, el);
      const item = { ref, role: roleOf(el), name: accessibleName(el) };
      if (el.tagName === "INPUT") {
        item.inputType = (el.type || "text").toLowerCase();
        if (item.inputType !== "password" && el.value) item.value = String(el.value).slice(0, 80);
        if (el.checked !== undefined && (item.inputType === "checkbox" || item.inputType === "radio")) {
          item.checked = !!el.checked;
        }
      }
      if (el.tagName === "A" && el.href) item.href = el.href.slice(0, 200);
      if (el.disabled) item.disabled = true;
      elements.push(item);
    }
    const text = (document.body?.innerText || "").replace(/\n{3,}/g, "\n\n").slice(0, 6000);
    return {
      url: location.href,
      title: document.title,
      scrollY: Math.round(window.scrollY),
      pageHeight: Math.round(document.documentElement.scrollHeight),
      viewportHeight: Math.round(window.innerHeight),
      text,
      elements
    };
  }

  function highlight(el) {
    const prev = el.style.outline;
    el.style.outline = "3px solid #e8590c";
    setTimeout(() => { el.style.outline = prev; }, 900);
  }

  function setNativeValue(el, value) {
    const proto = el.tagName === "TEXTAREA"
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function pressEnter(el) {
    for (const type of ["keydown", "keypress", "keyup"]) {
      el.dispatchEvent(new KeyboardEvent(type, {
        key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true
      }));
    }
    const form = el.closest?.("form");
    if (form && typeof form.requestSubmit === "function") {
      try { form.requestSubmit(); } catch { /* ignore */ }
    }
  }

  async function act(msg) {
    if (typeof msg.visual === "boolean") { visualEnabled = msg.visual; if (!visualEnabled) hideOverlay(); }
    if (msg.type === "open-terminal") { openTerminal(true); return { ok: true, result: "Terminal opened" }; }
    if (msg.type === "snapshot") return { ok: true, snapshot: snapshot() };
    if (msg.type === "scroll") {
      const amount = Math.min(Math.max(msg.amount || 600, 100), 3000);
      const dy = msg.direction === "up" ? -amount : amount;
      showPill(`Scrolling ${msg.direction || "down"}...`);
      moveCursorTo(window.innerWidth / 2, window.innerHeight / 2);
      window.scrollBy({ top: dy, behavior: "smooth" });
      hidePillSoon();
      await new Promise((r) => setTimeout(r, 450));
      return { ok: true, result: `Scrolled ${msg.direction || "down"} ${amount}px` };
    }
    const el = refs.get(msg.ref);
    if (!el || !document.contains(el)) {
      return { ok: false, error: `Element ref ${msg.ref} no longer exists. Take a new snapshot.` };
    }
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    await new Promise((r) => setTimeout(r, 300));
    highlight(el);
    const verb = msg.type === "click" ? "Clicking" : "Typing into";
    await pointAt(el, `${verb} [${msg.ref}] ${accessibleName(el) || roleOf(el)}`);

    if (msg.type === "click") {
      el.focus?.();
      rippleAt(el);
      el.click();
      clearBoxSoon(); hidePillSoon();
      await new Promise((r) => setTimeout(r, 600));
      return { ok: true, result: `Clicked [${msg.ref}] ${accessibleName(el)}` };
    }
    if (msg.type === "type") {
      el.focus?.();
      if (el.isContentEditable) {
        el.textContent = msg.text;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      } else if (el.tagName === "SELECT") {
        const opt = [...el.options].find(
          (o) => o.value === msg.text || o.text.trim().toLowerCase() === String(msg.text).trim().toLowerCase()
        );
        if (!opt) return { ok: false, error: `No option matching "${msg.text}"` };
        el.value = opt.value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        setNativeValue(el, msg.text);
      }
      await new Promise((r) => setTimeout(r, 250));
      if (msg.submit) {
        pressEnter(el);
        await new Promise((r) => setTimeout(r, 700));
      }
      clearBoxSoon(); hidePillSoon();
      return { ok: true, result: `Typed into [${msg.ref}]${msg.submit ? " and submitted" : ""}` };
    }
    return { ok: false, error: `Unknown action type ${msg.type}` };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.source !== "browser-agent-byok") return false;
    act(msg)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true; // async response
  });
})();
