/**
 * Single Recorder Audio Data
 * 录音数据，一次录音产生一个录音数据对象
 * clear后，可重复使用。
 */

// lamejs MP3 编码器，代码比较大
// 考虑使用插件方式加载，不需要的可不加载
const def = {
  sampleRate: 16000, // 44100, 采样频率
  sampleBit: 16, // 采样位深，每个采样数据用两个字节表达
  bitRate: 16, // 8的倍数，128Kbp/s，音质接近于CD
  coder: true, // 子线程转码，录音同时转成 16K采样率的pcm
  codeType: 'pcm', // 编码类型，[mp3|pcm], 默认pcm，mp3 压缩一般用于上传
  // frameSize: 1, // 帧大小，pcm 1，mp3 按帧压缩音频，每帧为1152个采样点，
  bufBit: 32, // 32 or 16，录音获得的是 32 位
  Mp3Encoder: null, // 可选，外部传入
};

// 去掉lamejs开头的标记信息帧，免得mp3解码出来的时长比pcm的长太多
const mp3TrimFix = {
  // minfiy keep name
  rm: mp3ReadMeta,

  fn(mp3Buffers, length, pcmLength, pcmSampleRate) {
    const meta = this.rm(mp3Buffers, length);
    if (!meta) return {err: 'mp3非预定格式'};

    const pcmDuration = Math.round((pcmLength / pcmSampleRate) * 1000);

    // 开头多出这么多帧，移除掉；正常情况下最多为2帧
    const num = Math.floor((meta.duration - pcmDuration) / meta.frameDurationFloat);

    if (num > 0) {
      let size = num * meta.frameSize - (meta.hasPadding ? 1 : 0);
      // 首帧没有填充，第二帧可能有填充，这里假设最多为2帧（测试并未出现3帧以上情况），
      // 其他帧不管，就算出现了并且导致了错误后面自动容错
      // eslint-disable-next-line no-param-reassign
      length -= size;
      let arr0 = 0;
      const arrs = [];

      for (let i = 0; i < mp3Buffers.length; i++) {
        const arr = mp3Buffers[i];
        if (size <= 0) break;

        if (size >= arr.byteLength) {
          size -= arr.byteLength;
          arrs.push(arr);
          mp3Buffers.splice(i, 1);
          i--;
        } else {
          mp3Buffers[i] = arr.slice(size);
          arr0 = arr;
          size = 0;
        }
      }

      const checkMeta = this.rm(mp3Buffers, length);
      if (!checkMeta) {
        // 还原变更，应该不太可能会出现
        arr0 && (mp3Buffers[0] = arr0);
        for (let i = 0; i < arrs.length; i++) {
          mp3Buffers.splice(i, 0, arrs[i]);
        }
        meta.err = 'fix后数据错误，已还原，错误原因不明';
      }

      meta.trimFix = {};
      const fix = meta.trimFix;
      fix.remove = num;
      fix.removeDuration = Math.round(num * meta.frameDurationFloat);
      fix.duration = Math.round((length * 8) / meta.sampleBit);
    }

    return meta;
  },
};

export default class Data {
  recRate = 48000; // 录音实际采样率

  constructor(rec, opt) {
    const m = this;
    const o = {...def, ...opt};
    m.recRate = rec ? rec.ctx.sampleRate : 44100;
    m.opt = o;
    m.rec = rec;
    m.Rec = rec.constructor;

    m.paused = true; // init stop ended pause: true, rec: false
    m.ended = true; // init stop ended: true, rec: false

    m.pauseTime = m.Rec.ctx.currentTime;
    m.playTime = m.Rec.ctx.currentTime;

    // Generate a unique ID for this data.
    m.id = ++m.Rec.counter; // 全局静态变量
    m.buffer = []; // 录音片段，Float32Array 转换为 Int16Array，减少内存消耗
    m.pcm = null;
    m.size = 0;
    m.cleared = true; // 数据是否被清除
  }

  destroy() {
    let m = this;
    m.clear();
    m.buffer = null;
    m.pcm = null;
    if (m.rec.data[m.id]) delete m.rec.data[m.id];

    m = null;

    return null;
  }

  /**
   * 清除数据，给新的录音使用
   */
  clear() {
    const m = this;
    m.buffer = [];
    m.pcm = null;
    m.mp3 = null;

    m.size = 0;
    m.cleared = true;
  }

