import {setTimeout as delay} from 'timers/promises'
import {log} from '@wiajs/util'
import {signal, batch, effect, effectScope, computed} from './index'
// import {reactive as signal, effect, effectScope, computed} from '@vue/reactivity'

// eff()
// compute()
computeSet()
// set()
// scopeStop()
// testBatch()
// value()
// setValue()

/**
 * 多次修改一次提交，触发一次effect
 */
async function testBatch() {
  // 测试effect函数
  const sig = signal({
    first: 'Walter',
    last: 'Yu',
  })

  effect(() => {
    const full = `${sig.first} ${sig.last}`
    log({full}, 'batch')
  })

  batch(() => {
    sig.first = 'Yan'
    sig.last = 'Zhou'
  })
}

/**
 * 简单变量，通过value读写
 */
async function value() {
  // 测试effect函数
  const sig1 = signal('Walter')
  const sig2 = signal('Yu')

  effect(() => {
    const full = `${sig1.value} ${sig2.value}`
    log({full}, 'value')
  })

  batch(() => {
    sig1.value = 'Yan'
    sig2.value = 'Zhou'
  })
}

/**
 * 更新信号量对象
 */
async function setValue() {
  // 测试effect函数
  let sig = signal({first: 'Walter', last: 'Yu'})

  effect(() => {
    const full = `${sig.first} ${sig.last}`
    log({full}, 'setValue')
  })

  sig = sig.setValue({first: 'Yan', last: 'Zhou'})
}

/**
 * scope 场景
 */
function scopeStop() {
  const scope = effectScope()
  const data = signal({counter: 0})
  setInterval(() => {
    data.counter++
  }, 1000)

  scope.run(() => {
    effect(() => console.log(`counter: ${data.counter}`))
  })
  scope.stop() // 停止 effect
}

/**
 *
 */
function eff() {
  // 测试effect函数
  const sig = signal({
    name: 'iphone',
    price: 5000,
    count: 3,
  })
  let total = 0

  effect(() => {
    total = sig.price * sig.count
    log({total}, 'eff')
  })

  sig.price = 4000
  log({total}, 'eff')

  sig.count = 2
  log({total}, 'eff')
}

function compute() {
  // 测试effect函数
  const sig = signal({
    name: 'iphone',
    price: 5000,
    count: 3,
  })

  const total = computed(() => {
    return sig.price * sig.count
  })

  log({total: total.value}, 'compute')

  sig.price = 3000
  log({total: total.value}, 'compute')

  sig.count = 2
  log({total: total.value}, 'compute')
}

function computeSet() {
  const sig = signal({
    firstName: 'Join',
    lastName: 'Doe',
    age: 16,
  })

  effect(() => {
    const {firstName, lastName} = sig
    log({firstName, lastName}, 'computeSet effect')
  })

  const fullName = computed({
    // getter
    get() {
      return sig.firstName + ' ' + sig.lastName
    },
    // setter
    set(newValue) {
      // 解构赋值语法
      ;[sig.firstName, sig.lastName] = newValue.split(' ')
    },
  })

  log({fullName: fullName.value}, 'computeSet')

  batch(() => (fullName.value = 'Walter Yu'))
}
