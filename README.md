# Browser Agent BYOK

A Chrome extension that turns an NVIDIA model into a browser agent, using your own API key (BYOK). It can compare prices, search sites, fill forms, and click through pages for you.

## How it sees the page

Accessibility tree first, pixels second, the same approach Claude in Chrome uses:

1. The content script builds a numbered list of interactive elements: role + accessible name, like `[12] button "Add to cart"`, plus the visible page text.
2. The model replies with **one action** as JSON: click, type, scroll, navigate, wait, done, or ask.
3. The extension executes it, re-reads the page, and loops.

**Screenshots are off by default.** There is a toggle, "Allow screenshots when stuck". Only when it is on *and* the agent repeats the same action on an unchanged page (or the model keeps replying with invalid actions) does the extension capture the visible tab and send one screenshot to the model. Use a vision model such as `nvidia/nemotron-3.5-super-vl-120b-a12b` for that to help.

## Visual indicator

While it works you can see what the agent is doing on the page itself: a fake cursor moves to the element it is about to use, the element is highlighted with a label like `Clicking [12] Add to cart`, a ripple marks the click, a scan line and status pill show when it is reading the page or scrolling. The agent tab keeps a timestamped action log: what it looked at, what it did, and the result.

Turn it off any time with the **"Show cursor and visual indicator on the page"** toggle in Settings (on by default).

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
