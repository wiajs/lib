# Web Audio 录音并生成 wav 音频数据

> 本文背景是需要通过浏览器进行录音，生成可供百度/驰声 api 使用的 wav 音频文件，根据 api 文档要求，音频文件为 wav 格式，单音道，16k 采样率，16 位深（2 bytes）。本文仅就以上功能做最基本的实现。

## 1、三个基本概念

- 音频源，也就是音频输入，可以是直接从设备输入的音频，也可以是远程获取的音频文件。

- 处理节点，分析器和处理器，比如音调节点，音量节点，声音处理节点。

- 输出源，指音频渲染设备，一般情况下是用户设备的扬声器，即 context.destination。

其实，音频源和输出源也都可以视为节点，这三者的关系可以用这张图表示：
![](https://img-blog.csdnimg.cn/20191118203534992.png)

## 2、使用 Web Audio 进行录音按照上述流程顺序，依次讲解录音过程

### 2.1 输入源 getUserMedia

首先调用用户的麦克风设备，需要用到[navigator.mediaDevices.getUserMedia()](https://developer.mozilla.org/zh-CN/docs/Web/API/MediaDevices/getUserMedia)  
这个方法，该方法会返回一个 promise，成功回调的参数是一个 MediaStream 对象，该对象就是麦克风采集的语音。
然后该 MediaStream 流媒体对象需要传入 [createMediaStreamSource()](https://developer.mozilla.org/zh-CN/docs/Web/API/AudioContext/createMediaStreamSource)方法中，用于创建一个新的 MediaStreamAudioSourceNode 对象，也就是创建了一个输入源节点，从而使得来自 MediaStream 的音频可以被播放和操作。

```js
navigator.mediaDevices.getUserMedia({audio: true}).then(function (stream) {
  // 务必分开写then
  var audioContext = new AudioContext();
  var sourceNode = audioContext.createMediaStreamSource(stream); //sourceNode就是得到的输入源节点
});
```

### 2.2 处理节点 createScriptProcessor

> 虽然浏览器提示 ScriptProcessor 接口过时，建议使用新接口 audioWorklet，新接口很多浏览器不支持，兼容性不好。ScriptProcessor 接口更稳健，移动端性能更强，还是得使用此接口。

[createScriptProcessor()](https://developer.mozilla.org/zh-CN/docs/Web/API/AudioContext/createScriptProcessor)方法用于创建一个处理节点，该处理节点有三个参数：

- bufferSize，缓冲区大小，以样本帧为单位。一般有以下值 256,512,1024,2048,4096,8192,16384。当传 0 时，系统会取当前环境最合适的缓冲区大小。每当缓冲区满时，则会触发 audioprocess 事件，即 bufferSize 控制着回调事件的频率。注：mdn 提示 chrome 31 版本的不支持传 0 的方式。

- numberOfInputChannels，值为整数，用于指定输入 node 的声道的数量，默认值是 2，最高能为 32，且不能为 0。
- numberOfOutputChannels，值为整数，用于指定输出 node 的声道的数量，默认值是 2，最高能取 32，不能为 0。
  由于 api 要求使用单音道，且采样率为 16k，位深为 16bit；而实际麦克风的录音的采样率为 44.1k，双音道，故需要对输入源的音频进行处理，即通过监听
  onaudioprocess 即可对音频信号进行处理。

### 2.3 输出源 audioContext.destination

输出源为 connnect 的最终节点
以上三个节点 Source Node，scriptNode 和 audioContext.destination 通过 connect 相连。

```js
sourceNode.connect(scriptNode); //输入源节点连接到处理节点
scriptNode.connect(audioContext.destination); //处理节点连接到输出源节点
```

为何要连接到扬声器呢？

### 2.4 数据获取

- scriptNode.onaudioprocess 事件可获得缓存数据。
- 缓冲区是共享内存，后面会被覆盖，数据须拷贝出来！！！
- 拷贝出来的数据，存入 data 类的 buffer。

```js
// 监听录音的过程，写入数据！
m.scriptNode.onaudioprocess = ev => {
  // 单声道录制，所以只需要拿到左声道的数据流即可。

  // 拷贝方式一
  // const buf = new Float32Array(ev.inputBuffer.length);
  // ev.inputBuffer.copyFromChannel(buf, 0, 0);

  // 拷贝方式二
  const buf = ev.inputBuffer.getChannelData(0);
  // console.log('onaudioprocess', {buf, inBuf: ev.inputBuffer});
  data.input(new Float32Array(buf));
};
```

### 2.5 数据处理

录制原始数据为 44.1k 或 48K、32bit（[-1.0, 1.0]） 的 pcm 音频流，需转换为 16k，16bit 位深（[[-32768, 32767]]）的 pcm 数据。

### 2.6 数据播放

- 直接播放 buffer
- 转换为 wav 的 blob 文件播放
