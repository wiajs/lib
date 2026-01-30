import {log, err, isEmpty, tagKeys, tagValues} from './util.js';

import './dicts/tiff-ifd0-keys.js';
import './dicts/tiff-ifd0-values.js';
import './dicts/tiff-exif-keys.js';
import './dicts/tiff-exif-values.js';
import './dicts/tiff-gps-keys.js';

/**
 * 通过数据字典，翻译输出内容
 * @param {*} blocks
 * @param {{merge: boolean}=} opt
 * @returns {*}
 */
function translate(blocks, opt = {merge: true}) {
  let R = {};
  try {
    const keys = Object.keys(blocks);
    for (let i = 0, len = keys.length; i < len; i++) {
      const key = keys[i];
      let block = blocks[key];
      if (!isEmpty(block)) block = translateBlock(block, key);

      if (opt.merge) {
        // NOTE: Not assigning thumbnail because it contains the same tags as ifd0.
        // if (key === 'ifd1') continue;
        Object.assign(R, block);
      } else {
        R[key] = block;
      }
    }
  } catch (e) {
    console.error(`translate exp:${e.message}`);
  }

  return R;
}

/**
 * split into separate function so that it can be used by TIFF but shared with other parsers.
 * @param {*} rawTags
 * @param {*} blockKey
 * @returns {*}
 */
function translateBlock(rawTags, blockKey) {
  let R = {};
  try {
    // let revivers = tagRevivers.get(blockKey);
    let valDict = tagValues.get(blockKey);
    let keyDict = tagKeys.get(blockKey);

    let v;
    for (let [key, val] of Object.entries(rawTags)) {
      v = Number.parseInt(key);
      if (!isNaN(v)) key = v;

      // if (canRevive && revivers.has(key)) val = revivers.get(key)(val);
      if (valDict?.has(key)) val = translateValue(val, valDict.get(key));
      if (keyDict?.has(key)) key = keyDict.get(key) || key;

      R[key] = val;
    }
  } catch (e) {}

  return R;
}

// can be overriden by parses (namely ICC) that inherits from this base class.
function translateValue(val, tagEnum) {
  return tagEnum[val] || tagEnum['DEFAULT'] || val;
}

export {translate};
