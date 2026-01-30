/*!
 *  from howler.js v2.2.3
 *  howlerjs.com
 *
 *  (c) 2013-2020, James Simpson of GoldFire Studios
 *  goldfirestudios.com
 *
 *  MIT License
 *
 * Global howler -> static methods and properties
 * apply to all sounds that are currently playing or will
 * be in the future.
 *
 */

import Vox from './vox';
import * as fn from './fn';

// Vox 静态函数
Object.keys(fn).forEach(n => {
  Vox[n] = fn[n];
});

/**
 * 事件简洁调用
 * vox.on('end',fn) => vox.onend(fn)
 */
'load,start,play,pause,end,syncEnd,stop,fade,error,mute,volume,rate,seek,unlock'
  .split(',')
  .forEach(function (event) {
    Vox.prototype[`on${event}`] = function (...args) {
      if (typeof args[0] === 'undefined') {
        this.emit(event);
        return this;
      }
      return this.on(event, ...args);
    };
  });

export default Vox;
