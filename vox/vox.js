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

import {Event} from '@wiajs/core';
import Sound from './sound';
import VoxEvent from './voxEvent';

// 声音数据缓存
const _cache = {};

// 缺省值
const def = {
  autoplay: false, // 自动播放
  preload: true, // 自动加载
  pool: 10, // 音轨缓存，播放完成音轨会缓存，超过缓存会被释放
  rate: 1, // 速率
  volume: 1, // 音量
  mute: false, // 闭音
  delay: 0, // 延迟
  loop: 0, // 循环次数
  loopDelay: 0, // 循环间隔
};

/**
 * audio group controller.
 */
export default class Vox extends Event {
  /**
   * 播放状态
   */
  static State = {
    null: 0, // 待加载
    stop: 1, // 未播放、停止播放（已加载）
    play: 2, // 播放中
    end: 3, // 播放结束，自动停止，可自动重复播放
  };

  /**
   * Create an audio group controller.
   * @param {Object} opt Passed in properties for this group.
   * @param {Object} parent 页面或容器实例，用于事件发送
   * @return {Vox}
   */
  constructor(opt, parent) {
    super(opt, parent ? [parent] : null, 'vox');

    this.parent = parent; // 父节点，如 Page
    const o = {...def, ...opt};
    this.opt = o;

    // url string or Object
    if (typeof o.src === 'string') o.src = [opt.src];
    if (!o.src?.length) o.src = null;

    // if no source is provided, must use load to provide src
    if (!o.src) console.warn('new Vox no src, need load!');

    // 全局初始化，仅运行一次
    Vox.init();
    this.init();
  }

  destroy() {
    let m = this;

    m.unload();
    // Remove the references in the global Vox object.
    const i = Vox.voxs.indexOf(m);
    if (i >= 0) {
      Vox.voxs[i] = null;
      Vox.voxs.splice(i, 1);
    }

    m = null;

    return null;
  }

  /**
   * Initialize a new Vox group object.
   * @param  {Object} o Passed in properties for this group.
   * @return {Howl}
   */
  init() {
    const m = this;
    const o = m.opt;

    // If we don't have an AudioContext created yet, run the setup.
    if (!Vox.ctx) Vox.setupAudioContext();

    // Setup user-defined default properties.
    m.src = o.src;
    if (!m.src) {
      m.opt.autoplay = false;
      m.opt.preload = false;
    }

    m.format = typeof o.format !== 'string' ? o.format : [o.format];

    m.sprite = o.sprite || {};

    m.xhr = {
      method: o.xhr && o.xhr.method ? o.xhr.method : 'GET',
      headers: o.xhr && o.xhr.headers ? o.xhr.headers : null,
      withCredentials: o.xhr && o.xhr.withCredentials ? o.xhr.withCredentials : false,
    };

    // Setup all other default properties.
    m.duration = 0; // 时长
    m.state = Vox.State.null; // 整体组件整体
    m.loaded = false; // 音频是否加载，原 state

    m.sounds = []; // 一个音源的多个 sound 在 play 时被创建
    m.sound = {}; // 通过sound id直接获得sound对象，避免通过id搜索

    m.endEvents = {}; // 同步播放时创建事件监听，播放停止需解除，否则Promise一直被挂起
    m.queue = [];
    m.playLock = false;

    // Setup event listeners.
    if (o.onload) m.on('load', o.onload);
    if (o.onstart) m.on('start', o.onstart);
    if (o.onplay) m.on('play', o.onplay);
    if (o.onpause) m.on('pause', o.onpause);
    if (o.onend) m.on('end', o.onend);
    if (o.onsyncEnd) m.on('syncEnd', o.onsyncEnd);
    if (o.onstop) m.on('stop', o.onstop);

    if (o.onfade) m.on('fase', o.onfade);
    if (o.onerror) m.on('error', o.onerror);
    if (o.onmute) m.on('mute', o.onmute);
    if (o.onvolume) m.on('volume', o.onvolume);
    if (o.onrate) m.on('rate', o.onrate);
    if (o.onseek) m.on('seek', o.onseek);
    if (o.onunlock) m.on('unlock', o.onunlock);

    // Web Audio or HTML5 Audio?
    m.webAudio = true;

    // Automatically try to enable audio.
    if (typeof Vox.ctx !== 'undefined' && Vox.ctx && Vox.autoUnlock) {
      Vox.unlockAudio();
    }

    // Keep track of this Vox group in the global controller.
    Vox.voxs.push(m);

    // If they selected autoplay, add a play event to the load queue.
    // 通过队列来触发工作
    if (m.opt.autoplay) {
      m.queue.push({
        event: 'play',
        action: () => m.play(),
      });
    }

    // Load the source file unless otherwise specified.
    if (m.opt.preload) m.load();

    return m;
  }

  /**
   * 当前播放时点
   */
  currentTime(id) {
    const sd = this.sound[id];
    let R = sd ? Vox.ctx.currentTime - sd.playTime : 0;
    R = R >= 0 ? R : 0;

    return R;
  }

  /**
   * reload or first load the audio data.
   * @param  {string/[String]/base64/Blob} src
   * {Object} {id, buf} id: data's id, buf: [Int16Array]
   * @return {Howler}
   */
  async load(src) {
    const m = this;

    try {
      // If no audio is available, quit immediately.
      if (Vox.noAudio) {
        m.emit('error', new VoxEvent(0, 'No audio support.'));
        return;
      }

      // 卸载之前的加载，释放资源
      if (m.loaded) m.unload();

      // 重新加载播放数据
      if (src) m.src = src;
      else src = m.src;

      if (!src) {
        m.emit('error', new VoxEvent(0, 'No src.'));
        return;
      }

      // Make sure our source is in an array.
      if (typeof m.src === 'string') m.src = [m.src];

      // 从数组中选取第一个当前浏览器兼容音频源
      if (Array.isArray(src)) m.src = m.#getSrc(src);

      m.state = Vox.State.null;
      m.loaded = false;

      // Create a new sound object and add it to the pool.
      const sd = new Sound(m);
      // Add itself to the parent's pool.
      m.sounds.push(sd);
      m.sound[sd.id] = sd;

      // Load and decode the audio data for playback.
      await m.#loadBuffer();
    } catch (e) {
      console.error(`load exp:${e.message}.`);
    }

    return m;
  }

