// 方式2，通过字符串的方式
// const workCode = `
// 	onmessage = (e) => {
//     console.log(\`收到了主进程发出的信息：${e.data}\`);
// 		postMessage('你好，我是子进程！');
// 	}
// `;

// const workBlob = new Blob([workCode]);

/**
 * 在子进程中，self代表worker子进程的全局对象，也可以用this代替self，或者省略也行。
 * onmessage === this.onmessage
 */

/**
 * 创建编码子线程
 * @param {*} lame 可选p3编码器函数，由外部传入
 */
function coder(lame) {
  const m = this;

  m.State = {
    null: 0,
    start: 1,
    stop: 2,
  };

  m.buffer = []; // pcm 数据
  m.prev = {};
  m.state = m.State.null;

  m.opt = {
    inRate: 48000, // 输入
    rate: 16000, // 输出采样频率
    inBit: 32, // 输入
    bit: 16, // 输出采样位深，每个采样数据用两个字节表达
    bitRate: 16, // kbs
    codeType: 'pcm', // mp3 or pcm
    frameSize: 1, // 多个采样作为一个数据块，mp3 时，自动变为 1152，pcm 编码也可通过pcm再编码为mp3，frameSize可设为 1152
  };

  // 外部传入mp3编码器函数，需执行一次
  if (lame) {
    lame();
    m.Mp3Encoder = lame.Mp3Encoder;
    m.mp3 = new m.Mp3Encoder(1, m.opt.rate, m.opt.bitRate);
  }

  m.onmessage = ev => {
    try {
      const d = ev.data;
      if (!d.act) return;

      // console.log('coder act:', d.act);

      switch (d.act) {
        case 'init':
          m.state = m.State.null;

          if (d.data) Object.assign(m.opt, d.data);
          // m.opt = {...m.opt, ...d.data}; // error
          console.log('coder receive init msg.', {data: d, opt: m.opt});
          break;

        case 'start':
          m.state = m.State.start;
          m.buffer = [];
          m.prev = {};

          console.log('coder receive start msg.');
          break;

        case 'code':
          if (m.state === m.State.null) m.state = m.State.start;
          if (m.state !== m.State.stop) m.code(d.data);
          break;

        case 'stop': {
          m.state = m.State.stop;
          console.log('coder receive stop msg.', {frameNext: m.prev.frameNext});

          if (m.opt.codeType === 'mp3') {
            // if (m.prev.frameNext) {
            //   const mp3 = m.getMp3(m.prev.frameNext);
            //   if (mp3) mp3.forEach(b => m.buffer.push(b));
            // }
            // const buf = m.mp3.flush();
            // if (buf.length > 0) m.buffer.push(buf);
          } else if (m.prev.frameNext) m.buffer.push(m.prev.frameNext);

          const buf = m.flatBuf().buffer;
          const msg = {act: 'stop', data: buf};

          // transferList数组类型必p须为 ArrayBuffer, MessagePort and ImageBitmap
          postMessage(msg, [msg.data]);
          m.buffer = [];
          m.prev = {};

          // 关闭子线程
          // m.close();
          break;
        }

        default:
      }
      // postMessage('coder received msg.');
    } catch (e) {
      console.error(` exp:${e.message}`);
    }
  };

  m.code = data => {
    const buf = new Float32Array(data);
    const r = m.sample(buf);
    if (r.data) {
      if (m.opt.codeType === 'mp3') {
        const mp3 = m.getMp3(r.data);
        if (mp3) mp3.forEach(b => m.buffer.push(b));
      } else if (r.data) m.buffer.push(r.data);
    }
  };

  m.getMp3 = pcm => {
    const size = pcm.length;

    const blockSize = 1152; // 57600 can be anything but make it a multiple of 576 to make encoders life easier
    const data = [];

    // let idx = 0;
    let mp3Size = 0;
    let remain = size;

    console.log('getMp3 encode...', {size, blockSize, rate: remain / blockSize});

    for (let i = 0; remain > 0; i += blockSize) {
      const buf = m.mp3.encodeBuffer(pcm.subarray(i, i + blockSize));

      if (buf.length > 0) {
        mp3Size += buf.buffer.byteLength;
        // data.push(buf.buffer);
        data.push(buf);
      }

      remain -= blockSize;
    }

    // const buf = m.mp3.flush();
    // if (buf.length > 0) {
    //   mp3Size += buf.buffer.byteLength;
    //   // data.push(buf.buffer);
    //   data.push(buf);
    // }

    // 去掉开头的标记信息帧
    // const meta = mp3TrimFix.rm(data, mp3Size);
    // const pcmDuration = Math.round((size / sampleRate) * 1000);
    // const meta = mp3TrimFix.fn(data, mp3Size, size, sampleRate);
    // mp3TrimFixSetMeta(meta, m.opt);

    // console.log('getMp3', {size, mp3Size}); // pcmDuration, meta

    return data;
  };

  /**
   * 将原始二维buffer数组转换为一维
   * @returns 
   * {
        rate: 采样率,
        data：数据，Float32Array or Int16Array
        bit: 数据存储的bit位，32 or 16,
      }
   */
  m.flatBuf = () => {
    let R = null;
    const buf = m.buffer;

    try {
      // 本次需处理的字节数量
      let size = 0;

      buf.forEach(b => (size += b.length));

      const data = m.opt.codeType === 'mp3' ? new Int8Array(size) : new Int16Array(size);
      let idx = 0;
      // 处理数据
      for (let i = 0, bufLen = buf.length; i < bufLen; i++) {
        const d = buf[i];
        for (let j = 0, len = d.length; j < len; j++) {
          data[idx] = d[j];
          idx++;
        }
      }

      R = data;
    } catch (e) {
      console.error(`flatBuf exp:${e.message}`);
    }

    return R;
  };

  /**
   * 对 pcm数据片段[[Int16,...]]的buffer进行采样率转换
   * 实际录音采样率recRate由设备决定，输出采样率sampleRate由构造时配置
   * @param {*} prev 可选，上次调用时的返回值，用于动态连续转换.
   *  本次将从指定位置开始处理数据。
   * @param {*} opt 可选，配置项
   *  frameSize:123456 帧大小，每帧的PCM Int16的数量
   *    采样率转换后的pcm长度为frameSize的整数倍，用于连续转换。
   *    目前仅在mp3格式有用，frameSize取值为1152，这样编码出来的mp3时长和pcm的时长完全一致，
   * 否则会因为mp3最后一帧录音未填满添加填充数据导致mp3的时长变长。
   *  codeType:"" 编码类型。
   *    提供此参数时无需提供frameSize，会自动使用最佳的值，
   *    目前仅支持mp3=1152(MPEG1 Layer3的每帧采采样数)，其他类型=1。
   *    以上两个参数用于连续转换时使用，最多使用一个，不提供时不进行帧的特殊处理，
   *    提供时必须同时提供 prev 才有作用。
   *    最后一段数据处理时无需提供帧大小以便输出最后残留数据。
   * @returns 返回 {
   *  offset:0.0 下一次处理pcm中的偏移
   *  仅作为返回值
   *  frameNext:null||[Int16,...] 下一帧的部分数据，
   *  frameSize设置了的时候才可能会有
   *  rate:16000 结果的采样率，<= recRate
   *  data:[Int16,...] 转换后的数据。如连续转换，新数据小于帧，data长度为0
   *  bit: 采样位深，16位，2字节,
   * }
   */
  m.sample = buf => {
    let R = null;

    try {
      const {prev, opt: o, buffer} = m;
      const {inRate, inBit, bit, codeType} = o;
      let {rate, frameSize} = o;

      // 接着上个片段继续处理
      const offset = prev?.offset ?? 0; // 偏移
      let frameNext = prev?.frameNext ?? []; // 不够一帧

      // 帧大小
      if (codeType === 'mp3') frameSize = 1152;

      // 本次需处理的字节数量，排除已处理的片段
      let size = buf.length;
      size = Math.max(0, size - Math.floor(offset)); // 排除需跳过的偏移

      // 采样率调整到 16K https://www.cnblogs.com/blqw/p/3782420.html
      let step = inRate / rate;
      if (step > 1) {
        // 新采样低于录音采样，进行抽样
        const fitSize = Math.floor(size / step);
        // step 变成小数，方便后续平均处理
        step = (size - 1) / (fitSize - 1);
        size = fitSize;
      } else {
        // 新采样高于录音采样不处理，省去了插值处理
        step = 1;
        rate = inRate;
      }

      size += frameNext.length; // 下一帧

      let data = new Int16Array(size);
      let idx = 0;
      // 添加上一次不够一帧的剩余数据
      for (let i = 0; i < frameNext.length; i++) {
        data[idx] = frameNext[i];
        idx++;
      }

      // 处理数据
      // 接着上次计算的偏移位置继续处理下一个buf块，注意 step 带小数，i为float数
      let i = offset;
      const len = buf.length;
      for (; i < len; i += step) {
        // buf[idx]=pcm[Math.round(i)]; 直接简单抽样
        // 当前点=当前点+到后面一个点之间的增量，音质比直接简单抽样好些
        const before = Math.floor(i);
        const after = Math.ceil(i);
        const atPoint = i - before;

        const beforeVal = buf[before];
        // 越界取最后一个
        const afterVal = after < len ? buf[after] : buf[len - 1];

        const v = beforeVal + (afterVal - beforeVal) * atPoint;
        if (idx < data.length) {
          data[idx] = m.toBit(v, o.bit);
          idx++;
        }
        // 转换为16bit
        else break;
      }

      // 后续片段的偏移位置
      prev.offset = Math.max(0, i - len); // 跳过下一个pcm块的偏移位置
      // 帧处理
      frameNext = null;

      // 数据不够一帧
      if (size < frameSize) {
        frameNext = data;
        data = null;
        console.debug('sample size < frameSize, nextFrame process!', {size, frameSize, frameNext});
      } else if (size > frameSize) {
        // 数据超过一帧
        const frameNextSize = size % frameSize;
        const pos = size - frameNextSize;
        frameNext = data.subarray(pos);
        data = data.subarray(0, pos);
        console.debug('[coder] sample size > frameSize, has nextFrame!', {
          size,
          frameSize,
          pos,
          // data,
          // frameNext,
        });

        // const u8Pos = (size - frameNextSize) * 2;
        // frameNext = new Int16Array(data.buffer.slice(u8Pos));
        // data = new Int16Array(data.buffer.slice(0, u8Pos));
      }

      prev.frameNext = frameNext;

      R = {
        index: buffer.length,
        offset: prev.offset,
        frameNext,
        rate,
        bit,
        data,
      };

      // postMessage({act: 'msg', data: `index: ${R.index} offset:${R.offset} len:${data.length}`});
    } catch (e) {
      console.error(`sample exp:${e.message}`);
    }

    return R;
  };

  /**
   * Web Audio 内部（录音、播放）使用的 32位的小数
   * 录音数据是32位的[-1.0,1.0]之间的小数，音波的对比
   * 保持比例不变，小数转码为16位的整数[-32768, 32767]
   * 以上两种数据均是 pcm的数据标准
   * @param {*} data
   * @returns
   */
  m.toBit = (src, bit) => {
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
  };
}

// const fn = Coder.toString();
// // 把函数转成一个自执行函数
// const workBlob = new Blob([`(${fn})()`]);
// const coderUrl = URL.createObjectURL(workBlob);

export default coder;
