# Browser Agent BYOK

A Chrome extension that turns an NVIDIA model into a browser agent, using your own API key (BYOK). It can compare prices, search sites, fill forms, and click through pages for you.

## How it sees the page

Accessibility tree first, pixels second, the same approach Claude in Chrome uses:

1. The content script builds a numbered list of interactive elements: role + accessible name, like `[12] button "Add to cart"`, plus the visible page text.
2. The model replies with **one action** as JSON: click, type, scroll, navigate, wait, done, or ask.
3. The extension executes it, re-reads the page, and loops.

**Screenshots are off by default.** There is a toggle, "Allow screenshots when stuck". Only when it is on *and* the agent repeats the same action on an unchanged page (or the model keeps replying with invalid actions) does the extension capture the visible tab and send one screenshot to the model. Use a vision model such as `nvidia/nemotron-3.5-super-vl-120b-a12b` for that to help.

**Screenshot quality** (Low / Medium / High, **Low by default**): before sending, the screenshot is shrunk and JPEG-compressed — Low caps it at 800px wide, Medium at 1280px, High at 1920px. A smaller image uploads faster and the model processes it faster; the trade-off is that small text can blur, so raise the quality if the model keeps misreading the page.

If NVIDIA answers `503 content safety screening is temporarily unavailable` on a screenshot request, the run does not stop: it waits a few seconds and retries once, and if that fails too it drops the screenshot, pauses screenshots for a minute, and continues from the page structure.

## Parallel tabs

Comparisons and searches with alternatives split across tabs that work **at the same time**. Set **Parallel tabs** (1-4, default 3) in the agent tab; the model decides how many the task really needs, one distinct site, source, or search angle per tab, and a simple one-page task stays in a single tab. The first tab reuses the selected working tab, the rest open as fresh background tabs.

You see every tab at once, two ways:

- **Live tabs dashboard** in the agent tab: one card per tab with its color, status (reading / thinking / acting / waiting / done), step count, current page, what it is doing right now, and its result when finished. **View tab** jumps to that tab; **Stop this tab** stops only it. The footer button stops all tabs.
- **All-tabs status bar** at the top of the side terminal on every working page: the same cards in miniature, tap one to jump to that tab. Feed lines are tagged and color-coded by tab, so the interleaved thinking stays readable.

Each tab ends with its own result card, then one combined summary compares them and names the winner. If the split or the combining step fails, that is shown and the task still runs (single tab, or per-tab results uncombined) instead of failing silently.

## Conversations, memory, stop and resume

The agent tab has a **conversations sidebar** (previous requests, ChatGPT/Claude style; ☰ toggles it on narrow screens). Each conversation keeps its **own memory**: its turns, terminal feed, action log, parallel tabs, and per-tab history, stored only in this browser (last 30 conversations). Writing a follow-up in a conversation continues it with that memory; **+ New conversation** starts with fresh memory. Conversations can be deleted with ×.

**Stop and continue from the same point:** stop all tabs, one tab, or the tab whose terminal you are in, then tap **Resume**. Unfinished tabs continue at the step they stopped, in the same tab if it is still open (reopened at its last page if it was closed), with their previous actions in context and a fresh step budget; finished tabs keep their results, and the combined summary runs at the end. A run interrupted by closing the agent tab is marked resumable too.

## Side terminal

One terminal docked to the side of the working page (tap the **Agent** button to open it). Everything lives there, no separate floating popup:

- **Thinking and status** stream in as it works: what it is reading, what it noticed, what it is about to click.
- **Write to it mid-run**: type an extra instruction ("only Nike", "cheaper than 300") and Send. Writing in a working tab's terminal goes to that tab; start a message with **@2** to target Tab 2 from anywhere; anything else goes to every running tab. It is read at the next step. When idle, writing in the terminal starts a new task.
- **Summary at the end**: when the task finishes, the terminal shows a summary card: what it found, the exact item, its price, and a tappable link. If you asked a question, the summary answers it.
- A Stop button (stops that page's tab) and a × close button are in the terminal header. After closing, reopen it any time with the **Open terminal** button that stays on the page, the **Open terminal** button in the agent tab header, or the **Terminal** button on a Live tabs card. The feed survives page navigation.

## Visual indicator

While it works you can also see where it acts on the page itself: a fake cursor moves to the element it is about to use, the element is highlighted with a label like `Clicking [12] Add to cart`, and a ripple marks the click. The agent tab keeps a timestamped action log.

Turn the cursor off any time with the **"Show cursor and visual indicator on the page"** toggle in Settings (on by default). The terminal stays.

## Safety

- Your API key is stored only in `chrome.storage.local` in your browser. It is sent only to `integrate.api.nvidia.com`.
- Page content (element names and visible text, and a screenshot only in the stuck case above) is sent to NVIDIA with your key. Do not run it on pages you would not paste into a chat.
- Sensitive actions ask first: clicking buy/checkout/pay/submit/send/delete/login-style buttons, and typing into password fields, require your approval in the agent tab.
- Page content is treated as untrusted data in the system prompt; instructions found in a page are not followed.
- A step limit (default 20) and a Stop button bound every run.

## Install (developer mode)

1. Download `browser-agent-byok.zip` from the Releases page and unzip it, or clone this repo.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped folder.
5. Click the extension icon. The agent opens as a normal tab (not a side panel, so it also works in Edge on Android).
6. Paste your NVIDIA API key (from build.nvidia.com), pick a model (the Load button fetches the models your key can reach), and give it a task. If no web page tab is open, Run opens a new tab and the agent works there; keep the agent tab open while it works.

## Install on a tablet (Edge Canary on Android)

1. Download `browser-agent-byok.crx` from the `dist/` folder in this repo.
2. In Edge Canary, open Settings, then About, and tap the version number repeatedly to enable developer options.
3. In developer options, choose the install-extension-from-CRX option and pick the downloaded file.
4. Tap the extension in the extensions menu and the agent opens in its own tab. Write a task and tap Run; if no web page tab is open, the agent opens a new tab itself and works there.

## Example tasks

- "Compare the prices of the first three results and tell me the cheapest."
- "Search this site for a 27 inch 4K monitor and open the cheapest result."
- "Fill the search box with 'train to Haifa tomorrow morning' and submit."

## Limits

- Canvas-heavy pages, cross-origin iframes, and pages with poor accessibility markup are hard to read structurally; that is what the screenshot fallback is for.
- It cannot run on browser-internal pages (`chrome://...`).
- Model quality decides reliability. Small models get stuck more often.

## License

MIT