  /**
   * 动态切换音频源时，释放原音频源和音轨
   * Unload the current Vox object.
   * This will immediately stop and free all sound instances.
   */
  unload() {
    const m = this;

    // Stop playing any active sounds.
    // free all sound 释放所有音轨
    const {sounds} = m;
    for (let i = 0; i < sounds.length; i++) {
      const sd = sounds[i];
      // Stop the sound if it is currently playing.
      if (!sd.paused) m.stop(sd.id);
      // Empty out all of the nodes.
      delete sounds[i].node;
      delete m.sound[sd.id];
    }
    m.sounds = [];

    // 当前需要释放的音频资源
    const k = m.src.id ?? m.src;

    // 动态加载音频带了id，如没有其他vox引用，则从缓存中删除，节省内存
    // Delete this sound from the cache (if no other Vox is using it).
    let remCache = true;
    for (let i = 0; i < Vox.voxs.length; i++) {
      const m2 = Vox.voxs[i];
      // eslint-disable-next-line no-continue
      if (m2 === m) continue; // 自己除外

      const k2 = m2.src.id ?? m2.src;
      // || m.src.includes(k2) || m2.src.includes(k)
      if (k2 === k) {
        remCache = false;
        break;
      }
    }

    if (_cache && remCache) delete _cache[k];

    // Clear global errors. ???
    Vox.noAudio = false;
    m.webAudio = true;

    m.state = Vox.State.null;
    m.loaded = false;
    m.src = undefined;
    m.sprite = {};
    m.sounds = [];
    m.sound = {};
    m.queue = [];
    m.playLock = false;
    m.duration = 0; // 时长
  }

  /**
   * Play a sound or resume previous playback.
   * @param  {String/Number/Object} args[0]
   * Sprite name for sprite playback or sound id to continue previous.
   * 默认为 __all sprite.
   * sprite：基于当前音频新建音轨
   * id：指定音轨，音轨内置 sprite 对应片段
   * undefined：如有暂停音轨，继续播放，否则，创建新音轨播放当前全部音频
   * @return {Object} o(options)选项
   * {
   *    delay: 0, // 延迟播放，单位秒
   *    start: 0, // 指定播放开始位置，单位秒
   *    stop: 0, // 指定播放结束位置，单位秒
   *    loop: 0, // 循环播放次数 0 不循环 -1 无限
   *    loopDelay: 0, // 循环间隔
   *    internal: false, // 内部
   * }
   * @param  {Boolean} internal Internal Use: true prevents event firing.
   * @return {Number}          Sound ID.
   */
  play(...args) {
    let R = 0;

    const m = this;

    try {
      // 播放选项
      let o = {
        // delay: 0, // 延迟播放，单位秒
        internal: false, // 内部调用
        // 播放时指定片段，类似 sprite，sprite是播放前设置片段
        // start: 0, // 指定播放开始位置，单位秒
        // stop: 0, // 指定播放结束位置，单位秒
        // loop: m.opt.loop, // 循环播放次数
        // loopDelay: m.opt.loopDelay, // 循环间隔
      };

      let sprite = '';
      let id = 0;

      // 动态参数，取参
      if (args.length >= 1) {
        const v = args[0];
        if (typeof v === 'number') id = v;
        else if (typeof v === 'string') sprite = v;
        else if (typeof v === 'object') o = {...o, ...v};
      }

      if (typeof args?.[1] === 'object') o = {...o, ...args[1]};

      // 非重放，未赋值时取vox值
      if (!id) {
        if (o.delay === undefined) o.delay = m.opt.delay;
        if (o.loop === undefined) o.loop = m.opt.loop;
        if (o.loopDelay === undefined) o.loopDelay = m.opt.loopDelay;
      }

      // If the passed sprite doesn't exist, do nothing.
      if (sprite && !m.loaded && !m?.sprite[sprite]) return null;

      // 没有指定片段、音轨、片段名称，查找暂停音轨，继续播放
      // 没有暂停音轨，则播放当前音频所有部分 '__all'
      if (o.start === undefined && !id && !sprite) {
        // Check if there is a single paused sound that isn't ended.
        // If there is, play that sound. If not, continue as usual.
        // 是否有暂停音频
        if (!m.playLock && m?.sounds?.length) {
          const ss = m.sounds
            .filter(s => s.paused && !s.ended)
            .sort((s1, s2) => s2.pauseTime - s1.pauseTime);

          // 最近的暂停，返回暂停音频 id，用于继续播放
          if (ss?.length) id = ss[0].id;
        }

        // 没有发现暂停音轨，全部播放
        // Use the default sound sprite (plays the full audio length).
        if (!id) sprite = '__all';
      }

      // Get the selected sound, or get one from the pool, or create new.
      // 指定音轨或从空闲音轨中取一个或创建新的音轨
      const sound = id ? m.sound[id] : m.#inactiveSound();

      // If the sound doesn't exist, do nothing.
      // 播放完毕，音轨被释放后，重新播放该id，会失败！
      if (!sound) return null;

      // Select the sprite definition.
      if (id && !sprite) sprite = sound.sprite || '__all';

      // If the sound hasn't loaded, we must wait to get the audio's duration.
      // We also need to wait to make sure we don't run into race conditions with
      // the order of function calls.
      if (!m.loaded) {
        // Set the sprite value on this sound.
        sound.sprite = sprite;

        // Mark this sound as not ended in case another sound is played before this one loads.
        sound.ended = false;

        // Add the sound to the queue to be played on load.
        const soundId = sound.id;
        m.queue.push({
          event: 'play',
          action: () => m.play(soundId),
        });

        return soundId;
      }

      // Don't play the sound if an id was passed and it is already playing.
      if (id && !sound.paused) {
        // Trigger the play event, in order to keep iterating through queue.
        if (!o.internal) m.#loadQueue('play');

        return sound.id;
      }

      // 清除id外的所有结束事件
      m.#each(0, (sd, sid) => {
        if (sid !== id) this.#clearEvent(sid);
      });

      // Make sure the AudioContext isn't suspended, and resume it if it is.
      Vox.autoResume();

