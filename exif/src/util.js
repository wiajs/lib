const MARKER_2_SOS = 0xda; // ff da
const MARKER_2_COMMENT = 0xfe; // ff fe
const MARKER_2_APP0 = 0xe0; // ff e0
const MARKER_2_APP15 = 0xef; // ff ef
const MARKER_2_SOF0 = 0xc0; // ff c0
const MARKER_2_SOF2 = 0xc2; // ff c2
const MARKER_2_DHT = 0xc4; // ff c4
const MARKER_2_DQT = 0xdb; // ff db
const MARKER_2_DRI = 0xdd; // ff dd

const BYTE = 1;
const ASCII = 2;
const SHORT = 3;
const LONG = 4;
const RATIONAL = 5;
const SBYTE = 6;
const UNDEFINED = 7;
const SSHORT = 8;
const SLONG = 9;
const SRATIONAL = 10;
const FLOAT = 11;
const DOUBLE = 12;
const IFD = 13;

let _logDesc = '';

const tagKeys = new Map();
const tagValues = new Map();

class Dictionary extends Map {
  get tagKeys() {
    if (!this.allKeys) this.allKeys = Array.from(this.keys());
    return this.allKeys;
  }

  get tagValues() {
    if (!this.allValues) this.allValues = Array.from(this.values());
    return this.allValues;
  }
}

const isDefined = val => val !== undefined;

function isAppMarker(marker2) {
  return marker2 >= MARKER_2_APP0 && marker2 <= MARKER_2_APP15;
}

function isJpgMarker(marker2) {
  return (
    marker2 === MARKER_2_SOF0 ||
    marker2 === MARKER_2_SOF2 ||
    marker2 === MARKER_2_DHT ||
    marker2 === MARKER_2_DQT ||
    marker2 === MARKER_2_DRI ||
    marker2 === MARKER_2_SOS ||
    marker2 === MARKER_2_COMMENT
  );
}

const hasBuffer = !!Buffer;
const arrayToCharCode = arr => String.fromCharCode.apply(null, arr);

const utf8decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : undefined;

function uint8ToString(uint8array) {
  if (utf8decoder) return utf8decoder.decode(uint8array);
  else if (hasBuffer) return Buffer.from(uint8array).toString('utf8');
  else return decodeURIComponent(escape(arrayToCharCode(uint8array)));
}

// NOTE: EXIF strings are ASCII encoded, but since ASCII is subset of UTF-8
//       we can safely use it along with TextDecoder API.
function toAsciiString(arg) {
  if (typeof arg !== 'string') return uint8ArrayToUtf8String(arg);
  else return arg;
}

// normalizes and sanitizes string for output. removes null termination. returns undefined if its empty.
function normalizeString(str) {
  // remove remaining spaces (need to be after null termination!)
  str = removeNull(str).trim();
  return str === '' ? undefined : str;
}

function removeNull(str) {
  while (str.endsWith('\0')) str = str.slice(0, -1);
  return str;
}

function getTypedArray(type) {
  switch (type) {
    case BYTE:
      return Uint8Array;
    case SHORT:
      return Uint16Array;
    case LONG:
      return Uint32Array;
    case RATIONAL:
      return Array;
    case SBYTE:
      return Int8Array;
    case SSHORT:
      return Int16Array;
    case SLONG:
      return Int32Array;
    case SRATIONAL:
      return Array;
    case FLOAT:
      return Float32Array;
    case DOUBLE:
      return Float64Array;
    default:
      return Array;
  }
}

function ConvertDMSToDD(degrees, minutes, seconds, direction) {
  var dd = degrees + minutes / 60 + seconds / (60 * 60);
  if (direction === 'S' || direction === 'W') dd *= -1;
  return dd;
}

function createDictionary(group, key, entries) {
  //let dict = new Dictionary(entries)
  let dict = new Dictionary();
  // ie doesnt support constructor initialization
  for (let [key, val] of entries) dict.set(key, val);
  if (Array.isArray(key)) for (let k of key) group.set(k, dict);
  else group.set(key, dict);
  return dict;
}

function isEmpty(arg) {
  if (arg === undefined) return true;
  if (arg instanceof Map) return arg.size === 0;
  else return Object.values(arg).filter(isDefined).length === 0;
}

/**
 * throw Error
 * @param {*} msg
 */
function err(msg) {
  const e = new Error(msg);
  delete e.stack;
  throw e;
}

/**
 * 日志
 * @param  {...any} args
 */
function log(...args) {
  const desc = args.at(-1);
  if (typeof desc === 'string') _logDesc = desc;
  console.log(...args);
}

/**
 * @param  {...any} args
 */
log.err = (...args) => {
  const desc = args.at(-1);
  if (typeof desc === 'string') _logDesc = desc;
  if (args[0].message) args[0] = args[0].message;
  console.error(...args);
};

export {
  tagKeys,
  tagValues,
  log,
  err,
  isAppMarker,
  isJpgMarker,
  uint8ToString,
  toAsciiString,
  normalizeString,
  getTypedArray,
  ConvertDMSToDD,
  isEmpty,
  createDictionary,
};
