/**
 * Vox 静态函数
 */

/**
 * 初始化，仅运行一次
 * @returns
 */
function init() {
  const m = this;

  if (m.inited) return m; // 仅运行一次

  // Create a global ID counter.
  m.counter = 999;

  // Internal properties.
  m.codecs = null; // 支持的媒体类型
  m.voxs = []; // 创建的vox对象数组
  m.muted = false;
  m._volume = 1;
  m.canPlayEvent = 'canplaythrough';
  m.navigator = window?.navigator;

  // Public properties.
  m.masterGain = null;
  m.noAudio = false;
  m.usingWebAudio = true;
  m._autoSuspend = true;
  m.ctx = null;

  // Set to false to disable the auto audio unlocker.
  m.autoUnlock = true;

  m.setup();

  m.inited = true;

  return m;
}

/**
 * Setup various state values for global tracking.
 * @return {Vox}
 */
function setup() {
  const m = this;

  // Keeps track of the suspend/resume state of the AudioContext.
  m.state = m.ctx ? m.ctx.state || 'suspended' : 'suspended';

  // Automatically begin the 30-second suspend process
  m.autoSuspend();

  // Test to make sure audio isn't disabled in Internet Explorer.
  try {
    const test = new Audio();
    if (test.muted) {
      m.noAudio = true;
    }
  } catch (e) {
    console.error(`new Audio exp:${e.message}.`);
  }

  // Check for supported codecs.
  if (!m.noAudio && !m.codecs) m.setupCodecs();

  return m;
}

/**
 * Setup the audio context when available
 */
function setupAudioContext() {
  const m = this;

  if (!m.usingWebAudio) return;

  // Check if we are using Web Audio and setup the AudioContext if we are.
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    m.ctx = new AudioContext();

    // console.log('setupAudioContext');

    if (!m.ctx) m.usingWebAudio = false;
  } catch (e) {
    m.usingWebAudio = false;
  }

  // If the audio context creation still failed, set using web audio to false.
  if (!m.ctx) this.usingWebAudio = false;

  // Check if a webview is being used on iOS8 or earlier (rather than the browser).
  // If it is, disable Web Audio as it causes crashing.
  const iOS = /iP(hone|od|ad)/.test(window.navigator && window.navigator.platform);
  const appVersion =
    window.navigator && window.navigator.appVersion.match(/OS (\d+)_(\d+)_?(\d+)?/);
  const version = appVersion ? parseInt(appVersion[1], 10) : null;
  if (iOS && version && version < 9) {
    const safari = /safari/.test(window.navigator && window.navigator.userAgent.toLowerCase());
    if (window.navigator && !safari) {
      m.usingWebAudio = false;
    }
  }

  // Create and expose the master GainNode when using Web Audio (useful for plugins or advanced usage).
  if (m.usingWebAudio) {
    m.masterGain =
      typeof m.ctx.createGain === 'undefined' ? m.ctx.createGainNode() : m.ctx.createGain();
    m.masterGain.gain.setValueAtTime(m.muted ? 0 : m._volume, m.ctx.currentTime);
    m.masterGain.connect(m.ctx.destination);
  }

  // Re-run the setup on Vox.
  m.setup();

  return m;
}

/**
 * Check for browser support for various codecs and cache the results.
 * @return {Howler}
 */
