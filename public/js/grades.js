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

  function itemState(a) {
    const sub = a.submission || {};
    const types = a.submission_types || [];
    if (a.omit_from_final_grade || (types.length === 1 && types[0] === 'not_graded')) return 'excluded';
    if (sub.excused) return 'excused';
    if (sub.score != null && sub.workflow_state !== 'pending_review') return 'graded';
    return 'pending';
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
    for (let i = 0; i < 100; i += 1) {
      const next = select(ratio(kept));
      const better = sign * (ratio(next) - ratio(kept));
      if (better <= 1e-12) return better < -1e-12 ? kept : next;
      kept = next;
    }
    return kept;
  }

  /** 按组规则丢掉已评分作业里最低 / 最高的几个 */
  function applyDrops(items, rules) {
    const graded = items.filter((x) => x.state === 'graded');
    const never = new Set(((rules && rules.never_drop) || []).map(String));
    const fixed = graded.filter((x) => never.has(String(x.id)));
    const pool = graded.filter((x) => !never.has(String(x.id)));
    // 「不可去掉」的之外至少留一个；去最低和去最高加起来不够分时，只去最低
    const low = Math.min(Math.max(0, Number(rules && rules.drop_lowest) || 0), Math.max(0, pool.length - 1));
    let high = Math.max(0, Number(rules && rules.drop_highest) || 0);
    if (low + high >= pool.length) high = 0;
    if (!low && !high) return;
    const afterLow = pickKept(pool, fixed, pool.length - low, 1);
    const kept = new Set(pickKept(afterLow, fixed, afterLow.length - high, -1));
    pool.forEach((x) => { if (!kept.has(x)) x.state = 'dropped'; });
  }

  function computeCourseGrade(groups, options) {
    const weighted = !!(options && options.weighted);
    const list = (groups || []).filter(Boolean).map((g) => {
      const items = (g.assignments || []).filter(Boolean).map((a) => {
        const sub = a.submission || {};
        const possible = Number(a.points_possible) || 0;
        return {
          id: a.id,
          name: a.name || '未命名作业',
          possible,
          score: sub.score != null ? Number(sub.score) : null,
          state: itemState(a),
          dueAt: a.due_at || null,
          weight: 0,
          earned: 0,
          raw: a,
        };
      });
      items.forEach((x) => {
        if (x.state !== 'excluded' && x.state !== 'excused' && x.possible <= 0 && (x.score == null || x.score <= 0)) x.state = 'excluded';
      });
      applyDrops(items, g.rules);
      const counting = items.filter((x) => x.state === 'graded' || x.state === 'pending');
      const totalPossible = sum(counting, 'possible');
      const graded = counting.filter((x) => x.state === 'graded');
      const gradedScore = sum(graded, 'score');
      const gradedPossible = sum(graded, 'possible');
      return {
        id: g.id,
        name: g.name || '未命名分组',
        rawWeight: Number(g.group_weight) || 0,
        rules: g.rules || null,
        items,
        totalPossible,
        gradedScore,
        gradedPossible,
        hasGraded: graded.length > 0 && gradedPossible > 0,
      };
    });

    // 权重合计不到 100 才放大；老师故意设成 110% 之类的，多出来的 10% 是加分，不能摊掉
    const scale = (total) => (total > 0 && total < 100 ? 100 / total : 1);

    // 分组占总评的比例（合计 100；权重本身超过 100 的课会大于 100）
    if (weighted) {
      const active = list.filter((g) => g.totalPossible > 0 && g.rawWeight > 0);
      const factor = scale(sum(active, 'rawWeight'));
      list.forEach((g) => { g.weight = active.includes(g) ? g.rawWeight * factor : 0; });
    } else {
      const total = sum(list, 'totalPossible');
      list.forEach((g) => { g.weight = total > 0 ? (g.totalPossible / total) * 100 : 0; });
    }

    // 每个作业的占比与已得分
    list.forEach((g) => {
      g.items.forEach((x) => {
        const counts = x.state === 'graded' || x.state === 'pending';
        x.weight = counts && g.totalPossible > 0 ? (g.weight * x.possible) / g.totalPossible : 0;
        x.pct = x.score != null && x.possible > 0 ? (x.score / x.possible) * 100 : null;
        // 加分题（满分 0）按所在组的分值折算
        if (x.state === 'graded') x.earned = g.totalPossible > 0 ? (g.weight * x.score) / g.totalPossible : 0;
      });
      g.earned = sum(g.items, 'earned');
      g.gradedWeight = sum(g.items.filter((x) => x.state === 'graded'), 'weight');
      g.pct = g.hasGraded ? (g.gradedScore / g.gradedPossible) * 100 : null;
    });

    // 当前得分：只看已评分部分
    let current = null;
    if (weighted) {
      const scored = list.filter((g) => g.hasGraded && g.rawWeight > 0);
      const w = sum(scored, 'rawWeight');
      if (w > 0) current = (scored.reduce((s, g) => s + g.pct * g.rawWeight, 0) / 100) * scale(w);
    } else {
      const possible = sum(list, 'gradedPossible');
      if (possible > 0) current = (sum(list, 'gradedScore') / possible) * 100;
    }

    const earned = sum(list, 'earned');
    const gradedWeight = sum(list, 'gradedWeight');
    const totalWeight = sum(list, 'weight');
    const remaining = Math.max(0, totalWeight - gradedWeight);

    return {
      weighted,
      groups: list,
      current: current == null ? null : round(current),
      earned: round(earned),
      gradedWeight: round(gradedWeight),
      lost: round(Math.max(0, gradedWeight - earned)),
      remaining: round(remaining),
      totalWeight: round(totalWeight),
      /** 剩余部分平均要拿多少 % 才能让总评达到 target；不需要再拿分返回 0，做不到返回 Infinity */
      needed(target) {
        const gap = target - earned;
        if (gap <= 0) return 0;
        if (remaining <= 1e-9) return Infinity;
        return round((gap / remaining) * 100);
      },
    };
  }

  global.CanvasGrades = { computeCourseGrade };
})(typeof window !== 'undefined' ? window : globalThis);
