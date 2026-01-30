// WARNING: In .tif files, exif can be before ifd0
// - namely issue-metadata-extractor-152.tif offsets are: EXIF 2468122, IFD0 2468716, GPS  2468550
import {
  log,
  err,
  isAppMarker,
  isJpgMarker,
  uint8ToString,
  normalizeString,
  getTypedArray,
  ConvertDMSToDD,
  isEmpty,
} from './util.js';

const JPEG_SOI = 0xffd8;
const TIFF_LITTLE_ENDIAN = 0x4949;
const TIFF_BIG_ENDIAN = 0x4d4d;
const MARKER_1 = 0xff;
const MARKER_2_SOS = 0xda; // ff da

const TIFF_HEADER_LEN = 10;

const TAG_IFD_EXIF = 0x8769;
const TAG_IFD_GPS = 0x8825;
const TAG_IFD_INTEROP = 0xa005;

const TAG_MAKERNOTE = 0x927c;
const TAG_USERCOMMENT = 0x9286;
const TAG_XMP = 0x02bc;
const TAG_IPTC = 0x83bb;
const TAG_PHOTOSHOP = 0x8649;
const TAG_ICC = 0x8773;
const TAG_GPS_LATREF = 0x0001;
const TAG_GPS_LAT = 0x0002;
const TAG_GPS_LONREF = 0x0003;
const TAG_GPS_LON = 0x0004;
const TAG_ORIENTATION = 0x0112;

const TAG_FILESOURCE = 0xa300;
const TAG_SCENETYPE = 0xa301;

const MALFORMED = 'Malformed EXIF data';

const THUMB_OFFSET = 0x0201;
const THUMB_LENGTH = 0x0202;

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

const SIZE_LOOKUP = [
  undefined, // nothing at index 0
  1, // BYTE      - 8-bit unsigned integer
  1, // ASCII     - 8-bit bytes w/ last byte null
  2, // SHORT     - 16-bit unsigned integer
  4, // LONG      - 32-bit unsigned integer
  8, // RATIONAL  - 64-bit unsigned fraction of two 32-bit unsigned integers
  1, // SBYTE     - 8-bit signed integer
  1, // UNDEFINED - 8-bit untyped data
  2, // SSHORT    - 16-bit signed integer
  4, // SLONG     - 32-bit signed integer
  8, // SRATIONAL - 64-bit signed fraction of two 32-bit signed integers
  4, // FLOAT,    - 32-bit IEEE floating point
  8, // DOUBLE    - 64-bit IEEE floating point
  // https://sno.phy.queensu.ca/~phil/exiftool/standards.html
  4, // IFD (sometimes used instead of 4 LONG)
];

const def = {
  // Removes IFD pointers and other artifacts (useless for user) from output.
  sanitize: true,
  ifd0: {
    enabled: true,
    skip: new Set(),
    pick: new Set(),
    deps: new Set(), // tags required by other blocks or segments (IFD pointers, makernotes)
  },
  ifd1: {
    enabled: true,
    skip: new Set(),
    pick: new Set(),
    deps: new Set(), // tags required by other blocks or segments (IFD pointers, makernotes)
  },
  exif: {
    enabled: true,
    skip: new Set(),
    pick: new Set(),
    deps: new Set(), // tags required by other blocks or segments (IFD pointers, makernotes)
  },
  gps: {
    enabled: true,
    skip: new Set(),
    pick: new Set(),
    deps: new Set(), // tags required by other blocks or segments (IFD pointers, makernotes)
  },
};

// jpg wraps tiff into app1 segment.
export default class Exif {
  // TODO: future API
  // tagsOutsideChunk = []

  /** @type {DataView} */
  chunk;

  /** @type {boolean} */
  le;

  /** @type {boolean} */
  headerParsed;

  /** @type {boolean} */
  ifd1Parsed;

  /** @type {Map} */
  ifd0;

  /** @type {Map} */
  ifd1;

  /** @type {Map} */
  exif;

  /** @type {Map} */
  gps;

