// Put policy before any project markup, then let the browser parse the result
// exclusively inside the opaque-origin iframe.
const policy = [
  "default-src 'none'", "script-src 'unsafe-inline' blob:", "style-src 'unsafe-inline'",
  "img-src data: blob:", "font-src data:", "media-src data: blob:", "connect-src 'none'",
  "form-action 'none'", "base-uri 'none'", "frame-src 'none'",
].join("; ");

export function previewDocument(html: string) {
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">' + html;
}
