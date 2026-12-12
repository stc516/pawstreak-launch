import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

function compile(source, context) {
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
  vm.runInNewContext(code, context)
  return context.exports
}
let savedRow = null
let lookupError = null
let invokeError = null
const calls = []
let unsubscribed = false
let subscription = { endpoint: 'https://web.push.apple.com/device-test', toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'test', auth: 'test' } } }, async unsubscribe() { unsubscribed = true; subscription = null; return true } }
const client = {
  from() { return { select() { return this }, eq() { return this }, async maybeSingle() { return { data: savedRow, error: lookupError } } } },
  functions: { async invoke(_, { body }) { calls.push(body); return { data: body.action === 'test' ? { accepted: true } : { saved: true }, error: invokeError } } },
}
const notification = { permission: 'granted', async requestPermission() { calls.push('permission'); return this.permission } }
const context = {
  exports: {}, Response, Error, setTimeout, clearTimeout, Uint8Array, Intl,
  getSupabaseClient: () => client,
  navigator: { userAgent: 'iPhone', standalone: true, serviceWorker: { ready: Promise.resolve({ pushManager: { async getSubscription() { return subscription } } }) } },
  window: { matchMedia: () => ({ matches: true }), PushManager: {}, Notification: notification, atob: (s) => Buffer.from(s, 'base64').toString('binary') },
  Notification: notification,
}
let source = fs.readFileSync('src/lib/pushNotifications.ts', 'utf8').replace(/^import .*\n/, '').replaceAll('import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY', "'BHRlc3Q'")
const api = compile(source, context)
assert.equal((await api.getPushNotificationState()).subscribed, false, 'browser permission without a server record must not mean enrolled')
await api.enablePushNotifications()
assert.equal(calls.at(-1).action, 'upsert', 'existing orphaned browser subscription can be re-enrolled')
savedRow = { morning_enabled: false, morning_time: '08:00:00', evening_enabled: false, evening_time: '19:00:00' }
let state = await api.getPushNotificationState()
assert.equal(state.subscribed, true)
assert.equal(state.preferences.morningEnabled, false, 'paused preferences must remain paused')
lookupError = { message: 'offline' }
await assert.rejects(api.getPushNotificationState(), /Could not verify/)
lookupError = null
await api.sendTestPushNotification()
assert.equal(calls.at(-1).action, 'test')
assert.deepEqual(Object.keys(calls.at(-1).subscription), ['endpoint'])
invokeError = { message: 'non-2xx', context: new Response(JSON.stringify({ error: 'This device registration expired.', code: 'subscription_expired' }), { status: 410 }) }
await assert.rejects(api.sendTestPushNotification(), /expired/)
assert.equal(unsubscribed, true)
invokeError = null
context.navigator.standalone = false
context.window.matchMedia = () => ({ matches: false })
await assert.rejects(api.enablePushNotifications(), /Home Screen/)
console.log('PASS: enrollment truth, orphan recovery, paused preferences, server failures, test request, expired device, iPhone install guidance')

// Exercise the actual Edge Function handler without sending real pushes or touching production data.
let handler
let device = null
let authUser = { id: 'signed-in-user' }
let pushFailure = null
let testClock = Date.now()
const filters = []
const sends = []
const deletions = []
const admin = { from() {
  return { select() { return this }, eq(key, value) { filters.push([key, value]); return this }, async maybeSingle() { return { data: device, error: null } }, delete() { deletions.push(true); return this }, then(resolve) { resolve({ error: null }) } }
} }
const serverContext = {
  exports: {}, URL, Response, Request, Date: class extends Date { static now() { return testClock } }, Intl, Error,
  Deno: { env: { get: () => 'test-config' }, serve: (fn) => { handler = fn } },
  createClient: (_, key, options) => options ? { auth: { async getUser() { return { data: { user: authUser }, error: null } } } } : admin,
  webpush: { async sendNotification(...args) { sends.push(args); if (pushFailure) throw pushFailure } },
  corsHeaders: {}, jsonResponse: (body, init) => Response.json(body, init),
}
source = fs.readFileSync('supabase/functions/push-subscriptions/index.ts', 'utf8').replace(/^import .*\n/gm, '')
compile(source, serverContext)
const request = () => new Request('https://example.test', { method: 'POST', headers: { Authorization: 'Bearer test' }, body: JSON.stringify({ action: 'test', subscription: { endpoint: 'https://web.push.apple.com/device-test' }, user_id: 'someone-else', title: 'Untrusted' }) })
let response = await handler(request())
assert.equal(response.status, 404)
assert.equal(sends.length, 0, 'unregistered or other-account device cannot be targeted')
assert.ok(filters.some(([key, value]) => key === 'user_id' && value === 'signed-in-user'))
authUser = null
assert.equal((await handler(request())).status, 401)
authUser = { id: 'signed-in-user' }
device = { id: 'owned-device', endpoint: 'https://web.push.apple.com/device-test', p256dh: 'stored-key', auth_key: 'stored-auth' }
response = await handler(request())
assert.equal(response.status, 200)
assert.equal((await response.json()).accepted, true)
assert.equal(sends[0][0].keys.auth, 'stored-auth')
assert.equal(JSON.parse(sends[0][1]).url, '/app')
assert.notEqual(JSON.parse(sends[0][1]).title, 'Untrusted')
assert.equal(deletions.length, 0, 'test must not change reminder preferences')
device.endpoint = 'https://127.0.0.1/private'
assert.equal((await handler(request())).status, 400)
device.endpoint = 'https://web.push.apple.com/device-test'
testClock += 31000
pushFailure = { statusCode: 410 }
assert.equal((await handler(request())).status, 410)
assert.equal(deletions.length, 1)
testClock += 31000
pushFailure = { statusCode: 503 }
assert.equal((await handler(request())).status, 502)
console.log('PASS: authenticated owner-only test, provider allowlist, stored credentials, fixed copy, no preference mutation, expiry cleanup, failure reporting')


assert.equal((await handler(request())).status, 429)
console.log('PASS: repeated test sends are throttled within a warm function instance')
