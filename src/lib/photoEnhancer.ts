export interface EnhancedPhotoPair {
  originalFile: File;
  originalUrl: string;
  enhancedFile: File;
  enhancedUrl: string;
}

const MAX_WORKING_EDGE = 1600;

async function decodeImageToCanvas(file: File): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      });
      const scale = Math.min(1, MAX_WORKING_EDGE / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        bitmap.close();
        throw new Error('Canvas unavailable.');
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      return canvas;
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(
          1,
          MAX_WORKING_EDGE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1),
        );
        const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas unavailable.'));
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(objectUrl);
        resolve(canvas);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode photo.'));
    };
    img.src = objectUrl;
  });
}

function detectTrimBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): { x: number; y: number; w: number; h: number } {
  const maxCropX = Math.floor(width * 0.08);
  const maxCropY = Math.floor(height * 0.08);

  const isRowUniformDark = (y: number): boolean => {
    let lumSum = 0;
    let maxLum = 0;
    let minLum = 255;
    let samples = 0;
    const step = Math.max(1, Math.floor(width / 32));
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      const lum = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      lumSum += lum;
      if (lum > maxLum) maxLum = lum;
      if (lum < minLum) minLum = lum;
      samples += 1;
    }
    const avg = lumSum / Math.max(1, samples);
    return (avg < 14 && maxLum - minLum < 12) || maxLum - minLum < 3;
  };

  const isColUniformDark = (x: number): boolean => {
    let lumSum = 0;
    let maxLum = 0;
    let minLum = 255;
    let samples = 0;
    const step = Math.max(1, Math.floor(height / 32));
    for (let y = 0; y < height; y += step) {
      const i = (y * width + x) * 4;
      const lum = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      lumSum += lum;
      if (lum > maxLum) maxLum = lum;
      if (lum < minLum) minLum = lum;
      samples += 1;
    }
    const avg = lumSum / Math.max(1, samples);
    return (avg < 14 && maxLum - minLum < 12) || maxLum - minLum < 3;
  };

  let top = 0;
  while (top < maxCropY && isRowUniformDark(top)) top += 1;
  let bottom = height - 1;
  while (height - 1 - bottom < maxCropY && bottom > top + 20 && isRowUniformDark(bottom)) {
    bottom -= 1;
  }
  let left = 0;
  while (left < maxCropX && isColUniformDark(left)) left += 1;
  let right = width - 1;
  while (width - 1 - right < maxCropX && right > left + 20 && isColUniformDark(right)) {
    right -= 1;
  }

  return {
    x: left,
    y: top,
    w: Math.max(1, right - left + 1),
    h: Math.max(1, bottom - top + 1),
  };
}

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
}

/**
 * Real, fast client-side photo enhancement pipeline:
 * 1. Auto-crop solid/dark border margins if detected
 * 2. Edge-preserving noise/blur cleanup (3x3 selective denoise)
 * 3. Adaptive lighting, shadow recovery & natural auto-levels
 * 4. Natural vibrance boost (colors pop without fake filter look)
 * 5. Crisp unsharp-mask detail sharpening
 */
