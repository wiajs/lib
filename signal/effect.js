// eslint-disable-next-line max-classes-per-file
import {NOOP, extend, isPromise} from '@wiajs/util'
import {DirtyLevels, TrackOpTypes, TriggerOpTypes} from './def'

import {recordEffectScope} from './effectScope'

/** @typedef {import('./computed').ComputedRefImpl} ComputedRefImpl */
/** @typedef {import("./dep").Dep} Dep */
/** @typedef {import("./effectScope").EffectScope} EffectScope */

/** @typedef {(...args: any[]) => any} EffectScheduler */

/** @typedef {{effect: Effect} & DebuggerEventExtraInfo} DebuggerEvent */

/** @typedef {object} DebuggerEventExtraInfo
 * @prop {object} target
 * @prop {TrackOpTypes | TriggerOpTypes} type
 * @prop {*} key
 * @prop {*=} newValue
 * @prop {*=} oldValue
 * @prop {Map<any, any> | Set<any>} [oldTarget]
 */

/** @type {Effect} */
let activeEffect
let shouldTrack = true
let pauseScheduleStack = 0

// Effects collected into a batch.
/** @type {Effect} */
let batchedEffect
let batchDepth = 0
let batchIteration = 0

/** @type {boolean[]} */
const trackStack = []

/** @type {Set<EffectScheduler>} */
const queueEffectSchedulers = new Set() // 待运行回调队列

/**
 * @template [T = any]
 */
export class Effect {
  active = true
  /** @type {Dep[]} 对应的属性关联map 好像没有作用，如对象更新，dep 删除，对应的 deps 也需删除 */
  deps = []

  /**
   * Can be attached after creation
   * @type {ComputedRefImpl}
   */
  computed

  /**
   * @internal
   * @type {boolean}
   */
  allowRecurse

  /** @type {() => void} */
  onStop

  // dev only
  /** @type {(event: DebuggerEvent) => void} */
  onTrack
  // dev only
  /** @type {(event: DebuggerEvent) => void} */
  onTrigger

  _dirtyLevel = DirtyLevels.Dirty
  _trackId = 0
  _runnings = 0
  _shouldSchedule = false
  _depsLength = 0

  /** @type {() => T} */
  fn
  /** @type {() => void} */
  trigger
  /** @type {EffectScheduler} */
  scheduler

  /**
   *
   * @param {() => *} fn
   * @param {() => void} trigger
   * @param {EffectScheduler=} scheduler
   * @param {EffectScope=} scope
   */
  constructor(fn, trigger, scheduler, scope) {
    this.fn = fn
    this.trigger = trigger
    this.scheduler = scheduler
    recordEffectScope(this, scope)
  }

  get dirty() {
    if (
      this._dirtyLevel === DirtyLevels.MaybeDirty_ComputedSideEffect ||
      this._dirtyLevel === DirtyLevels.MaybeDirty
    ) {
      this._dirtyLevel = DirtyLevels.QueryingDirty
      pauseTracking()
      for (let i = 0; i < this._depsLength; i++) {
        const dep = this.deps[i]
        if (dep.computed) {
          triggerComputed(dep.computed)
          if (this._dirtyLevel >= DirtyLevels.Dirty) break
        }
      }
      if (this._dirtyLevel === DirtyLevels.QueryingDirty) this._dirtyLevel = DirtyLevels.NotDirty

      resetTracking()
    }

    return this._dirtyLevel >= DirtyLevels.Dirty
  }

  set dirty(v) {
    this._dirtyLevel = v ? DirtyLevels.Dirty : DirtyLevels.NotDirty
  }

