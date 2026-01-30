// eslint-disable-next-line max-classes-per-file
import {NOOP, hasChanged, isFunction, log} from '@wiajs/util'
import {DirtyLevels, SignalFlags} from './def'
import {Effect} from './effect'
// eslint-disable-next-line import/no-cycle
import {toRaw} from './signal'
// eslint-disable-next-line import/no-cycle
import {trackRefValue, triggerRefValue} from './ref'

const {warn} = log

/** @typedef {import('./dep').Dep} Dep */
/** @typedef {import('./ref').Ref} Ref */
/** @typedef {import('./effect').DebuggerOptions} DebuggerOptions */
/** @template T @extends {Ref<T>} @typedef {{effect: Effect<T>}} WritableComputedRef */
/** @template T @extends {WritableComputedRef<T>} @typedef {{value: T, [ComputedRefSymbol] = true}} ComputedRef */
/** @template T @typedef {(oldValue?: T) => T} ComputedGetter */
/** @template T @typedef {(newValue: T) => void} ComputedSetter */
/** @template T @typedef {{get: ComputedGetter<T>, set: ComputedSetter<T>}} WritableComputedOptions */

export const COMPUTED_SIDE_EFFECT_WARN =
  `Computed is still dirty after getter evaluation,` +
  ` likely because a computed is mutating its own dependency in its getter.` +
  ` State mutations in computed getters should be avoided. ` +
  ` Check the docs for more details: https://vuejs.org/guide/essentials/computed.html#getters-should-be-side-effect-free`

/**
 * @template [T = any]
 */
export class ComputedRefImpl {
  /** @type {Dep} */
  dep

  /** @type {T} */
  _value

  /** @readonly  @type {Effect<T>} */
  effect

  __v_isRef = true

  /** @type {boolean} */
  _cacheable;

  [SignalFlags.IS_READONLY] = false

  /**
   * Dev only
   */
  /** @type {boolean} */
  _warnRecursive

  /** @type {ComputedGetter<T>} */
  getter

  /** @readonly @type {ComputedSetter<T>} */
  _setter

  /**
   *
   * @param {ComputedGetter<T>} getter
   * @param {ComputedSetter<T>} _setter
   * @param {boolean} isReadonly
   * @param {boolean} isSSR
   */
  constructor(getter, setter, isReadonly, isSSR) {
    this.getter = getter
    this._setter = setter
    this.effect = new Effect(
      () => getter(this._value),
      () =>
        triggerRefValue(
          this,
          this.effect._dirtyLevel === DirtyLevels.MaybeDirty_ComputedSideEffect
            ? DirtyLevels.MaybeDirty_ComputedSideEffect
            : DirtyLevels.MaybeDirty
        )
    )
    this.effect.computed = this
    this.effect.active = this._cacheable = !isSSR
    this[SignalFlags.IS_READONLY] = isReadonly
  }

  get value() {
    // the computed ref may get wrapped by other proxies e.g. readonly() #3376
    const self = toRaw(this)
    if (
      (!self._cacheable || self.effect.dirty) &&
      hasChanged(self._value, (self._value = self.effect.run()))
    )
      triggerRefValue(self, DirtyLevels.Dirty)

    trackRefValue(self)

    if (self.effect._dirtyLevel >= DirtyLevels.MaybeDirty_ComputedSideEffect) {
      if (__DEV__ && (__TEST__ || this._warnRecursive)) {
        warn(COMPUTED_SIDE_EFFECT_WARN, `\n\ngetter: `, this.getter)
      }
      triggerRefValue(self, DirtyLevels.MaybeDirty_ComputedSideEffect)
    }
    return self._value
  }

  /** @param {T} newValue */
  set value(newValue) {
    this._setter(newValue)
  }

  // #region polyfill _dirty for backward compatibility third party code for Vue <= 3.3.x
  get _dirty() {
    return this.effect.dirty
  }

  set _dirty(v) {
    this.effect.dirty = v
  }
  // #endregion
}

/**
 * Takes a getter function and returns a readonly reactive ref object for the
 * returned value from the getter. It can also take an object with get and set
 * functions to create a writable ref object.
 *
 * @example
 * ```js
 * // Creating a readonly computed ref:
 * const count = ref(1)
 * const plusOne = computed(() => count.value + 1)
 *
 * console.log(plusOne.value) // 2
 * plusOne.value++ // error
 * ```
 *
 * ```js
 * // Creating a writable computed ref:
 * const count = ref(1)
 * const plusOne = computed({
 *   get: () => count.value + 1,
 *   set: (val) => {
 *     count.value = val - 1
 *   }
 * })
 *
 * plusOne.value = 1
 * console.log(count.value) // 0
 * ```
 * @template T
 * @param {ComputedGetter<T> | WritableComputedOptions<T>} getterOrOptions - Function that produces the next value.
 * @param {DebuggerOptions=} debugOptions - For debugging.
 * @param {boolean} [isSSR=false]
 * @returns {ComputedRef<T> | WritableComputedRef<T>}
 */
export function computed(getterOrOptions, debugOptions, isSSR = false) {
  /** @type {ComputedGetter<T>} */
  let getter
  /** @type {ComputedGetter<T>} */
  let setter

  const onlyGetter = isFunction(getterOrOptions)
  if (onlyGetter) {
    getter = getterOrOptions
    setter = __DEV__
      ? () => {
          warn('Write operation failed: computed value is readonly')
        }
      : NOOP
  } else {
    getter = getterOrOptions.get
    setter = getterOrOptions.set
  }

  const cRef = new ComputedRefImpl(getter, setter, onlyGetter || !setter, isSSR)

  if (__DEV__ && debugOptions && !isSSR) {
    cRef.effect.onTrack = debugOptions.onTrack
    cRef.effect.onTrigger = debugOptions.onTrigger
  }

  return cRef
}
