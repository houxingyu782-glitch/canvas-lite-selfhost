/* Canvas Lite · 原位更新页面
 * patch(元素, 新的 HTML)：只改有变化的节点。后台拿到新数据重画时，
 * 滚动位置、焦点、选中的文字、展开的折叠块、已经加载的图片都不受影响。
 * 挂在 window.CanvasDom。
 */
(function (global) {
  'use strict';

  const ELEMENT = 1;

  /** 列表里认得出「还是同一项」的凭据：id，或者链接地址 */
  function keyOf(node) {
    if (node.nodeType !== ELEMENT) return '';
    return node.id || node.getAttribute('data-key') || node.getAttribute('href') || '';
  }

  function patchAttributes(from, to) {
    // 折叠块开没开（open）由用户说了算，重画时两个方向都不动
    for (const { name, value } of Array.from(to.attributes)) {
      if (from.getAttribute(name) !== value && name !== 'open') from.setAttribute(name, value);
    }
    for (const { name } of Array.from(from.attributes)) {
      if (!to.hasAttribute(name) && name !== 'open') from.removeAttribute(name);
    }
    // 勾选框点过一次以后，改 checked 属性才生效；输入框里打了一半的字不动
    if (from.type === 'checkbox') from.checked = to.checked;
  }

  function patchNode(from, to) {
    if (from.nodeType !== ELEMENT) {
      if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
      return;
    }
    // data-keep 相同说明内容没变（老师写的富文本）：整块跳过，里面的图片、视频不打断
    const keep = to.getAttribute('data-keep');
    if ((keep && keep === from.getAttribute('data-keep')) || from.isEqualNode(to)) return;
    patchAttributes(from, to);
    patchChildren(from, to);
  }

  function patchChildren(from, to) {
    const next = Array.from(to.childNodes);
    const wanted = new Set(next.map(keyOf));
    const existing = new Map();
    from.childNodes.forEach((child) => {
      const key = keyOf(child);
      if (!existing.has(key)) existing.set(key, child);
    });

    let cursor = from.firstChild;
    const drop = () => {
      const after = cursor.nextSibling;
      cursor.remove();
      cursor = after;
    };
    for (const node of next) {
      // 光标处的旧节点在新内容里已经没有了，先删掉，后面的就不用挪位置
      while (cursor && !wanted.has(keyOf(cursor))) drop();
      const key = keyOf(node);
      let match = null;
      if (key) {
        match = existing.get(key);
        existing.delete(key);
      } else if (cursor && !keyOf(cursor)) match = cursor;
      if (match && match.nodeName === node.nodeName) {
        if (match === cursor) cursor = cursor.nextSibling;
        else from.insertBefore(match, cursor);
        patchNode(match, node);
      } else {
        from.insertBefore(node, cursor);
        if (match && match === cursor) drop();
      }
    }
    while (cursor) drop();
  }

  function patch(target, html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    patchChildren(target, template.content);
  }

  global.CanvasDom = { patch };
})(window);
