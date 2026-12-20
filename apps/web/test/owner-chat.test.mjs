import test from 'node:test'
import assert from 'node:assert/strict'
import { readThread, appendMessage, clearThread } from '../src/owner-chat.js'

function fakeStorage(map = new Map()) {
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

const OWNER = 'acct-owner-1'
const PEER = 'owner:acct-owner-1'

test('appendMessage stores a text-only message and readThread returns it', () => {
  const storage = fakeStorage()
  const msg = appendMessage({ ownerId: OWNER, peerId: PEER, text: 'hello device', fromLabel: 'This device', storage })
  assert.ok(msg && typeof msg.id === 'string')
  assert.equal(msg.text, 'hello device')
  assert.equal(msg.fromLabel, 'This device')
  const thread = readThread({ ownerId: OWNER, peerId: PEER, storage })
  assert.equal(thread.length, 1)
  assert.equal(thread[0].text, 'hello device')
})

test('appendMessage trims, caps length, and rejects empty text', () => {
  const storage = fakeStorage()
  assert.equal(appendMessage({ ownerId: OWNER, peerId: PEER, text: '   ', storage }), null)
  assert.equal(appendMessage({ ownerId: OWNER, peerId: PEER, text: '', storage }), null)
  const long = 'x'.repeat(5000)
  const msg = appendMessage({ ownerId: OWNER, peerId: PEER, text: long, storage })
  assert.equal(msg.text.length, 4000)
})

test('appendMessage returns null without ids or storage', () => {
  assert.equal(appendMessage({ ownerId: OWNER, peerId: PEER, text: 'x' }), null)
  assert.equal(appendMessage({ ownerId: '', peerId: PEER, text: 'x', storage: fakeStorage() }), null)
})

test('threads are isolated by owner + peer', () => {
  const storage = fakeStorage()
  appendMessage({ ownerId: OWNER, peerId: PEER, text: 'a', storage })
  appendMessage({ ownerId: OWNER, peerId: 'device:xyz', text: 'b', storage })
  appendMessage({ ownerId: 'other', peerId: PEER, text: 'c', storage })
  assert.equal(readThread({ ownerId: OWNER, peerId: PEER, storage }).length, 1)
  assert.equal(readThread({ ownerId: OWNER, peerId: 'device:xyz', storage }).length, 1)
  assert.equal(readThread({ ownerId: 'other', peerId: PEER, storage }).length, 1)
})

test('appendMessage bounds the thread to the last 500 messages', () => {
  const storage = fakeStorage()
  for (let i = 0; i < 505; i++) appendMessage({ ownerId: OWNER, peerId: PEER, text: `m${i}`, storage })
  const thread = readThread({ ownerId: OWNER, peerId: PEER, storage })
  assert.equal(thread.length, 500)
  assert.equal(thread[0].text, 'm5')
})

test('clearThread removes the thread', () => {
  const storage = fakeStorage()
  appendMessage({ ownerId: OWNER, peerId: PEER, text: 'temp', storage })
  assert.equal(clearThread({ ownerId: OWNER, peerId: PEER, storage }), true)
  assert.deepEqual(readThread({ ownerId: OWNER, peerId: PEER, storage }), [])
})

test('readThread returns [] when nothing stored or storage missing', () => {
  assert.deepEqual(readThread({ ownerId: OWNER, peerId: PEER, storage: fakeStorage() }), [])
  assert.deepEqual(readThread({ ownerId: OWNER, peerId: PEER }), [])
})
