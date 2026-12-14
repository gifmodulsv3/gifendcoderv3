'use strict';

/**
 * Animasyonlu GIF uretimi.
 *
 * @napi-rs/canvas -> kare cizimi, gif-encoder-2 -> GIF paketleme.
 * Kareler tek bir canvas uzerinde cizilir, her kare bittikce encoder'a yazilir;
 * boylece 400 karelik bir animasyonda bile tek canvas bellekte kalir.
 */

const { createCanvas, loadImage } = require('@napi-rs/canvas');
const GIFEncoder = require('gif-encoder-2');

const LIMITS = Object.freeze({
  minDimension: 1,
  maxDimension: 1024,
  maxFrames: 400,
  minDelay: 20,
  maxDelay: 10_000,
  maxQuality: 30,
});

function assertInteger(name, value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} ${min}..${max} araliginda tamsayi olmali (gelen: ${value})`);
  }
}

function normalizeDelay(delay) {
  assertInteger('delay', delay, LIMITS.minDelay, LIMITS.maxDelay);
  return delay;
}

function createEncoder(width, height, { delay = 80, repeat = 0, quality = 10 } = {}) {
  const encoder = new GIFEncoder(width, height);
  encoder.setDelay(normalizeDelay(delay));
  encoder.setRepeat(Number.isInteger(repeat) ? repeat : 0);
  encoder.setQuality(Math.min(LIMITS.maxQuality, Math.max(1, quality)));
  return encoder;
}

/**
 * Kare kare cizip animasyonlu GIF dondurur.
 *
 * @param {object} spec
 * @param {number} spec.width           Gorsel genisligi (px)
 * @param {number} spec.height          Gorsel yuksekligi (px)
 * @param {number} spec.frames          Kare sayisi
 * @param {(ctx: CanvasRenderingContext2D, frame: number, total: number) => void|Promise<void>} spec.draw
 *                                      Her kare icin cagrilir. Canvas her karede temizlenir.
 * @param {number} [spec.delay=80]      Kareler arasi sure (ms)
 * @param {number} [spec.repeat=0]      0 = sonsuz dongu
 * @param {number} [spec.quality=10]    NeuQuant ornekleme kalitesi (1 = en iyi, yavas)
 * @returns {Promise<Buffer>} GIF verisi
 */
async function renderGif({ width, height, frames, draw, delay = 80, repeat = 0, quality = 10 }) {
  assertInteger('width', width, LIMITS.minDimension, LIMITS.maxDimension);
  assertInteger('height', height, LIMITS.minDimension, LIMITS.maxDimension);
  assertInteger('frames', frames, 1, LIMITS.maxFrames);
  if (typeof draw !== 'function') {
    throw new TypeError('draw, (ctx, frame, total) imzali bir fonksiyon olmali');
  }

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const encoder = createEncoder(width, height, { delay, repeat, quality });

  encoder.start();
  for (let frame = 0; frame < frames; frame++) {
    ctx.clearRect(0, 0, width, height);
    await draw(ctx, frame, frames);
    encoder.addFrame(ctx);
  }
  encoder.finish();

  return encoder.out.getData();
}

/**
 * Hazir canvas / ImageData karelerini GIF'e cevirir.
 *
 * @param {Array<{canvas?: object, data?: Uint8ClampedArray, context?: object}>} frames
 * @param {object} [options]
 * @returns {Promise<Buffer>}
 */
async function encodeFrames(frames, { width, height, delay = 80, repeat = 0, quality = 10 } = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new TypeError('frames bos olmayan bir dizi olmali');
  }
  if (frames.length > LIMITS.maxFrames) {
    throw new RangeError(`frames en fazla ${LIMITS.maxFrames} olabilir (gelen: ${frames.length})`);
  }

  const first = frames[0];
  const frameWidth = width || first.canvas?.width || first.width;
  const frameHeight = height || first.canvas?.height || first.height;
  assertInteger('width', frameWidth, LIMITS.minDimension, LIMITS.maxDimension);
  assertInteger('height', frameHeight, LIMITS.minDimension, LIMITS.maxDimension);

  const encoder = createEncoder(frameWidth, frameHeight, { delay, repeat, quality });
  encoder.start();

  for (const frame of frames) {
    const context = frame.context || frame.canvas?.getContext?.('2d');
    if (context) {
      encoder.addFrame(context);
      continue;
    }
    if (frame.data) {
      // Ham RGBA verisi: gecici canvas'a yazip encoder'a veriyoruz.
      const tmp = createCanvas(frameWidth, frameHeight);
      const tmpCtx = tmp.getContext('2d');
      const imageData = tmpCtx.createImageData(frameWidth, frameHeight);
      imageData.data.set(frame.data);
      tmpCtx.putImageData(imageData, 0, 0);
      encoder.addFrame(tmpCtx);
      continue;
    }
    throw new TypeError('Her kare canvas, context veya RGBA data icermeli');
  }

  encoder.finish();
  return encoder.out.getData();
}

/**
 * Hareketli gradyan + kayan isik efektli, yazili GIF banner.
 * Botlarin "gifli modul" ciktilarinda dogrudan kullanilabilir.
 *
 * @param {object} options
 * @param {string} options.text
 * @param {string} [options.subtitle]
 * @param {number} [options.width=640]
 * @param {number} [options.height=200]
 * @param {number} [options.frames=48]
 * @param {[string,string]} [options.colors=['#1b1b2f', '#5b2c6f']]
 * @param {number} [options.delay=60]
 * @returns {Promise<Buffer>}
 */
async function createAnimatedBanner({
  text,
  subtitle = '',
  width = 640,
  height = 200,
  frames = 48,
  colors = ['#1b1b2f', '#5b2c6f'],
  delay = 60,
} = {}) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new TypeError('text bos olmayan bir string olmali');
  }

  return renderGif({
    width,
    height,
    frames,
    delay,
    draw(ctx, frame, total) {
      const t = frame / total;
      const angle = t * Math.PI * 2;

      const gradient = ctx.createLinearGradient(
        width / 2 + Math.cos(angle) * width,
        height / 2 + Math.sin(angle) * height,
        width / 2 - Math.cos(angle) * width,
        height / 2 - Math.sin(angle) * height,
      );
      gradient.addColorStop(0, colors[0]);
      gradient.addColorStop(1, colors[1]);

      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);

      // Kayan parlaklik bandi
      const shineX = (t * (width + 300)) - 150;
      const shine = ctx.createLinearGradient(shineX, 0, shineX + 150, height);
      shine.addColorStop(0, 'rgba(255,255,255,0)');
      shine.addColorStop(0.5, 'rgba(255,255,255,0.12)');
      shine.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = shine;
      ctx.fillRect(0, 0, width, height);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const bob = Math.sin(angle) * 3;
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 52px sans-serif';
      ctx.fillText(text, width / 2, height / 2 + bob);

      if (subtitle) {
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.font = '20px sans-serif';
        ctx.fillText(subtitle, width / 2, height / 2 + 46 + bob);
      }
    },
  });
}

module.exports = {
  LIMITS,
  createCanvas,
  loadImage,
  renderGif,
  encodeFrames,
  createAnimatedBanner,
};
