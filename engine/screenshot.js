// Synchronous WebGL2 canvas PNG capture with optional bottom gradient caption bar.

export async function captureCanvasPng(canvas, {
  filename = 'capture.png',
  beforeDraw = null,
  prefix = '',
  subject = '',
  credit = '',
  withCaption = false,
  download = true
} = {}) {
  if (typeof beforeDraw === 'function') beforeDraw();
  const w = canvas.width || 1280;
  const h = canvas.height || 720;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const g = out.getContext('2d');
  g.drawImage(canvas, 0, 0, w, h);

  if (withCaption && (prefix || subject || credit)) {
    const pad = Math.round(Math.max(12, Math.min(w, h) * 0.02));
    const fs = Math.round(Math.max(10, Math.min(w, h) * 0.0145));
    const grad = g.createLinearGradient(0, h - pad * 3.4, 0, h);
    grad.addColorStop(0, 'rgba(4,6,10,0)');
    grad.addColorStop(1, 'rgba(4,6,10,0.62)');
    g.fillStyle = grad;
    g.fillRect(0, h - pad * 3.4, w, pad * 3.4);
    g.font = `500 ${fs}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    g.textBaseline = 'bottom';
    let x = pad;
    if (prefix) {
      g.fillStyle = 'rgba(232,196,122,0.90)';
      g.fillText(prefix, x, h - pad * 0.78);
      x += g.measureText(prefix).width;
    }
    if (subject) {
      const text = prefix ? `  ·  ${subject}` : subject;
      g.fillStyle = 'rgba(242,240,234,0.78)';
      g.fillText(text, x, h - pad * 0.78);
      x += g.measureText(text).width;
    }
    if (credit) {
      g.fillStyle = 'rgba(242,240,234,0.48)';
      const cw = g.measureText(credit).width;
      if (x + cw + 40 < w) {
        g.fillText(credit, w - pad - cw, h - pad * 0.78);
      }
    }
  }

  const blob = await new Promise(res => out.toBlob(res, 'image/png'));
  if (blob && download) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  return { width: w, height: h, filename, bytes: blob?.size || 0, blob };
}
