/**
 * Fork from https://github.com/fengyuanchen/compressorjs
 */

import {
  getCanvas,
  canvasToFile,
  loadImage,
  isBlob,
  isIOS,
  getBrowserName,
  getSize,
  isImageType,
  is90Degree,
  getExif,
  log,
  err,
} from '@wiajs/lib/img/util';

const URL = window.URL || window.webkitURL;
const AnotherCompress = window.Compress;

const def = {
  debug: false,
  checkOrientation: true, // rotate or flip the image automatically by Exif Orientation
  retainExif: false, // retain the image's Exif information after compressed
  keepResolution: false, // 保留分辨率
  width: 0, // The width of the output image.
  height: 0, // The height of the output image.
  maxSize: 0, // 最大尺寸
  maxCount: 10, // 最大处理次数

  /**
   * Sets how the size of the image should be resized to the container
   * specified by the `width` and `height` options.
   * @type {string}
   */
  resize: 'none', //  none|contain|cover'
  quality: 0.8, // The quality of the output image
  mimeType: 'image/jpeg', // The mime type of the output image

  /** @type {(result: Blob) => void} */
  success: null,

  /** @type {(ctx: CanvasRenderingContext2D, cvs: HTMLCanvasElement) => void} */
  beforeDraw: null, // ctx.fillStyle = '#fff';

  /** @type {(ctx: CanvasRenderingContext2D, cvs: HTMLCanvasElement) => void} */
  drew: null, // ctx.filter = 'grayscale(100%)';
};

/**
 * Creates a new image compressor.
 * @class
 */
export default class Compress {
  /** @type {*} */
  exif;

  orientation = 1; // 正向，无需调整

  /** @type {HTMLImageElement|ImageBitmap} */
  image;

  /**
   * 传入File or Blob，通过FileReader 生成 ArrayBuffer，通过URL.createObjectURL 生成 url
   * @param {File|Blob} file - The target image file for compressing.
   * @param {Object} [opts] - The options for compressing.
   */
  constructor(file, opts) {
    this.file = file;

    this.opt = {...def, ...opts};
    this.result = null;
  }

  /**
   * 初始化图像数据
   * @returns
   */
  async init() {
    let R;
    try {
      const _ = this;
      const {file, opt} = _;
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
        ({orientation} = _.exif);

        if (orientation > 1) {
          _.orientation = orientation;
          R = new Blob([buf], {type: mimeType});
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
   */
  async load(blob) {
    const _ = this;
    try {
      if (
        isIOS() ||
        [BROWSER_NAME.DESKTOP_SAFARI, BROWSER_NAME.MOBILE_SAFARI].includes(getBrowserName())
      )
        throw new Error('Skip createImageBitmap ');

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
    const {opt, file, image} = _;
    let {quality, mimeType} = opt;

    try {
      if (!image) {
        const blob = await this.init();
        await _.load(blob);
      }

      const {exif} = _; // wait img load

      let fileName = file.name;

      // jpg 压缩处理
      if (mimeType === 'image/jpeg' && file.type !== mimeType)
        fileName = fileName.replace(/\.\w+$/i, '.jpg');

      const maxCount = opt.maxCount;
      const maxSize = opt.maxSize * 1024;

      log({file, type: file.type, mimeType}, 'press');

      // drawFileInCanvas
      let cv = _.draw();
      let out = await canvasToFile(cv, mimeType, fileName, file.lastModified, quality);
      let size = out.size;

      // 限定最大尺寸
      if (maxSize && size > maxSize) {
        let ctx, cv2;
        for (let i = 0; i < maxCount; i++) {
          // 降低分辨率
          const w = opt.keepResolution ? cv.width : cv.width * 0.9; // 0.95
          const h = opt.keepResolution ? cv.height : cv.height * 0.9; // 0.95
          // 分辨率改变
          if (w !== cv.width || h !== cv.height) {
            if (opt.debug) log({newWidth: w, newHeight: h, quality}, 'press');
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
          log({out, count: i}, 'press');

          if (size <= maxSize) break;
        }

        cv.width = 0;
        cv.height = 0;
      }

      if (out?.size < file.size) {
        if (opt.retainExif && exif?.buf) {
          out = new Blob([out.slice(0, 2), exif.buf, out.slice(2)], {
            type: mimeType,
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
   */
  draw() {
    let R;
    const _ = this;
    try {
      const {opt, image, orientation} = _;
      let {naturalWidth, naturalHeight} = image;
      let {width, height, mimeType} = opt; // 指定宽高

      // 设置的视觉数据（竖拍）改为原始数据
      if (is90Degree(orientation)) [width, height] = [height, width];

      const aspect = naturalWidth / naturalHeight; // 原始宽高比
      let w = naturalWidth;
      let h = naturalHeight;
      const params = [];

      // 按指定尺寸比例裁剪
      if (width && height) {
        // 改变宽高比
        if (opt.resize === 'cover') {
          // 按新比例计算原图宽高
          ({width: w, height: h} = getSize({aspect, width, height}, 'cover'));

          // 计算源图裁剪区域
          w = Math.min(w, width) * (naturalWidth / w);
          h = Math.min(h, height) * (naturalHeight / h);
          const srcX = (naturalWidth - w) / 2;
          const srcY = (naturalHeight - h) / 2;
          // 裁剪原图
          params.push(srcX, srcY, w, h);
          w = width;
          h = height;
        } else ({width: w, height: h} = getSize({aspect, width, height}, 'contain'));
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
      params.push(0, 0, w, h);

      if (opt.beforeDraw) opt.beforeDraw.call(_, ctx, cv);
      ctx.drawImage(image, ...params);
      if (opt.drew) opt.drew.call(_, ctx, cv);

      R = cv;
    } catch (e) {
      log.err(e, 'draw');
    }

    return R;
  }

  fail(err) {
    const {opt} = this;

    if (opt.error) opt.error.call(this, err);
    else {
      throw err;
    }
  }

  /**
   * Get the no conflict compressor class.
   * @returns {Compress} The compressor class.
   */
  static noConflict() {
    window.Compress = AnotherCompress;
    return Compress;
  }

  /**
   * Change the default options.
   * @param {Object} opts - The new default options.
   */
  static setDefaults(opts) {
    Object.assign(def, opts);
  }
}
