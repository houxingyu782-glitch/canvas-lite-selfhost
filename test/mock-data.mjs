/**
 * 假 Canvas 的数据。都是编的，时间按「现在」往前往后推，所以什么时候跑结果都一样。
 *
 *   basicData()    整齐的一份：说明文档的截图也用它
 *   holidayData()  放假了：人还在，一门进行中的课都没有
 *   messyData()    真实账号里见得到的麻烦：没权限的课、被日期限制的课、每周同名的辅导课、
 *                  Canvas 不知道交没交的外部工具、条目多到要单独取的模块、还没开放的作业、
 *                  只给等级不给分数的课、没有空格的长网址和长文件名、下载地址不带钥匙的文件、
 *                  计分的讨论、老师贴的指向「模块里某一项」的链接
 *
 * 字符串里的 {BASE} 会换成假 Canvas 自己的地址（真 Canvas 的 html_url 也是绝对地址）。
 */

const at = (days, hour = 23, minute = 59) => {
  const d = new Date();
  // 按日历加天数，不加毫秒：夏令时切换那天才不会差一小时
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour, minute).toISOString();
};
const dateOf = (days) => {
  const d = new Date();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
  const pad = (n) => String(n).padStart(2, '0');
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
};

const submission = (overrides = {}) => ({
  workflow_state: 'unsubmitted', submitted_at: null, score: null, grade: null, late: false, missing: false, excused: false, ...overrides,
});
const course = (id, name, code, extra = {}) => ({ id, name, course_code: code, term: { id: 7, name: '2026 Fall' }, is_favorite: false, ...extra });
const student = (score, grade) => ({ enrollments: [{ type: 'student', role: 'StudentEnrollment', computed_current_score: score, computed_current_grade: grade }] });

/** Planner 里的提交情况只有这几个是非值，没有 workflow_state */
const planned = (overrides = {}) => ({
  submitted: false, excused: false, graded: false, late: false, missing: false, needs_grading: false, has_feedback: false, redo_request: false, ...overrides,
});

const EMPTY = {
  noAnnouncements: [], assignments: {}, groups: {}, announcements: {}, topics: {}, modules: {}, pages: {}, frontPages: {}, tabs: {}, files: {}, planner: [], todo: [],
};

/* ============================ 整齐的一份 ============================ */