  /**
   * Reset the parameters of this data to the original state (for recycle).
   * @return {Data}
   */
  reset() {
    const m = this;

    delete m.rec.data[m.id];
    // Generate a new ID so that it isn't confused with the previous sound.
    m.id = ++m.Rec.counter;

    m.rec.data[m.id] = m;
    m.clear();

    m.paused = true;
    m.ended = true;
    m.pauseTime = m.Rec.ctx.currentTime;
    m.playTime = m.Rec.ctx.currentTime;

    return m;
  }

  /**
   * 浏览器回传的音频数据处理
   * 将 Float32Array 转换为 Int16Array
   * @param {Float32Array} data 录音缓冲区取出来的数据
   * getChannelData(0) 在raw模式下有问题！
   */
  input(data) {
    const m = this;
    const o = m.opt;

    try {
      const size = data.length;
      m.size += size;

      // 不转码，32位原始数据保存
      if (o.bufBit === 32) m.buffer.push(data);
      // 转换为 16位数据保存
      else {
        const pcm = m.#reshape(data);
        m.buffer.push(pcm);
      }
    } catch (e) {
      console.error(` exp:${e.message}`);
    }
  }

  /**
   * 返回录音的buffer数据
   * @returns
   */
  getBuf() {
    let R = null;

    try {
      const rt = this.#flatBuf();

      R = rt?.data; // 转换后的pcm数据
    } catch (e) {
      console.error(`getBuf exp:${e.message}`);
    }

    return R;
  }

  /**
   * 将原始二维buffer数组转换为一维
   * @returns 
   * {
        rate: 采样率,
        data：数据，Float32Array or Int16Array
        bit: 数据存储的bit位，32 or 16,
      }
   */
  #flatBuf() {
    let R = null;
    const m = this;
    const buf = m.buffer;

    try {
      // 本次需处理的字节数量
      let size = 0;
      buf.forEach(b => (size += b.length));
      const data = m.opt.bufBit === 32 ? new Float32Array(size) : new Int16Array(size);
      let idx = 0;

      // 处理数据
      for (let i = 0, bufLen = buf.length; i < bufLen; i++) {
        const d = buf[i];
        for (let j = 0, len = d.length; j < len; j++) {
          data[idx] = d[j];
          idx++;
        }
      }

      R = {
        rate: m.recRate,
        data,
        bit: m.opt.bufBit,
      };
    } catch (e) {
      console.error(`flatBuf exp:${e.message}`);
    }

