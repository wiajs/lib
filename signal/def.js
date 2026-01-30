// using literal strings instead of numbers so that it's easier to inspect
// debugger events

/**
 * @enum {string}
 */
export const TrackOpTypes = {
  GET: 'get',
  HAS: 'has',
  ITERATE: 'iterate',
}

/**
 * @enum {string}
 */
export const TriggerOpTypes = {
  SET: 'set',
  ADD: 'add',
  DELETE: 'delete',
  CLEAR: 'clear',
}

/**
 * @enum {string}
 */
export const SignalFlags = {
  SKIP: '__v_skip',
  IS_SIGNAL: '__v_isSignal',
  IS_READONLY: '__v_isReadonly',
  IS_SHALLOW: '__v_isShallow',
  RAW: '__v_raw',
}

/**
 * @enum {number}
 */
export const DirtyLevels = {
  NotDirty: 0,
  QueryingDirty: 1,
  MaybeDirty_ComputedSideEffect: 2,
  MaybeDirty: 3,
  Dirty: 4,
}
