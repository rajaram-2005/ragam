import test from 'node:test'
import assert from 'node:assert/strict'
import { telegramUsername, telegramContactHref, readWorkspaceOptions, writeWorkspaceOptions } from '../src/workspace-options.js'

function storage() {
  const values = new Map()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
}
test('private device default has the public owner contact without requiring a company connection', () => {
  assert.deepEqual(readWorkspaceOptions(storage()), { telegram: 'ramkpraja05', companyEnabled: false })
  assert.equal(telegramContactHref(readWorkspaceOptions(storage()).telegram), 'https://t.me/ramkpraja05')
  assert.deepEqual(readWorkspaceOptions(storage(), ''), { telegram: '', companyEnabled: false })
  assert.deepEqual(readWorkspaceOptions(storage(), '@ExampleOwnerBot'), { telegram: 'ExampleOwnerBot', companyEnabled: false })
})
test('public username only: no links, deep-link payloads, tokens or invisible input', () => {
  assert.equal(telegramUsername(' @ExampleOwnerBot '), 'ExampleOwnerBot')
  assert.equal(telegramContactHref('@ExampleOwnerBot'), 'https://t.me/ExampleOwnerBot')
  assert.equal(telegramContactHref(''), null)
  for (const bad of ['https://t.me/ExampleOwnerBot', 'javascript:alert(1)', '12345:token_SECRET', 'Owner?start=private', 'Owner#secret', 'Owner/other', '@@Owner', 'Owner\u200b', 'Ow\nner', '12345', 'abc', 'a'.repeat(33)]) {
    assert.throws(() => telegramUsername(bad))
    assert.equal(telegramContactHref(bad), null)
  }
})
test('only public contact and explicit connector preference are persisted; removal survives reload', () => {
  const local = storage()
  writeWorkspaceOptions({ telegram: '@ExampleOwnerBot', companyEnabled: 'true', token: 'NEVER_STORE', chat: 'PRIVATE' }, local)
  assert.deepEqual(readWorkspaceOptions(local), { telegram: 'ExampleOwnerBot', companyEnabled: false })
  writeWorkspaceOptions({ telegram: '', companyEnabled: true }, local)
  assert.deepEqual(readWorkspaceOptions(local, 'BuildOwnerBot'), { telegram: '', companyEnabled: true })
})
test('unusable storage and invalid build defaults fail safely without pretending to save', () => {
  const denied = { getItem() { throw Error('denied') }, setItem() { throw Error('denied') } }
  assert.deepEqual(readWorkspaceOptions(denied, 'invalid!'), { telegram: '', companyEnabled: false })
  assert.throws(() => writeWorkspaceOptions({ telegram: 'ValidOwner' }, denied))
  const corrupt = storage(); corrupt.setItem('ragam.private-workspace-options.v1', '{bad')
  assert.deepEqual(readWorkspaceOptions(corrupt, 'BuildOwnerBot'), { telegram: 'BuildOwnerBot', companyEnabled: false })
})
