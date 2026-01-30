export interface Options {
  checkOrientation?: boolean;
  retainExif?: boolean;
  width?: number;
  height?: number;
  maxSize?: number;
  maxCount?: number;
  resize?: 'contain' | 'cover' | 'none';
  quality?: number;
  mimeType?: string;
  beforeDraw?(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement): void;
  drew?(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement): void;
  success?(file: File | Blob): void;
  error?(error: Error): void;
}

export default class Compress {
  constructor(file: File | Blob, options?: Compress.Options);
  abort(): void;
  static noConflict(): Compress;
  static setDefaults(options: Compress.Options): void;
  press(): Blob;
}

