import {isPromise, log} from '@wiajs/util'

const {warn} = log

/** @typedef {import("./effect").Effect} Effect */

/** @type {EffectScope} */
let activeEffectScope

export class EffectScope {
  _active = true
  detached = false

  /** @type {Effect[]} */
  effects = []
  /** @type {(() => void)[]} */
  cleanups = []

  /**
   * only assigned by undetached scope
   * @type {EffectScope}
   */
  parent
  /**
   * record undetached scopes
   * @type {EffectScope[]}
   */
  scopes
  /**
   * track a child scope's index in its parent's scopes array for optimized
   * removal
   * @type {number}
   */
  index

  constructor(detached = false) {
    this.parent = activeEffectScope
    this.detached = detached

    if (!detached && activeEffectScope) {
      this.index = (activeEffectScope.scopes || (activeEffectScope.scopes = [])).push(this) - 1
    }
  }

  get active() {
    return this._active
  }

  /**
   * @template T
   * @param {() => T} fn
   * @returns {*}
   */
  run(fn) {
    let R
    const currentEffectScope = activeEffectScope
    if (this._active) {
      try {
        activeEffectScope = this
        R = fn() // 异步函数 自动返回 Promise，读取对象代理的属性进行跟踪，set时触发effect
        if (isPromise(R)) /** @type {Promise<*>} */ (R).then(done, done)
        else done()
      } catch (e) {
        done()
      }
    } else if (__DEV__) {
      warn(`cannot run an inactive effect scope.`)
    }
    // done finally 对异步回调函数无效
    function done() {
      activeEffectScope = currentEffectScope
    }

    return R
  }

  /**
   * This should only be called on non-detached scopes
   * @internal
   */
  on() {
    activeEffectScope = this
  }

  /**
   * This should only be called on non-detached scopes
   * @internal
   */
  off() {
    activeEffectScope = this.parent
  }

  /**
   *
   * @param {boolean=} fromParent
   */
  stop(fromParent) {
    if (this._active) {
      let i, l
      for (i = 0, l = this.effects.length; i < l; i++) {
        this.effects[i].stop()
      }
      for (i = 0, l = this.cleanups.length; i < l; i++) {
        this.cleanups[i]()
      }
      if (this.scopes) {
        for (i = 0, l = this.scopes.length; i < l; i++) {
          this.scopes[i].stop(true)
        }
      }
      // nested scope, dereference from parent to avoid memory leaks
      if (!this.detached && this.parent && !fromParent) {
        // optimized O(1) removal
        const last = this.parent.scopes?.pop()
        if (last && last !== this) {
          this.parent.scopes[this.index] = last
          last.index = this.index
        }
      }
      this.parent = undefined
      this._active = false
    }
  }
}

/**
 * Creates an effect scope object which can capture the reactive effects (i.e.
 * computed and watchers) created within it so that these effects can be
 * disposed together. For detailed use cases of this API, please consult its
 *
 * @param {boolean=} detached - Can be used to create a "detached" effect scope.
 */
export function effectScope(detached) {
  return new EffectScope(detached)
}

/**
 *
 * @param {Effect} effect
 * @param {EffectScope | undefined} [scope=activeEffectScope]
 */
export function recordEffectScope(effect, scope = activeEffectScope) {
  if (scope && scope.active) {
    scope.effects.push(effect)
  }
}

/**
 * Returns the current active effect scope if there is one.
 */
export function getCurrentScope() {
  return activeEffectScope
}

/**
 * Registers a dispose callback on the current active effect scope. The
 * callback will be invoked when the associated effect scope is stopped.
 *
 * @param {() => void} fn - The callback function to attach to the scope's cleanup.
 */
export function onScopeDispose(fn) {
  if (activeEffectScope) {
    activeEffectScope.cleanups.push(fn)
  } else if (__DEV__) {
    warn(
      `onScopeDispose() is called when there is no active effect scope` + ` to be associated with.`
    )
  }
}
