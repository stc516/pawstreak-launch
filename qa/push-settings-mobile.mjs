import { chromium, devices } from 'playwright'
import { writeFile, rm, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'

// Isolated component fixture: real Settings and push client, simulated device + backend.
// Never persists fixtures or subscriptions to the production app.
const base = process.env.QA_BASE_URL || 'http://127.0.0.1:4311'
await writeFile('__push_qa.html', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__push_qa.tsx"></script></body></html>')
await writeFile('__push_qa.tsx', `import React from 'react'; import {createRoot} from 'react-dom/client'; import {SettingsScreen} from './src/screens/app/SettingsScreen'; import {createSeededDemoState} from './src/data/demo'; import './src/styles.css'; import './src/styles/stitch-heritage.css'; import './src/styles/stitch-parity.css'; import './src/styles/kinetic.css'; createRoot(document.getElementById('root')!).render(<SettingsScreen state={createSeededDemoState()} accountEmail="test@example.invalid" onBack={()=>{}} onZipChange={()=>{}} onApplyLocation={()=>{}} onManageDogs={()=>{}} />);`)
const browser = await chromium.launch({headless:true, executablePath:process.env.QA_BROWSER_PATH || '/usr/bin/chromium'})
try {
  const context = await browser.newContext({...devices['iPhone 13'], serviceWorkers:'block'})
  await context.addInitScript(() => {
    window.__pushMock = { saved: false, failSave: false, preferences: null, tests: 0 }
    Object.defineProperty(navigator, 'standalone', {value:true, configurable:true})
    window.Notification = {permission:'granted', requestPermission:async()=> 'granted'}
    window.PushManager = function() {}
    const sub = {endpoint:'https://web.push.apple.com/test-device',toJSON(){return {endpoint:this.endpoint,keys:{p256dh:'fixture',auth:'fixture'}}}}
    Object.defineProperty(navigator, 'serviceWorker', {value:{ready:Promise.resolve({pushManager:{getSubscription:async()=>sub}})},configurable:true})
  })
  await context.route('**/src/lib/supabase.ts', route=>route.fulfill({contentType:'application/javascript',body:`export function getSupabaseClient(){const mock=window.__pushMock;return {from(){return {select(){return this},eq(){return this},async maybeSingle(){return {data:mock.saved ? {morning_enabled:mock.preferences?.morningEnabled ?? true,evening_enabled:mock.preferences?.eveningEnabled ?? true,morning_time:'08:00',evening_time:'19:00'} : null,error:null}}}},functions:{async invoke(name,{body}){if(mock.failSave)return {error:new Error('Fixture network failure')}; if(body.action==='test'){mock.tests++;return {data:{accepted:true}}}mock.saved=true;mock.preferences=body.preferences;return {data:{saved:true}}}}}}`}))
  const page=await context.newPage()
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.goto(`${base}/__push_qa.html`)
  const enable=page.getByRole('button',{name:'Turn on daily reminders',exact:true})
  await enable.waitFor()
  await page.evaluate(()=>window.__pushMock.failSave=true)
  await enable.click()
  await page.getByRole('status').filter({hasText:'Fixture network failure'}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Send test notification'}).count(),0)
  await page.evaluate(()=>window.__pushMock.failSave=false)
  await enable.click()
  const test=page.getByRole('button',{name:'Send test notification',exact:true})
  await test.waitFor()
  await test.click()
  await page.getByRole('status').filter({hasText:'Test accepted by the push service'}).waitFor()
  assert.equal(await page.evaluate(()=>window.__pushMock.tests),1)
  await page.evaluate(()=>window.__pushMock.failSave=true)
  await page.getByRole('checkbox',{name:'Enable morning reminder'}).click()
  await page.getByRole('status').filter({hasText:'Fixture network failure'}).waitFor()
  assert.equal(await page.getByRole('checkbox',{name:'Enable morning reminder'}).isChecked(),true,'failed save rolls back toggle')
  await mkdir('artifacts/qa/push-reminders',{recursive:true})
  await page.screenshot({path:'artifacts/qa/push-reminders/installed-settings.png',fullPage:true})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  await page.evaluate(()=>Object.defineProperty(navigator,'standalone',{value:false}))
  await page.getByRole('button',{name:'Check notification status'}).click()
  await page.getByText('Add PawStreak to your Home Screen',{exact:true}).waitFor()
  assert.equal(await test.count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS: iPhone-size real Settings render, failed enrollment stays off, retry, test push action, failed preference rollback, install guidance, no overflow/runtime errors. Device and API simulated.')
} finally {await browser.close();await rm('__push_qa.html',{force:true});await rm('__push_qa.tsx',{force:true})}
