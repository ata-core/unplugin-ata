// Values that are not plain JSON, for test/zod-odd-values.test.js. Each is
// made anew per call, from a document the schema takes.
const own = (o) => Object.assign({}, o)
const put = (to, o) => { for (const k of Object.keys(o)) Object.defineProperty(to, k, { value: o[k], enumerable: true, configurable: true, writable: true }); return to }
const answering = (o, has) => new Proxy({}, { get: (t, k) => typeof k === 'string' && Object.hasOwn(o, k) ? o[k] : Reflect.get(t, k), ...(has ? { has: (t, k) => Object.hasOwn(o, k) || k in t } : {}) })
const getters = (o) => Object.defineProperties({}, Object.fromEntries(Object.keys(o).map((k) => [k, { get: () => o[k], enumerable: true, configurable: true }])))
const each = (o, f) => Object.fromEntries(Object.keys(o).map((k) => ['field ' + JSON.stringify(k) + ' ' + f.name, () => f(own(o), k)]))
const without = (o, k) => { delete o[k]; return o }
const fields = (o) => ({
  ...each(o, function missing (d, k) { return without(d, k) }),
  ...each(o, function undefined_ (d, k) { d[k] = undefined; return d }),
  ...each(o, function null_ (d, k) { d[k] = null; return d }),
  ...each(o, function inherited (d, k) { const v = d[k]; return Object.assign(Object.create({ [k]: v }), without(d, k)) }),
  ...each(o, function inherited_wrong (d, k) { return Object.assign(Object.create({ [k]: Symbol('no') }), without(d, k)) }),
  ...each(o, function hidden (d, k) { const v = d[k]; return Object.defineProperty(without(d, k), k, { value: v, enumerable: false, configurable: true, writable: true }) }),
  ...each(o, function getter (d, k) { const v = d[k]; return Object.defineProperty(without(d, k), k, { get: () => v, enumerable: true, configurable: true }) }),
  ...each(o, function throwing (d, k) { return Object.defineProperty(without(d, k), k, { get () { throw new Error('read ' + k) }, enumerable: true, configurable: true }) }),
  ...each(o, function counting (d, k) { const v = d[k]; let n = 0; return Object.defineProperty(without(d, k), k, { get: () => n++ ? 'later ' + n : v, enumerable: true, configurable: true }) }),
  ...each(o, function boxed (d, k) { d[k] = Object(d[k]); return d }),
  ...each(o, function a_function (d, k) { d[k] = () => 1; return d }),
  ...each(o, function a_symbol (d, k) { d[k] = Symbol('s'); return d }),
  ...each(o, function a_bigint (d, k) { d[k] = 1n; return d }),
  ...each(o, function a_date (d, k) { d[k] = new Date(0); return d }),
  ...each(o, function a_proxy (d, k) { if (d[k] !== null && typeof d[k] === 'object') d[k] = new Proxy(d[k], {}); return d }),
})
export const values = (o) => ({
  plain: () => own(o),
  empty: () => ({}),
  'null prototype': () => Object.assign(Object.create(null), o),
  inherited: () => Object.create(o),
  'class instance': () => new (class Row { constructor () { Object.assign(this, o) } })(),
  'class getters': () => { class Row {} Object.defineProperties(Row.prototype, Object.getOwnPropertyDescriptors(getters(o))); return new Row() },
  'own getters': () => getters(o),
  frozen: () => Object.freeze(own(o)),
  'proxy over the value': () => new Proxy(own(o), {}),
  'proxy with ownKeys': () => new Proxy({}, { get: (t, k) => o[k], has: (t, k) => k in o, ownKeys: () => Reflect.ownKeys(o), getOwnPropertyDescriptor: (t, k) => Object.hasOwn(o, k) ? { value: o[k], enumerable: true, configurable: true, writable: true } : undefined }),
  'answering proxy': () => answering(o),
  'answering proxy with has': () => answering(o, true),
  'revoked proxy': () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy },
  'symbol key': () => ({ ...o, [Symbol.for('s')]: 1 }),
  'extra key': () => ({ zz: 1, ...o }),
  'hidden extra key': () => Object.defineProperty(own(o), 'zz', { value: 1 }),
  'inherited extra key': () => Object.assign(Object.create({ zz: 1 }), o),
  'own __proto__': () => JSON.parse('{"__proto__":{"zz":1}}') && Object.defineProperty(own(o), '__proto__', { value: { zz: 1 }, enumerable: true, configurable: true, writable: true }),
  'reversed keys': () => Object.fromEntries(Object.entries(o).reverse()),
  'an array': () => Object.assign([], o),
  'a map': () => new Map(Object.entries(o)),
  'an error': () => put(new Error('m'), o),
  'a function': () => put(() => 1, o),
  'a date': () => new Date(0), 'a string': () => 'a', null: () => null, undefined: () => undefined, 'a number': () => 1, NaN: () => NaN,
  ...fields(o),
})
const W = '👩‍👩‍👧'
export const texts = ['', 'a', 'ab', 'abc', 'abcd', 'abcde', '😀', '😀😀', '😀😀😀', 'e\u0301', 'e\u0301e\u0301', '\u00e9', W, '\ud83d', '\ude00', 'a\ud83d', '\ude00b', '\ud83d\ud83d', '\ude00\ud83d', '\ud83da\ude00', '\u200b', '\ufeff', '\ufeffab', '\u00a0ab\u00a0', '\u2028ab', '\u0085ab', '\u180eab', 'İ', 'ß', 'ﬁ', 'Σς', 'ab\u0000', '\u202eab']