function setupCodecs() {
  const m = this;

  try {
    let audioTest = null;

    // Must wrap in a try/catch because IE11 in server mode throws an error.
    try {
      audioTest = typeof Audio !== 'undefined' ? new Audio() : null;
    } catch (err) {
      return m;
    }

    if (!audioTest || typeof audioTest.canPlayType !== 'function') {
      return m;
    }

    const mpegTest = audioTest.canPlayType('audio/mpeg;').replace(/^no$/, '');

    const navigator = window?.navigator;

    // Opera version <33 has mixed MP3 support, so we need to check for and block it.
    const ua = navigator ? navigator.userAgent : '';
    const checkOpera = ua.match(/OPR\/([0-6].)/g);
    const isOldOpera = checkOpera && parseInt(checkOpera[0].split('/')[1], 10) < 33;
    const checkSafari = ua.indexOf('Safari') !== -1 && ua.indexOf('Chrome') === -1;
    const safariVersion = ua.match(/Version\/(.*?) /);
    const isOldSafari = checkSafari && safariVersion && parseInt(safariVersion[1], 10) < 15;

    m.codecs = {
      mp3: !!(!isOldOpera && (mpegTest || audioTest.canPlayType('audio/mp3;').replace(/^no$/, ''))),
      mpeg: !!mpegTest,
      opus: !!audioTest.canPlayType('audio/ogg; codecs="opus"').replace(/^no$/, ''),
      ogg: !!audioTest.canPlayType('audio/ogg; codecs="vorbis"').replace(/^no$/, ''),
      oga: !!audioTest.canPlayType('audio/ogg; codecs="vorbis"').replace(/^no$/, ''),
      wav: !!(
        audioTest.canPlayType('audio/wav; codecs="1"') || audioTest.canPlayType('audio/wav')
      ).replace(/^no$/, ''),
      aac: !!audioTest.canPlayType('audio/aac;').replace(/^no$/, ''),
      caf: !!audioTest.canPlayType('audio/x-caf;').replace(/^no$/, ''),
      m4a: !!(
        audioTest.canPlayType('audio/x-m4a;') ||
        audioTest.canPlayType('audio/m4a;') ||
        audioTest.canPlayType('audio/aac;')
      ).replace(/^no$/, ''),
      m4b: !!(
        audioTest.canPlayType('audio/x-m4b;') ||
        audioTest.canPlayType('audio/m4b;') ||
        audioTest.canPlayType('audio/aac;')
      ).replace(/^no$/, ''),
      mp4: !!(
        audioTest.canPlayType('audio/x-mp4;') ||
        audioTest.canPlayType('audio/mp4;') ||
        audioTest.canPlayType('audio/aac;')
      ).replace(/^no$/, ''),
      weba: !!(
        !isOldSafari && audioTest.canPlayType('audio/webm; codecs="vorbis"').replace(/^no$/, '')
      ),
      webm: !!(
        !isOldSafari && audioTest.canPlayType('audio/webm; codecs="vorbis"').replace(/^no$/, '')
      ),
      dolby: !!audioTest.canPlayType('audio/mp4; codecs="ec-3"').replace(/^no$/, ''),
      flac: !!(
        audioTest.canPlayType('audio/x-flac;') || audioTest.canPlayType('audio/flac;')
      ).replace(/^no$/, ''),
    };
  } catch (e) {
    console.error(`setupCodecs exp:${e.message}.`);
  }

  return m;
}

/**
 * Automatically suspend the Web Audio AudioContext after no sound has played for 30 seconds.
 * This saves processing/energy and fixes various browser-specific bugs with audio getting stuck.
 * @return {Vox}
 */
function autoSuspend() {
  const m = this;

  if (!m._autoSuspend || !m.ctx || typeof m.ctx.suspend === 'undefined' || !m.usingWebAudio) {
    return;
  }

  // Check if any sounds are playing.
  for (let i = 0; i < m.voxs.length; i++) {
    if (m.voxs[i]._webAudio) {
      for (let j = 0; j < m.voxs[i].sounds.length; j++) {
        if (!m.voxs[i].sounds[j].paused) {
          return m;
        }
      }
    }
  }

  if (m.suspendTimer) clearTimeout(m.suspendTimer);

  // If no sound has played after 30 seconds, suspend the context.
  m.suspendTimer = setTimeout(function () {
    if (!m._autoSuspend) {
      return;
    }

    m.suspendTimer = null;
    m.state = 'suspending';

    // console.log(`autoSuspend1 state:${m.state}`);

    // Handle updating the state of the audio context after suspending.
    const handleSuspension = function () {
      m.state = 'suspended';
      // console.log(`autoSuspend2 state:${m.state}`);

      if (m.resumeAfterSuspend) {
        delete m.resumeAfterSuspend;
        m.autoResume();
      }
    };

    // Either the state gets suspended or it is interrupted.
    // Either way, we need to update the state to suspended.
    m.ctx.suspend().then(handleSuspension, handleSuspension);

    // console.log('autoSuspend3 state:suspended.');
  }, 30000);

  return m;
}

/**
 * Automatically resume the Web Audio AudioContext when a new sound is played.
 * @return {Vox}
 */
function autoResume() {
  const m = this;

  if (!m.ctx || typeof m.ctx.resume === 'undefined' || !m.usingWebAudio) {
    return;
  }

  // console.log(`autoResume state:${m.state}`);
  if (m.state === 'running' && m.ctx.state !== 'interrupted' && m.suspendTimer) {
    clearTimeout(m.suspendTimer);
    m.suspendTimer = null;
  } else if (m.state === 'suspended' || (m.state === 'running' && m.ctx.state === 'interrupted')) {
    m.ctx.resume().then(function () {
      m.state = 'running';

      // console.log(`autoResume state:running voxs:${m.voxs.length}`);

      // Emit to all Howls that the audio has resumed.
      for (let i = 0; i < m.voxs.length; i++) {
        m.voxs[i].emit('resume');
      }
    });

    if (m.suspendTimer) {
      clearTimeout(m.suspendTimer);
      m.suspendTimer = null;
    }
  } else if (m.state === 'suspending') {
    m.resumeAfterSuspend = true;
  }

  return m;
}

/**
 * Some browsers/devices will only allow audio to be played after a user interaction.
 * Attempt to automatically unlock audio on the first user interaction.
 * Concept from: http://paulbakaus.com/tutorials/html5/web-audio-on-ios/
 * @return {Vox}
 */
