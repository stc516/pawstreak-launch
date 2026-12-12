import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcileSelectedDogMemories } from '../src/lib/selectedDogMemoryState.ts'

const key = (entry) => entry.placeKey

function state(activeDogId, journeyEntries = []) {
  return { activeDogId, journeyEntries, adventureCount: journeyEntries.length, placeCount: 99 }
}

test('ignores A response when B is now selected (even if A finishes last)', () => {
  const aEntries = [{ placeKey: 'dog-park' }]
  const bEntries = [{ placeKey: 'trail' }, { placeKey: 'trail' }]
  const current = { ...state('b'), ...reconcileSelectedDogMemories(state('b'), 'b', bEntries, key) }
  const afterLateA = reconcileSelectedDogMemories(current, 'a', aEntries, key)
  assert.equal(afterLateA, current, 'stale requests must not replace the new dog\'s state')
  assert.deepEqual(afterLateA.journeyEntries, bEntries)
  assert.equal(afterLateA.placeCount, 1)
})

test('updates both counts from only the currently selected dog', () => {
  const entries = [
    { placeKey: 'beach' },
    { placeKey: 'beach' },
    { placeKey: 'trail' },
  ]
  const result = reconcileSelectedDogMemories(state('b'), 'b', entries, key)
  assert.equal(result.adventureCount, 3)
  assert.equal(result.placeCount, 2)
  assert.deepEqual(result.journeyEntries, entries)
})

test('empty new-dog Journey clears the old place count', () => {
  const result = reconcileSelectedDogMemories(state('b', [{ placeKey: 'park' }]), 'b', [], key)
  assert.equal(result.adventureCount, 0)
  assert.equal(result.placeCount, 0)
  assert.deepEqual(result.journeyEntries, [])
})

test('ignores stale requests after signout', () => {
  const current = state(null, [])
  assert.equal(reconcileSelectedDogMemories(current, 'b', [{ placeKey: 'park' }], key), current)
})

import { getAdventureJourneyDogId } from '../src/lib/adventureJourneyOwner.ts'

test('saving keeps the outing owner after the active profile changes', () => {
  assert.equal(getAdventureJourneyDogId({ dogId: 'bailey', selectedDogIds: ['bailey', 'meiomi'] }, 'meiomi'), 'bailey')
})

test('older sessions use their first participant before the selected profile', () => {
  assert.equal(getAdventureJourneyDogId({ selectedDogIds: ['bailey'] }, 'meiomi'), 'bailey')
  assert.equal(getAdventureJourneyDogId({}, 'meiomi'), 'meiomi')
})

// Exercise the real persistence bridge while replacing only network adapters.
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

test('real finish persistence sends the session owner even when the caller selected another dog', async () => {
  let captured
  const exports = {}
  const adapters = {
    './adventureJourneyOwner': { getAdventureJourneyDogId },
    '../data/places': { getPlaceById: () => ({ id: 'neighborhood-walk' }) },
    './customAdventure': { isCustomAdventure: () => false },
    './db/memories': { createMemory: async input => { captured = input; return { id: 'saved-memory' } } },
    './db/adventures': { completeAdventure: async () => {} },
    './db/userEvents': { trackUserEvent: async () => {} },
  }
  const source = fs.readFileSync(new URL('../src/lib/appDataSync.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(code, { exports, require: path => adapters[path] ?? {} })
  const memory = await exports.finishAdventureOnServer({
    userId: 'owner', dogId: 'meiomi',
    activeAdventure: { dogId: 'bailey', selectedDogIds: ['bailey', 'meiomi'], placeId: 'neighborhood-walk', serverId: 'outing', durationLabel: '12 min' },
    dogs: [{ id: 'bailey' }, { id: 'meiomi' }], photoDataUrls: [], payload: { recapLabels: [] },
  })
  assert.equal(memory.id, 'saved-memory')
  assert.equal(captured.dogId, 'bailey')
  assert.equal(captured.adventureId, 'outing')
  assert.equal(captured.durationLabel, '12 min')
  assert.equal(captured.dogs.length, 2, 'preserve both participants')
})