  /**
   *
   * @param {ArrayBuffer} buf
   * @param {*} opts
   */
  constructor(buf, opts = {}) {
    // BufferView instance of the segment chunk. Possibly a subview of the same memory shared with this.file
    this.file = new DataView(buf);
    const opt = {...def, ...opts}; // todo: rename to this.options
    opt.ifd0.enabled = opts.ifd0 ?? def.ifd0.enabled;

    // XMP, IPTC can ICC can be stored as a tag in TIFF (in .tif files).
    // This method adds them to skip list if these segments are not requested.
    // Also applies to MakerNote and UserComment
    opt.exif.skip.add(TAG_MAKERNOTE);
    opt.exif.skip.add(TAG_USERCOMMENT);
    // segments that can be stored as tags (but only?? in .tiff)
    // note: not adding as deps because that is requested only in .tif file parser
    opt.ifd0.skip.add(TAG_XMP);
    opt.ifd0.skip.add(TAG_IPTC);
    opt.ifd0.skip.add(TAG_ICC);

    this.opt = opt;

    const seg = this.getSeg();
    if (seg.chunk) this.chunk = seg.chunk;
  }

  parse() {
    let R;

    const _ = this;
    const {opt} = _;

    try {
      if (_.chunk) {
        _.parseHeader();

        // WARNING: In .tif files, exif can be before ifd0
        // (issue-metadata-extractor-152.tif has: EXIF 2468122, IFD0 2468716)
        if (opt.ifd0.enabled) _.parseIfd0(); // APP1 - IFD0
        if (opt.exif.enabled) _.parseExif(); // APP1 - EXIF IFD
        if (opt.gps.enabled) _.parseGps(); // APP1 - GPS IFD
        if (opt.ifd1.enabled) _.parseIfd1(); // APP1 - IFD1

        // const {ifd0, ifd1, exif, gps} = _;
        // log({ifd0, ifd1, exif, gps}, 'parse');

        R = _.createOutput();
      }
    } catch (e) {
      log.err(e, 'parse');
    }
    return R;
  }

  createOutput() {
    /** @type {*} */
    let R = {};

    const _ = this;
    const {opt} = _;
    try {
      let block, blockOutput;
      // eslint-disable-next-line
      for (let blockKey of ['ifd0', 'ifd1', 'exif', 'gps']) {
        block = _[blockKey];
        if (isEmpty(block)) continue;

        blockOutput = Object.fromEntries(block);

        if (opt.mergeOutput) {
          // NOTE: Not assigning thumbnail because it contains the same tags as ifd0.
          if (blockKey === 'ifd1') continue;
          Object.assign(R, blockOutput);
        } else {
          R[blockKey] = blockOutput;
        }
      }
    } catch (e) {
      log.err(e, 'createOutput');
    }
    return R;
  }

  parseIfd0() {
    const _ = this;

    if (_.ifd0) return;

    const {opt, chunk, file, le} = _;

    // Read the IFD0 segment with basic info about the image
    // (width, height, maker, model and pointers to another segments)
    const ifd0Offset = chunk.getUint32(4, le);

    if (ifd0Offset < 8) err(MALFORMED);

    _.ifd0Offset = ifd0Offset;
    // Parse IFD0 block.
    const ifd0 = _.parseBlock(ifd0Offset, 'ifd0');

    // Cancel if the ifd0 is empty (imaged created from scratch in photoshop).
    if (ifd0.size === 0) return;

    // Store offsets of other blocks in the TIFF segment.
    _.exifOffset = ifd0.get(TAG_IFD_EXIF);
    _.interopOffset = ifd0.get(TAG_IFD_INTEROP);
    _.gpsOffset = ifd0.get(TAG_IFD_GPS);

    _.xmp = ifd0.get(TAG_XMP);
    _.iptc = ifd0.get(TAG_IPTC);
    _.icc = ifd0.get(TAG_ICC);
    // this.photoshop     = ifd0.get(0x8649)
    // IFD0 segment also contains offset pointers to another segments deeper within the EXIF.
    if (opt.sanitize) {
      ifd0.delete(TAG_IFD_EXIF);
      ifd0.delete(TAG_IFD_INTEROP);
      ifd0.delete(TAG_IFD_GPS);
      ifd0.delete(TAG_XMP);
      ifd0.delete(TAG_IPTC);
      ifd0.delete(TAG_ICC);
    }
    return ifd0;
  }