export async function enhancePhotoFile(originalFile: File): Promise<EnhancedPhotoPair> {
  const originalUrl = URL.createObjectURL(originalFile);
  const decodedCanvas = await decodeImageToCanvas(originalFile);
  const decodedCtx = decodedCanvas.getContext('2d', { willReadFrequently: true });
  if (!decodedCtx) {
    throw new Error('Could not initialize image enhancer.');
  }

  const rawData = decodedCtx.getImageData(0, 0, decodedCanvas.width, decodedCanvas.height);
  const crop = detectTrimBounds(rawData.data, decodedCanvas.width, decodedCanvas.height);

  const workCanvas = document.createElement('canvas');
  workCanvas.width = crop.w;
  workCanvas.height = crop.h;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not prepare enhanced canvas.');
  }
  ctx.drawImage(
    decodedCanvas,
    crop.x,
    crop.y,
    crop.w,
    crop.h,
    0,
    0,
    crop.w,
    crop.h,
  );

  const width = workCanvas.width;
  const height = workCanvas.height;
  const imgData = ctx.getImageData(0, 0, width, height);
  const src = imgData.data;
  const totalPixels = width * height;

  // Step 1: Measure luminance histogram for adaptive lighting & shadow fix
  const hist = new Uint32Array(256);
  let lumSum = 0;
  for (let p = 0; p < totalPixels; p += 1) {
    const idx = p * 4;
    const lum = Math.min(
      255,
      Math.max(0, Math.round(0.299 * src[idx]! + 0.587 * src[idx + 1]! + 0.114 * src[idx + 2]!)),
    );
    hist[lum] += 1;
    lumSum += lum;
  }

  const lowTarget = Math.floor(totalPixels * 0.01);
  const highTarget = Math.floor(totalPixels * 0.99);
  let acc = 0;
  let blackPoint = 0;
  let whitePoint = 255;
  for (let i = 0; i < 256; i += 1) {
    acc += hist[i]!;
    if (acc >= lowTarget) {
      blackPoint = i;
      break;
    }
  }
  acc = 0;
  for (let i = 255; i >= 0; i -= 1) {
    acc += hist[i]!;
    if (totalPixels - acc <= highTarget) {
      whitePoint = i;
      break;
    }
  }

  // Keep auto-levels gentle so bright backgrounds never blow out
  const safeBlack = Math.min(blackPoint, 36);
  const safeWhite = Math.max(whitePoint, 224);
  const range = Math.max(120, safeWhite - safeBlack);
  const avgLum = lumSum / Math.max(1, totalPixels);

  // Brighten dark photos & lift shadows adaptively
  const gamma =
    avgLum < 75 ? 0.76 : avgLum < 105 ? 0.84 : avgLum < 130 ? 0.91 : avgLum > 195 ? 1.03 : 0.96;
  const shadowLift = avgLum < 115 ? 0.22 : 0.12;

  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v += 1) {
    // 1) Gentle auto-levels
    const stretched = Math.min(1, Math.max(0, (v - safeBlack) / range));
    // 2) Adaptive shadow-lifting gamma curve
    let curved = Math.pow(stretched, gamma);
    // 3) Soft shadow fill (affects darks smoothly without washing out blacks)
    curved = curved + shadowLift * Math.pow(1 - curved, 2.2) * curved;
    // 4) Subtle filmic S-curve micro-contrast
    const sCurve = curved * curved * (3 - 2 * curved);
    const blended = curved * 0.76 + sCurve * 0.24;
    lut[v] = clampByte(blended * 255);
  }

  // Step 2: Tone-map + edge-preserving denoise + natural vibrance boost
  const toned = new Uint8ClampedArray(src.length);
  for (let idx = 0; idx < src.length; idx += 4) {
    let r = lut[src[idx]!]!;
    let g = lut[src[idx + 1]!]!;
    let b = lut[src[idx + 2]!]!;

    // Natural vibrance boost (makes muted colors pop, preserves bright saturated colors & skin tones)
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    const vibranceAmount = 0.26 * (1 - sat * 0.75);
    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    r = clampByte(r + (r - gray) * vibranceAmount);
    g = clampByte(g + (g - gray) * vibranceAmount);
    b = clampByte(b + (b - gray) * vibranceAmount);

    toned[idx] = r;
    toned[idx + 1] = g;
    toned[idx + 2] = b;
    toned[idx + 3] = src[idx + 3]!;
  }

  // Step 3: Fast edge-preserving noise cleanup (smooths grain in flat regions, keeps crisp edges)
  const denoised = new Uint8ClampedArray(toned.length);
  denoised.set(toned);
  const edgeThreshold = 26;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const cIdx = (y * width + x) * 4;
      const cr = toned[cIdx]!;
      const cg = toned[cIdx + 1]!;
      const cb = toned[cIdx + 2]!;
      const cLum = 0.299 * cr + 0.587 * cg + 0.114 * cb;

      let sumR = cr * 2;
      let sumG = cg * 2;
      let sumB = cb * 2;
      let wSum = 2;

      const neighbors = [
        cIdx - 4,
        cIdx + 4,
        cIdx - width * 4,
        cIdx + width * 4,
      ];
      for (const nIdx of neighbors) {
        const nr = toned[nIdx]!;
        const ng = toned[nIdx + 1]!;
        const nb = toned[nIdx + 2]!;
        const nLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        if (Math.abs(nLum - cLum) <= edgeThreshold) {
          sumR += nr;
          sumG += ng;
          sumB += nb;
          wSum += 1;
        }
      }

      denoised[cIdx] = Math.round(sumR / wSum);
      denoised[cIdx + 1] = Math.round(sumG / wSum);
      denoised[cIdx + 2] = Math.round(sumB / wSum);
    }
  }

  // Step 4: Crisp unsharp mask sharpening for clean HD detail
  const out = imgData.data;
  const sharpenAmount = 0.46;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = (y * width + x) * 4;
      const top = i - width * 4;
      const bot = i + width * 4;
      const left = i - 4;
      const right = i + 4;

      for (let c = 0; c < 3; c += 1) {
        const blur =
          (denoised[i + c]! * 4 +
            denoised[top + c]! +
            denoised[bot + c]! +
            denoised[left + c]! +
            denoised[right + c]!) /
          8;
        const detail = denoised[i + c]! - blur;
        // Skip tiny sensor micro-noise (< 2 levels)
        const cleanDetail = Math.abs(detail) < 2 ? 0 : detail;
        out[i + c] = clampByte(denoised[i + c]! + cleanDetail * sharpenAmount);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  const enhancedBlob = await new Promise<Blob>((resolve, reject) => {
    workCanvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not export enhanced photo.'));
      },
      'image/jpeg',
      0.92,
    );
  });

  const baseName = originalFile.name.replace(/\.[^.]+$/, '') || 'photo';
  const enhancedFile = new File([enhancedBlob], `${baseName}-enhanced.jpg`, {
    type: 'image/jpeg',
  });
  const enhancedUrl = URL.createObjectURL(enhancedFile);

  return {
    originalFile,
    originalUrl,
    enhancedFile,
    enhancedUrl,
  };
}
