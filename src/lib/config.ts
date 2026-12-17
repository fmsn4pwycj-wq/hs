// Configurable limits (override via VITE_* env vars at build time).
const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const env = import.meta.env;
export const LIMITS = {
  imageMB: num(env.VITE_MAX_IMAGE_MB, 20),   // before compression
  videoMB: num(env.VITE_MAX_VIDEO_MB, 50),
  fileMB: num(env.VITE_MAX_FILE_MB, 25),
  audioMB: num(env.VITE_MAX_AUDIO_MB, 10),
  imageMaxDim: num(env.VITE_IMAGE_MAX_DIM, 1920),
  storageQuotaMB: num(env.VITE_STORAGE_QUOTA_MB, 1024), // Supabase free tier: 1 GB storage
  pageSize: 50,
};
export const ALLOWED: Record<'image' | 'video' | 'file', RegExp> = {
  image: /^image\/(jpeg|png|webp|gif|heic|heif)$/,
  video: /^video\/(mp4|webm|quicktime|3gpp)$/,
  file: /^(application\/(pdf|zip|x-zip-compressed|msword|vnd\.openxmlformats-officedocument\.[a-z.]+|vnd\.ms-excel|vnd\.ms-powerpoint|rtf)|text\/(plain|csv|markdown)|audio\/(mpeg|mp4|aac|ogg|webm|wav|x-m4a))$/,
};
declare const __BUILD_TIME__: string;
export const APP_VERSION = `1.1 (${typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : 'dev'})`;
