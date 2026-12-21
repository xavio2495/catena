// Generated test images. They stand in for site photos; none came from a camera.
import jpeg from 'jpeg-js';
import { samplePixels } from '../../static/portal/src/sample.js';

export function scene(...args) {
  const { data, width, height } = samplePixels(...args);
  return { data: Buffer.from(data.buffer), width, height };
}

export const toJpeg = (image, quality = 92) => Buffer.from(jpeg.encode(image, quality).data);
