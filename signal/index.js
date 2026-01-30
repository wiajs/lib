import {signal, isSignal} from './signal'
import {effect, batch} from './effect'
import {computed} from './computed'

// 输出到全局变量$，方便 dom's view 调用
const {$} = window
if ($) {
  $.signal = signal
  $.isSignal = isSignal
  $.effect = effect
  $.batch = batch
  $.computed = computed
}

export {TrackOpTypes, TriggerOpTypes, SignalFlags} from './def'

export {signal, isSignal, toSignal, isProxy, markRaw, toRaw} from './signal'

export {computed} from './computed'

export {
  effect,
  batch,
  stop,
  enableTracking,
  pauseTracking,
  resetTracking,
  pauseScheduling,
  resumeScheduling,
  Effect,
} from './effect'

export {trigger, track, ITERATE_KEY} from './signalEffect'
export {effectScope, EffectScope, getCurrentScope, onScopeDispose} from './effectScope'

/** @template T @typedef {import('./signal').Raw<T>} Raw */
/** @template T @typedef {import('./computed').WritableComputedOptions<T>} ComputedGetter */
/** @template T @typedef {import('./computed').ComputedSetter<T>} ComputedSetter */
/** @template T @typedef {import('./effect').ReactiveEffectRunner<T>} ReactiveEffectRunner */

/** @typedef {import('./effect').DebuggerOptions} DebuggerOptions */
/** @typedef {import('./effect').ReactiveEffectOptions} ReactiveEffectOptions */
/** @typedef {import('./effect').EffectScheduler} EffectScheduler */
/** @typedef {import('./effect').DebuggerEvent} DebuggerEvent */
/** @typedef {import('./effect').DebuggerEventExtraInfo} DebuggerEventExtraInfo */
