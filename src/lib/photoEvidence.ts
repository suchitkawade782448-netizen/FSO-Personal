export interface ProcessedPhotoResult {
  blob: Blob;
  sizeBytes: number;
  sha256Hash: string;
  gpsLat?: number;
  gpsLng?: number;
  capturedAt: number;
  watermarked: boolean;
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return '';
  const hashBuf = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function tryGetGps(): Promise<{ lat?: number; lng?: number }> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return {};
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({}), 3500);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer);
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
      },
      () => {
        clearTimeout(timer);
        resolve({});
      },
      { enableHighAccuracy: true, timeout: 3200, maximumAge: 60000 }
    );
  });
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

/**
 * Computes SHA-256 of original image bytes, optionally captures GPS,
 * scales down oversized camera photos, and burns a timestamp/GPS/hash stamp
 * for BSA 2023 Section 63 evidentiary integrity.
 */
export async function processEvidencePhoto(
  file: File,
  options?: { includeGps?: boolean }
): Promise<ProcessedPhotoResult> {
  const capturedAt = Date.now();
  const originalBuffer = await file.arrayBuffer();
  const sha256Hash = await computeSha256Hex(originalBuffer);
  const gps = options?.includeGps !== false ? await tryGetGps() : {};

  try {
    const img = await loadImageFromBlob(file);
    const maxDim = 1600;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(width, 1);
    canvas.height = Math.max(height, 1);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        blob: file,
        sizeBytes: file.size,
        sha256Hash,
        gpsLat: gps.lat,
        gpsLng: gps.lng,
        capturedAt,
        watermarked: false,
      };
    }

    ctx.drawImage(img, 0, 0, width, height);

    const stampHeight = Math.max(36, Math.round(height * 0.055));
    const fontSize = Math.max(12, Math.round(stampHeight * 0.42));
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(0, height - stampHeight, width, stampHeight);

    ctx.fillStyle = '#f8fafc';
    ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textBaseline = 'middle';

    const dtStr = new Date(capturedAt).toLocaleString('en-IN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    const gpsStr = gps.lat !== undefined && gps.lng !== undefined ? `GPS ${gps.lat},${gps.lng}` : 'GPS Offline';
    const hashStr = sha256Hash ? `SHA256:${sha256Hash.slice(0, 10)}` : '';
    const text = `${dtStr} | ${gpsStr} | ${hashStr}`.trim();

    ctx.fillText(text, 12, height - stampHeight / 2, width - 24);

    const outBlob = await new Promise<Blob>((resolve) => {
      canvas.toBlob(
        (result) => resolve(result || file),
        'image/jpeg',
        0.82
      );
    });

    return {
      blob: outBlob,
      sizeBytes: outBlob.size,
      sha256Hash,
      gpsLat: gps.lat,
      gpsLng: gps.lng,
      capturedAt,
      watermarked: true,
    };
  } catch {
    return {
      blob: file,
      sizeBytes: file.size,
      sha256Hash,
      gpsLat: gps.lat,
      gpsLng: gps.lng,
      capturedAt,
      watermarked: false,
    };
  }
}
