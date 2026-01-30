/**
 * Vox 事件
 */
export default class VoxEvent {
  constructor(id, msg, opt) {
    this.id = id ?? 0;
    this.msg = msg ?? '';
    if (opt) Object.assign(this, opt);
  }
}
