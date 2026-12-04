/**
 * Run JARVIS as a desktop app: the bridge and the face start in the
 * background, and the interface opens in its own window (Chrome or Edge in
 * app mode — no tabs, no address bar, its own taskbar icon).
 *
 * The window and the servers live and die together:
 *   - close the window            → the servers stop
 *   - say "shut down" to JARVIS   → the bridge exits, the servers stop, the window closes
 *
 * App mode is used rather than Electron because Chrome and Edge are the only
 * shells where the browser's speech recognition works, and JARVIS relies on it
 * when no ElevenLabs key is set.
 *
 *   node scripts/desktop.mjs [--writes]
 *
 * Output goes to %LOCALAPPDATA%\JARVIS\jarvis.log (or ~/.jarvis/jarvis.log).
 */

import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import net from 'node:net'

const FACE_URL = 'http://localhost:5173'
const BRIDGE_PORT = 8787
const FACE_PORT = 5173

const dataDir = process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, 'JARVIS')
  : join(homedir(), '.jarvis')
mkdirSync(dataDir, { recursive: true })
const log = createWriteStream(join(dataDir, 'jarvis.log'), { flags: 'w' })
const say = (line) => {
  log.write(line + '\n')
  console.log(line)
}

const listeningOn = (port, host) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host })
    s.once('connect', () => (s.destroy(), resolve(true)))
    s.once('error', () => resolve(false))
  })

/** Is something listening on this local port? The bridge binds 127.0.0.1,
 *  while Vite's "localhost" is often IPv6 only, so try both. */
const listening = async (port) =>
  (await listeningOn(port, '127.0.0.1')) || (await listeningOn(port, '::1'))

async function waitFor(port, ms) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await listening(port)) return true
    await new Promise((r) => setTimeout(r, 300))
  }
  return false
}

function findBrowser() {
  const pf = process.env.ProgramFiles ?? 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const local = process.env.LOCALAPPDATA ?? ''
  const candidates = [
    join(pf, 'Google\\Chrome\\Application\\chrome.exe'),
    join(pf86, 'Google\\Chrome\\Application\\chrome.exe'),
    join(local, 'Google\\Chrome\\Application\\chrome.exe'),
    join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'),
    join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ]
  return candidates.find((p) => existsSync(p))
}

function openWindow() {
  const browser = findBrowser()
  if (!browser) {
    say('[desktop] Chrome or Edge not found — open ' + FACE_URL + ' yourself.')
    return null
  }
  // A profile of its own makes this a separate browser process, so closing the
  // window ends exactly this process and we can tell when it happened.
  const profile = join(dataDir, 'window-profile')
  return spawn(
    browser,
    [
      `--app=${FACE_URL}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1400,900',
    ],
    { stdio: 'ignore' },
  )
}

/** Stop a process and everything it started (on Windows a plain kill leaves
 *  the bridge and Vite running behind the launcher). */
function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    try {
      child.kill('SIGTERM')
    } catch {
      /* gone */
    }
  }
}

// Already running? Just bring up a window onto it.
if (await listening(BRIDGE_PORT)) {
  say('[desktop] JARVIS is already running — opening a window.')
  openWindow()?.unref()
  setTimeout(() => process.exit(0), 500)
} else {
  const args = ['scripts/start.mjs']
  if (process.argv.includes('--writes')) args.push('--writes')
  const servers = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  servers.stdout.pipe(log, { end: false })
  servers.stderr.pipe(log, { end: false })

  let win = null
  let stopping = false
  const stop = (why) => {
    if (stopping) return
    stopping = true
    say(`[desktop] ${why} — stopping JARVIS.`)
    killTree(servers)
    killTree(win)
    setTimeout(() => process.exit(0), 1500)
  }

  servers.on('exit', () => stop('servers exited'))
  process.on('SIGINT', () => stop('interrupted'))
  process.on('SIGTERM', () => stop('terminated'))

  say('[desktop] starting the brain and the face…')
  const up = (await waitFor(BRIDGE_PORT, 60_000)) && (await waitFor(FACE_PORT, 60_000))
  if (!up) {
    stop('servers did not come up in time (see jarvis.log)')
  } else if (!stopping) {
    say('[desktop] ready — opening the JARVIS window.')
    win = openWindow()
    win?.on('exit', () => stop('window closed'))
  }
}
