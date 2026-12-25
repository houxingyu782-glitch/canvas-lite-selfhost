/* Canvas Lite · 成绩计算
 * 输入 Canvas 的 assignment_groups（含 assignments 与 submission），算出：
 *   - 每个作业占课程总评的比例、已经拿到的分数
 *   - 当前得分（只按已评分作业算，和 Canvas 的 current score 口径一致）
 *   - 已锁定的分数、已扣掉的分数、还没评分的比例，以及达到目标分还需要多少
 *
 * 规则（与 Canvas 一致的部分）：
 *   - 课程开启「按分组加权」时，每组按 group_weight 计入；否则按分值合计
 *   - 免交（excused）、omit_from_final_grade、不评分（not_graded）、满分为 0 且没得分的作业不计入
 *   - 满分为 0 但有得分的作业算加分，只加分子
 *   - 分组的「去掉最低 / 最高 N 个」只作用于已评分作业，挑的是让整组得分率最高（最低）的组合
 *   - 参与计分的分组权重合计不到 100 时折算成 100；超过 100 不折算，多出来的就是加分
 * 纯函数，不依赖页面；挂在 window.CanvasGrades（Node 测试里是 globalThis.CanvasGrades）。
 */
(function (global) {
  'use strict';

  const round = (x) => Math.round(x * 1e6) / 1e6;
  const sum = (items, key) => items.reduce((s, x) => s + x[key], 0);

  /** graded 已评分 · pending 还没评分 · excused 免交 · excluded 不计入；用过去分规则以后还会有 dropped 去掉了 */
  function stateOf(a, possible, score) {
    const sub = a.submission || {};
    if (a.omit_from_final_grade || (a.submission_types || []).includes('not_graded')) return 'excluded';
    if (sub.excused) return 'excused';
    if (possible <= 0 && !(score > 0)) return 'excluded'; // 没有满分又没得分的，占不了比例
    // 待批阅的测验：选择题机器先判了，大题老师还没看，这时的分数不算数
    return score != null && sub.workflow_state !== 'pending_review' ? 'graded' : 'pending';
  }

  /** 从 pool 里留下 keep 个，和不可去掉的 fixed 合起来，让「总得分 / 总满分」最大（sign = 1）或最小（sign = -1）。
   *  不能只看百分比：满分大的低分作业拖累更多。做法是用当前得分率 q 给每项打分 score - q × possible，
   *  取最好的 keep 个，得分率不再变好就是最优（Dinkelbach 法，和 Canvas 用的二分法得到同一组）。 */
  function pickKept(pool, fixed, keep, sign) {
    if (pool.length <= keep) return pool;
    const ratio = (items) => {
      const possible = sum(items, 'possible') + sum(fixed, 'possible');
      return possible > 0 ? (sum(items, 'score') + sum(fixed, 'score')) / possible : 0;
    };
    const select = (q) => {
      const gain = (x) => x.score - q * x.possible;
      return pool.slice().sort((a, b) => sign * (gain(b) - gain(a)) || Number(a.id) - Number(b.id)).slice(0, keep);
    };
    let kept = select(ratio(pool));
    for (;;) {
      const next = select(ratio(kept));
      if (!(sign * (ratio(next) - ratio(kept)) > 1e-12)) return next; // 每一轮都得更好才继续，所以一定停得下来
      kept = next;
    }
  }

  /** 按组规则丢掉已评分作业里最低 / 最高的几个 */
  function applyDrops(items, rules) {
    const { drop_lowest: lowest, drop_highest: highest, never_drop: never } = rules || {};
    const isFixed = (x) => (never || []).some((id) => String(id) === String(x.id));
    const graded = items.filter((x) => x.state === 'graded');
    const fixed = graded.filter(isFixed);
    const pool = graded.filter((x) => !isFixed(x));
    // 「不可去掉」的之外至少留一个；去最低和去最高加起来不够分时，只去最低
    const low = Math.min(Number(lowest) || 0, Math.max(0, pool.length - 1));
    const high = low + Number(highest) < pool.length ? Number(highest) : 0;
    const afterLow = pickKept(pool, fixed, pool.length - low, 1);
    const kept = pickKept(afterLow, fixed, afterLow.length - high, -1);
    pool.forEach((x) => { if (!kept.includes(x)) x.state = 'dropped'; });
  }

  function computeCourseGrade(groups, { weighted }) {
    const list = (groups || []).filter(Boolean).map((g) => {
      const items = (g.assignments || []).filter(Boolean).map((a) => {
        const possible = Number(a.points_possible) || 0;
        const score = a.submission && a.submission.score != null ? Number(a.submission.score) : null;
        return { id: a.id, name: a.name || '未命名作业', possible, score, state: stateOf(a, possible, score), raw: a };
      });
      applyDrops(items, g.rules);
      const graded = items.filter((x) => x.state === 'graded');
      const gradedPossible = sum(graded, 'possible');
      return {
        id: g.id,
        name: g.name || '未命名分组',
        rawWeight: Number(g.group_weight) || 0,
        rules: g.rules,
        items,
        totalPossible: gradedPossible + sum(items.filter((x) => x.state === 'pending'), 'possible'),
        gradedScore: sum(graded, 'score'),
        gradedPossible,
        pct: gradedPossible > 0 ? (sum(graded, 'score') / gradedPossible) * 100 : null,
      };
    });

    // 权重合计不到 100 才放大；老师故意设成 110% 之类的，多出来的 10% 是加分，不能摊掉
    const scale = (total) => Math.max(1, 100 / total);

    // 分组占总评的比例（合计 100；权重本身超过 100 的课会大于 100）。没有计分作业的分组不占
    const active = list.filter((g) => g.totalPossible > 0);
    const total = sum(active, weighted ? 'rawWeight' : 'totalPossible');
    list.forEach((g) => {
      if (!active.includes(g) || !total) g.weight = 0;
      else g.weight = weighted ? g.rawWeight * scale(total) : (g.totalPossible / total) * 100;
      // 摊到每个作业：占比按满分，已得按得分。满分 0 的加分题只有「已得」
      const share = (points) => (g.totalPossible > 0 ? (g.weight * points) / g.totalPossible : 0);
      g.items.forEach((x) => {
        x.weight = x.state === 'graded' || x.state === 'pending' ? share(x.possible) : 0;
        x.earned = x.state === 'graded' ? share(x.score) : 0;
      });
      g.earned = sum(g.items, 'earned');
      g.gradedWeight = share(g.gradedPossible);
    });

    // 当前得分：只看已评分部分
    const scored = list.filter((g) => g.pct != null);
    const scoredTotal = sum(scored, weighted ? 'rawWeight' : 'gradedPossible');
    let current = null;
    if (scoredTotal > 0) {
      current = weighted
        ? (scored.reduce((s, g) => s + g.pct * g.rawWeight, 0) / 100) * scale(scoredTotal)
        : (sum(list, 'gradedScore') / scoredTotal) * 100;
    }

    // 先取整再比较：小数加起来有误差，刚好 50 分会变成 49.99999999999999，就成了「差一点」
    const earned = round(sum(list, 'earned'));
    const gradedWeight = round(sum(list, 'gradedWeight'));
    const totalWeight = round(sum(list, 'weight'));
    const remaining = round(Math.max(0, totalWeight - gradedWeight));

    return {
      weighted,
      groups: list,
      current: current == null ? null : round(current),
      earned,
      gradedWeight,
      lost: round(Math.max(0, gradedWeight - earned)),
      remaining,
      totalWeight,
      /** 剩余部分平均要拿多少 % 才能让总评达到 target；不需要再拿分返回 0，做不到返回 Infinity */
      needed(target) {
        const gap = target - earned;
        return gap > 0 ? round((gap / remaining) * 100) : 0;
      },
    };
  }

  global.CanvasGrades = { computeCourseGrade };
})(typeof window !== 'undefined' ? window : globalThis);
