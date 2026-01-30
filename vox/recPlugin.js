/**
 * 音频处理
 * @param {*} pcm pcm[Int16]输入
 * @param {*} sum
 */
function process(pcm, sum) {
  const m = this;
  const o = m.opt;
  const {engineCtx} = m;

  const bufferSampleRate = m[srcSampleRateTxt];
  const size = pcm.length;
  const powerLevel = Recorder.PowerLevel(sum, size);

  const buffers = m.buffers;
  let bufferFirstIdx = buffers.length; // 之前的buffer都是经过onProcess处理好的，不允许再修改
  buffers.push(pcm);

  // 有engineCtx时会被覆盖，这里保存一份
  const buffersThis = buffers;
  const bufferFirstIdxThis = bufferFirstIdx;

  // 卡顿丢失补偿：因为设备很卡的时候导致H5接收到的数据量不够造成播放时候变速，
  // 结果比实际的时长要短，此处保证了不会变短，但不能修复丢失的音频数据造成音质变差。
  // 当前算法采用输入时间侦测下一帧是否需要添加补偿帧，
  // 需要(6次输入 || 超过1秒)以上才会开始侦测，如果滑动窗口内丢失超过1 / 3就会进行补偿
  const now = Date.now();
  const pcmTime = Math.round((size / bufferSampleRate) * 1000);
  m.envInLast = now;

  // 记下首个录音数据的录制时间
  if (m.buffers.length === 1) m.envInFirst = now - pcmTime;

  const envInFixTs = m.envInFixTs;

  envInFixTs.splice(0, 0, {t: now, d: pcmTime});

  // 保留3秒的计数滑动窗口，另外超过3秒的停顿不补偿
  let tsInStart = now;
  let tsPcm = 0;
  for (let i = 0; i < envInFixTs.length; i++) {
    const d = envInFixTs[i];
    if (now - d.t > 3000) {
      envInFixTs.length = i;
      break;
    }
    tsInStart = d.t;
    tsPcm += d.d;
  }

  // 达到需要的数据量，开始侦测是否需要补偿
  let tsInPrev = envInFixTs[1];
  let tsIn = now - tsInStart;
  let lost = tsIn - tsPcm;
  if (lost > tsIn / 3 && ((tsInPrev && tsIn > 1000) || envInFixTs.length >= 6)) {
    // 丢失过多，开始执行补偿
    const addTime = now - tsInPrev.t - pcmTime; // 距离上次输入丢失这么多ms
    if (addTime > pcmTime / 5) {
      // 丢失超过本帧的1/5
      const fixOpen = !o.disableEnvInFix;
      m.CLog('[' + now + ']' + (fixOpen ? '' : '未') + '补偿' + addTime + 'ms', 3);
      m.envInFix += addTime;

      // 用静默进行补偿
      if (fixOpen) {
        const addPcm = new Int16Array((addTime * bufferSampleRate) / 1000);
        size += addPcm.length;
        buffers.push(addPcm);
      }
    }
  }

  let sizeOld = m.recSize;
  let addSize = size;
  let bufferSize = sizeOld + addSize;
  m.recSize = bufferSize; // 此值在onProcess后需要修正，可能新数据被修改

  // 此类型有边录边转码(Worker)支持，开启实时转码
  if (engineCtx) {
    // 转换成set的采样率
    const chunkInfo = Recorder.SampleData(
      buffers,
      bufferSampleRate,
      o[sampleRateTxt],
      engineCtx.chunkInfo
    );
    engineCtx.chunkInfo = chunkInfo;

    sizeOld = engineCtx.pcmSize;
    addSize = chunkInfo.data.length;
    bufferSize = sizeOld + addSize;
    engineCtx.pcmSize = bufferSize; //此值在onProcess后需要修正，可能新数据被修改

    buffers = engineCtx.pcmDatas;
    bufferFirstIdx = buffers.length;
    buffers.push(chunkInfo.data);
    bufferSampleRate = chunkInfo[sampleRateTxt];
  }

  let duration = Math.round((bufferSize / bufferSampleRate) * 1000);
  let bufferNextIdx = buffers.length;
  let bufferNextIdxThis = buffersThis.length;

  // 允许异步处理buffer数据
  const asyncEnd = function () {
    // 重新计算size，异步的早已减去添加的，同步的需去掉本次添加的然后重新计算
    let num = asyncBegin ? 0 : -addSize;
    let hasClear = buffers[0] == null;
    for (let i = bufferFirstIdx; i < bufferNextIdx; i++) {
      const buffer = buffers[i];
      if (buffer == null) {
        // 已被主动释放内存，比如长时间实时传输录音时
        hasClear = 1;
      } else {
        num += buffer.length;

        // 推入后台边录边转码
        if (engineCtx && buffer.length) {
          m[o.type + '_encode'](engineCtx, buffer);
        }
      }
    }

    // 同步清理This.buffers，不管buffers到底清了多少个，buffersThis是使用不到的进行全清
    if (hasClear && engineCtx) {
      let i = bufferFirstIdxThis;
      if (buffersThis[0]) {
        i = 0;
      }
      for (; i < bufferNextIdxThis; i++) {
        buffersThis[i] = null;
      }
    }

    // 统计修改后的size，如果异步发生clear要原样加回来，同步的无需操作
    if (hasClear) {
      num = asyncBegin ? addSize : 0;

      buffers[0] = null; // 彻底被清理
    }
    if (engineCtx) {
      engineCtx.pcmSize += num;
    } else {
      m.recSize += num;
    }
  };

  // 实时回调处理数据，允许修改或替换上次回调以来新增的数据 ，但是不允许修改已处理过的，不允许增删第一维数组 ，允许将第二维数组任意修改替换成空数组也可以
  let asyncBegin = 0;
  const procTxt = 'rec.set.onProcess';
  try {
    asyncBegin = o.onProcess(
      buffers,
      powerLevel,
      duration,
      bufferSampleRate,
      bufferFirstIdx,
      asyncEnd
    );
  } catch (e) {
    // 此错误显示不要用CLog，这样控制台内相同内容不会重复打印
    console.error(procTxt + '回调出错是不允许的，需保证不会抛异常', e);
  }

  let slowT = Date.now() - now;
  if (slowT > 10 && m.envInFirst - now > 1000) {
    // 1秒后开始onProcess性能监测
    m.CLog(procTxt + '低性能，耗时' + slowT + 'ms', 3);
  }

  if (asyncBegin === true) {
    // 开启了异步模式，onProcess已接管buffers新数据，立即清空，避免出现未处理的数据
    let hasClear = 0;
    for (let i = bufferFirstIdx; i < bufferNextIdx; i++) {
      if (buffers[i] == null) {
        // 已被主动释放内存，比如长时间实时传输录音时 ，但又要开启异步模式，此种情况是非法的
        hasClear = 1;
      } else {
        buffers[i] = new Int16Array(0);
      }
    }

    if (hasClear) {
      m.CLog('未进入异步前不能清除buffers', 3);
    } else {
      // 还原size，异步结束后再统计仅修改后的size，如果发生clear要原样加回来
      if (engineCtx) engineCtx.pcmSize -= addSize;
      else m.recSize -= addSize;
    }
  } else {
    asyncEnd();
  }
}
