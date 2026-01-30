/**
 * 使用web audio api 实现录音功能
 * 支持子线程边录边转码，避免主线程录音卡顿
 * 支持 mp3，mp3 需引入lame 的 MP3Engine，该文件比较大，需要时引入并提供给 Rec实例
 */
// import request from 'request';
import {Event} from '@wiajs/core';
import Data from './data';
import VoxEvent from './voxEvent';
import Coder from './coder';

const def = {
  autoOpen: true, // 创建时自动获取录音设备
  bufSize: 8192, // 256, 512, 1024, 2048, 4096, 8192, 16384
  inChannel: 1, // 输入声道
  outChanner: 1, // 输出声道

  // 编码
  coder: true, // 转码子线程，边录边转，主线程转码影响录音卡顿，false则保存原始音频，不转码
  codeType: 'pcm', // 编码类型，[mp3|pcm], 默认pcm，mp3 压缩一般用于上传
  frameSize: 1, // 帧大小，pcm 1，mp3 填1152，mp3 按帧压缩音频，每帧为1152个采样点
  sampleRate: 16000, // 48000, 采样频率
  sampleBit: 16, // 采样位深，每个采样数据用两个字节表达
  bitRate: 16, // 一秒多少kbit（kbs），mp3 需要，16 32 64 128，128kbs CD 音质，越大音质越好，文件越大
  stopCode: true, // 停止录音时自动转为PCM编码，否则在获取时转码
  bufBit: 32, // 32 or 16，录音获得的是 32 位
  lame: null, // Mp3 Encoder，文件比较大，需要mp3时传入
};

export default class Rec extends Event {
  /**
   * 录音状态
   */
  static State = {
    null: 0, // 待open
    stop: 1, // 未录音、停止录音
    rec: 2, // 录音中
    end: 3, // 指定录音时长录音，自动停止
  };

  // Create a global ID counter.
  static counter = 999;

  /**
   * Create an record controller.
   * @param {Object} opt Passed in properties
   * @param {Object} parent 页面或容器实例，用于事件发送
   * @return {Rec}
   */
  constructor(opt, parent) {
    super(opt, parent ? [parent] : null, 'rec');
    this.parent = parent; // 父节点，如 Page

    def.bufSize = Rec.#bufSize();
    const o = {...def, ...opt};

    this.opt = o;
    this.init();
  }

  init() {
    const m = this;
    const o = this.opt;

    // 外部传入mp3编码器函数，需执行一次
    if (o.lame) {
      o.lame();
      o.Mp3Encoder = o.lame.Mp3Encoder;
      o.WavHeader = o.lame.WavHeader;
    }

    // Setup all other default properties.
    m.state = Rec.State.null; // 整体组件整体
    m.opened = false; // 录音设备是的打开

    m.pool = o.pool || 5;
    m.data = {}; // 多次录音，产生多个录音数据，不用需clear清除复用。

    m.coder = null; // 转码子线程
    m.queue = [];
    m.recLock = false;
    m.id = 0; // 当前录音data id

    // Setup event listeners.
    if (o.onopen) m.on('open', o.onopen);
    if (o.onstart) m.on('start', o.onstart);
    if (o.onpause) m.on('pause', o.onpause);
    if (o.onend) m.on('end', o.onend);
    if (o.onstop) m.on('stop', o.onstop);
    if (o.onerror) m.on('error', o.onerror);

    if (!Rec.ctx) Rec.ctx = new AudioContext(); // 用户交互后方可使用
    m.ctx = Rec.ctx;

    if (o.autoOpen) m.open();
  }

  destroy() {
    let m = this;
    m.close();
    m.data = null;
    m = null;
  }

  /**
   * 打开录音设备（麦克风），录音前，需 await open() 打开设备！
   * 打开约需要1秒时间
   * @returns
   */
  async open() {
    const m = this;
    let R = false;

    try {
      if (!m.ctx) return false;
      if (m.opened) return true;

      const o = m.opt;
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      if (stream) {
        m.opened = true;
        m.state = Rec.State.stop;
        m.stream = stream;
        m.sourceNode = m.ctx.createMediaStreamSource(stream);
        m.scriptNode = this.ctx.createScriptProcessor(o.bufSize, o.inChannel, o.outChanner);

        const {coder, codeType, Mp3Encoder, bufBit, bitRate, sampleRate, sampleBit} = m.opt;
        // 创建数据处理实例
        const d = new Data(m, {
          coder,
          codeType,
          Mp3Encoder,
          sampleRate,
          sampleBit,
          bitRate,
          bufBit,
        });
        m.data[d.id] = d;

        if (o.coder && !m.corder) m.coder = m.worker();

        m.emit('open', new VoxEvent(0, 'device open succ.'));

        R = true;
      }
    } catch (e) {
      console.error(`open exp:${e.message}`);
    }
    return R;
  }

