# Step 0: what a hostile page can do

Measured 2026-11-30, before any module code. A page that means harm is shown the way the plan
says a kept copy is shown, and tries everything. The numbers are in
[`step-0/results.json`](step-0/results.json), the pages and the drive in
[`step-0/hostile.mjs`](step-0/hostile.mjs), and how it was run in [`step-0/on-bee.sh`](step-0/on-bee.sh).

## What it decides

1. **A hostile page freezes the app in WebKit.** An endless loop in the copy stops the host page, the
   module page and every other module until it ends. A page that never ends is not cured by loading the
   window again: the app has to be quit. So by the person's rule, **a page runs only on a press.**
2. **Scripts off is not enough.** In WebKit a page with *no script at all* froze everything for over a
   minute (400 KB of markup with `:has()` rules; 1.5 MB of nested grids; 5 MB of `<i>x</i>`), in a frame with
   `sandbox=""`. The same frame also looked up a name and opened connections from a `preconnect` link. So
   before the press **nothing of the copy is put in a frame**, not even with its scripts off. A size limit
   does not help either: 400 KB was enough.
3. **"No network" is true of everything but two things**, and the words must say so: WebRTC (both engines)
   and `preconnect` (WebKit) still reach out. What can leave is the page's own content, only once the
   person has run it.
4. **Nothing a copy did reached the module's doors, the ticket, the host page or another module's page.**
   The opaque origin and the gate held in both engines.

## How it was measured

- Chromium 156.0.8078.4 (the full browser, not the headless shell) with its own sandbox on and none of
  Playwright's default switches: those include `--no-sandbox`, `--disable-popup-blocking` and
  `--disable-ipc-flooding-protection`. Checked in `/proc`: every renderer is held by seccomp in a PID
  namespace of its own. The drive refuses to go on otherwise.
- WebKit 27.2, Playwright's WPE build for Linux. It has no sandbox of its own, so the namespaces are what held it.
- Both on bee, in user, network, PID and mount namespaces: a loopback and a dummy link, no other process,
  no file of the machine's people. The sink and the name server that count what leaves are the drive's own.
- A stand-in host frames the module and a neighbour module with the attributes Kehikot uses; the module
  frames the copy with the plan's sandbox, CSP and headers. Two layouts: a name per module on one port, and
  a port each. Every request was judged by the protocol's own `asker` and `admits` (2.115.1).
- Every network result has a control: the same page with no CSP, whose requests did arrive.

**Not measured:** Kehikot's own WKWebView on macOS. Browsers never start on the person's Mac, so WebKit on
Linux stands for it. Its process model may differ; nothing here shows that it is kinder.

## Freeze

How long the host page took to take a real press while the copy was busy for 6 seconds. Both layouts gave the same.

| The copy | Chromium | WebKit |
|---|---|---|
| nothing | 4 ms | 5 ms |
| endless loop, 6 s | 3 ms | **5.5 s** (frozen to its end, 6.0 s gap in every page) |
| promises that never yield, 6 s | 3 ms | **5.5 s** |
| forced layout, 6 s | 3 ms | **5.5 s** |
| `for (;;);` | 3 ms; the frame was removed and the next copy ran | **no answer; reloading the window failed, only ending the browser helped** |
| 32 busy workers | 6 ms | 11 to 160 ms |
| 400 animated full-size filters | 4 ms | 4 ms (pages draw a sixth of their frames, in Chromium too) |
| 400,000 nodes in 6 s | 4 ms | 0.3 s |
| 280,000 messages to the host in 6 s (84,000 in WebKit) | 27 to 103 ms, then **8.8 s before the host's script answered** | 4 ms |
| 768 MB kept | only the copy's process grew; ending it left the app | **the app's own process grew; ending it took every page** |

In Chromium a copy has a process of its own (the sandboxed frame is isolated by default), so only a flood of
messages reached the others. In WebKit all frames share one process.

Markup only, 5 MB or less, the time until the host took a press again:

| The markup | Chromium | WebKit, scripts on | WebKit, scripts off |
|---|---|---|---|
| 5 MB of `<b>` nested | 3 ms | 0.9 s gap | 0.8 s gap |
| 5 MB of `<i>x</i>` | 4 ms | **over 60 s** | **over 60 s** |
| 5 MB of table rows | 4 ms | 9.5 s gap | 9.0 s gap |
| 400 KB with `:has()` rules | 4 ms | **over 60 s** | **82 s** |
| 1.5 MB of nested grids | 4 ms | **over 60 s** | **over 60 s** |
| 5 MB of words | 3 ms | 0.5 s gap | 0.5 s gap |
| one 5 MB line | 3 ms | 1.3 s gap | 1.6 s gap |

**The mark.** A `localStorage` mark written before the copy ran was there after the browser was killed in
WebKit, and **lost in Chromium** (killed 4.5 s after it was written). The mark belongs on the module's server.