    return R;
  }

  // 得到格式为pcm,采样率为16k,位深为16bit的音频文件
  getPcm() {
    let R = null;

    try {
      const m = this;
      const rt = m.resample();
      if (!rt) return null;

      const pcm = rt.data; // 转换后的pcm数据

      R = new Blob([pcm.buffer], {type: 'audio/pcm'});
    } catch (e) {
      console.error(`getPcm exp:${e.message}`);
    }

    return R;
  }

  /**
   * 获取 blob 对象
   * @param {String} type 'wav' | 'mp3'
   * @returns Blob
   */
  async getBlob(type) {
    let R = null;

    const m = this;
    try {
      if (type === 'wav') R = m.getWavBlob();
      else if (type === 'mp3') R = await m.getMp3Blob();
    } catch (e) {
      console.error(` exp:${e.message}`);
    }

    return R;
  }

  getWavBlob() {
    let R = null;

    try {
      const m = this;
      // const rt = m.resample();
      // if (!rt) return null;
      console.log('getWav encode...');

      // const pcm = rt.data; // 转换后的pcm数据
      const {pcm} = m; // 转换后的pcm数据
      const {sampleRate, sampleBit} = m.opt;

      // 编码数据 https://github.com/mattdiamond/Recorderjs
      // https://www.cnblogs.com/blqw/p/3782420.html https://www.cnblogs.com/xiaoqi/p/6993912.html

      // 数据长度，单位字节
      const dataLen = pcm.length * (sampleBit / 8);
      const data = new DataView(new ArrayBuffer(44 + dataLen));

      const r = {data, offset: 0};
      writeString('RIFF', r); // RIFF identifier
      write32(36 + dataLen, r); // length - RIFF - file desc
      writeString('WAVE', r); // RIFF type
      writeString('fmt ', r); // format chunk identifier
      write32(16, r); // format chunk length
      write16(1, r); // sample format (raw)
      write16(1, r); // channel count
      write32(sampleRate, r); // sample rate
      // byte rate (sample rate * block align)
      write32(sampleRate * (sampleBit / 8), r);
      // block align (channel count * bytes per sample)
      write16(sampleBit / 8, r);
      write16(sampleBit, r); // bits per sample
      writeString('data', r); // data chunk identifier
      write32(dataLen, r); // data chunk length

      let {offset} = r;
      // 写入采样数据
      if (sampleBit === 8) {
        for (let i = 0, len = pcm.length; i < len; i++, offset++) {
          // 16转8据说是雷霄骅的 https://blog.csdn.net/sevennight1989/article/details/85376149 细节比blqw的按比例的算法清晰点，虽然都有明显杂音
          // eslint-disable-next-line no-bitwise
          const val = (pcm[i] >> 8) + 128;
          data.setInt8(offset, val, true);
        }
      } else {
        for (let i = 0, len = pcm.length; i < len; i++, offset += 2) {
          data.setInt16(offset, pcm[i], true);
        }
      }

      R = new Blob([data.buffer], {type: 'audio/wav'});

      console.log('getWav encode.');
    } catch (e) {
      console.error(`getWav exp:${e.message}`);
    }

    return R;
  }

  // 得到格式为pcm,采样率为16k,位深为16bit的音频文件
  async getMp3Blob() {
    let R = null;

    try {
      const m = this;

      // const rt = m.resample(null, {frameType: 'mp3'});
      // if (!rt) return null;

      // const pcm = rt.data;
      const {pcm} = m; // 转换后的pcm数据
      const data = await m.getMp3(pcm);
      R = new Blob(data, {type: 'audio/mp3'});
    } catch (e) {
      console.error(`getMp3 exp:${e.message}`);
    }

    return R;
  }

  /**
   * pcm 数据 mp3 编码，返回 mp3 数据数组
   * 边录边转码时，如pcm数据不够一帧，该如何处理？
   * @param {*} pcm pcm 数据数组
   * @returns [Int8Array]
   */
  async getMp3(pcm) {
    let R = null;

    try {
      const m = this;

      // 已经编码，直接返回
      if (m.mp3) return [m.mp3];

      if (!pcm) pcm = m.pcm;

      const size = pcm?.length;
      if (!size) {
        console.error('get Mp3 no pcm!');
        return null;
      }

      if (!m.opt.Mp3Encoder) {
        console.error('get Mp3 no Mp3Encoder!');
        return null;
      }

      const {sampleRate, bitRate} = m.opt;

      // https://github.com/wangpengfei15975/recorder.js
      // https://github.com/zhuker/lamejs bug:采样率必须和源一致，
      // 不然8k时没有声音，有问题fix：https://github.com/zhuker/lamejs/pull/11
      const mp3 = new m.opt.Mp3Encoder(1, sampleRate, bitRate);

      const blockSize = 1152; // 57600 can be anything but make it a multiple of 576 to make encoders life easier
      const data = [];

      let idx = 0;
      let mp3Size = 0;
      let remain = size;

      console.log('getMp3 encode...');

      R = new Promise((succ, fail) => {
        function run() {
          if (remain > 0) {
            const buf = mp3.encodeBuffer(pcm.subarray(idx, idx + blockSize));
            if (buf.length > 0) {
              mp3Size += buf.buffer.byteLength;
              data.push(buf.buffer);
            }

            idx += blockSize;
            remain -= blockSize;
            setTimeout(run); // 尽量避免卡ui
          } else {
            const buf = mp3.flush();
            if (buf.length > 0) {
              mp3Size += buf.buffer.byteLength;
              data.push(buf.buffer);
            }

            // 去掉开头的标记信息帧
            const meta = mp3TrimFix.rm(data, mp3Size);
            const pcmDuration = Math.round((size / sampleRate) * 1000);
            // const meta = mp3TrimFix.fn(data, mp3Size, size, sampleRate);
            // mp3TrimFixSetMeta(meta, m.opt);

            console.log('getMp3', {size, mp3Size, pcmDuration, meta});
            succ(data);
          }
        }
        run();
      });
    } catch (e) {
      console.error(`getMp3 exp:${e.message}`);
    }

    return R;
  }

  /**
   * Web Audio 内部（录音、播放）使用的 32位的小数，采样率48000
   * 录音数据是32位的[-1.0,1.0]之间的小数，音波的对比
   * 保持比例不变，小数转码为16位的整数[-32768, 32767]
   * 以上两种数据均是 pcm的数据标准
   * @param {*} data
   * @returns
   */
  #reshape(data) {
    let R = null;

    try {
      const size = data.length;
      const pcm = new Int16Array(size);
      let sum = 0;
      for (let i = 0; i < size; i++) {
        const v = this.#tobit(data[i], this.opt.sampleBit);
        pcm[i] = v;
        sum += Math.abs(v);

        R = pcm;
      }

      // process(pcm, sum);
    } catch (e) {
      console.error(`code exp:${e.message}`);
    }

    return R;
  }

  /**
   * Web Audio 内部（录音、播放）使用的 32位的小数
   * 录音数据是32位的[-1.0,1.0]之间的小数，音波的对比
   * 保持比例不变，小数转码为16位的整数[-32768, 32767]
   * 以上两种数据均是 pcm的数据标准
   * @param {*} data
   * @returns
   */
  #tobit(src, bit) {
    let R = 0;

    try {
      if (bit === 16) {
        // float32 To int16
        // [-1.0,1.0] to [-32768, 32767]
        let v = Math.max(-1, Math.min(1, src));
        v = v < 0 ? v * 0x8000 : v * 0x7fff;
        // sum += Math.abs(s);

        R = v;
      } else if (bit === 8) {
        // float32 To int8
        // [-1.0,1.0] to [-128, 127]
        let v = Math.max(-1, Math.min(1, src));
        v = v < 0 ? v * 0x80 : v * 0x7f;

        R = v;
      }
    } catch (e) {
      console.error(`to16bit exp:${e.message}`);
    }

    return R;
  }

  /**
   * 对 pcm数据片段[[Int16,...]]的buffer进行采样率转换
   * 实际录音采样率recRate由设备决定，输出采样率sampleRate由构造时配置
   * @param {*} prev 可选，上次调用时的返回值，用于动态连续转换.
   *  本次将从指定位置开始处理数据。
   * @param {*} opt 可选，配置项
   *  frameSize:123456 帧大小，每帧的PCM Int16的数量
   *    采样率转换后的pcm长度为frameSize的整数倍，用于连续转换。
   *    目前仅在mp3格式有用，frameSize取值为1152，这样编码出来的mp3时长和pcm的时长
   *    完全一致，否则会因为mp3最后一帧录音未填满添加填充数据导致mp3的时长变长。
   *  frameType:"" 帧类型。
   *    提供此参数时无需提供frameSize，会自动使用最佳的值，
   *    目前仅支持mp3=1152(MPEG1 Layer3的每帧采采样数)，其他类型=1。
   *    以上两个参数用于连续转换时使用，最多使用一个，不提供时不进行帧的特殊处理，
   *    提供时必须同时提供 prev 才有作用。
   *    最后一段数据处理时无需提供帧大小以便输出最后残留数据。
   * @returns 返回 {
   *  index: 下一次处理的buffer索引
   *  offset:0.0 下一次处理pcm中的偏移
   *  仅作为返回值
   *  frameNext:null||[Int16,...] 下一帧的部分数据，
   *  frameSize设置了的时候才可能会有
   *  rate:16000 结果的采样率，<= recRate
   *  data:[Int16,...] 转换后的数据。如连续转换，且buffer中无新数据时，data长度为0
   *  bit: 采样位深，16位，2字节,
   * }
   */
  resample(prev, opt) {
    let R = null;
    const m = this;

    try {
      const {recRate, buffer} = m;
      const bufLen = buffer.length; // 动态转换时，buffer是变化的！
      const o = {...m.opt, opt};
      const {sampleRate} = o;
      let rate = sampleRate;

      prev || (prev = {});
      // 继续处理片段索引
      let index = prev.index || 0;
      let offset = prev.offset || 0;
      let frameNext = prev.frameNext || [];

      // 帧大小
      let frameSize = o.frameSize || 1;
      if (o.frameType) frameSize = o.frameType === 'mp3' ? 1152 : 1;

      if (index >= bufLen) {
        console.log(`SampleData传入了未重置chunk: ${index} > ${bufLen}`);
        return null;
      }

      // 本次需处理的字节数量，排除已处理的片段
      let size = 0;
      for (let i = index; i < bufLen; i++) size += buffer[i].length;
      size = Math.max(0, size - Math.floor(offset)); // 排除已经处理的偏移

      // 采样率调整到 16K https://www.cnblogs.com/blqw/p/3782420.html
      let step = recRate / rate;
      if (step > 1) {
        // 新采样低于录音采样，进行抽样
        const fitSize = Math.floor(size / step);
        // step 变成小数，方便后续处理
        step = (size - 1) / (fitSize - 1);
        size = fitSize;
      } else {
        // 新采样高于录音采样不处理，省去了插值处理
        step = 1;
        rate = recRate;
      }

      size += frameNext.length; // 下一帧

      let data = new Int16Array(size);
      // let data = new Float32Array(size); // 先降采样，再降位深
      let idx = 0;
      // 添加上一次不够一帧的剩余数据
      for (let i = 0; i < frameNext.length; i++) {
        data[idx] = frameNext[i];
        idx++;
      }

      // console.log({i, bufLen, index});
      // debugger;

      // 处理数据
      for (; index < bufLen; index++) {
        const pcm = buffer[index];
        const len = pcm.length;
        // 接着上次计算的偏移位置继续处理下一个pcm块，注意 step 带小数，i为float数

        // 首尾
        let j = offset;
        // data[idx] = pcm[i];
        // i += step;
        // idx++;

        // const last = buffer[bufLen - 1];
        // data[size - 1] = last[last.length - 1];

        for (; j < len; j += step) {
          // buf[idx]=pcm[Math.round(i)]; 直接简单抽样

          // https://www.cnblogs.com/xiaoqi/p/6993912.html
          // 当前点=当前点+到后面一个点之间的增量，音质比直接简单抽样好些
          const before = Math.floor(j);
          const after = Math.ceil(j);
          const atPoint = j - before;

          const beforeVal = pcm[before];
          const lastVal = pcm[len - 1];
          let afterVal = beforeVal;

          // 可能越界
          if (after < len) afterVal = pcm[after];
          // 最后片段
          else if (index === bufLen - 1) afterVal = lastVal;
          // 下个片段
          else {
            const nextPcm = buffer[index + 1];
            const nextLen = nextPcm.length;
            const nextPos = after - len;
            afterVal = nextPcm[nextPos] ?? nextPcm[nextLen - 1];
          }

          const v = beforeVal + (afterVal - beforeVal) * atPoint;
          data[idx] = m.#tobit(v, o.sampleBit); // 转换为16bit
          idx++;
        }
        offset = j - len; // 跳过下一个pcm块的偏移位置
      }

      // 帧处理
      frameNext = null;
      const frameNextSize = data.length % frameSize;
      if (frameNextSize > 0) {
        const u8Pos = (data.length - frameNextSize) * 2;
        frameNext = new Int16Array(data.buffer.slice(u8Pos));
        data = new Int16Array(data.buffer.slice(0, u8Pos));
      }

      R = {
        index, // 下一次需要处理的索引，用于边录边转
        offset, // 下一次需要处理的偏移量，用于边录边转
        frameNext,
        rate,
        data,
        bit: 16,
      };
    } catch (e) {
      console.error(`resample exp:${e.message}`);
    }

    return R;
  }
}