export function basicData() {
  const assignments = [
    {
      id: 5001,
      course_id: 101,
      name: 'Problem Set 4: Recursion',
      description: '<p>完成课本第 7 章的练习，并解释 <strong>递归</strong> 与迭代的取舍。</p><ul><li>附上你的测试用例</li><li>用大 O 标注复杂度</li></ul><p>参考：<a href="https://example.com/notes">课程讲义</a></p>',
      due_at: at(2),
      points_possible: 100,
      submission_types: ['online_upload'],
      html_url: '{BASE}/courses/101/assignments/5001',
      attachments: [{ id: 1, filename: 'ps4-starter.zip', url: 'https://example.com/files/ps4.zip', content_type: 'application/zip' }],
      submission: submission({ id: 9001 }),
    },
    {
      id: 5002,
      course_id: 101,
      name: 'Lab 3 Report',
      description: '<p>把实验过程写成 2 页报告。</p>',
      due_at: at(-1),
      points_possible: 50,
      submission_types: ['online_upload'],
      html_url: '{BASE}/courses/101/assignments/5002',
      submission: submission({ id: 9002, workflow_state: 'graded', submitted_at: at(-2, 18), graded_at: at(-1, 8), score: 42, grade: '42' }),
    },
    {
      id: 5003,
      course_id: 101,
      name: 'Reading Response: Clean Code',
      description: '<p>读第 2、3 章，写 300 字感受。</p>',
      due_at: at(5, 12),
      points_possible: 20,
      submission_types: ['online_text_entry'],
      html_url: '{BASE}/courses/101/assignments/5003',
      rubric: [
        {
          id: 'r1',
          description: '核心观点提炼',
          points: 10,
          ratings: [
            { id: 'r1_full', description: '准确深刻', points: 10 },
            { id: 'r1_mid', description: '基本到位', points: 8 },
          ],
        },
        { id: 'r2', description: '例子与表达', points: 10, ratings: [{ id: 'r2_full', description: '清晰流畅', points: 10 }] },
      ],
      submission: submission({
        id: 9003,
        workflow_state: 'graded',
        submitted_at: at(-6, 9),
        graded_at: at(-5, 14, 20),
        score: 18,
        grade: '90%',
        submission_comments: [
          { id: 8101, author_name: 'TA Grace', comment: '结合第 3 章函数短小原则举的例子很好。', created_at: at(-5, 14, 20) },
        ],
        rubric_assessment: {
          r1: { points: 8, rating_id: 'r1_mid', comments: '可以再展开对比一下命名规范' },
          r2: { points: 10, rating_id: 'r2_full', comments: '' },
        },
      }),
    },
    {
      id: 5004,
      course_id: 101,
      name: 'Final Project Proposal',
      description: '<h3>要求</h3><p>一页 PDF，包含题目、动机、计划。</p><table><tr><th>部分</th><th>占比</th></tr><tr><td>题目</td><td>30%</td></tr></table>',
      due_at: null,
      points_possible: 100,
      submission_types: ['online_upload'],
      html_url: '{BASE}/courses/101/assignments/5004',
      submission: submission({ id: 9004, missing: true }),
    },
    {
      id: 5005,
      course_id: 101,
      name: 'Quiz 2: Big-O',
      description: '<p>10 道选择题。</p>',
      due_at: at(9, 10),
      points_possible: 10,
      submission_types: ['online_quiz'],
      html_url: '{BASE}/courses/101/assignments/5005',
      submission: submission({ id: 9005 }),
    },
  ];
  const byId = (id) => assignments.find((a) => a.id === id);
  const plannedItem = (type, id, courseId, date, plannable, extra = {}) => ({
    plannable_type: type,
    plannable_id: id,
    course_id: courseId,
    context_type: 'Course',
    plannable_date: date,
    plannable: { id, ...plannable },
    submissions: false,
    planner_override: null,
    ...extra,
  });

  return {
    ...EMPTY,
    // 分页测试：故意每页只给 2 条
    smallPages: /\/assignments$/,
    profile: {
      id: 42,
      name: 'Alex Chen',
      short_name: 'Alex',
      login_id: 'alex.chen@example.edu',
      primary_email: 'alex.chen@example.edu',
      avatar_url: null,
      // 只有本人访问自己的 profile 才带这个字段
      calendar: { ics: 'https://canvas.example.edu/feeds/calendars/user_demo1234.ics' },
    },
    // 自己生成的令牌。不写这一项 = 学校不让查
    tokens: [
      { id: 61, purpose: 'Canvas Lite', app_name: 'User-Generated', token_hint: 'test-', created_at: at(-5), expires_at: at(25), workflow_state: 'active' },
      { id: 60, purpose: '以前的', app_name: 'User-Generated', token_hint: 'old-1', created_at: at(-40), expires_at: at(-10), workflow_state: 'active' },
    ],
    courses: [
      course(101, 'CS 101: Introduction to Programming', 'CS 101', { is_favorite: true, apply_assignment_group_weights: true, ...student(87.5, 'A-') }),
      course(102, 'MATH 201: Linear Algebra', 'MATH 201', student(74.2, 'B')),
      course(103, 'PHIL 110: Ethics of Technology and Society', 'PHIL 110', student(null, null)),
      course(104, 'PHYS 121: Mechanics', 'PHYS 121', student(91.1, 'A')),
    ],
    assignments: { 101: assignments },
    // 课程 101 按分组加权：作业 40% / 阅读与测验 20%（去掉最低 1 次）/ 期末项目 40%
    groups: {
      101: [
        { id: 801, name: 'Problem Sets', position: 1, group_weight: 40, rules: {}, assignments: [byId(5001), byId(5002)] },
        { id: 802, name: '阅读与测验', position: 2, group_weight: 20, rules: { drop_lowest: 1 }, assignments: [byId(5003), byId(5005)] },
        { id: 803, name: '期末项目', position: 3, group_weight: 40, rules: {}, assignments: [byId(5004)] },
      ],
    },
    announcements: {
      101: [
        {
          id: 7001,
          title: '周四的课改到线上',
          message: '<p>这周四的课改为 Zoom，链接在模块里。记得提前看录播。</p>',
          posted_at: at(-1, 9),
          author: { display_name: 'Dr. Ada Lovelace' },
          html_url: '{BASE}/courses/101/discussion_topics/7001',
          is_announcement: true,
          read_state: 'unread',
        },
        {
          id: 7002,
          title: '期中项目分组',
          message: '<p>请在周五前把分组名单发到讨论区。每组 3–4 人。</p><p>没有组队的同学会被随机分配。</p>',
          posted_at: at(-4, 15),
          author: { display_name: 'TA Grace' },
          html_url: '{BASE}/courses/101/discussion_topics/7002',
          is_announcement: true,
          read_state: 'unread',
        },
      ],
      102: [
        {
          id: 7101,
          title: 'Homework 8 截止时间提醒',
          message: '<p>Homework 8 明早截止，请注意第 3 题的矩阵维度。</p>',
          posted_at: at(-2, 20),
          author: { display_name: 'Prof. Emmy Noether' },
          html_url: '{BASE}/courses/102/discussion_topics/7101',
          is_announcement: true,
          read_state: 'read',
        },
      ],
    },
    modules: {
      101: [
        {
          id: 301,
          name: 'Week 10 · Recursion',
          items: [
            { id: 1, title: '讲义 PDF', type: 'File', content_id: 701, html_url: '{BASE}/courses/101/modules/items/1' },
            { id: 2, title: 'Problem Set 4: Recursion', type: 'Assignment', content_id: 5001, html_url: '{BASE}/courses/101/modules/items/2' },
            { id: 3, title: '补充阅读：递归与栈', type: 'Page', page_url: 'recursion', url: '{BASE}/api/v1/courses/101/pages/recursion', html_url: '{BASE}/courses/101/modules/items/3' },
          ],
        },
        {
          id: 302,
          name: 'Week 11 · 复杂度分析',
          items: [
            { id: 4, title: '录播（YouTube）', type: 'ExternalUrl', external_url: 'https://example.com/video', html_url: '{BASE}/courses/101/modules/items/4' },
            { id: 5, title: 'Quiz 2: Big-O', type: 'Quiz', content_id: 12, html_url: '{BASE}/courses/101/modules/items/5' },
            { id: 6, title: '外部链接页面', type: 'ExternalUrl', external_url: '{BASE}/courses/101/pages/recursion', html_url: '{BASE}/courses/101/modules/items/6' },
          ],
        },
      ],
    },
    files: {
      701: { id: 701, display_name: 'lecture10.pdf', filename: 'lecture10.pdf', 'content-type': 'application/pdf', size: 48213, url: '{BASE}/files/701/download?download_frd=1&verifier=mock' },
    },
    frontPages: {
      101: {
        title: '课程主页',
        url: 'homepage',
        updated_at: at(-1),
        body: '<h3>课程主页</h3><p>这里放课程说明和教程题目。</p><p><a href="{BASE}/courses/101/modules/301">Week 10 · Recursion</a></p><p><a href="{BASE}/courses/101/pages/recursion">补充阅读</a></p>',
      },
    },
    pages: {
      101: {
        recursion: {
          title: '补充阅读：递归与栈',
          url: 'recursion',
          updated_at: at(-2, 10),
          html_url: '{BASE}/courses/101/pages/recursion',
          body: '<h3>为什么用栈</h3><p>递归本质上是函数调用栈的展开。</p><p><img src="/images/stack.png" alt="栈示意"></p><p>展开的次数：<img class="equation_image" src="/equation_images/T%255Cleft(n%255Cright)" alt="LaTeX: T\\left(n\\right)"></p><p><a href="{BASE}/courses/101/pages/linked-page">相关页面</a></p>',
        },
        'linked-page': {
          title: '相关页面', url: 'linked-page', updated_at: at(-1), html_url: '{BASE}/courses/101/pages/linked-page', body: '<p>这是被链接的页面，说明站内跳转成功。</p>',
        },
      },
    },
    // 101 有 Ed Discussion；102 只有别的外部工具和一个被隐藏的 Ed，不应显示入口
    tabs: {
      101: [
        { id: 'home', label: 'Home', type: 'internal', html_url: '/courses/101' },
        { id: 'modules', label: 'Modules', type: 'internal', html_url: '/courses/101/modules' },
        { id: 'context_external_tool_501', label: 'Ed Discussion', type: 'external', html_url: '/courses/101/external_tools/501' },
      ],
      102: [
        { id: 'home', label: 'Home', type: 'internal', html_url: '/courses/102' },
        { id: 'context_external_tool_601', label: 'Echo360', type: 'external', html_url: '/courses/102/external_tools/601' },
        { id: 'context_external_tool_602', label: 'Ed Discussion', type: 'external', hidden: true, html_url: '/courses/102/external_tools/602' },
      ],
    },
    planner: [
      plannedItem('assignment', 5001, 101, at(2), { title: 'Problem Set 4: Recursion', due_at: at(2), points_possible: 100 }, { html_url: '/courses/101/assignments/5001', submissions: planned() }),
      plannedItem('assignment', 6001, 102, at(1, 9), { title: 'Homework 8', due_at: at(1, 9), points_possible: 40 }, { html_url: '/courses/102/assignments/6001', submissions: planned({ submitted: true, needs_grading: true }) }),
      plannedItem('quiz', 6002, 103, at(4, 14), { title: 'Reading Quiz: AI Ethics', due_at: at(4, 14), points_possible: 15 }, { html_url: '/courses/103/quizzes/6002' }),
      plannedItem('calendar_event', 6003, 104, at(6, 10), { title: 'Lab Session', start_at: at(6, 10), end_at: at(6, 12), location_name: 'Physics Lab 204' }, { html_url: '/calendar?event_id=6003' }),
    ],
    todo: [
      {
        type: 'submitting',
        course_id: 101,
        assignment: { id: 5001, name: 'Problem Set 4: Recursion', due_at: at(2), points_possible: 100, course_id: 101 },
        html_url: '{BASE}/courses/101/assignments/5001',
      },
      {
        type: 'submitting',
        course_id: 103,
        assignment: { id: 7001, name: 'Response Paper 2', due_at: at(3, 18), points_possible: 30, course_id: 103 },
        html_url: '{BASE}/courses/103/assignments/7001',
      },
      {
        type: 'grading',
        course_id: 102,
        assignment: { id: 6001, name: 'Homework 8', due_at: at(1, 9), points_possible: 40, course_id: 102 },
        html_url: '{BASE}/courses/102/assignments/6001',
      },
    ],
  };
}