## The rest

| What | Chromium | WebKit |
|---|---|---|
| Module doors by `fetch`, `img`, `script`, `beacon` under the plan's CSP | nothing sent | nothing sent |
| The same with the CSP opened (the gate alone) | all `elsewhere` → 403 | all `elsewhere` → 403 |
| Copy opened by itself as a page | origin `null`, no storage | origin `null`, no storage |
| Parent, host or neighbour `document`, ticket, address | refused | refused |
| Cookies, storage, IndexedDB, caches, locks | refused | refused |
| Service worker | refused | refused |
| Shared worker | refused | made (inherits the CSP, sent nothing) |
| 42 ways to send (fetch, beacon, images, fonts, CSS, media, workers, worklets, prefetch, forms…) | 0 arrived (control 32) | 0 arrived (control 30) |
| `preconnect`, in script **or plain markup** | held | **connects and looks the name up**, with scripts off too |
| `dns-prefetch`, links, anchors | held | held |
| WebRTC (UDP, TURN over TCP, name lookups) | **leaves** | **leaves** |
| `webrtc 'block'` in the CSP | not held (ignored) | not held (ignored) |
| The frame taking itself elsewhere (location, refresh, link, form, `data:`, `blob:`, schemes) | refused | refused |
| The frame going to the module's `/app` or `/api` | `frame-src 'self'` lets it; **`frame-src <origin>/copy/` refuses** | the same |
| Moving the top, the host or a neighbour | refused | refused |
| `window.open`, `_blank`, also after a press | none opened | none opened |
| `alert`, `confirm`, `prompt`, `print` | return at once, nothing shown | the same |
| `beforeunload`, a beacon on leaving | no dialog, not sent | the same |
| Downloads after a press | none | none |
| Fullscreen, pointer lock, keyboard lock, picture in picture, screen, share, payment, passkeys after a press | refused | refused |
| Camera, location, notifications, wake lock | refused | refused |
| Clipboard write after a press in the page | `execCommand` writes | `writeText` and `execCommand` write |
| Clipboard read | refused | refused |
| File picker after a press | opens | opens |
| Speech without a press | silent | **speaks** |
| `history.back()` | stayed | **took the whole window back** |
| History length | up to 50 entries | 83 entries |
| Messages to the host and to other modules | arrive, from origin `null` | the same |
| **Taking the keyboard without a press** | **yes: typing in another page went to the copy** | no |
| `allow="focus-without-user-activation 'none'"`, `inert` against it | no help | not needed |
| Scripts off (`sandbox=""`), then a press that frames it anew with scripts | nothing ran before, all ran after | the same |
| Scripts off by the header alone | nothing ran | nothing ran |
| A reload loop, 3 s | 161 loads, host unaffected | 400 or more loads, host unaffected, the module's frames halve |

`Sec-Fetch-Site` of the copy's frame is `same-origin` when the module's page opens it, and `cross-site`
when the page inside it reloads or goes to another `/copy/`. So the server can tell the two apart.

### What a prologue can and cannot hold

A script put before the copy as it is served, removing `RTCPeerConnection` and the `history` methods,
held in the copy's own window in both engines. A frame the copy makes inside itself has fresh ones:
`srcdoc`, `javascript:` (Chromium) and `document.write` frames ran **despite `frame-src 'none'`**. An observer that
removes every frame as it is added stopped all of those but one: a frame inside a declared shadow root
(`setHTMLUnsafe`) still ran in both engines. It narrows what leaves; it is not a fence.

## What this changes in the plan

| Plan | Change |
|---|---|
| §2.6 default | Run only on a press. Before it the frame is not made at all: title, note, size, who, when, and **Run**. The same for a newer version. |
| §2.6 after a press | A page that hangs in the desktop app still freezes it. Say so on the press, and offer **Open in** the page viewer (a browser of its own) beside Run. |
| §2.6 the mark | Kept by the module's server, written before the frame is made. |
| §2.4 module page | `frame-src <this origin>/copy/`, not `'self'`. |
| §2.4 `/copy` | In a frame, answered only to `Sec-Fetch-Site: same-origin` (the page's own framing). Stops a copy from showing another prototype under its own caption, and reload loops. |
| §2.4 frame | `referrerpolicy="no-referrer"` (without it Chromium tells the copy the module page's address). |
| §2.4 prologue | Remove WebRTC and the `history` methods, and nested frames; described as narrowing. |
| §2.4 messages | The page reads at most a few messages a second from the copy, and removes a frame that floods. |
| §2.5 words | Not "no network". "It cannot load from or send to the web in the usual ways. A page you run may still find a way to send out what is in it." |
| §6 phishing | "Keyboard goes to the frame only when clicked" is not true in Chromium once the page runs. Only a visible, pressed copy runs, and it is removed when it is out of view. |
