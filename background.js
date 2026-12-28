// Browser Agent BYOK - background service worker.
//
// Clicking the extension icon opens the agent UI as a normal extension
// tab (agent.html). A side panel was used before, but Edge on Android
// does not open side panels when the extension is tapped, so nothing
// happened on tablets. A regular tab works everywhere.
//
// The tab the user was on when clicking is remembered as the target
// tab, because once the agent tab is in front it is no longer the
// active tab itself.

const AGENT_PAGE = "agent.html";

function isWebTab(tab) {
  return !!tab && /^https?:\/\//.test(tab.url || "");
}

async function openAgentTab(sourceTab, { activate = true } = {}) {
  if (isWebTab(sourceTab) && sourceTab.id != null) {
    await chrome.storage.local.set({ targetTabId: sourceTab.id });
  }

  const agentUrl = chrome.runtime.getURL(AGENT_PAGE);
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => (t.url || "").startsWith(agentUrl));
  if (existing) {
    if (activate) {
      await chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId != null) {
        await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
      }
    }
    return existing;
  }

  const createProps = { url: agentUrl, active: activate };
  if (sourceTab && sourceTab.windowId != null) createProps.windowId = sourceTab.windowId;
  if (sourceTab && sourceTab.index != null) createProps.index = sourceTab.index + 1;
  if (sourceTab && sourceTab.id != null) createProps.openerTabId = sourceTab.id;
  return chrome.tabs.create(createProps);
}

chrome.action.onClicked.addListener((tab) => {
  openAgentTab(tab).catch((err) => console.error("open agent tab:", err));
});

// Instructions typed in the side terminal on the page. They are queued
// in storage; the agent tab consumes the queue (mid-run: read at the
// next step; idle: starts a new task). The agent tab is opened in the
// background if needed, so the page the user is watching stays in front.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.source !== "browser-agent-byok") return false;
  if (msg.type === "user-instruction" && msg.text) {
    (async () => {
      const { pendingInstructions = [], agentRunning } =
        await chrome.storage.local.get(["pendingInstructions", "agentRunning"]);
      pendingInstructions.push({ id: `${Date.now()}-${Math.random()}`, text: String(msg.text) });
      await chrome.storage.local.set({ pendingInstructions });
      await openAgentTab(sender.tab, { activate: false });
      sendResponse({
        ok: true,
        note: agentRunning
          ? "Sent. The agent reads it at the next step."
          : "Sent. Starting this as a new task."
      });
    })().catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true; // async response
  }
  if (msg.type === "user-stop") {
    chrome.storage.local.set({ stopRequestedAt: Date.now() });
    return false;
  }
  return false;
});

// After installing or updating, open the agent tab once so it is
// obvious where the UI lives (and where to paste the API key).
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install" || details.reason === "update") {
    openAgentTab(null).catch((err) => console.error("open agent tab:", err));
  }
});
