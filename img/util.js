/**
 * Check if the given value is a positive number.
 * @param {*} value - The value to check.
 * @returns {boolean} Returns `true` if the given value is a positive number, else `false`.
 */
const isPositive = value => value > 0 && value < Infinity;

/**
 * Check if the given orientation is a 90 degree.
 * @param {number} orientation - The orientation to check.
 * @returns {boolean} Returns `true` if the given value is a positive number, else `false`.
 */
const is90Degree = orientation => orientation > 4 && orientation < 9;

/**
 * Detect IOS device
 * see: https://stackoverflow.com/a/9039885
 * @returns {boolean} isIOS device
 */
function isIOS() {
  if (isIOS.cachedResult !== undefined) return isIOS.cachedResult;

  isIOS.cachedResult =
    ['iPad Simulator', 'iPhone Simulator', 'iPod Simulator', 'iPad', 'iPhone', 'iPod'].includes(
      navigator.platform
    ) ||
    // iPad on iOS 13 detection
    (navigator.userAgent.includes('Mac') &&
      typeof document !== 'undefined' &&
      'ontouchend' in document);
  return isIOS.cachedResult;
}

/**
 * getBrowserName
 * Extracts the browser name from the useragent.
 * ref: https://stackoverflow.com/a/26358856
 * @returns {string}
 */
function getBrowserName() {
  if (getBrowserName.cachedResult !== undefined) return getBrowserName.cachedResult;

  let browserName = BROWSER_NAME.ETC;
  const {userAgent} = navigator;
  if (/Chrom(e|ium)/i.test(userAgent)) {
    browserName = BROWSER_NAME.CHROME;
  } else if (/iP(ad|od|hone)/i.test(userAgent) && /WebKit/i.test(userAgent)) {
    browserName = BROWSER_NAME.IOS;
  } else if (/Safari/i.test(userAgent)) {
    browserName = BROWSER_NAME.DESKTOP_SAFARI;
  } else if (/Firefox/i.test(userAgent)) {
    browserName = BROWSER_NAME.FIREFOX;
  } else if (/MSIE/i.test(userAgent) || !!document.documentMode === true) {
    // IF IE > 10
    browserName = BROWSER_NAME.IE;
  }
  getBrowserName.cachedResult = browserName;
  return getBrowserName.cachedResult;
}

/**
 * throw Error
 * @param {string} msg - message
 */
function err(msg) {
  const e = new Error(msg);
  delete e.stack;
  throw e;
}

/**
 * 日志
 * @param {...any} args - params
 */
function log(...args) {
  let desc = args.at(-1);
  if (typeof desc === 'string') log.logDesc = desc;
  else if (log.logDesc) args.push(log.logDesc);

  console.log(...args);
}

/**
 * @param {...any} args
 */
log.err = (...args) => {
  const desc = args.at(-1);
  if (typeof desc === 'string') _logDesc = desc;
  if (args[0].message) args[0] = args[0].message;
  console.error(...args);
};

function isBlob(input) {
  if (typeof Blob === 'undefined') {
    return false;
  }

  return input instanceof Blob || Object.prototype.toString.call(input) === '[object Blob]';
}

/**
 * loadImage
 * @param {string} src
 * @returns {Promise<HTMLImageElement>}
 */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Fix the `The operation is insecure` error (#57)
    if (window.navigator && /(?:iPad|iPhone|iPod).*?AppleWebKit/i.test(window.navigator.userAgent))
      img.crossOrigin = 'anonymous';

    img.onload = () => resolve(img);
    img.onerror = e => reject(e);
    img.src = src;
  });
}

/**
 * Get Exif information from the given array buffer.
 * Ignores range error when the image does not have correct Exif information
 * @param {ArrayBuffer} buffer - The array buffer to read.
 * @param {boolean} orientation - reset orientation
 * @returns {{buf:ArrayBuffer, orientation: number}} The read Exif information.
 */
