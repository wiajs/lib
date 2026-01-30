import {DirtyLevels, TrackOpTypes, TriggerOpTypes} from './def'
import {activeEffect, shouldTrack, trackEffect, triggerEffects} from './effect'
// eslint-disable-next-line import/no-cycle
import {toRaw} from './signal'
import {createDep} from './dep'
// eslint-disable-next-line import/no-cycle
import {ComputedRefImpl} from './computed'

/** @typedef {import('./dep').Dep} Dep */
/** @template T @typedef {{value: T, [RefSymbol] = true}} Ref */
/** @template T @typedef {{dep?: Dep, value: T}} RefBase */

/** @param {RefBase<any>} ref */
export function trackRefValue(ref) {
  if (shouldTrack && activeEffect) {
    ref = toRaw(ref)
    trackEffect(
      activeEffect,
      (ref.dep ??= createDep(
        () => (ref.dep = undefined),
        ref instanceof ComputedRefImpl ? ref : undefined
      )),
      __DEV__ ? {target: ref, type: TrackOpTypes.GET, key: 'value'} : undefined
    )
  }
}

/**
 *
 * @param {RefBase<any>} ref
 * @param {DirtyLevels} [dirtyLevel = DirtyLevels.Dirty]
 * @param {*} [newVal]
 */
export function triggerRefValue(ref, dirtyLevel = DirtyLevels.Dirty, newVal = undefined) {
  ref = toRaw(ref)
  const {dep} = ref
  if (dep) {
    triggerEffects(
      dep,
      dirtyLevel,
      __DEV__
        ? {
            target: ref,
            type: TriggerOpTypes.SET,
            key: 'value',
            newValue: newVal,
          }
        : undefined
    )
  }
}

/**
 * Checks if a value is a ref object.
 * @param {*} r
 * @returns {boolean}
 */
export function isRef(r) {
  return !!(r && r.__v_isRef === true)
}
