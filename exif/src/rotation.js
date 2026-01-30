import {orientation} from './orientation.js';

let _rotateCanvas;
let _rotateCss;

const rotations = Object.freeze({
  1: {dimensionSwapped: false, scaleX: 1, scaleY: 1, deg: 0, rad: 0},
  2: {dimensionSwapped: false, scaleX: -1, scaleY: 1, deg: 0, rad: 0},
  3: {dimensionSwapped: false, scaleX: 1, scaleY: 1, deg: 180, rad: (180 * Math.PI) / 180},
  4: {dimensionSwapped: false, scaleX: -1, scaleY: 1, deg: 180, rad: (180 * Math.PI) / 180},
  5: {dimensionSwapped: true, scaleX: 1, scaleY: -1, deg: 90, rad: (90 * Math.PI) / 180},
  6: {dimensionSwapped: true, scaleX: 1, scaleY: 1, deg: 90, rad: (90 * Math.PI) / 180},
  7: {dimensionSwapped: true, scaleX: 1, scaleY: -1, deg: 270, rad: (270 * Math.PI) / 180},
  8: {dimensionSwapped: true, scaleX: 1, scaleY: 1, deg: 270, rad: (270 * Math.PI) / 180},
});

function getRotation() {
  let R = {rotateCanvas: false, rotateCss: false};

  if (_rotateCanvas !== undefined && _rotateCss !== undefined)
    return {rotateCanvas: _rotateCanvas, rotateCss: _rotateCss};

  if (typeof navigator === 'object') {
    let ua = navigator.userAgent;
    if (ua.includes('iPad') || ua.includes('iPhone')) {
      // doesn't always match in webview: https://github.com/MikeKovarik/exifr/pull/42
      let matchArray = ua.match(/OS (\d+)_(\d+)/);
      if (matchArray) {
        let [, major, minor] = matchArray;
        let version = Number(major) + Number(minor) * 0.1;
        // before ios 13.4, orientation is needed for canvas
        // since ios 13.4, the data passed to canvas is already rotated
        _rotateCanvas = version < 13.4;
        _rotateCss = false;
      }
    } else if (ua.includes('OS X 10')) {
      let [, version] = ua.match(/OS X 10[_.](\d+)/);
      _rotateCanvas = _rotateCss = Number(version) < 15;
    }
    if (ua.includes('Chrome/')) {
      let [, version] = ua.match(/Chrome\/(\d+)/);
      _rotateCanvas = _rotateCss = Number(version) < 81;
    } else if (ua.includes('Firefox/')) {
      let [, version] = ua.match(/Firefox\/(\d+)/);
      _rotateCanvas = _rotateCss = Number(version) < 77;
    }
  }

  return R;
}

async function rotation(input) {
  const {rotateCanvas, rotateCss} = getRotation();

  let ori = await orientation(input);
  return Object.assign(
    {
      canvas: rotateCanvas,
      css: rotateCss,
    },
    rotations[ori]
  );
}

export {rotation, rotations};
