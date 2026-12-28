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

  // ---------- visual indicator (fake cursor, highlight, status pill) ----------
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
      </div>
      <div data-ba="pill" style="display:none;position:absolute;left:16px;bottom:16px;background:rgba(16,20,8,.92);color:#fff;font-size:13px;font-weight:600;padding:8px 14px;border-radius:999px;border:1px solid #76b900;"></div>`;
    document.documentElement.appendChild(root);
    overlay = {
      root,
      scan: root.querySelector('[data-ba="scan"]'),
      box: root.querySelector('[data-ba="box"]'),
      label: root.querySelector('[data-ba="label"]'),
      ripple: root.querySelector('[data-ba="ripple"]'),
      cursor: root.querySelector('[data-ba="cursor"]'),
      pill: root.querySelector('[data-ba="pill"]')
    };
    return overlay;
  }
  function hideOverlay() { overlay?.root.remove(); overlay = null; }
  function showPill(text) {
    if (!visualEnabled) return;
    const o = ensureOverlay();
    o.pill.textContent = text;
    o.pill.style.display = "block";
  }
  function hidePillSoon(ms = 1400) {
    if (!overlay) return;
    setTimeout(() => { if (overlay) overlay.pill.style.display = "none"; }, ms);
  }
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