      // Determine how long to play for and where to start playing.
      let {seek, start, stop, loop, loopDelay} = sound;
      const delay = o.delay ?? 0;
      const sync = o.sync ?? false; // 同步播放，不触发 end 事件，触发 syncEnd事件

      // console.log('pay', {delay, seek, start, stop, loop, loopDelay});

      // 优先次序：指定播放起始、音轨起始、片段起始
      if (o.start !== undefined) {
        ({start, stop} = o);
        seek = start;
        sprite = '__spec';
      } else if (m.sprite[sprite]?.length) {
        seek = sound.seek > 0 ? sound.seek : m.sprite[sprite][0];
        [start, stop] = m.sprite[sprite];
      }

      if (o.loop !== undefined) loop = o.loop;
      else if (m.sprite[sprite]?.length >= 3) loop = m.sprite[sprite][2] ?? 0;

      if (o.loopDelay !== undefined) loopDelay = o.loopDelay;
      else if (m.sprite[sprite]?.length >= 4) loopDelay = m.sprite[sprite][3] ?? 0;

      const duration = stop - seek;

      // 时长，单位毫秒
      // const timeout = (duration * 1000) / Math.abs(sound.rate);
      sound.sprite = sprite;

      // Mark the sound as ended instantly so that this async playback
      // doesn't get grabbed by another call to play while this one waits to start.
      sound.ended = false;

      // Update the parameters of the sound.
      const setParams = function () {
        sound.paused = false;
        sound.sync = sync;
        sound.delay = delay;
        sound.seek = seek;
        sound.start = start;
        sound.stop = stop;
        sound.loop = loop;
        sound.loopDelay = loopDelay;
      };

      // End the sound instantly if seek is at the end.
      if (seek >= stop) {
        m.#ended(sound);
        return;
      }

      // Begin the actual playback.
      const {node} = sound;

      // Fire this when the sound is ready to play to begin Web Audio playback.
      const playWebAudio = function () {
        m.playLock = false;

        setParams();

        // create new AudioBufferSourceNode
        m.#refreshBuffer(sound);

        // Setup the playback params.
        const vol = sound.mute || m.opt.mute ? 0 : sound.volume;
        node.gain.setValueAtTime(vol, Vox.ctx.currentTime);

        const when = delay ? Vox.ctx.currentTime + delay : 0;

        sound.playTime = delay ? Vox.ctx.currentTime + delay : Vox.ctx.currentTime;
        sound.rateTime = sound.playTime;

        // Play the sound using the supported method.
        // loop 播放受loopEnd属性控制
        if (!node.bufferSource.start) node.bufferSource.noteGrainOn(when, seek, duration);
        else node.bufferSource.start(when, seek, duration);

        // console.log('play...', {delay, loopDelay: sound.loopDelay, seek, playTime: sound.playTime});

        // 定时器不精准，改为原生end事件！！！
        // 监听播放完成事件
        node.bufferSource.onended = ev => m.#ended(sound);

        // 触发事件
        if (!o.internal) {
          if (!o.loopPlay) {
            setTimeout(function () {
              m.emit('start', new VoxEvent(sound?.id, 'vox start play...'));
              m.#loadQueue();
            }, 0);

            setTimeout(function () {
              m.emit('play', new VoxEvent(sound?.id, 'vox start play...'));
              m.#loadQueue();
            }, 0);
          } else {
            setTimeout(function () {
              m.emit('play', new VoxEvent(sound?.id, 'vox loop play...'));
              m.#loadQueue();
            }, 0);
          }
        }
      };

      if (Vox.state === 'running' && Vox.ctx.state !== 'interrupted') {
        // console.log('play', {state: Vox.ctx.state});
        playWebAudio();
      } else {
        m.playLock = true;
        // Wait for the audio context to resume before playing.
        console.log('play after resume', {state: Vox.ctx.state});
        m.once('resume', playWebAudio);
      }

