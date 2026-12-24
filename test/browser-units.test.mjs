/**
 * 需要真浏览器的单元测试：富文本清理（richtext.js）和原位更新（dom.js）。
 * 清理规则只有放进真正的 HTML 解析器里才测得准，所以不用假的 DOM。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './browser.mjs';

const JS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js');
let browser;
let page;

before(async () => {
  browser = await launchChromium();
  const context = await browser.newContext({ offline: true }); // 例子里的外部地址都是编的，不许真的发请求
  page = await context.newPage();
  for (const file of ['richtext.js', 'dom.js']) await page.addScriptTag({ path: path.join(JS, file) });
});
after(() => browser && browser.close());

const clean = (html, options = {}) => page.evaluate(([h, o]) => window.CanvasRichText.sanitize(h, o), [html, { origin: 'https://canvas.example.edu', courseId: '7', ...options }]);

test('各种藏脚本的写法都执行不了', async () => {
  const vectors = [
    '<script>hit()</script>',
    '<img src=x onerror=hit()>',
    '<img src="x" oNeRrOr="hit()">',
    '<svg onload=hit()></svg>',
    '<svg><script>hit()</script></svg>',
    '<svg><a href="javascript:hit()"><text>点我</text></a></svg>',
    '<svg><use href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="></use></svg>',
    '<math><mi href="javascript:hit()">x</mi></math>',
    '<math><mtext><table><mglyph><style><img src=x onerror=hit()></style></mglyph></table></mtext></math>',
    '<a href="javascript:hit()">点我</a>',
    '<a href=" java\nscript:hit()">点我</a>',
    '<a href="java\tscript:hit()">点我</a>',
    '<a href="&#1;javascript:hit()">点我</a>',
    '<a href="&#106;avascript&colon;hit()">点我</a>',
    '<a href="JaVaScRiPt:hit()">点我</a>',
    '<a href="vbscript:hit()">点我</a>',
    '<a href="data:text/html,<script>hit()</script>">点我</a>',
    '<iframe src="javascript:hit()"></iframe>',
    '<iframe srcdoc="<script>parent.hit()</script>"></iframe>',
    '<object data="javascript:hit()"></object>',
    '<embed src="javascript:hit()">',
    '<form action="javascript:hit()"><button>交</button></form>',
    '<button formaction="javascript:hit()">交</button>',
    '<video src=x onerror=hit()></video>',
    '<video><source src=x onerror=hit()></video>',
    '<audio src="javascript:hit()" autoplay></audio>',
    '<details open ontoggle=hit()>展开</details>',
    '<div style="background:url(javascript:hit())">样式</div>',
    '<style>@import "javascript:hit()";</style>',
    '<link rel=stylesheet href="javascript:hit()">',
    '<base href="javascript:hit()//">',
    '<meta http-equiv="refresh" content="0;url=javascript:hit()">',
    '<noscript><p title="</noscript><img src=x onerror=hit()>">',
    '<template><img src=x onerror=hit()></template>',
    '<textarea><img title="</textarea><img src=x onerror=hit()>"></textarea>',
    '<title><img title="</title><img src=x onerror=hit()>"></title>',
    '<!--><img src=x onerror=hit()>-->',
    '<p title="--><img src=x onerror=hit()>">标题</p>',
    '<input autofocus onfocus=hit()>',
    '<a href="https://ok.example.com" onclick="hit()" onmouseover="hit()">链接</a>',
    '<img src="data:image/svg+xml,<svg onload=hit()>">',
    '<marquee onstart=hit()>滚动</marquee>',
    '<custom-element onclick=hit()>自定义</custom-element>',
  ];
  const result = await page.evaluate(async ([list]) => {
    window.hits = 0;
    window.hit = () => { window.hits += 1; };
    const problems = [];
    for (const html of list) {
      const box = document.createElement('div');
      box.innerHTML = window.CanvasRichText.sanitize(html, { origin: 'https://canvas.example.edu' });
      document.body.append(box);
      box.querySelectorAll('*').forEach((el) => {
        if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') problems.push(`${html} → 留下了 ${el.nodeName}`);
        for (const { name, value } of el.attributes) {
          if (/^on|^style$|^srcdoc$|^formaction$/i.test(name)) problems.push(`${html} → 留下了 ${name}`);
          if (/^(href|src|poster)$/.test(name) && !/^(https?:|mailto:|tel:|#rt-)/.test(value)) problems.push(`${html} → ${name}=${value}`);
        }
      });
      // 普通网址不用真的点开，其余的都点一遍，看有没有脚本被触发
      box.querySelectorAll('a:not([href^="http"]), button, details').forEach((el) => el.click());
      await new Promise((r) => { setTimeout(r, 5); });
      box.remove();
    }
    await new Promise((r) => { setTimeout(r, 50); });
    return { hits: window.hits, problems };
  }, [vectors]);
  assert.deepEqual(result.problems, []);
  assert.equal(result.hits, 0, '有脚本被执行了');
});

test('正文不能冒充界面：data-action、class、id、name 都不保留', async () => {
  const html = await clean('<p class="toast" id="app" data-action="logout">点我<a name="tabbar" data-internal="1" data-kind="file" href="https://x.example.com">链接</a></p>');
  assert.equal(html, '<p id="rt-app">点我<a href="https://x.example.com/" id="rt-tabbar" target="_blank" rel="noopener noreferrer">链接</a></p>');
});

test('多余的 </div> 不会让后面的内容消失', async () => {
  assert.equal(await clean('<p>前</p></div></div><p>后</p>'), '<p>前</p><p>后</p>');
});

test('相对地址补全成学校的地址；站内链接标记出来', async () => {
  assert.match(await clean('<img src="/courses/7/files/3/preview?verifier=abc">'), /src="https:\/\/canvas\.example\.edu\/courses\/7\/files\/3\/preview\?verifier=abc"/);
  assert.match(await clean('<a href="pages/week-1">第一周</a>'), /href="https:\/\/canvas\.example\.edu\/courses\/7\/pages\/week-1" data-internal="1" data-kind="page" data-course="7" data-slug="week-1"/);
  assert.match(await clean('<a href="//cdn.example.com/x.pdf">x</a>'), /href="https:\/\/cdn\.example\.com\/x\.pdf" target="_blank"/);
  assert.equal(await clean('<a href="mailto:ta@example.edu">写信</a>'), '<a href="mailto:ta@example.edu">写信</a>');
});

test('站内链接识别', async () => {
  const target = (url) => page.evaluate((u) => window.CanvasRichText.internalTarget(u, 'https://canvas.example.edu'), url);
  assert.deepEqual(await target('https://canvas.example.edu/courses/7/pages/100%'), { kind: 'page', courseId: '7', slug: '100%' });
  assert.deepEqual(await target('/courses/7/pages/%E7%AC%AC%E4%B8%80%E5%91%A8'), { kind: 'page', courseId: '7', slug: '第一周' });
  assert.deepEqual(await target('/courses/7/assignments/12?module_item_id=3'), { kind: 'assignment', courseId: '7', id: '12' });
  assert.deepEqual(await target('/courses/7/assignments'), { kind: 'course', courseId: '7', tab: 'assignments' });
  assert.deepEqual(await target('/courses/7/discussion_topics/9'), { kind: 'announcement', courseId: '7', id: '9' });
  assert.deepEqual(await target('/courses/7/files/3/download?wrap=1'), { kind: 'file', courseId: '7', id: '3' });
  assert.deepEqual(await target('/files/3'), { kind: 'file', courseId: '', id: '3' });
  assert.deepEqual(await target('/courses/7/modules/55'), { kind: 'course', courseId: '7', tab: 'modules', moduleId: '55' });
  assert.deepEqual(await target('/courses/7/modules#module_55'), { kind: 'course', courseId: '7', tab: 'modules', moduleId: '55' });
  assert.deepEqual(await target('/courses/7/modules'), { kind: 'course', courseId: '7', tab: 'modules' });
  assert.deepEqual(await target('/courses/7/modules/items/99'), { kind: 'moduleItem', courseId: '7', id: '99' });
  assert.deepEqual(await target('/courses/7/wiki/week-1'), { kind: 'page', courseId: '7', slug: 'week-1' });
  assert.deepEqual(await target('/courses/7/'), { kind: 'course', courseId: '7' });
  for (const other of ['/courses/7/quizzes/2', '/courses/7/external_tools/4', '/courses/7/assignments/syllabus', '/courses/7abc', '/login', 'https://evil.example.com/courses/7', 'http://[坏地址']) {
    assert.equal(await target(other), null, other);
  }
});

test('嵌入的视频换成链接；页内跳转还能用；表格可以横向滚动', async () => {
  assert.equal(await clean('<iframe title="第 3 讲" src="https://www.youtube.com/embed/abcdefghijk?rel=0"></iframe>'),
    '<a class="embed-link" href="https://www.youtube.com/watch?v=abcdefghijk" target="_blank" rel="noopener noreferrer">YouTube 视频：第 3 讲</a>');
  assert.match(await clean('<iframe src="/media_objects_iframe/m-123?type=video"></iframe>'), /href="https:\/\/canvas\.example\.edu\/media_objects_iframe\/m-123\?type=video".*>录音 \/ 录像：canvas\.example\.edu</);
  assert.equal(await clean('<h2 id="要求">要求</h2><a href="#%E8%A6%81%E6%B1%82">跳到要求</a>'),
    '<h2 id="rt-要求">要求</h2><a href="#rt-要求" data-action="scroll-to">跳到要求</a>');
  assert.match(await clean('<table border="1" style="width:900px"><tr><td colspan="2">x</td></tr></table>'), /^<div class="table-wrap"><table><tbody><tr><td colspan="2">x<\/td><\/tr><\/tbody><\/table><\/div>$/);
});

test('公告摘要：段落之间留空格，不带脚本和样式', async () => {
  const text = (html, max) => page.evaluate(([h, m]) => window.CanvasRichText.toText(h, m), [html, max]);
  assert.equal(await text('<style>p{}</style><p>第一句。</p><p>第二句。</p><script>x</script>'), '第一句。 第二句。');
  assert.equal(await text('<p>一二三四五</p>', 3), '一二三…');
});

test('原位更新：没变的节点保留，焦点、输入到一半的字、展开的折叠块都还在', async () => {
  const result = await page.evaluate(() => {
    const box = document.createElement('div');
    document.body.append(box);
    const row = (id, text) => `<a class="row" href="#/a/${id}">${text}</a>`;
    const view = (rows, note) => `${note ? `<p class="note" data-key="note">${note}</p>` : ''}
      <input id="search" type="search" placeholder="筛选">
      <label><input type="checkbox" ${note ? 'checked' : ''}></label>
      <details id="m1"><summary>模块</summary><p>${rows.length} 项</p></details>
      <details id="m2" open><summary>默认展开的</summary></details>
      <div class="list">${rows.join('')}</div>`;
    window.CanvasDom.patch(box, view([row(1, '一'), row(2, '二'), row(3, '三')]));
    const [first, second, third] = box.querySelectorAll('.row');
    const input = box.querySelector('#search');
    input.value = '打到一半';
    box.querySelector('#m1').open = true;
    box.querySelector('#m2').open = false;
    third.focus();
    // 删掉第一项、第二项改名、插入新的一项、顶上多出一条提示
    window.CanvasDom.patch(box, view([row(2, '二改'), row(9, '新'), row(3, '三')], '没能刷新'));
    const rows = Array.from(box.querySelectorAll('.row'));
    const out = {
      texts: rows.map((r) => r.textContent),
      kept: rows[0] === second && rows[2] === third && !first.isConnected,
      focus: document.activeElement === third,
      input: box.querySelector('#search') === input && input.value,
      open: [box.querySelector('#m1').open, box.querySelector('#m2').open],
      detailsText: box.querySelector('details p').textContent,
      checked: box.querySelector('[type=checkbox]').checked,
      note: box.querySelector('.note').textContent,
    };
    window.CanvasDom.patch(box, view([], ''));
    out.empty = box.querySelectorAll('.row, .note').length;
    out.unchecked = !box.querySelector('[type=checkbox]').checked;
    box.remove();
    return out;
  });
  assert.deepEqual(result, {
    texts: ['二改', '新', '三'], kept: true, focus: true, input: '打到一半', open: [true, false], detailsText: '3 项', checked: true, note: '没能刷新', empty: 0, unchecked: true,
  });
});

test('原位更新的结果和直接重写一模一样（随机对照）', async () => {
  const bad = await page.evaluate(() => {
    let seed = 42;
    const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const make = (depth) => {
      const parts = [];
      for (let i = rand(5); i >= 0; i -= 1) {
        const id = rand(6);
        const kind = rand(5);
        if (kind === 0) parts.push(`文字${id}`);
        else if (kind === 1) parts.push(`<a href="#/${id}" class="c${rand(3)}">${depth ? make(depth - 1) : id}</a>`.replace(/<a([^>]*)>([^]*)<\/a>/, (m, attrs, inner) => `<a${attrs}>${inner.replace(/<\/?a[^>]*>/g, '')}</a>`));
        else if (kind === 2) parts.push(`<div data-key="k${id}" title="${rand(3)}">${depth ? make(depth - 1) : ''}</div>`);
        else if (kind === 3) parts.push(`<section ${rand(2) ? 'hidden' : ''}>${depth ? make(depth - 1) : id}</section>`);
        else parts.push(`<svg viewBox="0 0 ${id} ${id}"><path d="M${id} 0"/></svg>`);
      }
      return parts.join(rand(2) ? '\n' : '');
    };
    const box = document.createElement('div');
    const failures = [];
    for (let i = 0; i < 400; i += 1) {
      const html = make(3);
      const expected = document.createElement('div');
      expected.innerHTML = html;
      window.CanvasDom.patch(box, html);
      if (box.innerHTML !== expected.innerHTML) failures.push([i, expected.innerHTML, box.innerHTML]);
    }
    return failures.slice(0, 2);
  });
  assert.deepEqual(bad, []);
});