  // EXIF block of TIFF of APP1 segment
  // 0x8769
  parseExif() {
    const _ = this;

    if (_.exif) return;

    const {opt, chunk, file, le} = _;

    if (!_.ifd0) _.parseIfd0();

    if (_.exifOffset === undefined) return;

    const exif = this.parseBlock(_.exifOffset, 'exif');

    if (!_.interopOffset) _.interopOffset = exif.get(TAG_IFD_INTEROP);
    if (opt.sanitize) {
      exif.delete(TAG_IFD_INTEROP);
      exif.delete(TAG_MAKERNOTE);
      exif.delete(TAG_USERCOMMENT);
    }
    this.unpack(exif, TAG_FILESOURCE);
    this.unpack(exif, TAG_SCENETYPE);

    return exif;
  }

  unpack(map, key) {
    let value = map.get(key);
    if (value && value.length === 1) map.set(key, value[0]);
  }

  // GPS block of TIFF of APP1 segment
  // 0x8825
  parseGps() {
    const _ = this;
    if (_.gps) return;

    if (!_.ifd0) this.parseIfd0();
    if (_.gpsOffset === undefined) return;

    const gps = _.parseBlock(this.gpsOffset, 'gps');
    if (gps && gps.has(TAG_GPS_LAT) && gps.has(TAG_GPS_LON)) {
      // TODO: assign this to this.translated or this.output when blocks are broken down to separate classes
      gps.set('latitude', ConvertDMSToDD(...gps.get(TAG_GPS_LAT), gps.get(TAG_GPS_LATREF)));
      gps.set('longitude', ConvertDMSToDD(...gps.get(TAG_GPS_LON), gps.get(TAG_GPS_LONREF)));
    }

    return gps;
  }

  // THUMBNAIL block of TIFF of APP1 segment
  // parsing this block is skipped when mergeOutput is true because thumbnail block contains with the same tags like ifd0 block
  // and one would override the other.
  parseIfd1(force = false) {
    const _ = this;
    if (_.ifd1 || _.ifd1Parsed) return;

    const {opt, chunk, le} = _;
    let {ifd0Offset} = _;

    if (opt.mergeOutput && !force) return;

    ifd0Offset = ifd0Offset ?? _.chunk.getUint32(4, le);
    const ifd0Entries = chunk.getUint16(ifd0Offset);
    const temp = ifd0Offset + 2 + ifd0Entries * 12;
    // IFD1 offset is number of bytes from start of TIFF header where thumbnail info is.
    _.ifd1Offset = chunk.getUint32(temp, le);

    if (_.ifd1Offset > 0) {
      _.parseBlock(_.ifd1Offset, 'ifd1');
      _.ifd1Parsed = true;
    }

    return _.ifd1;
  }

  // THUMBNAIL buffer of TIFF of APP1 segment
  getThumbnail() {
    let R;
    const _ = this;
    try {
      if (!_.headerParsed) _.parseHeader();
      if (!_.ifd1Parsed) _.parseIfd1(true);
      if (_.ifd1 === undefined) return;

      // TODO: replace 'ThumbnailOffset' & 'ThumbnailLength' by raw keys (when tag dict is not included)
      const offset = _.ifd1.get(THUMB_OFFSET);
      const length = _.ifd1.get(THUMB_LENGTH);
      R = _.getUint8Array(offset, length);
    } catch (e) {
      log.err(e, 'getThumbnail');
    }

    return R;
  }

  /**
   *
   * @param {number} offset
   * @param {*} blockKey
   * @returns
   */
  parseBlock(offset, blockKey) {
    const block = new Map();
    // @ts-ignore
    this[blockKey] = block;
    this.parseTags(offset, blockKey, block);
    return block;
  }