function unlockAudio() {
  const m = this;

  // Only run this if Web Audio is supported and it hasn't already been unlocked.
  if (m.audioUnlocked || !m.ctx) return;

  m.audioUnlocked = false;
  m.autoUnlock = false;
  m.unlocking = false;

  // Some mobile devices/platforms have distortion issues when opening/closing tabs and/or web views.
  // Bugs in the browser (especially Mobile Safari) can cause the sampleRate to change from 44100 to 48000.
  // By calling Vox.destroy(), we create a new AudioContext with the correct sampleRate.
  if (!m.mobileUnloaded && m.ctx.sampleRate !== 44100) {
    m.mobileUnloaded = true;
    m.destroy();
  }

  // Scratch buffer for enabling iOS to dispose of web audio buffers correctly, as per:
  // http://stackoverflow.com/questions/24119684
  m.scratchBuffer = m.ctx.createBuffer(1, 1, 22050);

  // Call this method on touch start to create and play a buffer,
  // then check if the audio actually played to determine if
  // audio has now been unlocked on iOS, Android, etc.
  const unlock = function (ev) {
    // console.log('unlock', {ev, unlocking: m.unlocking});
    if (m.unlocking) return;
    m.unlocking = true;

    // Fix Android can not play in suspend state.
    m.autoResume();

    // Create an empty buffer.
    const source = m.ctx.createBufferSource();
    source.buffer = m.scratchBuffer;
    source.connect(m.ctx.destination);

    // Play the empty buffer.
    if (typeof source.start === 'undefined') {
      source.noteOn(0);
    } else {
      source.start(0);
    }

    // Calling resume() on a stack initiated by user gesture is what actually unlocks the audio on Android Chrome >= 55.
    if (typeof m.ctx.resume === 'function') m.ctx.resume();

    // Setup a timeout to check that we are unlocked on the next event loop.
    source.onended = function () {
      source.disconnect(0);

      // Update the unlocked state and prevent this check from happening again.
      m.audioUnlocked = true;

      // Remove the touch start listener.
      // document.removeEventListener('touchstart', unlock, true);
      document.removeEventListener('touchend', unlock, true);
      document.removeEventListener('click', unlock, true);
      // document.removeEventListener('keydown', unlock, true);

      // Let all sounds know that audio has been unlocked.
      for (let i = 0; i < m.voxs.length; i++) {
        m.voxs[i].emit('unlock');
      }
    };
  };

  // TODO:多次触发重入问题
  // Setup a touch start listener to attempt an unlock in.
  // touchstart 无效
  // document.addEventListener('touchstart', unlock, true);
  document.addEventListener('touchend', unlock, true);
  document.addEventListener('click', unlock, true);
  // document.addEventListener('keydown', unlock, true);

  return m;
}

/**
 * Unload and destroy all currently loaded Vox objects.
 * unload -> reset
 * @return {Howler}
 */
function destroy() {
  const m = this;

  for (let i = m.voxs.length - 1; i >= 0; i--) {
    m.voxs[i].destroy();
  }

  // Create a new AudioContext to make sure it is fully reset.
  if (m.usingWebAudio && m.ctx && typeof m.ctx.close !== 'undefined') {
    m.ctx.close();
    m.ctx = null;
    m.setupAudioContext();
  }

  return m;
}

/**
 * Check for codec support of specific extension.
 * @param  {String} ext Audio file extention.
 * @return {Boolean}
 */
function codec(ext) {
  const m = this;
  return m.codecs?.[ext.replace(/^x-/, '')];
}

/**
 * Get/set the global volume for all sounds.
 * @param  {Float} vol Volume from 0.0 to 1.0.
 * @return {Howler/Float}     Returns self or current volume.
 */
function volume(vol) {
  const m = this;
  vol = parseFloat(vol);

  // If we don't have an AudioContext created yet, run the setup.
  if (!m.ctx) m.setupAudioContext();

  if (typeof vol !== 'undefined' && vol >= 0 && vol <= 1) {
    m._volume = vol;

    // Don't update any of the nodes if we are muted.
    if (m.muted) return m;

    // When using Web Audio, we just need to adjust the master gain.
    m.masterGain.gain.setValueAtTime(vol, m.ctx.currentTime);

    return m;
  }

  return m._volume;
}

/**
 * Handle muting and unmuting globally.
 * @param  {Boolean} muted Is muted or not.
 */
function mute(muted) {
  const m = this;

  // If we don't have an AudioContext created yet, run the setup.
  if (!m.ctx) m.setupAudioContext();

  m.muted = muted;

  // With Web Audio, we just need to mute the master gain.
  m.masterGain.gain.setValueAtTime(muted ? 0 : m._volume, m.ctx.currentTime);

  return m;
}

/**
 * Handle stopping all sounds globally.
 */
function stop() {
  const m = this;

  // Loop through all Howls and stop them.
  for (let i = 0; i < m.voxs.length; i++) {
    m.voxs[i].stop();
  }

  return m;
}

export {
  init,
  setup,
  setupAudioContext,
  setupCodecs,
  autoSuspend,
  autoResume,
  unlockAudio,
  destroy,
  codec,
  volume,
  mute,
  stop,
};