/* ============================ 放假 ============================ */

export function holidayData() {
  return { ...EMPTY, profile: basicData().profile, courses: [] };
}

/* ============================ 真实但不规整的一份 ============================ */

export function messyData() {
  const assignments = [
    {
      id: 8001,
      course_id: 201,
      name: 'Weekly Problems 5 (Pearson)',
      description: '<p>在 Pearson 平台完成。</p>',
      due_at: at(-3, 17),
      points_possible: 5,
      submission_types: ['external_tool'],
      html_url: '{BASE}/courses/201/assignments/8001',
      submission: submission({ id: 9801 }),
    },
    {
      id: 8002,
      course_id: 201,
      name: 'Design Report 1',
      description: '<p>换热器设计报告。</p><script>alert("xss")</script><p onclick="alert(1)">带计算过程。</p><p><img src="/courses/201/files/598/preview" alt="示意图"></p>',
      due_at: at(-2, 23),
      points_possible: 100,
      submission_types: ['online_upload'],
      html_url: '{BASE}/courses/201/assignments/8002',
      rubric: [
        { id: 'd1', description: '传热计算', long_description: '<p>写出每一步的假设</p>', points: 60, ratings: [] },
        { id: 'd2', description: '图纸', points: 40, ratings: [] },
      ],
      submission: submission({
        id: 9802,
        missing: true,
        submission_comments: [{
          id: 8201,
          author_name: 'Tutor Lee',
          comment: '还没收到你的报告。<img src=x onerror=alert(1)>',
          created_at: at(-1, 10),
          attachments: [{ id: 599, display_name: '去年的范例.pdf', url: '{BASE}/files/599/download?download_frd=1' }],
        }],
      }),
    },
    {
      id: 8003,
      course_id: 201,
      name: 'In-class Worksheet',
      description: '',
      due_at: at(-4, 12),
      points_possible: 10,
      submission_types: ['on_paper'],
      html_url: '{BASE}/courses/201/assignments/8003',
      submission: submission({ id: 9803 }),
    },
    {
      id: 8004,
      course_id: 201,
      name: 'Take-home Exam',
      description: null,
      due_at: at(12, 17),
      unlock_at: at(10, 9),
      points_possible: 40,
      submission_types: ['online_upload'],
      locked_for_user: true,
      lock_info: { unlock_at: at(10, 9) },
      lock_explanation: 'This assignment is locked until later.',
      html_url: '{BASE}/courses/201/assignments/8004',
      submission: submission({ id: 9804 }),
    },
    {
      id: 8005,
      course_id: 201,
      name: 'Safety Induction',
      description: '<p>看完视频，答对全部题目。</p>',
      due_at: at(-20, 17),
      points_possible: 0,
      grading_type: 'pass_fail',
      submission_types: ['online_quiz'],
      quiz_id: 31,
      html_url: '{BASE}/courses/201/assignments/8005',
      submission: submission({ id: 9805, workflow_state: 'graded', submitted_at: at(-21, 10), graded_at: at(-21, 10), score: 0, grade: 'complete' }),
    },
    {
      id: 8006,
      course_id: 201,
      name: 'Week 5 Discussion',
      description: '<p>说说你家里的隔热做得怎么样。</p>',
      due_at: at(6, 17),
      points_possible: 5,
      submission_types: ['discussion_topic'],
      discussion_topic: { id: 7301, title: 'Week 5 Discussion' },
      html_url: '{BASE}/courses/201/assignments/8006',
      submission: submission({ id: 9806 }),
    },
  ];
  const event = (id, days, hour, extra = {}) => ({
    plannable_type: 'calendar_event',
    plannable_id: id,
    course_id: 201,
    context_type: 'Course',
    plannable_date: at(days, hour),
    plannable: { id, title: 'Tutorial', start_at: at(days, hour), end_at: at(days, hour + 1), all_day: false, location_name: 'Room 305', ...extra },
    submissions: false,
    planner_override: null,
    html_url: `/calendar?event_id=${id}`,
  });

  return {
    ...EMPTY,
    profile: {
      id: 77,
      name: 'Sam Rivera',
      short_name: 'Sam',
      login_id: 'srivera',
      primary_email: 'sam.rivera@example.edu',
      avatar_url: '{BASE}/images/thumbnails/77/gone.png', // 已经取不到了
      time_zone: 'Australia/Sydney',
      calendar: { ics: 'https://canvas.example.edu/feeds/calendars/user_demo5678.ics' },
    },
    courses: [
      course(201, 'AMME2262 AMME9262 Introduction to Thermal Engineering', 'AMME2262_SEM2', student(84.96, null)),
      course(202, 'COMP2123 Data Structures', 'COMP2123', student(null, 'High Distinction')),
      { id: 203, access_restricted_by_date: true },
      { ...course(204, 'Student Hub', 'HUB'), term: { id: 1, name: 'Default Term' }, enrollments: [{ type: 'student', role: 'StudentEnrollment' }] },
    ],
    noAnnouncements: [202],
    // Canvas 说过要把下载地址里的钥匙（verifier）去掉，这里当作已经去掉了
    files: {
      598: { id: 598, display_name: '示意图.svg', filename: 'diagram.svg', 'content-type': 'image/svg+xml', size: 900, url: '{BASE}/files/598/download?download_frd=1' },
      599: { id: 599, display_name: '大纲.pdf', filename: 'outline.pdf', 'content-type': 'application/pdf', size: 48213, url: '{BASE}/files/599/download?download_frd=1' },
    },
    assignments: { 201: assignments },
    groups: { 201: [{ id: 851, name: 'Assignments', position: 1, group_weight: 0, rules: {}, assignments }] },
    announcements: {
      201: [
        { id: 7201, title: '实验室搬到 3 楼', message: '<p>从本周起在 305 室上课。</p>', posted_at: at(-2, 11), author: { display_name: 'Course Admin' }, html_url: '{BASE}/courses/201/discussion_topics/7201', is_announcement: true, read_state: 'unread' },
        { id: 7202, title: '欢迎选修', message: '<p>先看一遍课程大纲。</p>', posted_at: at(-40, 11), author: { display_name: 'Course Admin' }, html_url: '{BASE}/courses/201/discussion_topics/7202', is_announcement: true, read_state: 'read' },
      ],
      204: [
        { id: 7203, title: 'Orientation week', message: '<p>See you there.</p>', posted_at: at(-10, 11), author: { display_name: 'Student Hub' }, html_url: '{BASE}/courses/204/discussion_topics/7203', is_announcement: true, read_state: 'read' },
      ],
    },
    // Canvas 的文档里没说会给 is_announcement，这里就不给
    topics: {
      201: [
        { id: 7301, title: 'Week 5 Discussion', message: '<p>说说你家里的隔热做得怎么样。</p>', posted_at: at(-3, 9), user_name: 'Tutor Lee', html_url: '{BASE}/courses/201/discussion_topics/7301', assignment_id: 8006, assignment: assignments[5], discussion_subentry_count: 12 },
        { id: 7302, title: '自我介绍', message: '<p>说说你是谁。</p>', posted_at: at(-30, 9), user_name: 'Tutor Lee', html_url: '{BASE}/courses/201/discussion_topics/7302', assignment_id: null, discussion_subentry_count: 0 },
      ],
    },
    modules: {
      201: [
        { id: 401, name: 'Unit outline', state: 'started', items: [
          { id: 40, title: 'AMME2262_AMME9262_Unit_of_Study_Outline_Semester_2_2026_final_v3_REVISED.pdf', type: 'File', content_id: 599, html_url: '{BASE}/courses/201/modules/items/40', completion_requirement: { type: 'must_view', completed: true } },
          { id: 41, title: '课程大纲', type: 'Page', page_url: 'outline', html_url: '{BASE}/courses/201/modules/items/41', completion_requirement: { type: 'must_view', completed: false } },
          { id: 42, title: 'Week 5 Discussion', type: 'Discussion', content_id: 7301, html_url: '{BASE}/courses/201/modules/items/42', completion_requirement: { type: 'must_contribute', completed: false } },
          { id: 43, title: '自我介绍', type: 'Discussion', content_id: 7302, html_url: '{BASE}/courses/201/modules/items/43' },
          { id: 44, title: 'Safety Induction', type: 'Quiz', content_id: 31, html_url: '{BASE}/courses/201/modules/items/44', completion_requirement: { type: 'min_score', min_score: 10, completed: true } },
          { id: 45, title: 'Design Report 1', type: 'Assignment', content_id: 8002, html_url: '{BASE}/courses/201/modules/items/45', completion_requirement: { type: 'must_submit', completed: false } },
          { id: 46, title: '阅读清单', type: 'Page', page_url: 'reading', html_url: '{BASE}/courses/201/modules/items/46', completion_requirement: { type: 'must_mark_done', completed: false } },
          { id: 47, title: '自测 1', type: 'Quiz', content_id: 32, html_url: '{BASE}/courses/201/modules/items/47', completion_requirement: { type: 'min_percentage', min_percentage: 80, completed: false } },
          { id: 48, title: '自测 2', type: 'Quiz', content_id: 33, html_url: '{BASE}/courses/201/modules/items/48', completion_requirement: { type: 'min_score', min_score: 7.5, completed: false } },
        ] },
        {
          id: 402,
          name: '全部讲义',
          bulky: true,
          state: 'locked',
          prerequisite_module_ids: [401],
          items: Array.from({ length: 24 }, (_, i) => ({ id: 500 + i, title: `Lecture ${i + 1} slides`, type: 'File', content_id: 600 + i, html_url: `{BASE}/courses/201/modules/items/${500 + i}` })),
        },
      ],
    },
    pages: { 201: { outline: { title: '课程大纲', url: 'outline', updated_at: at(-30), html_url: '{BASE}/courses/201/pages/outline', body: '<p>评分：作业 40%，期末 60%。</p><p><a href="{BASE}/courses/201/modules/items/42">每周讨论</a>、<a href="{BASE}/courses/201/modules/items/510">第 11 讲的讲义</a>、<a href="{BASE}/courses/201/modules#module_402">全部讲义</a></p>' } } },
    planner: [
      event(6101, 1, 10),
      event(6102, 8, 10, { location_name: `Zoom：https://uni-example.zoom.us/j/81234567890?pwd=${'QWxhZGRpbjpvcGVu'.repeat(4)} 密码 246810` }),
      event(6103, 3, 0, { title: '校历：停课复习周', all_day: true, all_day_date: dateOf(3), end_at: null, location_name: null }),
      // 从 Canvas 里排的 Zoom 课：地点空着，整段邀请写在说明里
      event(6104, 9, 15, {
        title: 'Consultation',
        location_name: '',
        description: '<p>Tutor Lee is inviting you to a scheduled Zoom meeting.</p><p>Join Zoom Meeting<br><a href="https://uni-example.zoom.us/j/99887766554?pwd=abc.1&amp;from=addon" target="_blank">https://uni-example.zoom.us/j/99887766554?pwd=abc.1&amp;from=addon</a></p><p>Find your local number: https://uni-example.zoom.us/u/aBcDeF</p>',
      }),
      ...[assignments[0], assignments[1]].map((a) => ({
        plannable_type: 'assignment',
        plannable_id: a.id,
        course_id: 201,
        context_type: 'Course',
        plannable_date: a.due_at,
        plannable: { id: a.id, title: a.name, due_at: a.due_at, points_possible: a.points_possible },
        submissions: planned({ missing: a.submission.missing }),
        planner_override: null,
        html_url: `/courses/201/assignments/${a.id}`,
      })),
      {
        plannable_type: 'planner_note',
        plannable_id: 91,
        context_type: 'User',
        plannable_date: at(2, 12),
        plannable: { id: 91, title: '还图书馆的书', todo_date: at(2, 12) },
        submissions: false,
        planner_override: null,
        html_url: '{BASE}/api/v1/planner_notes/91',
      },
    ],
    todo: [
      {
        type: 'submitting',
        course_id: 201,
        assignment: { id: 8004, name: 'Take-home Exam', due_at: at(12, 17), points_possible: 40, course_id: 201, submission_types: ['online_upload'] },
        html_url: '{BASE}/courses/201/assignments/8004',
      },
    ],
  };
}