function getExif(buffer, orientation = true) {
  /** @type {{buf:ArrayBuffer, orientation: number}} */
  let R = {orientation: undefined, buf: null};

  try {
    const SOI = 0xffd8;
    const MARKER_1 = 0xff;
    const MARKER_2_SOS = 0xda; // ff da
    const MARKER_2_APP0 = 0xe0; // ff e0
    const MARKER_2_APP15 = 0xef; // ff ef

    const LITTLE_ENDIAN = 0x4949;
    const BIG_ENDIAN = 0x4d4d;
    const TAG_ID_ORIENTATION = 0x0112;
    const TAG_TYPE_SHORT = 3;

    const view = new DataView(buffer);
    let offset = 0;
    // Only handle JPEG image (start by 0xFFD8)
    if (view.getUint16(offset) !== SOI) err('not a valid JPEG');
    offset += 2;

    let marker2, length;
    for (; offset < buffer.byteLength; offset++) {
      if (view.getUint8(offset) !== MARKER_1) continue; // 0xff

      // Reading uint8 instead of uint16 to prevent re-reading subsequent bytes.
      marker2 = view.getUint8(offset + 1);
      if (marker2 === MARKER_2_SOS) break; // SOS 0xffda
      // ffe0- ffef
      if (marker2 >= MARKER_2_APP0 && marker2 <= MARKER_2_APP15) {
        // WE FOUND APP-N SEGMENT
        length = view.getUint16(offset + 2);
        if (
          view.getUint8(offset + 1) === 0xe1 &&
          view.getUint32(offset + 4) === 0x45786966 && // 'Exif'
          view.getUint16(offset + 8) === 0x0000
        ) {
          const tiffOffset = offset + 10; // TIFF_HEADER_LEN
          let le;
          switch (view.getUint16(tiffOffset)) {
            case LITTLE_ENDIAN:
              le = true;
              break;
            case BIG_ENDIAN:
              le = false;
              break;
            default:
              err('TIFF header contains invalid endian');
          }

          if (view.getUint16(tiffOffset + 2, le) !== 0x2a) err('Invalid version');

          // read and reset orientaion
          if (orientation) {
            const ifd0Offset = view.getUint32(tiffOffset + 4, le);
            let start = tiffOffset + ifd0Offset;
            const count = view.getUint16(start, le);
            start += 2;
            for (let i = 0; i < count; i++) {
              const tag = view.getUint16(start, le);
              if (tag === TAG_ID_ORIENTATION) {
                if (view.getUint16(start + 2, le) !== TAG_TYPE_SHORT)
                  err('Orientation type is invalid');

                if (view.getUint32(start + 4, le) !== 1) err('Orientation count is invalid');

                R.orientation = view.getUint16(start + 8, le);
                view.setUint16(start + 8, 1, le);
                break;
              }

              start += 12;
            }
          }

          // copy exif
          R.buf = buffer.slice(offset, offset + 2 + length);
          break;
        }

        offset += length + 1;
      } else if ([0xc0, 0xc2, 0xc4, 0xdb, 0xdd, 0xfe].includes(marker2)) {
        // JpgMarker SOF0 SOF2 DHT DQT DRI COMMENT
        length = view.getUint16(offset + 2);
        offset += length + 1;
      }
    }
  } catch (e) {
    console.error(`getExit exp:${e.message}`);
  }

  return R;
}

/**
 * Parse Exif Orientation value.
 * @param {number} orientation - The orientation to parse.
 * @returns {{degree: number, scaleX: number, scaleY: number}}} The parsed result.
 */
function getRotate(orientation) {
  let degree = 0;
  let scaleX = 1;
  let scaleY = 1;

  switch (orientation) {
    // Flip horizontal
    case 2:
      scaleX = -1;
      break;

    // Rotate left 180°
    case 3:
      degree = -180;
      break;

    // Flip vertical
    case 4:
      scaleY = -1;
      break;

    // Flip vertical and rotate right 90°
    case 5:
      degree = 90;
      scaleY = -1;
      break;

    // Rotate right 90°
    case 6:
      degree = 90;
      break;

    // Flip horizontal and rotate right 90°
    case 7:
      degree = 90;
      scaleX = -1;
      break;

    // Rotate left 90°
    case 8:
      degree = -90;
      break;

    default:
  }

  return {
    degree,
    scaleX,
    scaleY,
  };
}

/**
 * copy Exif information into the given array buffer.
 * @param {ArrayBuffer} buf - 源文件
 * @param {Blob} dst - 目标文件
 * @param {boolean} orientation - reset orientation
 * @returns {Blob} - 返回新的 blob
 */
function copyExif(buf, dst, orientation = true) {
  const exif = getExif(buf, orientation);
  return new Blob([dst.slice(0, 2), exif.buf, dst.slice(2)], {
    type: 'image/jpeg',
  });
}

/**
 * Get the max sizes in a rectangle under the given aspect ratio.
 * @param {{aspect: number, width: number, height: number}} 原始宽高比，指定高度、宽度
 * @param {string} [type='none'] - The adjust type. 'none' | 'contain' | 'cover'
 * @returns {{height: number, width: number}} The result sizes.
 */
function getSize({aspect, width, height}, type = 'none') {
  const isWidth = isPositive(width);
  const isHeight = isPositive(height);

  // 同时设置了宽高，原图比例不变，contain 缩小，cover 放大
  if (isWidth && isHeight) {
    const w = height * aspect;

    if (((type === 'contain' || type === 'none') && w > width) || (type === 'cover' && w < width)) {
      height = width / aspect; // 调整高度
    } else width = w; // 调整宽度
  } else if (isWidth) height = width / aspect; // 指定宽度，调整高度
  else if (isHeight) width = height * aspect; // 指定高度，调整宽度

  return {
    width,
    height,
  };
}

