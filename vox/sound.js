/**
 * Single Sound Methods
 *************************************************************************
 */

/**
 * Setup the sound object, which each node attached to a Howl group is contained in.
 * @param {Object} howl The Howl parent group.
 */
export default class Sound {
  constructor(vox) {
    this.parent = vox;
    this.init();
  }

  /**
   * Initialize a new Sound object.
   * @return {Sound}
   */
  init() {
    const m = this;
    const {parent} = m;

    m.Vox = parent.constructor;

    // Setup the default parameters.
    m.mute = parent.opt.mute;
    m.loop = parent.opt.loop; // 循环次数
    m.loopDelay = parent.opt.loopDelay; // 循环间隔
    m.volume = parent.opt.volume;
    m.rate = parent.opt.rate;

    m.seek = 0; // 播放时标
    m.start = 0; // 音频片段起始
    m.stop = 0; // 音频片段终止
    m.rateSeek = 0;

    m.paused = true; // init stop ended pause: true, play: false
    m.ended = true; // init stop ended: true, play seek: false
    m.sync = false;

    m.pauseTime = m.Vox.ctx.currentTime;
    m.playTime = m.Vox.ctx.currentTime;
    m.rateTime = m.Vox.ctx.currentTime;
    m.delay = 0; // 延迟播放时间，启动播放时间为 playTime - delay

    m.playCount = 0;

    m.sprite = '__all'; // default sprite

    // Generate a unique ID for this sound.
    m.id = ++m.Vox.counter; // 全局静态变量

    // Create the new node.
    m.create();

    return m;
  }

  /**
   * Create and setup a new sound object, whether HTML5 Audio or Web Audio.
   * @return {Sound}
   */
  create() {
    const m = this;
    const {parent} = m;
    const volume = m.mute || parent.opt.mute ? 0 : m.volume;

    if (parent.webAudio) {
      // Create the gain node for controlling volume (the source will connect to this).
      m.node =
        typeof m.Vox.ctx.createGain === 'undefined'
          ? m.Vox.ctx.createGainNode()
          : m.Vox.ctx.createGain();
      m.node.gain.setValueAtTime(volume, m.Vox.ctx.currentTime);
      m.node.paused = true;
      m.node.connect(m.Vox.masterGain);
    }

    return m;
  }

  /**
   * Reset the parameters of this sound to the original state (for recycle).
   * @return {Sound}
   */
  reset() {
    const m = this;
    const {parent} = m;

    // Reset all of the parameters of this sound.
    m.mute = parent.opt.mute;
    m.loop = parent.opt.loop;
    m.loopDelay = parent.opt.loopDelay; // 循环间隔

    m.volume = parent.opt.volume;
    m.rate = parent.opt.rate;

    m.seek = 0;
    m.rateSeek = 0;
    m.start = 0;
    m.stop = 0;

    m.pauseTime = m.Vox.ctx.currentTime;
    m.playTime = m.Vox.ctx.currentTime;
    m.rateTime = m.Vox.ctx.currentTime;
    m.delay = 0; // 延迟播放时间，启动播放时间为 playTime - delay

    m.playCount = 0;

    m.paused = true;
    m.ended = true;
    m.sync = false;
    m.sprite = '__all';

    delete parent.sound[m.id];
    // Generate a new ID so that it isn't confused with the previous sound.
    m.id = ++m.Vox.counter;
    parent.sound[m.id] = m;

    return m;
  }
}
