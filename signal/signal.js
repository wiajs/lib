import {def, toRawType, isArray, isFunction, isObject, log} from '@wiajs/util'
// eslint-disable-next-line import/no-cycle
import {mutableHandlers} from './handler'
import {SignalFlags} from './def'

const {warn} = log

/** @typedef Target
 * @prop {boolean} __v_skip
 * @prop {boolean} __v_isSignal
 * @prop {boolean} __v_isReadonly
 * @prop {boolean} __v_isShallow
 * @prop {boolean} __v_raw
 */

/** @type {WeakMap<Target, any>} */
export const reactiveMap = new WeakMap()

/** @type {WeakMap<Target, any>} */
// export const signalMap = new WeakMap()

/** @enum {number} */
const TargetType = {
  INVALID: 0,
  COMMON: 1,
  FUNCTION: 2,
}

/**
 *
 * @param {string} rawType
 * @returns {TargetType}
 */
function targetTypeMap(rawType) {
  switch (rawType) {
    case 'Object':
    case 'Array':
      return TargetType.COMMON
    case 'Function':
      return TargetType.FUNCTION
    default:
      return TargetType.INVALID
  }
}

/**
 *
 * @param {*} value
 * @returns
 */
function getTargetType(value) {
  if (isFunction(value) && value.name === 'value') return TargetType.FUNCTION

  return value[SignalFlags.SKIP] || !Object.isExtensible(value)
    ? TargetType.INVALID
    : targetTypeMap(toRawType(value))
}

/**
 * Returns a reactive proxy of the object.
 *
 * The reactive conversion is "deep": it affects all nested properties. A
 * reactive object also deeply unwraps any properties that are refs while
 * maintaining reactivity.
 *
 * @example
 * ```js
 * const obj = reactive({ count: 0 })
 * ```
 *
 * @param {*} target - The source object.
 * @returns
 */
export function signal(target) {
  return createSignalObject(target, mutableHandlers, reactiveMap)
}

/**
 * @param {*} target 对象、数组或简单值，简单值需通过 value 访问
 */
function setValue(target) {}

/**
 * 创建 signal
 * @param {*} target 对象、数组或简单值，简单值需通过 value 访问
 * @param {ProxyHandler<any>} handler
 * @param {WeakMap<Target, any>} proxyMap
 * @returns
 */
function createSignalObject(target, handler, proxyMap) {
  if (target === null || target === undefined) return

  if (!isObject(target) && !isFunction(target)) target = {value: target}

  if (isObject(target)) {
    target.setValue = setValue // sig.setValue({}) 更新数据对象
    target.setValue.parent = target
  }

  // target is already a Proxy, return it.
  // exception: calling readonly() on a signal object
  if (target[SignalFlags.RAW] && !target[SignalFlags.IS_SIGNAL]) return target

  // target already has corresponding Proxy
  const existingProxy = proxyMap.get(target)
  if (existingProxy) return existingProxy

  // only specific value types can be observed.
  const targetType = getTargetType(target)
  if (targetType === TargetType.INVALID) return target

  const proxy = new Proxy(target, handler)
  proxyMap.set(target, proxy)
  return proxy
}

/**
 * Checks if an object is a proxy created by {@link signal()} or
 * {@link shallowReactive()} (or {@link ref()} in some cases).
 *
 * @example
 * ```js
 * isReactive(reactive({}))            // => true
 * isReactive(readonly(reactive({})))  // => true
 * isReactive(ref({}).value)           // => true
 * isReactive(readonly(ref({})).value) // => true
 * isReactive(ref(true))               // => false
 * ```
 *
 * @param {*} value - The value to check.
 * @returns {boolean}
 */
export function isSignal(value) {
  return !!(value && value[SignalFlags.IS_SIGNAL])
}

/**
 * Checks if an object is a proxy created by {@link signal},
 * @param {*} value - The value to check.
 * @returns {boolean}
 */
export function isProxy(value) {
  return isSignal(value)
}

export const RawSymbol = Symbol('RawSymbol')

/** @template T @typedef {T & { [RawSymbol]?: true }} Raw */

/**
 * Returns the raw, original object of a Wia-created proxy.
 *
 * `toRaw()` can return the original object from proxies created by
 * {@link signal()}.
 *
 * This is an escape hatch that can be used to temporarily read without
 * incurring proxy access / tracking overhead or write without triggering
 * changes. It is **not** recommended to hold a persistent reference to the
 * original object. Use with caution.
 *
 * @example
 * ```js
 * const foo = {}
 * const reactiveFoo = reactive(foo)
 *
 * console.log(toRaw(reactiveFoo) === foo) // true
 * ```
 * @template T
 * @param {*} observed - The object for which the "raw" value is requested.
 * @returns {T}
 */
export function toRaw(observed) {
  const raw = observed && observed[SignalFlags.RAW]
  return raw ? toRaw(raw) : observed
}

/**
 * Marks an object so that it will never be converted to a proxy. Returns the
 * object itself.
 *
 * @example
 * ```js
 * const foo = markRaw({})
 * console.log(isReactive(reactive(foo))) // false
 *
 * // also works when nested inside other reactive objects
 * const bar = reactive({ foo })
 * console.log(isReactive(bar.foo)) // false
 * ```
 *
 * **Warning:** `markRaw()` together with the shallow APIs such as
 * {@link shallowReactive()} allow you to selectively opt-out of the default
 * deep reactive/readonly conversion and embed raw, non-proxied objects in your
 * state graph.
 * @template T
 * @param {T} value - The object to be marked as "raw".
 * @returns {Raw<T>}
 */
export function markRaw(value) {
  if (Object.isExtensible(value)) def(value, SignalFlags.SKIP, true)
  return value
}

/**
 * Returns a reactive proxy of the given value (if possible).
 * If the given value is not an object, the original value itself is returned.
 * @template T
 * @param {T} value - The value for which a reactive proxy shall be created.
 * @returns {T}
 */
export const toSignal = value => signal(value)