  /**
   * effect 在当前运行effect上下文自动建立 singal 关联
   * signal 属性读写与effect是分离的，除非类似react那样在effect调用中增加signal变量参数，
   * 类似 addListen方式对signal侦听，否则只能用当前运行的activeEffect全局变量来传递effect
   * 回调函数访问signal属性，触发get获取activeEffect，创建signal属性与当前effect间的关联
   * 因此，回调函数尽量不是异步任务（async 或 返回 Promise），异步任务执行之前，关联没有建立，
   * 全局变量 activeEffect 可能被其他 effect 改变。
   * 单一 effect，activeEffect 不变，连续修改属性连续触发时，前序清空了依赖未创建依赖，后序无法触发回调
   * 单一 effect，在 scope 中，可考虑使用用 batch 来解决后序修改无效问题
   * batch 批量修改只触发一次回调，避免频繁触发回调，可用于单一 effect 异步或同步回调
   * @returns
   */
  run() {
    let R
    const _ = this
    _._dirtyLevel = DirtyLevels.NotDirty // 回调执行，标记为 NotDirty
    if (!_.active) return _.fn()

    const lastShouldTrack = shouldTrack
    const lastEffect = activeEffect
    try {
      shouldTrack = true
      activeEffect = _ // 当前运行effect，全局变量，供signal的get建立关联
      _._runnings++
      preCleanupEffect(_) // _trackId++  _depsLength = 0，清空依赖重建

      R = _.fn() // 异步函数 自动返回 Promise，读取对象代理的属性进行跟踪，set时触发effect
      if (isPromise(R)) /** @type {Promise<*>} */ (R).then(done, done)
      else done()
    } catch (e) {
      done()
      console.error(`run exp:${e.message}`)
    }

    // done finally 对异步回调函数无效，会导致 effect 缺失 activeEffect 失去响应
    function done() {
      postCleanupEffect(_)
      _._runnings--
      activeEffect = lastEffect
      shouldTrack = lastShouldTrack
    }

    return R
  }

  stop() {
    const _ = this
    if (_.active) {
      preCleanupEffect(_)
      postCleanupEffect(_)
      _.onStop?.()
      _.active = false
    }
  }
}

/**
 *
 * @param {ComputedRefImpl} computed
 * @returns
 */
function triggerComputed(computed) {
  return computed.value
}

/**
 *
 * @param {Effect} eff
 */
function preCleanupEffect(eff) {
  eff._trackId++
  eff._depsLength = 0
}

/**
 * 回调执行完毕，清理多余的 deps（不同 trackId残留）
 * @param {Effect} eff
 */
function postCleanupEffect(eff) {
  if (eff.deps.length > eff._depsLength) {
    for (let i = eff._depsLength; i < eff.deps.length; i++) {
      cleanupDepEffect(eff.deps[i], eff)
    }
    eff.deps.length = eff._depsLength
  }
}

/**
 * 清除之前 回调 _trackId 残留的关联
 * @param {Dep} dep
 * @param {Effect} eff
 */
function cleanupDepEffect(dep, eff) {
  const trackId = dep.get(eff)
  if (trackId !== undefined && eff._trackId !== trackId) {
    dep.delete(eff)
    if (dep.size === 0) dep.cleanup()
  }
}

/**
 * typedef DebuggerOptions
 * @prop {(event: DebuggerEvent) => void} onTrack
 * @prop {(event: DebuggerEvent) => void} onTrigger
 */

/**
 * @extends DebuggerOptions
 * @typedef ReactiveEffectOptions
 * @prop {boolean} lazy
 * @prop {EffectScheduler} scheduler
 * @prop {EffectScope} scope
 * @prop {boolean} allowRecurse
 * @prop {() => void} onStop
 */

/**
 * @template T
 * @typedef {{(): T, effect: Effect}} ReactiveEffectRunner
 */

/**
 * Registers the given function to track reactive updates.
 *
 * The given function will be run once immediately. Every time any reactive
 * property that's accessed within it gets updated, the function will run again.
 * @template T
 * @param {() => T} fn - The function that will track reactive updates.
 * @param {ReactiveEffectOptions=} options - Allows to control the effect's behaviour.
 * @returns {ReactiveEffectRunner<any>} A runner that can be used to control the effect after creation.
 */
export function effect(fn, options) {
  if (/** @type {ReactiveEffectRunner<*>} */ (fn).effect instanceof Effect)
    // @ts-ignore
    fn = /** @type {ReactiveEffectRunner<*>} */ (fn).effect.fn

  const _eff = new Effect(fn, NOOP, () => {
    if (_eff.dirty) _eff.run()
  })

  if (options) {
    extend(_eff, options)
    if (options.scope) recordEffectScope(_eff, options.scope)
  }

  if (!options || !options.lazy) _eff.run() // 第一次运行

  const runner = /** @type {ReactiveEffectRunner<*>} */ (_eff.run.bind(_eff))
  runner.effect = _eff
  return runner
}

