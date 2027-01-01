export async function compressImageForWeb(
  file: File,
  options: { maxWidth?: number; maxHeight?: number; quality?: number; minCompressBytes?: number } = {}
): Promise<File> {
  const {
    maxWidth = 1600,
    maxHeight = 1600,
    quality = 0.84,
    minCompressBytes = 350 * 1024,
  } = options;

  const type = (file.type || "").toLowerCase();
  const isCompressibleRaster =
    type === "image/jpeg" || type === "image/jpg" || type === "image/png" || type === "image/webp";

  if (!isCompressibleRaster || file.size < minCompressBytes) {
    return file;
  }

  if (typeof window === "undefined" || typeof document === "undefined") {
    return file;
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Image decode failed."));
        image.src = objectUrl;
      });

      const scale = Math.min(1, maxWidth / (img.width || maxWidth), maxHeight / (img.height || maxHeight));
      const targetWidth = Math.max(1, Math.round((img.width || maxWidth) * scale));
      const targetHeight = Math.max(1, Math.round((img.height || maxHeight) * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;

      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
      const outputMime = type === "image/png" ? "image/png" : "image/webp";
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, outputMime, quality)
      );

      if (!blob || blob.size >= file.size) {
        return file;
      }

      const ext = outputMime === "image/png" ? ".png" : ".webp";
      const baseName = file.name.replace(/\.[^/.]+$/, "");
      return new File([blob], `${baseName}${ext}`, {
        type: outputMime,
        lastModified: Date.now(),
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return file;
  }
}
