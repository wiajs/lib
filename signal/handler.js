// eslint-disable-next-line max-classes-per-file
import {
  hasChanged,
  hasOwn,
  isArray,
  isObject,
  isFunction,
  isIntegerKey,
  isSymbol,
  makeMap,
  log,
} from '@wiajs/util'
import {signal, reactiveMap, toRaw} from './signal' // eslint-disable-line
import {SignalFlags, TrackOpTypes, TriggerOpTypes} from './def'

import {pauseScheduling, pauseTracking, resumeScheduling, resetTracking} from './effect'

import {ITERATE_KEY, targetMap, track, trigger} from './signalEffect'

import {isRef} from './ref'

const isNonTrackableKeys = /* #__PURE__ */ makeMap('__proto__,__v_isRef,__isVue')

const builtInSymbols = new Set(
  /* #__PURE__ */
  Object.getOwnPropertyNames(Symbol)
    // ios10.x Object.getOwnPropertyNames(Symbol) can enumerate 'arguments' and 'caller'
    // but accessing them on Symbol leads to TypeError because Symbol is a strict mode
    // function
    .filter(key => key !== 'arguments' && key !== 'caller')
    .map(key => Symbol[key])
    .filter(isSymbol)
)

const arrayInstrumentations = /* #__PURE__ */ createArrayInstrumentations()

function createArrayInstrumentations() {
  /** @type {Record<string, Function>} */
  const instrumentations = {}
  // instrument identity-sensitive Array methods to account for possible reactive
  // values
  ;['includes', 'indexOf', 'lastIndexOf'].forEach(key => {
    /**
     * @param {*[]} self
     * @param  {...any} args
     * @returns
     */
    instrumentations[key] = function (self, ...args) {
      const arr = toRaw(self)
      for (let i = 0, l = self.length; i < l; i++) {
        track(arr, TrackOpTypes.GET, `${i}`)
      }
      // we run the method using the original args first (which may be reactive)
      const res = arr[key](...args)
      // if that didn't work, run it again using raw values.
      if (res === -1 || res === false) return arr[key](...args.map(toRaw))
      return res
    }
  })

  // instrument length-altering mutation methods to avoid length being tracked
  // which leads to infinite loops in some cases (#2137)
  ;['push', 'pop', 'shift', 'unshift', 'splice'].forEach(key => {
    /**
     * @param {*[]} self
     * @param  {...any} args
     * @returns
     */
    instrumentations[key] = function (self, ...args) {
      pauseTracking()
      pauseScheduling()
      const res = toRaw(self)[key].apply(self, args)
      resumeScheduling()
      resetTracking()
      return res
    }
  })
  return instrumentations
}

/**
 *
 * @param {object} self
 * @param {string} key
 * @returns
 */
function hasOwnProperty(self, key) {
  const obj = toRaw(self)
  track(obj, TrackOpTypes.HAS, key)
  return obj?.hasOwnProperty(key)
}

/**
 * 更换 signal 内置代理对象
 * @param {*} target
 * @param  {...any} args
 * @returns
 */
function setValue(target, ...args) {
  let R
  try {
    const [data] = args
    if (data === null || data === undefined) return

    // 需要重新执行 回调函数
    const effs = new Set()
    const depsMap = targetMap.get(target) // 数据对象属性关联的回调函数map
    if (depsMap) {
      depsMap.forEach((dep, key) => {
        dep.forEach((trackid, eff) => {
          // 加入待运行调度队列，不重复
          if (eff.scheduler) {
            eff.dirty = true
            effs.add(eff.scheduler)
          }

          const idx = eff.deps.indexOf(dep)
          if (idx !== -1) eff.deps.splice(idx, 1)
        })

        dep.clear()
        dep.cleanup()
      })

      depsMap.clear()
      targetMap.delete(target)
    }

    reactiveMap.delete(target) // TODO: 子对象未清理

    R = signal(data)

    if (effs.size)
      setTimeout(
        vs => {
          const fns = [...vs]
          while (fns.length) fns.shift()?.() // 运行回调函数
        },
        0, // 返回新 signal 后运行
        effs
      )
  } catch (e) {
    log.err(e, 'setValue')
  }

  return R
}

/** @implements ProxyHandler<Target> */
class BaseReactiveHandler {
  constructor(isReadonly = false, isShallow = false) {
    this._isReadonly = isReadonly
    this._isShallow = isShallow
  }

