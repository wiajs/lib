/** @typedef {import("./effect").Effect} Effect */
/** @typedef {import("./computed").ComputedRefImpl} ComputedRefImpl */

/** @typedef {Map<Effect, number> & {cleanup: () => void, computed?: ComputedRefImpl<any>}} Dep */

/**
 * 创建对象属性与回调函数关联map
 * @param {() => void} cleanup
 * @param {ComputedRefImpl} [computed]
 * @returns {Dep} 属性与回调函数关联map
 */
export const createDep = (cleanup, computed) => {
  const dep = /** @type {Dep} */ (new Map())
  dep.cleanup = cleanup
  dep.computed = computed
  return dep
}
