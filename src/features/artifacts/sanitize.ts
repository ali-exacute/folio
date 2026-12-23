import DOMPurify from 'dompurify';

const FORBID_TAGS = [
  'script', 'form', 'input', 'button', 'select', 'option', 'textarea', 'meta', 'base', 'link',
  'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'a', 'area', 'audio', 'video', 'source', 'track',
];
const ADD_FORBID_CONTENTS = ['form', 'button', 'input', 'select', 'option', 'textarea', 'object', 'embed', 'applet', 'a', 'area'];
const SAFE_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
const PREVIEW_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

function scrubTree(html: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const element of Array.from(template.content.querySelectorAll('*'))) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcset' || name === 'ping') {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (name === 'src' || name === 'href' || name === 'xlink:href' || name === 'poster') {
        if (element.tagName.toLowerCase() === 'img' && name === 'src' && SAFE_IMAGE.test(attribute.value.trim())) continue;
        element.removeAttribute(attribute.name);
      }
    }
    if (element.tagName.toLowerCase() === 'img' && !SAFE_IMAGE.test((element.getAttribute('src') || '').trim())) element.remove();
  }
  return template.innerHTML;
}

export function sanitizeStaticHtml(content: string): string {
  const clean = DOMPurify.sanitize(content, { FORBID_TAGS, ADD_FORBID_CONTENTS, FORBID_ATTR: ['srcset', 'ping'], ALLOW_DATA_ATTR: false });
  return scrubTree(clean);
}

export function sanitizeStaticSvg(content: string): string {
  const source = /<svg[\s>]/i.test(content) ? content : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600">' + content + '</svg>';
  const clean = DOMPurify.sanitize(source, {
    USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS, ADD_FORBID_CONTENTS, FORBID_ATTR: ['srcset', 'ping'], ALLOW_DATA_ATTR: false,
  });
  return scrubTree(clean);
}

export function buildStaticPreviewDocument(content: string, kind: 'html' | 'svg'): string {
  const body = kind === 'svg' ? sanitizeStaticSvg(content) : sanitizeStaticHtml(content);
  return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + PREVIEW_CSP + '">'
    + '<style>html,body{margin:0;padding:16px;background:#fff;color:#1d1d1f;font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}img{max-width:100%;height:auto}svg{max-width:100%;height:auto}pre{white-space:pre-wrap}</style>'
    + '</head><body>' + body + '</body></html>';
}