/**
 * Stops the effect associated with the given runner.
 *
 * @param {ReactiveEffectRunner<*>} runner - Association with the effect to stop tracking.
 */
export function stop(runner) {
  runner.effect.stop()
}

/**
 * Temporarily pauses tracking.
 */
export function pauseTracking() {
  trackStack.push(shouldTrack)
  shouldTrack = false
}

/**
 * Re-enables effect tracking (if it was paused).
 */
export function enableTracking() {
  trackStack.push(shouldTrack)
  shouldTrack = true
}

/**
 * Resets the previous global effect tracking state.
 */
export function resetTracking() {
  const last = trackStack.pop()
  shouldTrack = last === undefined ? true : last
}

export function pauseScheduling() {
  pauseScheduleStack++
}

/**
 * 运行所有队列中的回调函数
 * pauseScheduleStack != 0，跳过，== 0 才执行
 * 批量多次修改属性时，可先暂停调度pauseScheduling，最后resetScheduling恢复即可合并执行
 */
export function resumeScheduling() {
  pauseScheduleStack--
  if (pauseScheduleStack || !queueEffectSchedulers.size) return

  const effs = [...queueEffectSchedulers]
  while (effs.length) effs.shift()?.() // 运行回调函数
}

/**
 * 跟踪当前 effect 访问的属性，便于属性改变时，触发回调函数
 * @param {Effect} eff 当前 effect
 * @param {Dep} dep 属性关联回调map，<eff, trackId> trackId 为最新Id
 * @param {DebuggerEventExtraInfo=} debuggerEventExtraInfo
 */
export function trackEffect(eff, dep, debuggerEventExtraInfo) {
  // 同一次回调，后续访问相同属性，_trackId 相同，跳过
  if (dep.get(eff) !== eff._trackId) {
    dep.set(eff, eff._trackId) // 属性map设置 eff 和 最新跟踪id，同一个eff，多次回调，跟踪id++
    const oldDep = eff.deps[eff._depsLength] // eff.deps 数组记录 该属性关联 map

    if (oldDep !== dep) {
      if (oldDep) cleanupDepEffect(oldDep, eff) // 除旧填新
      // 新 trackId 关联
      eff.deps[eff._depsLength++] = dep // eff 记录当次运行的属性依赖
    } else eff._depsLength++ // 相同关联，计数增加

    if (__DEV__) eff.onTrack?.(extend({effect: eff}, debuggerEventExtraInfo))
  }
}

/**
 * 触发属性关联的回调函数
 * @param {Dep} dep 属性依赖 effect map
 * @param {DirtyLevels} dirtyLevel
 * @param {DebuggerEventExtraInfo=} debuggerEventExtraInfo
 */
export function triggerEffects(dep, dirtyLevel, debuggerEventExtraInfo) {
  pauseScheduling() // ++

  // eslint-disable-next-line no-restricted-syntax
  for (const eff of dep.keys()) {
    // dep.get(effect) is very expensive, we need to calculate it lazily and reuse the result
    /** @type {boolean | undefined} */
    let tracking
    if (eff._dirtyLevel < dirtyLevel && (tracking ??= dep.get(eff) === eff._trackId)) {
      eff._shouldSchedule ||= eff._dirtyLevel === DirtyLevels.NotDirty
      eff._dirtyLevel = dirtyLevel
    }

    if (eff._shouldSchedule && (tracking ??= dep.get(eff) === eff._trackId)) {
      if (__DEV__) eff.onTrigger?.(extend({effect: eff}, debuggerEventExtraInfo))

      eff.trigger() // NOOP
      if (
        (!eff._runnings || eff.allowRecurse) &&
        eff._dirtyLevel !== DirtyLevels.MaybeDirty_ComputedSideEffect
      ) {
        eff._shouldSchedule = false
        // 加入待运行调度队列，不重复
        if (eff.scheduler) queueEffectSchedulers.add(eff.scheduler)
      }
    }
  }
  resumeScheduling() // -- 通过 scheduler 运行回调函数
}

/**
 * 批量修改，一次提交
 * @template T
 * @param {() => T} cb
 * @returns {T}
 */
function batch(cb) {
  if (batchDepth > 0) return cb()

  pauseScheduling()
  try {
    return cb()
  } finally {
    resumeScheduling()
  }
}

export {batch, activeEffect, shouldTrack, pauseScheduleStack}
