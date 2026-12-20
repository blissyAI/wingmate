'use strict';

const { desktopCapturer, screen } = require('electron');

const MAX_EDGE = 1568; // keeps the image readable without wasting tokens

/**
 * Screenshot of the display the cursor is on. `beforeCapture` / `afterCapture`
 * let the caller hide Wingmate's own windows.
 *
 * Returns the image as a Messages API content block, plus the sizes needed
 * to convert a point the model picks out on that image back to a real
 * on-screen point: `imageSize` (the image's own pixel dimensions, what the
 * model sees) and `screenSize` (the display's size in points, what the
 * mouse/keyboard helper expects). The image is downscaled to save tokens, so
 * these two are normally different — never click using raw image pixels.
 */
async function captureScreenWithSize({ beforeCapture, afterCapture } = {}) {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { width, height } = display.size;
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const thumb = {
    width: Math.round(width * scale * Math.min(display.scaleFactor, 1.5)),
    height: Math.round(height * scale * Math.min(display.scaleFactor, 1.5)),
  };
  if (beforeCapture) await beforeCapture();
  let sources;
  try {
    sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: thumb });
  } finally {
    if (afterCapture) await afterCapture();
  }
  if (!sources.length) throw new Error('No screen available. Allow Screen Recording for Wingmate in System Settings.');
  const source = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
  let img = source.thumbnail;
  if (img.isEmpty()) throw new Error('Screen capture was empty. Allow Screen Recording for Wingmate in System Settings.');
  const size = img.getSize();
  if (Math.max(size.width, size.height) > MAX_EDGE) {
    img = size.width >= size.height ? img.resize({ width: MAX_EDGE, quality: 'good' }) : img.resize({ height: MAX_EDGE, quality: 'good' });
  }
  const imageSize = img.getSize();
  return {
    image: {
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: img.toJPEG(72).toString('base64') },
    },
    imageSize,
    screenSize: { width, height },
    displayOrigin: { x: display.bounds.x, y: display.bounds.y },
  };
}

/** Screenshot of the display the cursor is on, as a Messages API image block. */
async function captureScreen(opts) {
  const { image } = await captureScreenWithSize(opts);
  return image;
}

module.exports = { captureScreen, captureScreenWithSize };