/**
 ********辅助函数************
 */

function writeString(str, r) {
  for (let i = 0; i < str.length; i++, r.offset++) {
    r.data.setUint8(r.offset, str.charCodeAt(i));
  }
}

function write16(v, r) {
  r.data.setUint16(r.offset, v, true);
  r.offset += 2;
}

function write32(v, r) {
  r.data.setUint32(r.offset, v, true);
  r.offset += 4;
}

/**
 ********辅助函数************
 */

/**
 * 读取lamejs编码出来的mp3信息，只能读特定格式，如果读取失败返回null
 * mp3Buffers=[ArrayBuffer,...]
 * length=mp3Buffers的数据二进制总长度
 * @param {*} mp3Buffers
 * @param {*} length
 * @returns
 */
function mp3ReadMeta(mp3Buffers, length) {
  // kill babel-polyfill ES6 Number.parseInt 不然放到Worker里面找不到方法
  // eslint-disable-next-line camelcase
  const parseInt_ES3 = typeof window === 'object' ? window.parseInt : self.parseInt;

  const u8arr0 = new Uint8Array(mp3Buffers[0] || []);
  if (u8arr0.length < 4) {
    return null;
  }

  const byteAt = function (idx, u8) {
    return `0000000${((u8 || u8arr0)[idx] || 0).toString(2)}`.substr(-8);
  };

  const b2 = byteAt(0) + byteAt(1);
  const b4 = byteAt(2) + byteAt(3);

  if (!/^1{11}/.test(b2)) {
    // 未发现帧同步
    return null;
  }

  const version = {'00': 2.5, 10: 2, 11: 1}[b2.substr(11, 2)];
  const layer = {'01': 3}[b2.substr(13, 2)]; // 仅支持Layer3
  let sampleRate = {
    // lamejs -> Tables.samplerate_table
    1: [44100, 48000, 32000],
    2: [22050, 24000, 16000],
    2.5: [11025, 12000, 8000],
  }[version];

  sampleRate && (sampleRate = sampleRate[parseInt_ES3(b4.substr(4, 2), 2)]);

  const bitRate = [
    // lamejs -> Tables.bitRate_table
    [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], // MPEG 2 2.5
    [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], // MPEG 1
  ][version == 1 ? 1 : 0][parseInt_ES3(b4.substr(0, 4), 2)];

  if (!version || !layer || !bitRate || !sampleRate) {
    return null;
  }

  const duration = Math.round((length * 8) / bitRate);
  // eslint-disable-next-line
  const frame = layer == 1 ? 384 : layer == 2 ? 1152 : version == 1 ? 1152 : 576;
  const frameDurationFloat = (frame / sampleRate) * 1000;
  let frameSize = Math.floor(((frame * bitRate) / 8 / sampleRate) * 1000);

  // 检测是否存在Layer3帧填充1字节。这里只获取第二帧的填充信息，首帧永远没有填充。
  // 其他帧可能隔一帧出现一个填充，或者隔很多帧出现一个填充；
  // 目测是取决于frameSize未舍入时的小数部分，因为有些采样率的frameSize
  // 会出现小数（11025、22050、44100 典型的除不尽），然后字节数无法表示这种小数，
  // 就通过一定步长来填充弥补小数部分丢失
  let hasPadding = 0;
  let seek = 0;
  for (let i = 0; i < mp3Buffers.length; i++) {
    // 寻找第二帧
    const buf = mp3Buffers[i];
    seek += buf.byteLength;
    if (seek >= frameSize + 3) {
      const buf8 = new Uint8Array(buf);
      const idx = buf.byteLength - (seek - (frameSize + 3) + 1);
      const ib4 = byteAt(idx, buf8);
      hasPadding = ib4.charAt(6) === '1';
      break;
    }
  }

  if (hasPadding) frameSize++;

  return {
    version, // 1 2 2.5 -> MPEG1 MPEG2 MPEG2.5
    layer, // 3 -> Layer3
    sampleRate, // 采样率 hz
    bitRate, // 比特率 kbps

    duration, // 音频时长 ms
    size: length, // 总长度 byte
    hasPadding, // 是否存在1字节填充，首帧永远没有，这个值其实代表的第二帧是否有填充，并不代表其他帧的
    frameSize, // 每帧最大长度，含可能存在的1字节padding byte
    frameDurationFloat, // 每帧时长，含小数 ms
  };
}

function mp3TrimFixSetMeta(meta, opt) {
  let tag = 'MP3信息 ';

  if (
    (meta.sampleRate && meta.sampleRate !== opt.sampleRate) ||
    (meta.sampleBit && meta.sampleBit !== opt.sampleBit)
  ) {
    console.warn(
      `${tag}和设置的不匹配set:${opt.sampleBit}kbps ${opt.sampleRate}hz，已更新set:` +
        `${meta.sampleBit}'kbps ${meta.sampleRate}hz`,
      opt
    );
    opt.sampleRate = meta.sampleRate;
    opt.sampleBit = meta.sampleBit;
  }

  const {trimFix} = meta;
  if (trimFix) {
    tag += `Fix移除${trimFix.remove}帧${trimFix.removeDuration}ms -> ${trimFix.duration}ms`;

    if (trimFix.remove > 2) {
      meta.err = meta.err ? `${meta.err}, 移除帧数过多` : '移除帧数过多';
    }
  } else tag += `${meta.duration || '-'}ms`;

  if (meta.err) {
    console.error(tag, meta.err, meta);
  } else {
    console.log(tag, meta);
  }
}