  close() {
    const m = this;
    m.stop();

    // 关闭子线程
    if (m.coder) {
      m.coder.terminate();
      m.coder = null;
    }

    m.sourceNode = null;
    m.scriptNode = null;
    m.#each(0, (d, i) => {
      d.destroy();
    });
  }

  post(num, roId) {
    // return request({
    //   url: '/ScoresInput/scores/voiceInputScores',
    //   method: 'post',
    //   params: {
    //     num,
    //     roId,
    //   },
    // });
  }

  /**
   * 编码子线程
   */
  worker() {
    let R = null;

    try {
      const m = this;
      const o = m.opt;

      if (m.coder) return m.coder;

      // 创建转码子线程，边录边转码
      // worker 代码文件
      const fn = Coder.toString();
      // 编码函数作为Coder参数传入线程
      // 把函数转成一个自执行函数，mp3编码器作为函数参数传入
      const blob = o.lame ? new Blob([`(${fn})(${o.lame.toString()})`]) : new Blob([`(${fn})()`]);
      const codeUrl = URL.createObjectURL(blob);
      m.coder = new Worker(codeUrl);

      /* setTimeout(function () {
        (window.URL || window.webkitURL).revokeObjectURL(coderUrl);
        // 必须要释放，不然每次调用内存都明显泄露内存
      }, 10000); // chrome 83 file协议下如果直接释放，将会使WebWorker无法启动
      */

      m.coder.postMessage({
        act: 'init',
        data: {
          inRate: Rec.ctx.sampleRate,
          rate: o.sampleRate,
          bit: o.sampleBit,
          bitRate: o.bitRate,
          codeType: o.codeType,
          frameSize: o.frameSize,
        },
      });

      m.coder.onmessage = ev => {
        const d = ev.data;
        if (d.act === 'msg') console.log(`rec receive msg：${d.data}`);
        else if (d.act === 'stop' && m.id) {
          const data = m.data[m.id];
          // console.log('rec receive data', {data: d.data});
          if (o.codeType === 'mp3') data.mp3 = new Int8Array(d.data);
          else data.pcm = new Int16Array(d.data);

          console.log('rec receive data', {id: m.id, codeType: o.codeType, data});
        }
      };

      console.info('code worker created succ.');
      R = m.coder;
    } catch (e) {
      console.error(` exp:${e.message}`);
    }

    return R;
  }

  /**
   * 启动录音，返回当前录音数据对象id
   * @param {*} opt {delay: 延迟多少毫秒开始录音, time: 多少毫秒后自动停止}
   * @returns
   */
  async start(opt) {
    let R = 0;

    const m = this;
    const o = m.opt;

    try {
      if (!m.opened) return false;

      // Get the selected data, or get one from the pool, or create new.
      // 指定数据或从空闲数据对象中取一个或创建新的数据对象
      const data = m.#inactiveData(); // id++

      // If the data doesn't exist, do nothing.
      if (!data) return null;

      // 虽然浏览器提示 ScriptProcessor 接口过时，建议使用新接口 audioWorklet，
      // 新接口很多浏览器不支持，兼容性不好。ScriptProcessor接口更稳健，移动端性能更强

      // 准备启动录音
      m.id = data.id;
      m.state = Rec.State.rec;
      data.cleared = false;
      data.paused = false;
      data.ended = false;

      // Make sure the AudioContext isn't suspended, and resume it if it is.
      await Rec.#autoResume();

      // 通知子线程，准备新的录音
      m.coder?.postMessage({act: 'start'});

      // 监听录音的过程，写入数据！
      m.scriptNode.onaudioprocess = ev => {
        // 单声道录制，所以只需要拿到左声道的数据流即可。
        // 缓冲区是共享内存，后面会被覆盖，数据须拷贝出来！！！

        // 拷贝方式一
        // const buf = new Float32Array(ev.inputBuffer.length);
        // ev.inputBuffer.copyFromChannel(buf, 0, 0);

        // 拷贝方式二
        const buf = ev.inputBuffer.getChannelData(0);
        if (buf.length) {
          // console.log('onaudioprocess', {buf, inBuf: ev.inputBuffer});
          data.input(new Float32Array(buf));
          if (m.coder) {
            const d = new Float32Array(buf).buffer;
            const msg = {act: 'code', data: d};
            // transferList数组类型必须为 ArrayBuffer, MessagePort and ImageBitmap
            m.coder.postMessage(msg, [msg.data]);
          }
        }
      };

      const startRec = function () {
        setTimeout(function () {
          m.emit('start', new VoxEvent(data?.id, 'vox start rec...'));
          // m.#loadQueue();
        }, 0);

        // 音源连接到处理节点，启动录音
        m.sourceNode.connect(m.scriptNode);
        // 处理节点连接到麦克风？
        m.scriptNode.connect(m.ctx.destination);
      };

      // 延迟录音
      if (opt?.delay) setTimeout(startRec, opt.delay);
      else startRec();

      if (opt?.time) setTimeout(m::m.stop, opt.time - (opt?.delay ?? 0));

      R = data.id;
    } catch (e) {
      console.error(`start exp:${e.message}`);
    }

    return R;
  }

  /**
   * 停止录音
   * @param {*} internal 是否内部调用
   * @returns
   */
  stop(internal) {
    const m = this;

    try {
      if (m.state !== Rec.State.rec || !m.id || !m.data[m.id]) return m;

      m.state = Rec.State.stop;

      const d = m.data[m.id];
      d.paused = true;
      d.ended = true;

      // Make sure the AudioBufferSourceNode has been created.
      if (m.sourceNode) {
        m.sourceNode.disconnect();
        m.scriptNode.disconnect();
      }

      if (m.coder) {
        setTimeout(() => m.coder.postMessage({act: 'stop'}), 0);
        if (!internal) setTimeout(() => m.emit('stop', new VoxEvent(d.id, 'rec stop.')), 20);
        // m.coder.terminate();
        // m.coder = null;
      } else if (!internal) setTimeout(() => m.emit('stop', new VoxEvent(d.id, 'rec stop.')), 0);

      // if (m.stopCode) {
      // }
      // console.log('stop.');
    } catch (e) {
      console.error(`stop exp:${e.message}`);
    }

    return m;
  }

  /**
   * 停止录音
   * @param {*} internal 是否内部调用
   * @returns
   */
  pause(internal) {
    const m = this;

    try {
      if (m.state !== Rec.State.rec || !m.id || !m.data[m.id]) return m;

      m.state = Rec.State.stop;

      const d = m.data[m.id];
      d.paused = true;

      // Make sure the AudioBufferSourceNode has been created.
      if (m.sourceNode) {
        m.sourceNode.disconnect();
        m.scriptNode.disconnect();
        // console.log('stop.');
        if (!internal) m.emit('pause', new VoxEvent(d.id, 'rec pause.'));
      }
    } catch (e) {
      console.error(`pause exp:${e.message}`);
    }

    return m;
  }

  async getBlob(id, type) {
    let R = null;
    try {
      const m = this;
      if (!id || !m.data[id]) return null;

      if (type === 'pcm') R = m.data[id].getPcm();
      else if (type) R = await m.data[id].getBlob(type);
    } catch (e) {
      console.error(`getBlob exp:${e.message}.`);
    }
    return R;
  }

  /**
   * 获得指定录音数据的原始buffer，无需转码，可直接用于播放
   * @param {*} id
   * @returns
   */
  getBuf(id) {
    let R = null;
    try {
      const m = this;
      if (!id || !m.data[id]) return null;

      R = m.data[id].getBuf();
    } catch (e) {
      console.error(`getBuf exp:${e.message}.`);
    }
    return R;
  }

  /**
   * 获得 mp3 音频帧 buffer，用于评测传送或其他上传
   * @param {Number} id
   * @returns
   */
  async getMp3(id) {
    let R = null;
    try {
      const m = this;
      if (!id || !m.data[id]) return null;

      R = await m.data[id].getMp3();
    } catch (e) {
      console.error(`getMp3 exp:${e.message}.`);
    }
    return R;
  }

  /**
   * 清除指定或全部录音数据
   * @param {*} id
   */
  clear(id) {
    const m = this;
    m.#each(id, (d, i) => {
      d.clear();
    });
  }

  /**
   * 根据当前环境， 返回一个合适的Buffer Size，HTML5模式的录音机在边录边评时使用。<br/>
   * @return  {int} - 返回当前环境合适的buffer size。
   */
  static #bufSize() {
    let R = 4096;

    if (/(Win(dows )?NT 6\.2)/.test(navigator.userAgent)) {
      R = 1024; // Windows 8
    } else if (/(Win(dows )?NT 6\.1)/.test(navigator.userAgent)) {
      R = 1024; // Windows 7
    } else if (/(Win(dows )?NT 6\.0)/.test(navigator.userAgent)) {
      R = 2048; // Windows Vista
    } else if (/Win(dows )?(NT 5\.1|XP)/.test(navigator.userAgent)) {
      R = 4096; // Windows XP
    } else if (/Mac|PPC/.test(navigator.userAgent)) {
      R = 1024; // Mac OS X
    } else if (/Linux/.test(navigator.userAgent)) {
      R = 8192; // Linux
    } else if (/iPhone|iPad|iPod/.test(navigator.userAgent)) {
      R = 2048; // iOS
    } else R = 16384; // Otherwise

    return R;
  }

  /**
   * 对指定或所有data执行操作
   * @param {*} id 指定id
   * @param {*} fn 执行函数
   * @returns Rec
   */
  #each(id, fn) {
    const m = this;
    let d = null;
    if (id) {
      d = m.data[id];
      if (d) fn(d, id);
    } else {
      const ks = Object.keys(m.data);
      for (let i = 0; i < ks.length; i++) {
        const k = ks[i];
        d = m.data[k];
        if (fn(d, d.id) === false) break; // 退出循环
      }
    }

    return this;
  }

  /**
   * Return an inactive data from the pool or create a new one.
   * @return {Data} Record object.
   */
  #inactiveData() {
    const m = this;

    m.#drain();

    const ks = Object.keys(m.data);
    // Find the first inactive node to recycle.
    for (let i = 0; i < ks.length; i++) {
      const k = ks[i];
      if (m.data[k].cleared) return m.data[k].reset();
    }

    // If no inactive node was found, create a new one.
    const {coder, codeType, Mp3Encoder, bufBit, bitRate, sampleRate, sampleBit} = m.opt;
    // 创建数据处理实例
    const d = new Data(m, {coder, codeType, Mp3Encoder, sampleRate, sampleBit, bitRate, bufBit});

    m.data[d.id] = d;
    return d;
  }

  /**
   * Drain excess inactive sounds from the pool.
   */
  #drain() {
    const m = this;
    const limit = m.pool;
    let cnt = 0;
    let i = 0;

    // If there are less sounds than the max pool size, we are done.
    const ks = Object.keys(m.data);
    if (ks.length < limit) return;

    // Count the number of inactive sounds.
    for (i = 0; i < ks.length; i++) {
      if (m.data[ks[i]].cleared) {
        cnt++;
      }
    }

    // Remove excess inactive sounds, going in reverse order.
    for (i = ks.length - 1; i >= 0; i--) {
      if (cnt <= limit) return;

      const k = ks[i];
      if (m.data[k].cleared) {
        m.data[k].destroy();
        cnt--;
      }
    }
  }

  /**
   * Automatically resume the Web Audio AudioContext when a new sound is played.
   * @return {Vox}
   */
  static async #autoResume() {
    const m = this;

    try {
      if (!m.ctx || typeof m.ctx.resume === 'undefined') {
        return;
      }

      // console.log(`autoResume state:${m.state}`);
      if (m.ctx.state === 'interrupted' || m.ctx.state === 'suspended') {
        await m.ctx.resume();
        m.state = 'running';
        console.log('Rec autoResume state:running.');

        // Emit to all Howls that the audio has resumed.
        // for (let i = 0; i < m.voxs.length; i++) {
        //   m.voxs[i].emit('resume');
        // }
      }
    } catch (e) {
      console.error(`#autoResume exp:${e.message}`);
    }

    return m;
  }
}

/**
 * 事件简洁调用
 * vox.on('end',fn) => vox.onend(fn)
 */
'open,start,pause,end,stop,error,resume'.split(',').forEach(function (event) {
  Rec.prototype[`on${event}`] = function (...args) {
    if (typeof args[0] === 'undefined') {
      this.emit(event);
      return this;
    }
    return this.on(event, ...args);
  };
});
