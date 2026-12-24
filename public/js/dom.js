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

  function sameKind(a, b) {
    return a.nodeType === b.nodeType && a.nodeName === b.nodeName;
  }

  function patchAttributes(from, to) {
    // 折叠块开没开由用户说了算，重画时两个方向都不动
    const mine = (name) => name === 'open' && from.nodeName === 'DETAILS';
    for (const { name, value } of Array.from(to.attributes)) {
      if (from.getAttribute(name) !== value && !mine(name)) from.setAttribute(name, value);
    }
    for (const { name } of Array.from(from.attributes)) {
      if (!to.hasAttribute(name) && !mine(name)) from.removeAttribute(name);
    }
    // 勾选状态要改属性才生效；输入框里打了一半的字不动
    if (from.nodeName === 'INPUT' && /^(checkbox|radio)$/.test(from.type)) from.checked = to.hasAttribute('checked');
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
    const wanted = new Set(next.map(keyOf).filter(Boolean));
    const existing = new Map();
    from.childNodes.forEach((child) => {
      const key = keyOf(child);
      if (key && !existing.has(key)) existing.set(key, child);
    });

    let cursor = from.firstChild;
    const drop = () => {
      const after = cursor.nextSibling;
      cursor.remove();
      cursor = after;
    };
    for (const node of next) {
      // 光标处的旧节点在新内容里已经没有了，先删掉，后面的就不用挪位置
      while (cursor && keyOf(cursor) && !wanted.has(keyOf(cursor))) drop();
      const key = keyOf(node);
      let match = null;
      if (key) {
        match = existing.get(key) || null;
        existing.delete(key);
      } else if (cursor && !keyOf(cursor)) match = cursor;
      if (match && sameKind(match, node)) {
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
