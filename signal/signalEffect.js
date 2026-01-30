import {isArray, isIntegerKey, isMap, isSymbol} from '@wiajs/util'
import {DirtyLevels, TriggerOpTypes, TrackOpTypes} from './def'
import {createDep} from './dep'
import {
  activeEffect,
  pauseScheduling,
  resumeScheduling,
  shouldTrack,
  trackEffect,
  triggerEffects,
} from './effect'

/** @typedef {import('./dep').Dep} Dep */

// The main WeakMap that stores {target -> key -> dep} connections.
// Conceptually, it's easier to think of a dependency as a Dep class
// which maintains a Set of subscribers, but we simply store them as
// raw Maps to reduce memory overhead.

/** @typedef {Map<any, Dep>} KeyToDepMap */

/** @type {WeakMap<object, KeyToDepMap>} */
export const targetMap = new WeakMap()

export const ITERATE_KEY = Symbol(__DEV__ ? 'iterate' : '')
export const MAP_KEY_ITERATE_KEY = Symbol(__DEV__ ? 'Map key iterate' : '')

/**
 * Tracks access to a reactive property.
 * 跟踪信号对象被访问的属性
 * This will check which effect is running at the moment and record it as dep
 * which records all effects that depend on the reactive property.
 *
 * @param {object} target - Object holding the reactive property.
 * @param {TrackOpTypes} type - Defines the type of access to the reactive property.
 * @param {*} key - Identifier of the reactive property to track.
 */
export function track(target, type, key) {
  // effect 中设置的全局 activeEffect
  if (shouldTrack && activeEffect) {
    let depsMap = targetMap.get(target) // 数据对象属性关联的回调函数map
    if (!depsMap) targetMap.set(target, (depsMap = new Map()))

    // 属性回调关联map，一个属性可能关联很多回调函数，属性删除，需清除该属性所有关联
    let dep = depsMap.get(key) // 已有
    if (!dep) depsMap.set(key, (dep = createDep(() => depsMap?.delete(key))))
    // 属性 与 当前 effect 关联，方便set时触发回调
    trackEffect(activeEffect, dep, __DEV__ ? {target, type, key} : undefined)
  }
}

/**
 * Finds all deps associated with the target (or a specific property) and
 * triggers the effects stored within.
 *
 * @param {object} target - The reactive object.
 * @param {TriggerOpTypes} type - Defines the type of the operation that needs to trigger effects.
 * @param {*} [key] - Can be used to target a specific reactive property in the target object.
 * @param {*} [newValue]
 * @param {*} [oldValue]
 * @param {Map<unknown, unknown> | Set<unknown>} [oldTarget]
 */
export function trigger(target, type, key, newValue, oldValue, oldTarget) {
  const depsMap = targetMap.get(target) // 对象依赖 map<key, dep>  dep<eff, trackid>
  if (!depsMap) return

  /** @type {(Dep | undefined)[]} 属性关联的回调 */
  let deps = []

  if (type === TriggerOpTypes.CLEAR) {
    // collection being cleared
    // trigger all effects for target
    deps = [...depsMap.values()]
  } else if (key === 'length' && isArray(target)) {
    const newLength = Number(newValue)
    depsMap.forEach((dep, k) => {
      if (k === 'length' || (!isSymbol(k) && k >= newLength)) {
        deps.push(dep)
      }
    })
  } else {
    // schedule runs for SET | ADD | DELETE
    if (key !== undefined) deps.push(depsMap.get(key)) // 收集属性关联回调

    // also run for iteration key on ADD | DELETE | Map.SET
    switch (type) {
      case TriggerOpTypes.ADD:
        if (!isArray(target)) {
          deps.push(depsMap.get(ITERATE_KEY))
          if (isMap(target)) deps.push(depsMap.get(MAP_KEY_ITERATE_KEY))
        } else if (isIntegerKey(key)) deps.push(depsMap.get('length')) // new index added to array -> length changes

        break
      case TriggerOpTypes.DELETE:
        if (!isArray(target)) {
          deps.push(depsMap.get(ITERATE_KEY))
          if (isMap(target)) deps.push(depsMap.get(MAP_KEY_ITERATE_KEY))
        }
        break
      case TriggerOpTypes.SET:
        if (isMap(target)) deps.push(depsMap.get(ITERATE_KEY))

        break

      default:
        break
    }
  }

  pauseScheduling() // ++

  // 触发该属性关联的所有回调函数
  // eslint-disable-next-line no-restricted-syntax
  for (const dep of deps) {
    if (dep) {
      triggerEffects(
        dep,
        DirtyLevels.Dirty,
        __DEV__ ? {target, type, key, newValue, oldValue, oldTarget} : undefined
      )
    }
  }

  resumeScheduling() // --
}

/**
 *
 * @param {*} object
 * @param {string | number | symbol} key
 * @returns
 */
export function getDepFromReactive(object, key) {
  return targetMap.get(object)?.get(key)
}
