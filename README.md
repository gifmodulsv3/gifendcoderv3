# gifendcoderv3

Canvas ile animasyonlu GIF uretir.

## Kurulum

```bash
npm i gifendcoderv3
```

## Kullanim

```js
const { gif } = require('gifendcoderv3');

const buffer = await gif.renderGif({
  width: 480,
  height: 270,
  frames: 40,
  delay: 50,
  draw(ctx, frame, total) {
    const t = frame / total;
    ctx.fillStyle = '#101018';
    ctx.fillRect(0, 0, 480, 270);
    ctx.fillStyle = '#7bdcb5';
    ctx.fillRect(40, 210, 400 * t, 16);
  },
});

await channel.send({ files: [{ attachment: buffer, name: 'anim.gif' }] });
```

Hazir banner:

```js
const banner = await gif.createAnimatedBanner({
  text: 'WORTEX',
  subtitle: 'sistem aktif',
  colors: ['#1b1b2f', '#5b2c6f'],
});
```

Hazir canvas kareleri:

```js
const buffer = await gif.encodeFrames(canvases, { delay: 80 });
```

Limitler: 1-1024 px, en fazla 400 kare, 20-10000 ms gecikme.