  /**
   * 获取图片文件标记区
   * @returns {{chunk: DataView, jpeg: *[]}}
   */
  getSeg() {
    /**
     * @type {{chunk: DataView, jpeg: *[]}}
     */
    const R = {chunk: null, jpeg: []};

    const _ = this;
    const {opt, file} = _;

    try {
      const marker = file.getUint16(0);
      log({marker}, 'getSegments');
      if (marker !== JPEG_SOI) return;

      // TLDR: Make space for MARKER and LENGTH.
      // Don't read right till end. If the last byte is marker, then length is out of bounds and crashes.
      const end = file.byteLength - 2;
      let marker2, length;
      let offset = 0;
      for (; offset < end; offset++) {
        if (file.getUint8(offset) !== MARKER_1) continue;

        // Reading uint8 instead of uint16 to prevent re-reading subsequent bytes.
        marker2 = file.getUint8(offset + 1);
        if (isAppMarker(marker2)) {
          // WE FOUND APP-N SEGMENT
          length = file.getUint16(offset + 2);
          // tiff
          if (
            file.getUint8(offset + 1) === 0xe1 &&
            file.getUint32(offset + 4) === 0x45786966 && // 'Exif'
            file.getUint16(offset + 8) === 0x0000
          ) {
            // known and parseable segment found\
            const pos = _.findPosition(offset);
            R.chunk = new DataView(file.buffer, pos.start, pos.size);
            break;
          }
          offset += length + 1;
        } else if (isJpgMarker(marker2)) {
          // WE FOUND JPEG FILE STRUCTURE SEGMENT
          length = file.getUint16(offset + 2);
          // Compressed data follows after SOS. SOS marker does not have (useful) length bytes.
          // Lot of FF00 follows but those do not have length either. We can stop reading here.
          if (marker2 === MARKER_2_SOS) break;
          if (opt.recordJpegSeg) R.jpeg.push({offset, length, marker: marker2});
          offset += length + 1;
        }
      }
    } catch (e) {}

    return R;
  }

  /**
   *
   * offset + length === end  |  begining and end of the whole segment, including the segment header 0xFF 0xEn + two lenght bytes.
   * start  + size   === end  |  begining and end of parseable content
   * @param {number} offset
   * @returns {{offset: number, length: number, headerLength: number, start: number, size: number, end: number}}
   */
  findPosition(offset) {
    // length at offset+2 is the size of APPn content plus the two appN length bytes.
    // it does not include te appN 0xFF 0xEn marker.
    const length = this.file.getUint16(offset + 2) + 2;
    const headerLength = TIFF_HEADER_LEN;
    const start = offset + headerLength;
    const size = length - headerLength;
    const end = start + size;

    return {offset, length, headerLength, start, size, end};
  }

  /**
   * 解析头部
   */
  parseHeader() {
    const _ = this;
    try {
      // Detect endian 11th byte of TIFF (1st after header)
      const byteOrder = _.chunk.getUint16(0);

      if (byteOrder === TIFF_LITTLE_ENDIAN) _.le = true; // little endian
      else if (byteOrder === TIFF_BIG_ENDIAN) _.le = false; // big endian
      else err('Invalid EXIF data: expected byte order marker (0x4949 or 0x4D4D).');

      if (_.le !== undefined) _.headerParsed = true;
    } catch (e) {
      log.err(e, 'parseHeader');
    }
  }

