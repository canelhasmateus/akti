import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [url, output, ...rest] = process.argv.slice(2)
if (!url || !output) {
  console.error('usage: node scripts/shot.mjs <url> <png> [--size 1440x900] [--until js] [--do js] [--sleep ms] ...')
  process.exit(2)
}

const steps = []
let size = [1440, 900]
for (let index = 0; index < rest.length; index += 2) {
  const value = rest[index + 1]
  if (rest[index] === '--size') size = value.split('x').map(Number)
  else steps.push([rest[index].slice(2), value])
}

const profile = mkdtempSync(join(tmpdir(), 'akti-shot-'))
const chrome = spawn(
  process.env.CHROME ?? 'google-chrome',
  [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--hide-scrollbars',
    `--window-size=${size[0]},${size[1]}`,
    'about:blank'
  ],
  { stdio: 'ignore' }
)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const portFile = join(profile, 'DevToolsActivePort')
  for (let tries = 0; tries < 100 && !existsSync(portFile); tries++) await sleep(100)
  const port = readFileSync(portFile, 'utf8').split('\n')[0]
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const page = targets.find((target) => target.type === 'page')
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  let next = 0
  const waiting = new Map()
  const logs = []
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data)
    if (data.id && waiting.has(data.id)) {
      waiting.get(data.id)(data)
      waiting.delete(data.id)
    } else if (data.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(data.params.type)) {
      logs.push(data.params.type + ': ' + data.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '))
    } else if (data.method === 'Runtime.exceptionThrown') {
      logs.push('exception: ' + (data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text))
    }
  }
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++next
      waiting.set(id, resolve)
      socket.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async (expression) => {
    const answer = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (answer.result?.exceptionDetails) throw new Error(answer.result.exceptionDetails.exception?.description ?? 'evaluate failed')
    return answer.result?.result?.value
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false })
  if (process.env.SHOT_COOKIES) {
    await send('Network.enable')
    const host = new URL(url).hostname
    for (const pair of process.env.SHOT_COOKIES.split(/;\s*/)) {
      const at = pair.indexOf('=')
      await send('Network.setCookie', { name: pair.slice(0, at), value: pair.slice(at + 1), domain: host, path: '/', secure: true, httpOnly: true })
    }
  }
  await send('Page.navigate', { url })
  await sleep(300)
  for (const [kind, value] of steps) {
    if (kind === 'sleep') await sleep(Number(value))
    else if (kind === 'do') await evaluate(value)
    else if (kind === 'until') {
      let met = false
      for (let tries = 0; tries < 150 && !met; tries++) {
        met = Boolean(await evaluate(value).catch(() => false))
        if (!met) await sleep(200)
      }
      if (!met) logs.push('timed out waiting for: ' + value)
    }
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(output, Buffer.from(shot.result.data, 'base64'))
  for (const line of logs.slice(0, 20)) console.log(line)
  console.log('wrote ' + output)
  socket.close()
}

try {
  await main()
} catch (failure) {
  console.error(failure)
  process.exitCode = 1
} finally {
  chrome.kill()
  await sleep(300)
  rmSync(profile, { recursive: true, force: true })
}
