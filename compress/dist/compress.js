/*!
  * wia compress v1.2.2
  * (c) 2024-2024 Sibyl Yu and contributors
  * Released under the MIT License.
  */
(function (global, factory) {
  typeof exports === 'object' && typeof module !== 'undefined' ? module.exports = factory() :
  typeof define === 'function' && define.amd ? define(factory) :
  (global = typeof globalThis !== 'undefined' ? globalThis : global || self, global.Compress = factory());
})(this, (function () { 'use strict';

  /**
   * Check if the given value is a positive number.
   * @param {*} value - The value to check.
   * @returns {boolean} Returns `true` if the given value is a positive number, else `false`.
   */ const isPositive = (value)=>value > 0 && value < Infinity;
  /**
   * Check if the given orientation is a 90 degree.
   * @param {number} orientation - The orientation to check.
   * @returns {boolean} Returns `true` if the given value is a positive number, else `false`.
   */ const is90Degree = (orientation)=>orientation > 4 && orientation < 9;
  /**
   * Detect IOS device
   * see: https://stackoverflow.com/a/9039885
   * @returns {boolean} isIOS device
   */ function isIOS() {
      if (isIOS.cachedResult !== undefined) return isIOS.cachedResult;
      isIOS.cachedResult = [
          'iPad Simulator',
          'iPhone Simulator',
          'iPod Simulator',
          'iPad',
          'iPhone',
          'iPod'
      ].includes(navigator.platform) || // iPad on iOS 13 detection
      navigator.userAgent.includes('Mac') && typeof document !== 'undefined' && 'ontouchend' in document;
      return isIOS.cachedResult;
  }
  /**
   * getBrowserName
   * Extracts the browser name from the useragent.
   * ref: https://stackoverflow.com/a/26358856
   * @returns {string}
   */ function getBrowserName() {
      if (getBrowserName.cachedResult !== undefined) return getBrowserName.cachedResult;
      let browserName = BROWSER_NAME.ETC;
      const { userAgent } = navigator;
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
   */ function err(msg) {
      const e = new Error(msg);
      delete e.stack;
      throw e;
  }
  /**
   * 日志
   * @param {...any} args - params
   */ function log(...args) {
      let desc = args.at(-1);
      if (typeof desc === 'string') log.logDesc = desc;
      else if (log.logDesc) args.push(log.logDesc);
      console.log(...args);
  }
  /**
   * @param {...any} args
   */ log.err = (...args)=>{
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
   */ function loadImage(src) {
      return new Promise((resolve, reject)=>{
          const img = new Image();
          // Fix the `The operation is insecure` error (#57)
          if (window.navigator && /(?:iPad|iPhone|iPod).*?AppleWebKit/i.test(window.navigator.userAgent)) img.crossOrigin = 'anonymous';
          img.onload = ()=>resolve(img);
          img.onerror = (e)=>reject(e);
          img.src = src;
      });
  }
  /**
   * Get Exif information from the given array buffer.
   * Ignores range error when the image does not have correct Exif information
   * @param {ArrayBuffer} buffer - The array buffer to read.
   * @param {boolean} orientation - reset orientation
   * @returns {{buf:ArrayBuffer, orientation: number}} The read Exif information.
   */ function getExif(buffer, orientation = true) {
      /** @type {{buf:ArrayBuffer, orientation: number}} */ let R = {
          orientation: undefined,
          buf: null
      };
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
          for(; offset < buffer.byteLength; offset++){
              if (view.getUint8(offset) !== MARKER_1) continue; // 0xff
              // Reading uint8 instead of uint16 to prevent re-reading subsequent bytes.
              marker2 = view.getUint8(offset + 1);
              if (marker2 === MARKER_2_SOS) break; // SOS 0xffda
              // ffe0- ffef
              if (marker2 >= MARKER_2_APP0 && marker2 <= MARKER_2_APP15) {
                  // WE FOUND APP-N SEGMENT
                  length = view.getUint16(offset + 2);
                  if (view.getUint8(offset + 1) === 0xe1 && view.getUint32(offset + 4) === 0x45786966 && // 'Exif'
                  view.getUint16(offset + 8) === 0x0000) {
                      const tiffOffset = offset + 10; // TIFF_HEADER_LEN
                      let le;
                      switch(view.getUint16(tiffOffset)){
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
                          for(let i = 0; i < count; i++){
                              const tag = view.getUint16(start, le);
                              if (tag === TAG_ID_ORIENTATION) {
                                  if (view.getUint16(start + 2, le) !== TAG_TYPE_SHORT) err('Orientation type is invalid');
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
              } else if ([
                  0xc0,
                  0xc2,
                  0xc4,
                  0xdb,
                  0xdd,
                  0xfe
              ].includes(marker2)) {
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
   * Get the max sizes in a rectangle under the given aspect ratio.
   * @param {{aspect: number, width: number, height: number}} 原始宽高比，指定高度、宽度
   * @param {string} [type='none'] - The adjust type. 'none' | 'contain' | 'cover'
   * @returns {{height: number, width: number}} The result sizes.
   */ function getSize({ aspect, width, height }, type = 'none') {
      const isWidth = isPositive(width);
      const isHeight = isPositive(height);
      // 同时设置了宽高，contain 缩小，cover 放大
      if (isWidth && isHeight) {
          const w = height * aspect;
          if ((type === 'contain' || type === 'none') && w > width || type === 'cover' && w > width) {
              height = width / aspect; // 调整高度
          } else width = w; // 调整宽度
      } else if (isWidth) height = width / aspect; // 指定宽度，调整高度
      else if (isHeight) width = height * aspect; // 指定高度，调整宽度
      return {
          width,
          height
      };
  }
  const REGEXP_IMAGE_TYPE = /^image\/.+$/;
  /**
   * Check if the given value is a mime type of image.
   * @param {*} value - The value to check.
   * @returns {boolean} Returns `true` if the given is a mime type of image, else `false`.
   */ function isImageType(value) {
      return REGEXP_IMAGE_TYPE.test(value);
  }
  /**
   * get new Canvas and it's context
   * @param {number} width
   * @param {number} height
   * @returns {[HTMLCanvasElement | OffscreenCanvas, CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D]}
   */ function getCanvas(width, height, orientation = 1) {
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
      switch(orientation){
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
      }
      // ctx.fillStyle = '#fff'
      // ctx.fillRect(0, 0, width, height)
      return [
          canvas,
          ctx
      ];
  }
  /**
   * canvasToFile
   * @param {HTMLCanvasElement | OffscreenCanvas} canvas
   * @param {string} mimeType
   * @param {string} fileName
   * @param {number} lastModified
   * @param {number} [quality=1]
   * @returns {Promise<File | Blob>}
   */ async function canvasToFile(canvas, mimeType, fileName, lastModified, quality = 1) {
      let R;
      if (typeof OffscreenCanvas === 'function' && canvas instanceof OffscreenCanvas) {
          R = await canvas.convertToBlob({
              type: mimeType,
              quality
          });
          R.name = fileName;
          R.lastModified = lastModified;
      } else {
          R = new Promise((res, rej)=>{
              canvas.toBlob((blob)=>{
                  blob.name = fileName;
                  blob.lastModified = lastModified;
                  res(blob);
              }, mimeType, quality);
          });
      }
      return R;
  }

  const URL = window.URL || window.webkitURL;
  const AnotherCompress = window.Compress;
  const def = {
      debug: false,
      checkOrientation: true,
      retainExif: false,
      keepResolution: false,
      width: 0,
      height: 0,
      maxSize: 0,
      maxCount: 0,
      /**
     * Sets how the size of the image should be resized to the container
     * specified by the `width` and `height` options.
     * @type {string}
     */ resize: 'none',
      quality: 0.8,
      mimeType: 'image/jpeg',
      /** @type {(result: Blob) => void} */ success: null,
      /** @type {(ctx: CanvasRenderingContext2D, cvs: HTMLCanvasElement) => void} */ beforeDraw: null,
      /** @type {(ctx: CanvasRenderingContext2D, cvs: HTMLCanvasElement) => void} */ drew: null
  };
  /**
   * Creates a new image compressor.
   * @class
   */ class Compress {
      /**
     * 传入File or Blob，通过FileReader 生成 ArrayBuffer，通过URL.createObjectURL 生成 url
     * @param {File|Blob} file - The target image file for compressing.
     * @param {Object} [opts] - The options for compressing.
     */ constructor(file, opts){
          this.orientation = 1 // 正向，无需调整
          ;
          this.file = file;
          this.opt = {
              ...def,
              ...opts
          };
          this.aborted = false;
          this.result = null;
      }
      /**
     * 初始化图像数据
     * @returns
     */ async init() {
          let R;
          try {
              const _ = this;
              const { file, opt } = _;
              R = file;
              if (!isBlob(file)) err('The first argument must be a File or Blob object.');
              const mimeType = file.type;
              if (!isImageType(mimeType)) err('The first argument must be an image File or Blob object.');
              const isJPEGImage = mimeType === 'image/jpeg';
              const checkOrientation = isJPEGImage && opt.checkOrientation;
              const retainExif = isJPEGImage && opt.retainExif;
              if (checkOrientation || retainExif) {
                  const buf = await file.arrayBuffer();
                  let orientation = 1;
                  // Reset the orientation value to its default value 1
                  // as some iOS browsers will render image with its orientation
                  _.exif = getExif(buf, checkOrientation);
                  ({ orientation } = _.exif);
                  if (orientation > 1) {
                      _.orientation = orientation;
                      R = new Blob([
                          buf
                      ], {
                          type: mimeType
                      });
                  }
              }
          } catch (e) {
              log.err(e, 'init');
          }
          return R;
      }
      /**
     * 使用 Image 加载图像
     * @param {File|Blob} blob
     */ async load(blob) {
          const _ = this;
          try {
              if (isIOS() || [
                  BROWSER_NAME.DESKTOP_SAFARI,
                  BROWSER_NAME.MOBILE_SAFARI
              ].includes(getBrowserName())) throw new Error('Skip createImageBitmap ');
              _.image = await createImageBitmap(blob);
          } catch (e) {
              try {
                  _.image = await loadImage(URL.createObjectURL(blob));
              } catch (e2) {
                  log.err(e2, 'load');
                  throw e2;
              }
          }
      }
      async press() {
          let R;
          const _ = this;
          const { opt, file, image } = _;
          let { quality, mimeType } = opt;
          try {
              if (!image) {
                  const blob = await this.init();
                  await _.load(blob);
              }
              const { exif } = _; // wait img load
              let fileName = file.name;
              // jpg 压缩处理
              if (mimeType === 'image/jpeg' && file.type !== mimeType) fileName = fileName.replace(/\.\w+$/i, '.jpg');
              const maxCount = opt.maxCount || 10;
              const maxSize = opt.maxSize * 1024;
              log({
                  file,
                  type: file.type,
                  mimeType
              }, 'press');
              // drawFileInCanvas
              let cv = _.draw();
              let out = await canvasToFile(cv, mimeType, fileName, file.lastModified, quality);
              let size = out.size;
              // 限定最大尺寸
              if (maxSize && size > maxSize) {
                  let ctx, cv2;
                  for(let i = 0; i < maxCount; i++){
                      // 降低分辨率
                      const w = opt.keepResolution ? cv.width : cv.width * 0.9; // 0.95
                      const h = opt.keepResolution ? cv.height : cv.height * 0.9; // 0.95
                      // 分辨率改变
                      if (w !== cv.width || h !== cv.height) {
                          if (opt.debug) log({
                              newWidth: w,
                              newHeight: h,
                              quality
                          }, 'press');
                          [cv2, ctx] = getCanvas(w, h);
                          // 重新绘制
                          ctx.drawImage(cv, 0, 0, w, h);
                          cv.width = 0;
                          cv.height = 0;
                          cv = cv2;
                      }
                      // 降低质量
                      quality *= 0.9; // 0.95
                      // eslint-disable-next-line no-await-in-loop
                      out = await canvasToFile(cv, mimeType, fileName, file.lastModified, quality);
                      size = out.size;
                      log({
                          out,
                          count: i
                      }, 'press');
                      if (size <= maxSize) break;
                  }
                  cv.width = 0;
                  cv.height = 0;
              }
              if (out?.size < file.size) {
                  if (opt.retainExif && exif?.buf) {
                      out = new Blob([
                          out.slice(0, 2),
                          exif.buf,
                          out.slice(2)
                      ], {
                          type: mimeType
                      });
                      out.name = fileName;
                  }
                  const date = new Date();
                  out.lastModified = date.getTime();
                  out.lastModifiedDate = date;
                  _.result = out;
                  if (opt.success) opt.success.call(_, out);
                  R = out;
              } else R = file;
          } catch (e) {
              log.err(e, 'press');
          }
          return R;
      }
      /**
     * draw imge to canvas
     * @returns {HTMLCanvasElement | OffscreenCanvas}
     */ draw() {
          let R;
          const _ = this;
          try {
              const { opt, image, orientation } = _;
              let { naturalWidth, naturalHeight } = image;
              let { width, height, mimeType } = opt; // 指定宽高
              // 设置的视觉数据（竖拍）改为原始数据
              if (is90Degree(orientation)) [width, height] = [
                  height,
                  width
              ];
              const aspect = naturalWidth / naturalHeight; // 原始宽高比
              let w = naturalWidth;
              let h = naturalHeight;
              const params = [];
              // 按指定尺寸比例裁剪
              if (width && height) {
                  // 改变了宽高比
                  if (opt.resize === 'cover') {
                      let srcW = w;
                      let srcH = h;
                      // 按新比例计算原图宽高
                      ({ width: srcW, height: srcH } = getSize({
                          aspect: width / height,
                          width: w,
                          height: h
                      }, opt.resize));
                      const srcX = (w - srcW) / 2;
                      const srcY = (h - srcH) / 2;
                      // 裁剪原图
                      params.push(srcX, srcY, srcW, srcH);
                      w = width;
                      h = height;
                  } else ({ width: w, height: h } = getSize({
                      aspect,
                      width,
                      height
                  }, 'contain'));
              } else if (width) {
                  w = width;
                  h = w / aspect;
              } else if (height) {
                  h = height;
                  w = h * aspect;
              }
              const [cv, ctx] = getCanvas(w, h, orientation);
              ctx.fillStyle = mimeType === 'image/jpeg' ? '#fff' : 'transparent';
              ctx.fillRect(0, 0, w, h); // 背景色
              if (opt.beforeDraw) opt.beforeDraw.call(_, ctx, cv);
              if (_.aborted) return;
              ctx.drawImage(image, 0, 0, w, h);
              if (opt.drew) opt.drew.call(_, ctx, cv);
              R = cv;
          } catch (e) {
              log.err(e, 'draw');
          }
          return R;
      }
      fail(err) {
          const { opt } = this;
          if (opt.error) {
              opt.error.call(this, err);
          } else {
              throw err;
          }
      }
      abort() {
          if (!this.aborted) {
              this.aborted = true;
              if (!this.image.complete) {
                  this.image.onload = null;
                  this.image.onabort();
              } else {
                  this.fail(new Error('The compression process has been aborted.'));
              }
          }
      }
      /**
     * Get the no conflict compressor class.
     * @returns {Compressor} The compressor class.
     */ static noConflict() {
          window.Compress = AnotherCompress;
          return Compress;
      }
      /**
     * Change the default options.
     * @param {Object} opts - The new default options.
     */ static setDefaults(opts) {
          Object.assign(def, opts);
      }
  }

  return Compress;

}));