  /**
   *
   * @param {*} offset
   * @param {*} blockKey
   * @param {*} block
   * @returns
   */
  parseTags(offset, blockKey, block = new Map()) {
    const _ = this;
    const {opt, chunk, le} = _;
    let {pick, skip} = opt[blockKey];

    pick = new Set(pick); // clone data from options because we will modify it here
    const onlyPick = pick.size > 0;
    const nothingToSkip = skip.size === 0;
    const entriesCount = chunk.getUint16(offset, le);
    offset += 2;
    for (let i = 0; i < entriesCount; i++) {
      const tag = this.chunk.getUint16(offset, le);
      if (onlyPick) {
        if (pick.has(tag)) {
          // We have a list only of tags to pick, this tag is one of them, so read it.
          block.set(tag, _.parseTag(offset, tag, blockKey));
          pick.delete(tag);
          if (pick.size === 0) break;
        }
      } else if (nothingToSkip || !skip.has(tag)) {
        // We're not limiting what tags to pick. Also this tag is not on a blacklist.
        block.set(tag, _.parseTag(offset, tag, blockKey));
      }
      offset += 12;
    }
    return block;
  }

  /**
   *
   * @param {number} offset
   * @param {*} tag
   * @param {*} blockKey
   * @returns
   */
  parseTag(offset, tag, blockKey) {
    let R;
    try {
      const _ = this;
      const {chunk, le} = _;

      const type = chunk.getUint16(offset + 2, le);
      const valueCount = chunk.getUint32(offset + 4, le);
      const valueSize = SIZE_LOOKUP[type];
      const totalSize = valueSize * valueCount;
      if (totalSize <= 4) offset += 8;
      else offset = chunk.getUint32(offset + 8, le);

      if (type < BYTE || type > IFD)
        err(
          `Invalid TIFF value type. block: ${blockKey.toUpperCase()}, tag: ${tag.toString(
            16
          )}, type: ${type}, offset ${offset}`
        );

      if (offset > chunk.byteLength) {
        // TODO: future API
        err(
          `Invalid TIFF value offset. block: ${blockKey.toUpperCase()}, tag: ${tag.toString(
            16
          )}, type: ${type}, offset ${offset} is outside of chunk size ${chunk.byteLength}`
        );
      }

      if (type === BYTE) R = _.getUint8Array(offset, valueCount);
      // ascii strings, array of 8bits/1byte values.
      else if (type === ASCII) {
        const arr = _.getUint8Array(offset, valueCount);
        const str = uint8ToString(arr);
        R = normalizeString(str);
      }
      // undefined/buffers of 8bit/1byte values.
      else if (type === UNDEFINED)
        // type 7
        R = _.getUint8Array(offset, valueCount);
      else if (valueCount === 1) {
        // Now that special cases are solved, we can return the normal uint/int value(s).
        // Return single value.
        R = this.parseTagValue(type, offset);
      } else {
        // Return array of values.
        const ArrayType = getTypedArray(type);
        const arr = new ArrayType(valueCount);
        // rational numbers are stored as two integers that we divide when parsing.
        const offsetIncrement = valueSize;
        for (let i = 0; i < valueCount; i++) {
          arr[i] = this.parseTagValue(type, offset);
          offset += offsetIncrement;
        }
        R = arr;
      }
    } catch (e) {
      log.err(e, 'parseTag');
    }

    return R;
  }

  parseTagValue(type, offset) {
    const {chunk, le} = this;

    switch (type) {
      case BYTE:
        return chunk.getUint8(offset);
      case SHORT:
        return chunk.getUint16(offset, le);
      case LONG:
        return chunk.getUint32(offset);
      case RATIONAL:
        return chunk.getUint32(offset, le) / chunk.getUint32(offset + 4, le);
      case SBYTE:
        return chunk.getInt8(offset);
      case SSHORT:
        return chunk.getInt16(offset, le);
      case SLONG:
        return chunk.getInt32(offset, le);
      case SRATIONAL:
        return chunk.getInt32(offset, le) / chunk.getInt32(offset + 4, le);
      case FLOAT:
        return chunk.getFloat32(offset, le);
      case DOUBLE:
        return chunk.getFloat64(offset, le);
      case 13:
        return chunk.getUint32(offset, le);
      default:
        err(`Invalid tiff type ${type}`);
    }
  }

  getUint8Array(offset, length) {
    return new Uint8Array(this.chunk.buffer, this.chunk.byteOffset + offset, length);
  }
}