const REGEXP_IMAGE_TYPE = /^image\/.+$/;

/**
 * Check if the given value is a mime type of image.
 * @param {*} value - The value to check.
 * @returns {boolean} Returns `true` if the given is a mime type of image, else `false`.
 */
function isImageType(value) {
  return REGEXP_IMAGE_TYPE.test(value);
}

/**
 * get new Canvas and it's context
 * @param {number} width
 * @param {number} height
 * @returns {[HTMLCanvasElement | OffscreenCanvas, CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D]}
 */
function getCanvas(width, height, orientation = 1) {
  let canvas;
  let ctx;

  try {
    canvas = new OffscreenCanvas(width, height);
    ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('getContext of OffscreenCanvas returns null');
  } catch (e) {
    canvas = document.createElement('canvas');
    ctx = canvas.getContext('2d');
  }

  // 视觉宽高
  // set proper canvas dimensions before transform & export
  if (is90Degree(orientation)) {
    canvas.width = height;
    canvas.height = width;
  } else {
    canvas.width = width;
    canvas.height = height;
  }

  // transform context before drawing image
  switch (orientation) {
    case 2:
      ctx.transform(-1, 0, 0, 1, width, 0);
      break;
    case 3:
      ctx.transform(-1, 0, 0, -1, width, height);
      break;
    case 4:
      ctx.transform(1, 0, 0, -1, 0, height);
      break;
    case 5:
      ctx.transform(0, 1, 1, 0, 0, 0);
      break;
    case 6:
      ctx.transform(0, 1, -1, 0, height, 0);
      break;
    case 7:
      ctx.transform(0, -1, -1, 0, height, width);
      break;
    case 8:
      ctx.transform(0, -1, 1, 0, 0, width);
      break;
    default:
      break;
  }

  // ctx.fillStyle = '#fff'
  // ctx.fillRect(0, 0, width, height)
  return [canvas, ctx];
}

/**
 * canvasToFile
 * @param {HTMLCanvasElement | OffscreenCanvas} canvas
 * @param {string} mimeType
 * @param {string} fileName
 * @param {number} lastModified
 * @param {number} [quality=1]
 * @returns {Promise<File | Blob>}
 */
async function canvasToFile(canvas, mimeType, fileName, lastModified, quality = 1) {
  let R;

  if (typeof OffscreenCanvas === 'function' && canvas instanceof OffscreenCanvas) {
    R = await canvas.convertToBlob({type: mimeType, quality});
    R.name = fileName;
    R.lastModified = lastModified;
  } else {
    R = new Promise((res, rej) => {
      canvas.toBlob(
        blob => {
          blob.name = fileName;
          blob.lastModified = lastModified;
          res(blob);
        },
        mimeType,
        quality
      );
    });
  }

  return R;
}

/**
 * 画布转换为 blob 对象
 * @param {HTMLCanvasElement} canvas
 * @param {string} [mimeType='image/jpeg'] - The mime type of the Blob.
 * @param {number} [quality=1]
 * @returns
 */
function canvasToBlob(canvas, mimeType='image/jpeg', quality = 1) {
  return new Promise((res, rej) => {
    try {
      canvas.toBlob(blob => res(blob), mimeType, quality); // default 0.92
    } catch (ex) {
      rej(ex.message);
    }
  });
}


const REGEXP_DATA_URL_HEAD = /^data:.*,/;

/**
 * Transform Data URL to array buffer.
 * @param {string} dataURL - The Data URL to transform.
 * @returns {ArrayBuffer} The result array buffer.
 */
function urlToBuf(dataURL) {
  const base64 = dataURL.replace(REGEXP_DATA_URL_HEAD, '');
  const bstr = atob(base64);
  const buf = new ArrayBuffer(bstr.length);
  const uint8 = new Uint8Array(buf);

  forEach(uint8, (value, i) => {
    uint8[i] = bstr.charCodeAt(i);
  });

  return buf;
}

/**
 * Transform array buffer to Data URL.
 * @param {ArrayBuffer} buf - The array buffer to transform.
 * @param {string} mimeType - The mime type of the Data URL.
 * @returns {string} The result Data URL.
 */
function bufToUrl(buf, mimeType) {
  const blob = new Blob([buf], {type: mimeType});
  return URL.createObjectURL(blob);
}

export {
  getCanvas,
  canvasToFile,
  canvasToBlob,
  urlToBuf,
  bufToUrl,
  loadImage,
  isImageType,
  isPositive,
  is90Degree,
  isIOS,
  getBrowserName,
  getExif,
  getRotate,
  copyExif,
  getSize,
  isBlob,
  log,
  err,
};