      if (sound) R = sound.id;
    } catch (e) {
      console.error(`play exp:${e.message}`);
    }

    return R;
  }

  /**
   * 同步播放，等待播放完毕
   * 同步播放不触发播放完成end事件
   * @param  {...any} args
   * @returns
   */
  playSync(...args) {
    const m = this;
    return new Promise((succ, fail) => {
      if (args.length === 0) args.push({sync: true});
      else if (args.length === 1) {
        if (typeof args[0] === 'object') args[0].sync = true;
        else args.push({sync: true});
      } else if (args.length === 2 && typeof args[1] === 'object') args[1].sync = true;

      const id = this.play(...args);
      if (id) {
        // 侦听事件函数
        m.endEvents[id] = ev => {
          // 同步播放结束，继续执行 await playSync 后续代码，否则后续代码不被执行！
          if (ev.id === id) succ(id);
          else console.error('playSync', {'ev.id': ev.id, id});
        };

        // 未正常播放结束，需清除该注册事件，否则该事件可能被其他同步播放触发
        m.once('syncEnd', m.endEvents[id]);
      } else fail(new Error('playSync failed.'));
    });
  }

  /**
   * Pause playback and save current position.
   * @param  {Number} id The sound ID (empty to pause all in group).
   * @return {vox}
   */
  pause(id, internal) {
    const m = this;

    // If the sound play() promise is pending, add it to the load queue to pause when capable.
    if (m.playLock) {
      m.queue.push({
        event: 'pause',
        action: () => m.pause(id),
      });

      return m;
    }

    // If no id is passed, get all ID's to be paused.
    m.#each(id, (sd, sid) => {
      if (sd.paused) return;

      // Reset the seek position.
      sd.seek = m.seek(sid) - 0.03; // 往前一点，体验更好

      // console.log('pause', {seek: sd.seek});

      sd.rateSeek = 0;
      sd.paused = true;
      sd.pauseTime = Vox.ctx.currentTime;

      // Stop currently running fades.
      m.#stopFade(sid);

      if (sd.node && sd.node.bufferSource) {
        // Make sure the sound has been created.
        sd.node.bufferSource.onend = null;

        if (typeof sd.node.bufferSource.stop === 'undefined') sd.node.bufferSource.noteOff(0);
        else sd.node.bufferSource.stop(0);

        // Clean up the buffer source.
        m.#cleanBuffer(sd.node);
      }

      // Fire the pause event, unless internal:true
      if (!internal) m.emit('pause', new VoxEvent(sid, 'vox pause...'));
    });

    return m;
  }

  /**
   * Stop playback and reset to start.
   * @param  {Number} id The sound ID (empty to stop all in group).
   * @param  {Boolean} internal Internal Use: true prevents event firing.
   * @return {Vox}
   */
  stop(id, internal) {
    const m = this;

    try {
      // If the sound has lock, add it to the load queue to stop when capable.
      if (m.playLock) {
        m.queue.push({
          event: 'stop',
          action: () => m.stop(id),
        });

        return m;
      }

      m.#each(id, (sd, sid) => {
        if (sd.ended) return;

        // 清除syncEnd事件
        m.#clearEvent(sid);

        // Reset the seek position.
        sd.seek = sd.start || 0;
        sd.rateSeek = 0;
        sd.paused = true;
        sd.ended = true;

        // Stop currently running fades.
        m.#stopFade(sid);

        // Make sure the sound's AudioBufferSourceNode has been created.
        if (sd.node?.bufferSource) {
          sd.node.bufferSource.onend = null;

          if (!sd.node.bufferSource.stop) sd.node.bufferSource.noteOff(0);
          else sd.node.bufferSource.stop(0);

          // Clean up the buffer source.
          m.#cleanBuffer(sd.node);

          // console.log('stop.');
        }

        if (!internal) m.emit('stop', new VoxEvent(sd?.id, 'vox stop.'));
      });
    } catch (e) {
      console.error(` exp:${e.message}`);
    }

    return m;
  }

  /**
   * Mute/unmute a single sound or all sounds in this Vox group.
   * @param  {Boolean} muted Set to true to mute and false to unmute.
   * @param  {Number} id    The sound ID to update (omit to mute/unmute all).
   * @return {Howl}
   */
  mute(muted, id) {
    const m = this;

    // If the sound has locked, add it to the load queue to mute when capable.
    if (m.playLock) {
      m.queue.push({
        event: 'mute',
        action: () => m.mute(muted, id),
      });

      return m;
    }

    // If applying mute/unmute to all sounds, update the group's value.
    if (typeof id === 'undefined') {
      if (typeof muted === 'boolean') m.opt.mute = muted;
      else return m.opt.mute;
    }

    m.#each(id, (sd, sid) => {
      sd.mute = muted;

      // Cancel active fade and set the volume to the end value.
      if (sd.interval) m.#stopFade(sid);

      if (sd.node) sd.node.gain.setValueAtTime(muted ? 0 : sd.volume, Vox.ctx.currentTime);

      m.emit('mute', new VoxEvent(sid, 'vox mute...'));
    });

    return m;
  }

  /**
   * Get/set the volume of this sound or of the Vox group. This method can optionally take 0, 1 or 2 arguments.
   *   volume() -> Returns the group's volume value.
   *   volume(id) -> Returns the sound id's current volume.
   *   volume(vol) -> Sets the volume of all sounds in this Howl group.
   *   volume(vol, id) -> Sets the volume of passed sound id.
   * @return {Howl/Number} Returns self or current volume.
   */
  volume(...args) {
    const m = this;
    let vol;
    let id;

    // Determine the values based on arguments.
    if (args.length === 0)
      // Return the value of the groups' volume.
      return m.opt.volume;

    if (args.length === 1 || (args.length === 2 && typeof args[1] === 'undefined')) {
      // First check if this is an ID, and if not, assume it is a new volume.
      if (m.sound[args[0]]) id = Number.parseInt(args[0], 10);
      else vol = Number.parseFloat(args[0]);
    } else if (args.length >= 2) {
      vol = Number.parseFloat(args[0]);
      id = Number.parseInt(args[1], 10);
    }

    // Update the volume or return the current volume.
    let sound;
    if (typeof vol !== 'undefined' && vol >= 0 && vol <= 1) {
      // If the sound has locked, add it to the load queue to change volume when capable.
      if (m.playLock) {
        m.queue.push({
          event: 'volume',
          action: () => m.volume(...args),
        });

        return m;
      }

      // Set the group volume.
      if (typeof id === 'undefined') m.opt.volume = vol;

      // Update one or all volumes.
      m.#each(id, (sd, sid) => {
        sd.volume = vol;

        // Stop currently running fades.
        if (!args[2]) m.#stopFade(sid);

        if (sd.node && !sd.mute) sd.node.gain.setValueAtTime(vol, Vox.ctx.currentTime);

        m.emit('volume', new VoxEvent(sid, 'vox set volume.'));
      });
    } else {
      sound = id ? m.sound[id] : m.sounds[0];
      return sound ? sound.volume : 0;
    }

    return m;
  }

  /**
   * Fade a currently playing sound between two volumes (if no id is passed, all sounds will fade).
   * @param  {Number} from The value to fade from (0.0 to 1.0).
   * @param  {Number} to   The volume to fade to (0.0 to 1.0).
   * @param  {Number} len  Time in milliseconds to fade.
   * @param  {Number} id   The sound id (omit to fade all sounds).
   * @return {Howl}
   */
  fade(from, to, len, id) {
    const m = this;

    // If the sound hasn't loaded, add it to the load queue to fade when capable.
    if (!m.loaded || m.playLock) {
      m.queue.push({
        event: 'fade',
        action: () => m.fade(from, to, len, id),
      });

      return m;
    }

    // Make sure the to/from/len values are numbers.
    from = Math.min(Math.max(0, Number.parseFloat(from)), 1);
    to = Math.min(Math.max(0, Number.parseFloat(to)), 1);
    len = Number.parseFloat(len);

    // Set the volume to the start position.
    m.volume(from, id);

    // Fade the volume of one or all sounds.
    m.#each(id, (sd, sid) => {
      // Create a linear fade or fall back to timeouts with HTML5 Audio.
      // Stop the previous fade if no sprite is being used (otherwise, volume handles this).
      if (!id) m.#stopFade(sid);

      // If we are using Web Audio, let the native methods do the actual fade.
      if (!sd.mute) {
        const {currentTime} = Vox.ctx;
        const end = currentTime + len / 1000;
        sd.volume = from;
        sd.node.gain.setValueAtTime(from, currentTime);
        sd.node.gain.linearRampToValueAtTime(to, end);
      }

      m.#startFadeInterval(sd, from, to, len, sid, typeof id === 'undefined');
    });

    return m;
  }

  /**
   * Starts the internal interval to fade a sound.
   * @param  {Object} sound Reference to sound to fade.
   * @param  {Number} from The value to fade from (0.0 to 1.0).
   * @param  {Number} to   The volume to fade to (0.0 to 1.0).
   * @param  {Number} len  Time in milliseconds to fade.
   * @param  {Number} id   The sound id to fade.
   * @param  {Boolean} isGroup   If true, set the volume on the group.
   */
  #startFadeInterval(sound, from, to, len, id, isGroup) {
    const m = this;
    let vol = from;
    const diff = to - from;
    const steps = Math.abs(diff / 0.01);
    const stepLen = Math.max(4, steps > 0 ? len / steps : len);
    let lastTick = Date.now();

    // Store the value being faded to.
    sound.fadeTo = to;

    // Update the volume value on each interval tick.
    sound.interval = setInterval(() => {
      // Update the volume based on the time since the last tick.
      const tick = (Date.now() - lastTick) / len;
      lastTick = Date.now();
      vol += diff * tick;

      // Round to within 2 decimal points.
      vol = Math.round(vol * 100) / 100;

      // Make sure the volume is in the right bounds.
      if (diff < 0) vol = Math.max(to, vol);
      else vol = Math.min(to, vol);

      // Change the volume.
      sound.volume = vol;

      // Set the group's volume.
      if (isGroup) m.volume = vol;

      // When the fade is complete, stop it and fire event.
      if ((to < from && vol <= to) || (to > from && vol >= to)) {
        clearInterval(sound.interval);
        sound.interval = null;
        sound.fadeTo = null;
        m.volume(to, sound.id);
        m.emit('fade', new VoxEvent(sound?.id, 'vox fade...'));
      }
    }, stepLen);
  }

  /**
   * Internal method that stops the currently playing fade when
   * a new fade starts, volume is changed or the sound is stopped.
   * @param  {Number} id The sound id.
   * @return {Howl}
   */
  #stopFade(id) {
    const m = this;
    const sound = m.sound[id];

    if (sound && sound.interval) {
      sound.node.gain.cancelScheduledValues(Vox.ctx.currentTime);

      clearInterval(sound.interval);
      sound.interval = null;
      m.volume(sound.fadeTo, id);
      sound.fadeTo = null;
      m.emit('fade', new VoxEvent(id, 'vox stop fade.'));
    }

    return m;
  }

  /**
   * Get/set the loop parameter on a sound. This method can optionally take 0, 1 or 2 arguments.
   *   loop() -> Returns the group's loop value.
   *   loop(id) -> Returns the sound id's loop value.
   *   loop(loop) -> Sets the loop value for all sounds in this Howl group.
   *   loop(loop, id) -> Sets the loop value of passed sound id.
   * @return {Howl/Boolean} Returns self or current loop value.
   */
  loop(...args) {
    const m = this;
    let loop;
    let id;
    let sound;

    // Determine the values for loop and id.
    if (args.length === 0)
      // Return the grou's loop value.
      return m.loop;

    if (args.length === 1) {
      if (typeof args[0] === 'boolean') {
        [loop] = args;
        m.loop = loop;
      } else {
        // Return this sound's loop value.
        sound = m.sound[parseInt(args[0], 10)];
        return sound ? sound.loop : false;
      }
    } else if (args.length === 2) {
      [loop] = args;
      id = Number.parseInt(args[1], 10);
    }

    m.#each(id, (sd, sid) => {
      sd.loop = loop;
      if (sd.node && sd.node.bufferSource) {
        sd.node.bufferSource.loop = loop;
        if (loop) {
          sd.node.bufferSource.loopStart = sd._start || 0;
          sd.node.bufferSource.loopEnd = sd.stop;

          // If playing, restart playback to ensure looping updates.
          if (m.playing(sid)) {
            m.pause(sid, true);
            m.play(sid, true);
          }
        }
      }
    });

    return m;
  }

  /**
   * Get/set the playback rate of a sound. This method can optionally take 0, 1 or 2 arguments.
   *   rate() -> Returns the first sound node's current playback rate.
   *   rate(id) -> Returns the sound id's current playback rate.
   *   rate(rate) -> Sets the playback rate of all sounds in this Howl group.
   *   rate(rate, id) -> Sets the playback rate of passed sound id.
   * @return {Howl/Number} Returns self or the current playback rate.
   */
  rate(...args) {
    const m = this;
    let rate;
    let id = 0;

    // Determine the values based on arguments.
    if (args.length === 0) {
      // We will simply return the current rate of the first node.
      id = m.sounds[0]?.id;
    } else if (args.length === 1) {
      // First check if this is an ID, and if not, assume it is a new rate value.
      if (m.sound[args[0]]) id = Number.parseInt(args[0], 10);
      else rate = Number.parseFloat(args[0]);
    } else if (args.length === 2) {
      rate = Number.parseFloat(args[0]);
      id = Number.parseInt(args[1], 10);
    }

    // Update the playback rate or return the current value.
    let sound;
    if (typeof rate === 'number') {
      // If the sound hasn't loaded, add it to the load queue to change playback rate when capable.
      if (!m.loaded || m.playLock) {
        m.queue.push({
          event: 'rate',
          action: () => m.rate(...args),
        });

        return m;
      }

      // Set the group rate.
      if (!id) m.opt.rate = rate;

      // Update one or all volumes.
      m.#each(id, (sd, sid) => {
        // Keep track of our position when the rate changed and update the playback
        // start position so we can properly adjust the seek position for time elapsed.
        if (m.playing(sid)) {
          sd.rateSeek = m.seek(sid); // 当前播放时点
          // 开始播放，则更新时刻，延迟播放期间设置 rate，不更新
          sd.rateTime = Vox.ctx.currentTime <= sd.playTime ? sd.rateTime : Vox.ctx.currentTime;
        }

        sd.rate = rate;

        // Change the playback rate.
        if (sd.node && sd.node.bufferSource)
          sd.node.bufferSource.playbackRate.setValueAtTime(rate, Vox.ctx.currentTime);
        else if (sd.node) sd.node.playbackRate = rate;

        m.emit('rate', new VoxEvent(sid, 'vox set rate.'));
      });
    } else {
      sound = m.sound[id];
      return sound ? sound.rate : m.opt.rate;
    }

    return m;
  }

  /**
   * 正在播放时，seek 改动位置后继续播放，ended = false
   * Get/set the seek position of a sound. This method can optionally take 0, 1 or 2 arguments.
   *   seek() -> Returns the first sound node's current seek position.
   *   seek(id) -> Returns the sound id's current seek position.
   *   seek(seek) -> Sets the seek position of the first sound node.
   *   seek(seek, id) -> Sets the seek position of passed sound id.
   * @return {Howl/Number} Returns self or the current seek position.
   */
  seek(...args) {
    const m = this;
    let seek;
    let id;

    // Determine the values based on arguments.
    if (args.length === 0) {
      // We will simply return the current position of the first node.
      if (m.sounds.length) id = m.sounds[0].id;
    } else if (args.length === 1) {
      // First check if this is an ID, and if not, assume it is a new seek position.
      if (m.sound[args[0]]) id = Number.parseInt(args[0], 10);
      else if (m.sounds.length) {
        id = m.sounds[0].id;
        seek = Number.parseFloat(args[0]);
      }
    } else if (args.length === 2) {
      seek = Number.parseFloat(args[0]);
      id = Number.parseInt(args[1], 10);
    }

    // If there is no ID, bail out.
    if (typeof id === 'undefined') return 0;

    // If the sound hasn't loaded, add it to the load queue to seek when capable.
    if (typeof seek === 'number' && (!m.loaded || m.playLock)) {
      m.queue.push({
        event: 'seek',
        action: () => m.seek(...args),
      });

      return m;
    }

    // Get the sound.
    const sound = m.sound[id];

    if (sound) {
      if (typeof seek === 'number' && seek >= 0) {
        // Pause the sound and update position for restarting playback.
        const playing = m.playing(id);
        if (playing) m.pause(id, true);

        // Move the position of the track and cancel timer.
        sound.seek = seek;
        sound.ended = false;

        // Seek and emit when ready.
        const seekAndEmit = function () {
          // Restart the playback if the sound was playing.
          if (playing) m.play(id, {internal: true});

          m.emit('seek', new VoxEvent(id, 'vox seek.'));
        };

        seekAndEmit();
      } else {
        // 返回当前播放偏移时点，相对于音频源
        let realTime = m.playing(id) ? Vox.ctx.currentTime - sound.rateTime : 0;
        // 延迟播放，未开始
        if (realTime < 0) realTime = 0;
        // rateSeek 偏移
        const rateSeek = sound.rateSeek ? sound.rateSeek - sound.seek : 0;

        // console.log('seek', {
        //   seek: sound.seek,
        //   realTime,
        //   rateSeek,
        // });

        return sound.seek + rateSeek + realTime * Math.abs(sound.rate);
      }
    }

    return m;
  }

  /**
   * Check if a specific sound is currently playing or not (if id is provided), or check if at least one of the sounds in the group is playing or not.
   * @param  {Number}  id The sound id to check. If none is passed, the whole sound group is checked.
   * @return {Boolean} True if playing and false if not.
   */
  playing(id) {
    const m = this;

    // Check the passed sound ID (if any).
    if (typeof id === 'number') {
      const sound = m.sound[id];
      return sound ? !sound.paused : false;
    }

    // Otherwise, loop through all sounds and check if any are playing.
    for (let i = 0; i < m.sounds.length; i++) {
      if (!m.sounds[i].paused) return true;
    }

    return false;
  }

  /**
   * duration -> getDuration
   * Get the duration of this sound. Passing a sound id will return the sprite duration.
   * @param  {Number} id The sound id to check. If none is passed, return full source duration.
   * @return {Number} Audio duration in seconds.
   */
  getDuration(id) {
    const m = this;
    let {duration} = m;

    // If we pass an ID, get the sound and return the sprite length.
    const sound = m.sound[id];
    if (sound) duration = sound.stop - sound.start;

    return duration;
  }

  /**
   * use property state
   * Returns the current loaded state of this Howl.
   * @return {String} 'unloaded', 'loading', 'loaded'
   */
  // state() {
  //   return this._state;
  // }

  /**
   * 从字符串音频源数组中查找第一个有效的音频文件
   * @param {Array} src
   * @returns
   */
  #getSrc(src) {
    let R = '';

    try {
      const m = this;

      if (!Array.isArray(src)) return '';

      let url = '';
      // Loop through the sources and pick the first one that is compatible.
      for (let i = 0; i < src.length; i++) {
        let ext;
        let str;

        // If an extension was specified, use that instead.
        if (m.format && m.format[i]) ext = m.format[i];
        else {
          // Make sure the source is a string.
          str = m.src[i];
          if (typeof str !== 'string') {
            m.emit(
              'error',
              new VoxEvent(0, 'Non-string found in selected audio sources - ignoring.')
            );
            // eslint-disable-next-line no-continue
            continue;
          }

          // Extract the file extension from the URL or base64 data URI.
          ext = /^data:audio\/([^;,]+);/i.exec(str);
          if (!ext) ext = /\.([^.]+)$/.exec(str.split('?', 1)[0]);

          if (ext) ext = ext[1].toLowerCase();
        }

        // Log a warning if no extension was found.
        if (!ext) {
          console.warn(
            'No file extension was found. Consider using the "format" property or specify an extension.'
          );
        }

        // Check if this extension is available.
        if (ext && Vox.codec(ext)) {
          url = src[i];
          break;
        }
      }

      if (!url) {
        m.emit('error', new VoxEvent(0, 'No codec support for selected audio sources.'));
        return;
      }

      R = url; // 第一个有效音频赋值给 src

      // If the hosting page is HTTPS and the source isn't,
      // drop down to HTML5 Audio to avoid Mixed Content errors.
      if (window.location.protocol === 'https:' && url.slice(0, 5) === 'http:') {
        console.warn('hosting page is HTTPS and the source is HTTP!');
        // m.html5 = true;
        // m.webAudio = false;
      }
    } catch (e) {
      console.error(`getSrc exp:${e.message}.`);
    }

    return R;
  }

  /**
   * Queue of actions initiated before the sound has loaded.
   * These will be called in sequence, with the next only firing
   * after the previous has finished executing (even if async like play).
   * @return {Howl}
   */
  #loadQueue(event) {
    const m = this;

    if (m.queue.length > 0) {
      const task = m.queue[0];

      // Remove this task if a matching event was passed.
      if (task.event === event) {
        m.queue.shift();
        m.#loadQueue();
      }

      // Run the task if no event type is passed.
      if (!event) task.action();
    }

    return m;
  }

  /**
   * Fired when playback ends at the end of the duration.
   * @param  {Sound} sd The sound object to work with.
   * @return {Howl}
   */
  #ended(sd) {
    const m = this;

    if (!sd || sd.ended || sd.paused) return;

    sd.playCount++;

    // Mark the node as paused.
    // 不循环
    if (sd.loop === 0 || (sd.loop > 0 && sd.playCount > sd.loop)) {
      sd.paused = true;
      sd.ended = true;
      sd.seek = sd.start || 0;
      sd.rateSeek = 0;

      // Clean up the buffer source.
      m.#cleanBuffer(sd.node);

      // Attempt to auto-suspend AudioContext if no sounds are still playing.
      Vox.autoSuspend();

      // Fire the ended event.
      // 同步播放触发 syncEnd 事件，避免 end 与 sync 冲突
      if (sd.sync) m.emit('syncEnd', new VoxEvent(sd?.id, 'vox play end.'));
      else m.emit('end', new VoxEvent(sd?.id, 'vox play end.'));

      // 非重放触发 stop事件
      m.emit('stop', new VoxEvent(sd.id, 'vox stop.'));
    } else {
      // Fire the ended event.
      setTimeout(() => m.emit('end', new VoxEvent(sd?.id, 'vox play end.')), 0);

      // Restart this timer if on a Web Audio loop.
      sd.paused = true;
      sd.seek = sd.start; // 暂停播放完，从头播放
      const o = sd.loopDelay ? {delay: sd.loopDelay, loopPlay: true} : {loopPlay: true};
      // console.log('#ended', {delay: sd.loopDelay});
      m.play(sd.id, o);
    }

    return m;
  }

  /**
   * Clear the end event for a sound playback.
   * @param  {Number} id The sound ID.
   * @return {Howl}
   */
  #clearEvent(id) {
    const m = this;

    if (m.endEvents[id]) {
      m.off('syncEnd', m.endEvents[id]);

      delete m.endEvents[id];
    }

    return m;
  }

  /**
   * Return an inactive sound from the pool or create a new one.
   * @return {Sound} Sound playback object.
   */
  #inactiveSound() {
    const m = this;

    m.#drain();

    // Find the first inactive node to recycle.
    for (let i = 0; i < m.sounds.length; i++) {
      if (m.sounds[i].ended) return m.sounds[i].reset();
    }

    // If no inactive node was found, create a new one.
    const sd = new Sound(m);
    m.sounds.push(sd);
    m.sound[sd.id] = sd;
    return sd;
  }

  /**
   * Drain excess inactive sounds from the pool.
   */
  #drain() {
    const m = this;
    const limit = m.opt.pool;
    let cnt = 0;
    let i = 0;

    // If there are less sounds than the max pool size, we are done.
    if (m.sounds.length < limit) return;

    // Count the number of inactive sounds.
    for (i = 0; i < m.sounds.length; i++) {
      if (m.sounds[i].ended) {
        cnt++;
      }
    }

    // Remove excess inactive sounds, going in reverse order.
    for (i = m.sounds.length - 1; i >= 0; i--) {
      if (cnt <= limit) return;

      if (m.sounds[i].ended) {
        // Disconnect the audio source when using Web Audio.
        if (m.sounds[i].node) m.sounds[i].node.disconnect(0);

        // Remove sounds until we have the pool size.
        delete m.sound[m.sounds[i].id];
        m.sounds.splice(i, 1);

        cnt--;
      }
    }
  }

  /**
   * Load the sound back into the buffer source.
   * @param  {Sound} sound The sound object to work with.
   * @return {Howl}
   */
  #refreshBuffer(sound) {
    const m = this;

    if (!sound) return m;

    // Setup the buffer source for playback.
    // 获得一个AudioBufferSourceNode，来控制声音
    sound.node.bufferSource = Vox.ctx.createBufferSource();
    const k = m.src.id ?? m.src;
    sound.node.bufferSource.buffer = _cache[k];

    // Connect to the correct node.
    if (sound.panner) sound.node.bufferSource.connect(sound.panner);
    else sound.node.bufferSource.connect(sound.node);

    // web audio loop 永远不触发 onended
    // Setup looping and playback rate.
    // sound.node.bufferSource.loop = sound.loop;
    // if (sound.loop) {
    //   sound.node.bufferSource.loopStart = sound.start || 0;
    //   sound.node.bufferSource.loopEnd = sound.stop || 0;
    // }

    sound.node.bufferSource.playbackRate.setValueAtTime(sound.rate, Vox.ctx.currentTime);

    return m;
  }

  /**
   * Prevent memory leaks by cleaning up the buffer source after playback.
   * @param  {Object} node Sound's audio node containing the buffer source.
   * @return {Howl}
   */
  #cleanBuffer(node) {
    const m = this;
    const isIOS = Vox.navigator && Vox.navigator.vendor.indexOf('Apple') >= 0;

    if (!node.bufferSource) return m;

    node.bufferSource.onended = null;
    node.bufferSource.disconnect(0);

    if (Vox.scratchBuffer && node.bufferSource) {
      if (isIOS) {
        try {
          node.bufferSource.buffer = Vox.scratchBuffer;
        } catch (e) {
          console.error(`cleanBuffer exp:${e.message}`);
        }
      }
    }
    node.bufferSource = null;

    return m;
  }

  /**
   * Set the source to a 0-second silence to stop any downloading (except in IE).
   * @param  {Object} node Audio node to clear.
   */
  #clearSound(node) {
    const checkIE = /MSIE |Trident\//.test(Vox.navigator && Vox.navigator.userAgent);
    if (!checkIE) {
      node.src =
        'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
    }
  }

  /** Helper Methods
   **************************************************************************
   */

  /**
   * Buffer a sound from URL, Data URI or cache and decode to audio source (Web Audio API).
   */
  async #loadBuffer() {
    const m = this;

    try {
      const {src} = m;
      const k = src.id ?? src;
      const url = src.id ? '' : src;

      // Check if the buffer has already been cached and use it instead.
      if (_cache[k]) {
        // Set the duration from the cache.
        m.duration = _cache[k].duration;

        // Load the sound into this Vox.
        m.#loadSound();

        return;
      }

      // 本地录音播放
      // blob:http://localhost:3030/886d0d6b-696f-474f-95b6-222ce75ab492
      // blob's arrayBuffer 直接解码
      // {buf:, type:'raw' | 'blob'}
      if (!url && src?.buf) {
        if (src.type === 'blob') await m.#decodeAudioData(src.buf);
        // raw 录音原始数据，直接通道拷贝
        else {
          const buf = m.#audioBuffer(src.buf);
          if (buf) {
            _cache[k] = buf;
            m.#loadSound(buf);
          } else m.emit('error', new VoxEvent(0, 'Failed loading audio buffer.'));
        }
      } else if (/^data:[^;]+;base64,/.test(url)) {
        // Decode the base64 data URI without XHR, since some browsers don't support it.
        const data = atob(url.split(',')[1]);
        const dataView = new Uint8Array(data.length);
        for (let i = 0; i < data.length; ++i) {
          dataView[i] = data.charCodeAt(i);
        }

        await m.#decodeAudioData(dataView.buffer);
      } else {
        // Load the buffer from the URL.
        const xhr = new XMLHttpRequest();
        xhr.open(m.xhr.method, url, true);
        xhr.withCredentials = m.xhr.withCredentials;
        xhr.responseType = 'arraybuffer';

        // Apply any custom headers to the request.
        if (m.xhr.headers) {
          Object.keys(m.xhr.headers).forEach(function (key) {
            xhr.setRequestHeader(key, m.xhr.headers[key]);
          });
        }

        xhr.onload = function () {
          // Make sure we get a successful response back.
          const code = `${xhr.status}`[0];
          if (code !== '0' && code !== '2' && code !== '3') {
            m.emit(
              'error',
              new VoxEvent(0, `Failed loading audio file with status:  ${xhr.status}.`)
            );
            return;
          }

          m.#decodeAudioData(xhr.response);
        };

        xhr.onerror = function () {
          m.emit(
            'error',
            new VoxEvent(0, `Failed loading audio file with status:  ${xhr.status}.`)
          );
        };

        m.#safeXhrSend(xhr);
      }
    } catch (e) {
      console.error(`loadBuffer exp:${e.message}`);
    }
  }

  /**
   * Send the XHR request wrapped in a try/catch.
   * @param  {Object} xhr XHR to send.
   */
  #safeXhrSend(xhr) {
    try {
      xhr.send();
    } catch (e) {
      xhr.onerror();
    }
  }

  /**
   * 原始音频数据，直接通道拷贝
   * @param {[Float32Array]} buf
   * @returns
   */
  #audioBuffer(buf) {
    let R = null;

    try {
      if (!buf?.length) return null;

      const channels = 1;
      const frameCount = buf.length;
      const {sampleRate} = Vox.ctx;
      // AudioBuffer
      const aub = Vox.ctx.createBuffer(channels, frameCount, sampleRate);
      // buf 数据拷贝到通道
      aub.copyToChannel(buf, 0, 0);
      R = aub;
    } catch (e) {
      console.error(`audioBuffer exp:${e.message}`);
    }

    return R;
  }

  /**
   * Decode audio data from an array buffer.
   * @param  {ArrayBuffer} arraybuffer The audio data.
   */
  #decodeAudioData(arraybuffer) {
    const m = this;

    return new Promise((succ, fail) => {
      // Fire a load error if something broke.
      const error = function (err) {
        m.emit('error', new VoxEvent(0, 'Decoding audio data failed.'));
        fail(new Error('Decoding audio data failed.'));
      };

      // Load the sound on success.
      const success = function (buffer) {
        if (buffer && m.sounds.length > 0) {
          const k = m.src.id ?? m.src;
          _cache[k] = buffer;
          // const buf = buffer.getChannelData(0);
          // console.log('decodeAudio', {buf});

          m.#loadSound(buffer);
          succ(buffer);
        } else error();
      };

      // Decode the buffer into an audio source.
      if (typeof Promise !== 'undefined' && Vox.ctx.decodeAudioData.length === 1) {
        Vox.ctx.decodeAudioData(arraybuffer).then(success).catch(error);
      } else {
        Vox.ctx.decodeAudioData(arraybuffer, success, error);
      }
    });
  }

  /**
   * Sound is now loaded, so finish setting everything up and fire the loaded event.
   * @param  {Vox} self
   * @param  {Object} buffer The decoded buffer sound source.
   */
  #loadSound(buffer) {
    const m = this;

    // Set the duration.
    if (buffer && !m.duration) m.duration = buffer.duration;

    // Setup a sprite if none is defined.
    if (Object.keys(m.sprite).length === 0) m.sprite = {__all: [0, m.duration]};

    // Fire the loaded event.
    if (!m.loaded) {
      m.loaded = true;
      m.state = Vox.State.stop;
      m.emit('load', new VoxEvent(0, 'vox load succ.'));
      m.#loadQueue();
    }
  }

  /**
   * 对指定或所有sound执行操作
   * @param {*} id 指定id
   * @param {*} fn 执行函数
   * @returns Vox
   */
  #each(id, fn) {
    const m = this;
    let sd = null;
    if (id) {
      sd = m.sound[id];
      if (sd) fn(sd, id);
    } else {
      for (let i = 0; i < m.sounds.length; i++) {
        sd = m.sounds[i];
        if (fn(sd, sd.id) === false) break; // 退出循环
      }
    }

    return this;
  }
}
