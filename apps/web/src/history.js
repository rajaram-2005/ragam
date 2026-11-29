// Undo/redo history — pure, testable (directive §5, §13).
//
// A generic, bounded command history. Both the 3D viewport scene and the
// video timeline are state containers that change through discrete edits;
// wrapping each edit in a history entry gives both real undo/redo instead
// of a static preview. The history is deliberately generic: it holds any
// state value and a label, and never mutates past entries.

const DEFAULT_LIMIT = 100

/**
 * Defensively clone a state value before it enters the history stacks, so
 * a later external mutation of the caller's object cannot corrupt an entry
 * already stored in the past. Falls back to the original value if it cannot
 * be cloned (a non-cloneable value is better stored than dropped).
 */
function cloneState(state) {
  if (state === null || typeof state !== 'object') return state
  try {
    return structuredClone(state)
  } catch {
    return state
  }
}

/**
 * Create a fresh history store.
 *
 * @param {object} [options]
 * @param {number} [options.limit] maximum retained entries (default 100)
 */
export function createHistory({ limit = DEFAULT_LIMIT } = {}) {
  return {
    limit,
    // The state timeline: past entries + current state. `present` is the
    // current state, `past` is the stack of prior states, `future` is the
    // stack of states undone and available for redo.
    past: [],
    present: null,
    future: [],
  }
}

/**
 * Commit a new state, pushing the previous present state onto the past
 * stack and clearing the future (a new edit after undo discards redo).
 *
 * @returns {object} the updated history
 */
export function commit(history, nextState, label = 'edit') {
  if (history.present === null) {
    // First commit: there is nothing to undo to.
    return { ...history, present: cloneState(nextState) }
  }
  const past = [...history.past, { state: cloneState(history.present), label }].slice(-history.limit)
  return { ...history, past, present: cloneState(nextState), future: [] }
}

/**
 * Undo: move the present state to the future stack and restore the most
 * recent past state. Returns the restored state, or null if nothing to undo.
 */
export function undo(history) {
  if (!history.past.length) return { history, state: null }
  const previous = history.past[history.past.length - 1]
  const past = history.past.slice(0, -1)
  const future = [{ state: cloneState(history.present), label: previous.label }, ...history.future].slice(0, history.limit)
  return { history: { ...history, past, present: previous.state, future }, state: previous.state }
}

/**
 * Redo: move the present state to the past stack and restore the most
 * recent future state. Returns the restored state, or null if nothing to redo.
 */
export function redo(history) {
  if (!history.future.length) return { history, state: null }
  const next = history.future[0]
  const future = history.future.slice(1)
  const past = [...history.past, { state: cloneState(history.present), label: next.label }].slice(-history.limit)
  return { history: { ...history, past, present: next.state, future }, state: next.state }
}

/** Whether undo is available. */
export function canUndo(history) {
  return history.past.length > 0
}

/** Whether redo is available. */
export function canRedo(history) {
  return history.future.length > 0
}

/** The current state. */
export function current(history) {
  return history.present
}

/** The label of the next undo step (the label of the most recent past entry). */
export function undoLabel(history) {
  if (!history.past.length) return null
  return history.past[history.past.length - 1].label
}

/** The label of the next redo step. */
export function redoLabel(history) {
  if (!history.future.length) return null
  return history.future[0].label
}

/**
 * A convenience hook-style reducer for React state: given the current
 * history and a new state + label, returns the next history object.
 */
export function reduceCommit(history, nextState, label) {
  return commit(history, nextState, label)
}

/**
 * A reducer that applies an undo/redo/commit action.
 *
 * @param {object} history current history
 * @param {{type: 'commit'|'undo'|'redo', state?: any, label?: string}} action
 */
export function historyReducer(history, action) {
  switch (action.type) {
    case 'commit':
      return commit(history, action.state, action.label)
    case 'undo': {
      const result = undo(history)
      return result.history
    }
    case 'redo': {
      const result = redo(history)
      return result.history
    }
    default:
      return history
  }
}