  /**
   *
   * @param {*} target
   * @param {string | symbol} key
   * @param {object} receiver
   * @returns
   */
  get(target, key, receiver) {
    const isReadonly = this._isReadonly,
      isShallow = this._isShallow

    if (isFunction(target) && isSymbol(key)) return undefined
    if (key === SignalFlags.IS_SIGNAL) return !isReadonly
    if (key === SignalFlags.IS_READONLY) return isReadonly
    if (key === SignalFlags.IS_SHALLOW) return isShallow

    if (key === SignalFlags.RAW) {
      if (
        receiver === reactiveMap.get(target) ||
        // receiver is not the reactive proxy, but has the same prototype
        // this means the reciever is a user proxy of the reactive proxy
        Object.getPrototypeOf(target) === Object.getPrototypeOf(receiver)
      )
        return target

      // early return undefined
      return
    }

    const targetIsArray = isArray(target)

    if (targetIsArray && hasOwn(arrayInstrumentations, key))
      return Reflect.get(arrayInstrumentations, key, receiver)

    if (key === 'hasOwnProperty') return hasOwnProperty

    const res = Reflect.get(target, key, receiver)

    if (isSymbol(key) ? builtInSymbols.has(key) : isNonTrackableKeys(key)) return res

    // 跟踪 当前 eff执行环境中得访问属性
    if (!isReadonly) track(target, TrackOpTypes.GET, key)

    if (isShallow) return res

    // ref unwrapping - skip unwrap for Array + integer key.
    if (isRef(res)) return targetIsArray && isIntegerKey(key) ? res : res.value

    // Convert returned value into a proxy as well.
    if (isObject(res)) return signal(res) // 创建子代理

    if (isFunction(res) && key === 'setValue') return signal(res) // setValue 函数

    return res
  }
}

class MutableReactiveHandler extends BaseReactiveHandler {
  /**
   * setValue 变更对象
   * @param {*} target
   * @param {*} ctx
   * @param {*} args
   * @returns
   */
  apply(target, ctx, args) {
    if (target.name === 'setValue') {
      return setValue(target.parent, ...args)
    } else return target(...args)
  }

  /**
   * proxy set
   * @param {*} target
   * @param {string | symbol} key
   * @param {*} value
   * @param {object} receiver
   * @returns {boolean}
   */
  set(target, key, value, receiver) {
    let oldValue = target[key]

    oldValue = toRaw(oldValue)
    value = toRaw(value)

    if (!isArray(target) && isRef(oldValue) && !isRef(value)) {
      oldValue.value = value
      return true
    }

    const hadKey =
      isArray(target) && isIntegerKey(key) ? Number(key) < target.length : hasOwn(target, key)
    // 原始对象赋值
    const result = Reflect.set(target, key, value, receiver)
    // don't trigger if target is something up in the prototype chain of original
    // 代理对象触发回调
    if (target === toRaw(receiver)) {
      if (!hadKey) trigger(target, TriggerOpTypes.ADD, key, value)
      else if (hasChanged(value, oldValue))
        trigger(target, TriggerOpTypes.SET, key, value, oldValue)
      }
    return result
  }

  /**
   *
   * @param {*} target
   * @param {string | symbol} key
   * @returns {boolean}
   */
  deleteProperty(target, key) {
    const hadKey = hasOwn(target, key)
    const oldValue = target[key]
    const result = Reflect.deleteProperty(target, key)
    if (result && hadKey) trigger(target, TriggerOpTypes.DELETE, key, undefined, oldValue)

    return result
  }

  /**
   *
   * @param {object} target
   * @param {string | symbol} key
   * @returns {boolean}
   */
  has(target, key) {
    const result = Reflect.has(target, key)
    if (!isSymbol(key) || !builtInSymbols.has(key)) {
      track(target, TrackOpTypes.HAS, key)
    }
    return result
  }

  /**
   *
   * @param {object} target
   * @returns {(string | symbol)[]}
   */
  ownKeys(target) {
    track(target, TrackOpTypes.ITERATE, isArray(target) ? 'length' : ITERATE_KEY)
    return Reflect.ownKeys(target)
  }
}

export const mutableHandlers = /* #__PURE__ */ new MutableReactiveHandler()
