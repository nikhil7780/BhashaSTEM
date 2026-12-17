/**
 * The free Gemini API fetches public URLs up to ~15 MB. A transcript only
 * needs the sound, so for Cloudinary videos we request a 48 kbps MP3 of the
 * same file (Cloudinary converts on the fly; ~40 minutes fits in 15 MB).
 * Timestamps are unchanged because it is the same media.
 */
export function audioOnlyUrl(fileUrl: string): { url: string; contentType: string } {
  const m = fileUrl.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\/)(.+?)(\.[a-z0-9]+)?$/i);
  if (!m) return { url: fileUrl, contentType: 'video/mp4' };
  return { url: `${m[1]}ac_mp3,br_48k/${m[2]}.mp3`, contentType: 'audio/mpeg' };
}
