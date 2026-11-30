// Undo/redo history tests (directive §5, §13).

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createHistory,
  commit,
  undo,
  redo,
  canUndo,
  canRedo,
  current,
  undoLabel,
  redoLabel,
  historyReducer,
} from '../src/history.js'

test('a fresh history has no undo or redo and holds null', () => {
  const history = createHistory()
  assert.equal(history.present, null)
  assert.equal(canUndo(history), false)
  assert.equal(canRedo(history), false)
})

test('commit sets the present state on the first edit', () => {
  const history = createHistory()
  const next = commit(history, { value: 1 }, 'set 1')
  assert.deepEqual(current(next), { value: 1 })
  assert.equal(canUndo(next), false, 'the first edit is not undoable')
})

test('commit pushes prior state onto past and clears future', () => {
  let history = createHistory()
  history = commit(history, { value: 1 }, 'set 1')
  history = commit(history, { value: 2 }, 'set 2')
  assert.equal(canUndo(history), true)
  assert.equal(undoLabel(history), 'set 2')
  // Undo, then make a new edit — the redo stack must clear.
  history = undo(history).history
  assert.equal(canRedo(history), true)
  history = commit(history, { value: 9 }, 'set 9')
  assert.equal(canRedo(history), false, 'a new edit clears the redo stack')
})

test('undo restores the previous state and enables redo', () => {
  let history = createHistory()
  history = commit(history, { value: 1 }, 'set 1')
  history = commit(history, { value: 2 }, 'set 2')
  const result = undo(history)
  assert.deepEqual(result.state, { value: 1 })
  assert.deepEqual(current(result.history), { value: 1 })
  assert.equal(canUndo(result.history), false)
  assert.equal(canRedo(result.history), true)
})

test('undo at the bottom returns null and leaves the history intact', () => {
  let history = createHistory()
  history = commit(history, { value: 1 }, 'set 1')
  const result = undo(history)
  assert.equal(result.state, null)
  assert.deepEqual(current(result.history), { value: 1 })
})

test('redo restores the undone state and re-enables undo', () => {
  let history = createHistory()
  history = commit(history, { value: 1 }, 'set 1')
  history = commit(history, { value: 2 }, 'set 2')
  history = undo(history).history
  const result = redo(history)
  assert.deepEqual(result.state, { value: 2 })
  assert.deepEqual(current(result.history), { value: 2 })
  assert.equal(canUndo(result.history), true)
  assert.equal(canRedo(result.history), false)
})

test('redo at the top returns null', () => {
  let history = createHistory()
  history = commit(history, { value: 1 }, 'set 1')
  const result = redo(history)
  assert.equal(result.state, null)
})

test('undo and redo are symmetric across multiple steps', () => {
  let history = createHistory()
  history = commit(history, { value: 1 }, 'a')
  history = commit(history, { value: 2 }, 'b')
  history = commit(history, { value: 3 }, 'c')
  history = undo(history).history // 2
  history = undo(history).history // 1
  assert.deepEqual(current(history), { value: 1 })
  history = redo(history).history // 2
  assert.deepEqual(current(history), { value: 2 })
  history = redo(history).history // 3
  assert.deepEqual(current(history), { value: 3 })
})

test('history is bounded by the limit', () => {
  let history = createHistory({ limit: 3 })
  for (let i = 1; i <= 6; i++) history = commit(history, { value: i }, `set ${i}`)
  assert.equal(history.past.length, 3, 'past stack is bounded')
  // The oldest undoable state is the 4th commit.
  let restored = history
  for (let i = 0; i < 3; i++) restored = undo(restored).history
  assert.deepEqual(current(restored), { value: 3 })
})

test('history never mutates past entries', () => {
  let history = createHistory()
  const state1 = { value: 1, items: [1, 2, 3] }
  history = commit(history, state1, 'set 1')
  history = commit(history, { value: 2, items: [4, 5, 6] }, 'set 2')
  state1.items.push(99) // mutate the original object after it was stored
  // The stored past entry (state1) must be unaffected by the mutation.
  const restored = undo(history)
  assert.deepEqual(restored.state.items, [1, 2, 3])
})

test('redoLabel reports the next redo step', () => {
  let history = createHistory()
  history = commit(history, { value: 1 }, 'set 1')
  history = commit(history, { value: 2 }, 'set 2')
  history = undo(history).history
  assert.equal(redoLabel(history), 'set 2')
})

test('historyReducer applies commit, undo and redo', () => {
  let history = createHistory()
  history = historyReducer(history, { type: 'commit', state: { value: 1 }, label: 'a' })
  history = historyReducer(history, { type: 'commit', state: { value: 2 }, label: 'b' })
  history = historyReducer(history, { type: 'undo' })
  assert.deepEqual(current(history), { value: 1 })
  history = historyReducer(history, { type: 'redo' })
  assert.deepEqual(current(history), { value: 2 })
  // An unknown action is a no-op.
  const before = current(history)
  const after = historyReducer(history, { type: 'noop' })
  assert.deepEqual(current(after), before)
})
