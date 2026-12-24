/* Canvas Lite · 老师写的富文本
 * Canvas 里的作业说明、页面、公告都是一段 HTML，别人写的，不能直接塞进页面：
 * 只留白名单里的标签和属性，链接只认 http / https / mailto / tel，其余一律去掉。
 * 顺便把相对地址补全、站内链接标出来、嵌入的视频换成可以点的链接。
 * 挂在 window.CanvasRichText。
 */
(function (global) {
  'use strict';

  // 标签 → 除了通用属性以外还允许的属性；不在表里的标签去掉外壳、留下内容
  const TAGS = {
    A: ['href'], P: [], DIV: [], SPAN: [], BR: [], HR: [], STRONG: [], B: [], EM: [], I: [], U: [], S: [], DEL: [], INS: [],
    MARK: [], SMALL: [], SUB: [], SUP: [], ABBR: [], CITE: [], Q: [], TIME: ['datetime'], CODE: [], PRE: [], KBD: [], SAMP: [], VAR: [],
    UL: [], OL: ['start', 'type', 'reversed'], LI: ['value'], DL: [], DT: [], DD: [],
    H1: [], H2: [], H3: [], H4: [], H5: [], H6: [], BLOCKQUOTE: [], FIGURE: [], FIGCAPTION: [], DETAILS: ['open'], SUMMARY: [],
    TABLE: [], CAPTION: [], COLGROUP: ['span'], COL: ['span'], THEAD: [], TBODY: [], TFOOT: [], TR: [],
    TD: ['colspan', 'rowspan'], TH: ['colspan', 'rowspan', 'scope'],
    IMG: ['src', 'alt', 'width', 'height'], VIDEO: ['src', 'poster', 'width', 'height'], AUDIO: ['src'], SOURCE: ['src', 'type'],
  };
  const COMMON = ['title', 'dir', 'lang'];
  // 连内容一起去掉
  const DROP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'TITLE', 'LINK', 'META', 'BASE', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'APPLET']);
  const EMBED = new Set(['IFRAME', 'OBJECT', 'EMBED']);
  const HTML_NS = 'http://www.w3.org/1999/xhtml';

  const LINK_PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:'];
  const MEDIA_PROTOCOLS = ['http:', 'https:'];

  /** 地址安全就返回补全后的绝对地址，否则返回空串。
   *  交给浏览器自己的 URL 解析器判断协议：用正则去猜会被「java\nscript:」之类的写法绕过 */
  function safeUrl(value, base, protocols = LINK_PROTOCOLS) {
    const text = String(value == null ? '' : value).trim();
    if (!text) return '';
    if (protocols === MEDIA_PROTOCOLS && /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(text)) return text;
    try {
      const url = new URL(text, base || undefined);
      return protocols.includes(url.protocol) ? url.href : '';
    } catch (e) {
      return '';
    }
  }

  function decode(text) {
    try {
      return decodeURIComponent(text);
    } catch (e) {
      return text; // 老师手写的地址里有落单的 %，原样用
    }
  }

  /** 把 Canvas 站内链接识别成可以在这里打开的目标；认不出来返回 null */
  function internalTarget(rawUrl, origin) {
    if (!rawUrl || !origin) return null;
    let url;
    try {
      url = new URL(rawUrl, origin);
    } catch (e) {
      return null;
    }
    if (url.origin !== origin) return null;
    const path = url.pathname.replace(/\/+$/, '');
    const file = path.match(/^(?:\/courses\/(\d+))?\/files\/(\d+)(?:\/(?:download|preview))?$/);
    if (file) return { kind: 'file', courseId: file[1] || '', id: file[2] };
    const m = path.match(/^\/courses\/(\d+)(?:\/([a-z_]+)(?:\/([^/]+))?|$)/);
    if (!m) return null;
    const [, courseId, section, id] = m;
    const numeric = /^\d+$/.test(id || '');
    if (!section) return { kind: 'course', courseId };
    if ((section === 'pages' || section === 'wiki') && id) return { kind: 'page', courseId, slug: decode(id) }; // wiki 是以前的写法，抄了好几年的课件里还有
    if (section === 'assignments' && numeric) return { kind: 'assignment', courseId, id };
    if ((section === 'discussion_topics' || section === 'announcements') && numeric) return { kind: 'announcement', courseId, id };
    if (section === 'modules') {
      // 链到某一项是 modules/items/99；链到某个模块有两种写法：modules/55 和 modules#module_55
      const [, itemId] = path.match(/\/modules\/items\/(\d+)$/) || [];
      if (itemId) return { kind: 'moduleItem', courseId, id: itemId };
      const [, moduleId] = (numeric ? `#module_${id}` : url.hash).match(/^#module_(\d+)$/) || [];
      return { kind: 'course', courseId, tab: 'modules', ...(moduleId ? { moduleId } : {}) };
    }
    if (section === 'announcements' || section === 'grades') return { kind: 'course', courseId, tab: section };
    if (section === 'assignments' && !id) return { kind: 'course', courseId, tab: 'assignments' };
    return null;
  }

  /** 嵌入的视频、工具在这里播不了，换成链接，至少知道有这么个东西 */
  function embedLink(doc, node, base) {
    let href = safeUrl(node.getAttribute('src') || node.getAttribute('data'), base, MEDIA_PROTOCOLS);
    if (!href) return null;
    const url = new URL(href);
    const youtube = /(^|\.)youtube(-nocookie)?\.com$/.test(url.hostname) && url.pathname.match(/^\/embed\/([\w-]{6,})/);
    if (youtube) href = `https://www.youtube.com/watch?v=${youtube[1]}`;
    const media = /\/media_(objects|attachments)_iframe\//.test(url.pathname);
    const name = (node.getAttribute('title') || '').trim();
    const a = doc.createElement('a');
    a.className = 'embed-link';
    a.setAttribute('href', href);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    a.textContent = `${youtube ? 'YouTube 视频' : media ? '录音 / 录像' : '嵌入的内容'}：${name || (youtube ? '点开观看' : url.hostname)}`;
    return a;
  }

  /** @param options.origin 学校 Canvas 的域名；options.courseId 用来补全「pages/xxx」这种相对地址 */
  function sanitize(html, { origin = '', courseId = '' } = {}) {
    if (!html) return '';
    const doc = new DOMParser().parseFromString(String(html), 'text/html');
    const base = origin ? `${origin}/${courseId ? `courses/${courseId}/` : ''}` : '';

    const cleanAttributes = (el, tag) => {
      const allowed = COMMON.concat(TAGS[tag]);
      const anchor = el.id || (tag === 'A' && el.getAttribute('name')) || '';
      const href = el.getAttribute('href') || '';
      for (const { name } of Array.from(el.attributes)) {
        if (!allowed.includes(name)) el.removeAttribute(name);
      }
      // 锚点加前缀：正文里的 id 不能和界面自己的 id 撞上
      if (anchor) el.id = `rt-${anchor}`;
      for (const name of ['src', 'poster']) {
        if (!el.hasAttribute(name)) continue;
        const url = safeUrl(el.getAttribute(name), base, MEDIA_PROTOCOLS);
        if (url) el.setAttribute(name, url);
        else el.removeAttribute(name);
      }
      for (const name of ['width', 'height']) {
        if (el.hasAttribute(name) && !/^\d{1,4}$/.test(el.getAttribute(name))) el.removeAttribute(name);
      }
      if (tag === 'A') cleanLink(el, href);
      if (tag === 'IMG') {
        // Canvas 的公式是一张黑字透明底的图，深色模式下要反色才看得见
        if (/\/equation_images\//.test(el.getAttribute('src') || '')) el.className = 'equation';
        el.setAttribute('loading', 'lazy');
        el.setAttribute('decoding', 'async');
        el.setAttribute('referrerpolicy', 'no-referrer');
        if (!el.hasAttribute('alt')) el.setAttribute('alt', '');
      }
      if (tag === 'VIDEO' || tag === 'AUDIO') {
        el.setAttribute('controls', '');
        el.setAttribute('preload', 'none');
      }
    };

    const cleanLink = (a, href) => {
      if (href.trim() === '#') return void a.removeAttribute('href'); // 只是占位，点了没有去处
      if (/^#./.test(href)) {
        a.setAttribute('href', `#rt-${decode(href.slice(1))}`);
        a.setAttribute('data-action', 'scroll-to');
        return;
      }
      const url = safeUrl(href, base);
      if (!url) {
        a.removeAttribute('href');
        return;
      }
      a.setAttribute('href', url);
      const target = internalTarget(url, origin);
      if (!target) {
        if (/^http/.test(url)) {
          a.setAttribute('target', '_blank');
          a.setAttribute('rel', 'noopener noreferrer');
        }
        return;
      }
      a.setAttribute('data-internal', '1');
      a.setAttribute('data-kind', target.kind);
      a.setAttribute('data-course', target.courseId || courseId || '');
      if (target.slug) a.setAttribute('data-slug', target.slug);
      if (target.id) a.setAttribute('data-id', target.id);
      if (target.tab) a.setAttribute('data-tab', target.tab);
      if (target.moduleId) a.setAttribute('data-module', target.moduleId);
    };

    const walk = (parent) => {
      for (const node of Array.from(parent.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE) continue;
        if (node.nodeType !== Node.ELEMENT_NODE) {
          node.remove();
          continue;
        }
        const tag = node.nodeName;
        if (node.namespaceURI !== HTML_NS) {
          // SVG、MathML 里能藏脚本，只留文字
          node.replaceWith(doc.createTextNode(node.nodeName.toLowerCase() === 'math' ? node.getAttribute('alttext') || node.textContent : ''));
        } else if (DROP.has(tag)) {
          node.remove();
        } else if (EMBED.has(tag)) {
          const link = embedLink(doc, node, base);
          if (link) node.replaceWith(link);
          else node.remove();
        } else if (!TAGS[tag]) {
          walk(node);
          node.replaceWith(...Array.from(node.childNodes));
        } else {
          cleanAttributes(node, tag);
          walk(node);
          if (tag === 'TABLE') {
            const wrap = doc.createElement('div');
            wrap.className = 'table-wrap';
            node.replaceWith(wrap);
            wrap.appendChild(node);
          }
        }
      }
    };
    walk(doc.body);
    return doc.body.innerHTML.trim();
  }

  /** 取纯文字（公告列表里的摘要） */
  function toText(html, max) {
    if (!html) return '';
    const doc = new DOMParser().parseFromString(String(html), 'text/html');
    doc.querySelectorAll('script, style').forEach((node) => node.remove());
    // 段落、换行、表格之间补空格，免得前后两句粘在一起
    doc.querySelectorAll('br, p, div, li, tr, td, th, h1, h2, h3, h4, h5, h6').forEach((node) => node.after(' '));
    const text = (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
    return max && text.length > max ? `${text.slice(0, max)}…` : text;
  }

  global.CanvasRichText = { sanitize, toText, internalTarget, safeUrl };
})(window);
