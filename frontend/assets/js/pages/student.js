/**
 * 学员端页面：学习概览、成绩、请假、反馈与心理关怀。
 * 数据全部来自 /api/student/*，每个接口都只返回本人记录。
 */

import { studentApi } from '../core/api.js';
import {
  badge, bindSubmit, confirmDialog, emptyState, esc, fmtDate, fmtDateTime, icon, lineChart, openModal,
  statusLabel, toast, fromNow, num, scoreMeta, groupedAverage, todayISO,
} from '../core/ui.js';
import { go, render } from '../core/router.js';
import { refreshNavBadges } from '../core/layout.js';
import { mountChat } from '../core/chat.js';
import { exportMenu } from '../core/export.js';

const studentGuard = (user) => user && user.user_type === 'STUDENT';

/* ------------------------------------------------------------ 筛选栏（学员端） */

/** 与员工端一致：查询条件写进 hash，刷新与前进后退都不会丢。 */
function goQuery(path, params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  });
  const text = search.toString();
  window.location.hash = `${path}${text ? `?${text}` : ''}`;
}

/**
 * 学员端通用筛选条：文本、日期、下拉三种控件混排。
 * fields 里每一项：{ key, type: 'text'|'date'|'select', placeholder, width, options }。
 */
function filterStrip({ path, fields, filters, count, unit = '条' }) {
  const control = (field) => {
    const value = filters[field.key] || '';
    if (field.type === 'select') {
      return `<select class="select" style="width:${field.width || 130}px;height:36px" data-filter="${field.key}">
        ${field.options.map(([optionValue, label]) => `
          <option value="${optionValue}" ${value === optionValue ? 'selected' : ''}>${esc(label)}</option>`).join('')}
      </select>`;
    }
    if (field.type === 'date') {
      return `<input class="input" style="width:${field.width || 140}px;height:36px" type="date" data-filter="${field.key}"
        value="${esc(value)}" aria-label="${esc(field.label || field.placeholder || '')}">`;
    }
    return `<input class="input" style="width:${field.width || 140}px;height:36px" data-filter="${field.key}"
      placeholder="${esc(field.placeholder || '')}" value="${esc(value)}">`;
  };
  return `<div class="card mb-16" data-filter-strip data-path="${path}">
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
      ${fields.map((field) => (field.type === 'date'
        ? `<span class="row" style="gap:6px">${field.label ? `<span class="tiny muted">${esc(field.label)}</span>` : ''}${control(field)}</span>`
        : control(field))).join('')}
      <button class="btn" style="height:36px" type="button" data-st-apply>查询</button>
      <button class="btn btn-ghost" style="height:36px" type="button" data-st-reset>重置</button>
      <span class="tiny muted" style="margin-left:auto">共 ${count} ${unit}</span>
    </div>
  </div>`;
}

function bindFilterStrip(root, path, onInvalid) {
  const strip = root.querySelector('[data-filter-strip]');
  if (!strip) return;
  const apply = () => {
    const params = {};
    strip.querySelectorAll('[data-filter]').forEach((input) => {
      const value = (input.value || '').trim();
      if (value) params[input.dataset.filter] = value;
    });
    if (onInvalid && onInvalid(params)) return;
    goQuery(path, params);
  };
  strip.querySelector('[data-st-apply]').addEventListener('click', apply);
  strip.querySelector('[data-st-reset]').addEventListener('click', () => goQuery(path, {}));
  strip.querySelectorAll('[data-filter]').forEach((input) => {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        apply();
      }
    });
  });
}

const LEAVE_STATUS_OPTIONS = [['', '全部状态'], ['PENDING', '待审批'], ['APPROVED', '已通过'], ['REJECTED', '已驳回'], ['CANCELLED', '已撤回']];
const TICKET_STATUS_OPTIONS = [['', '全部状态'], ['PENDING', '待处理'], ['PROCESSING', '处理中'], ['RESOLVED', '已解决']];

/* ------------------------------------------------------------------ 概览 */

async function renderStudentHome(ctx) {
  const [scores, leaves, tickets, psych, progress] = await Promise.all([
    studentApi.scores().catch(() => []),
    studentApi.leaves().catch(() => []),
    studentApi.feedback().catch(() => []),
    studentApi.psychProfile().catch(() => null),
    studentApi.progress().catch(() => ({ leaves: 0, feedback: 0, total: 0 })),
  ]);

  const list = scores || [];
  const averages = groupedAverage(list);
  const percentAvg = averages.PERCENT;
  const ieltsAvg = averages.IELTS;
  const pendingLeaves = (leaves || []).filter((item) => item.status === 'PENDING').length;
  const openTickets = (tickets || []).filter((item) => item.status !== 'RESOLVED').length;
  const freshCount = (progress && progress.total) || 0;
  // 与「情感树洞」的情绪画像保持同一口径：取最近 3 次的平均分，单次波动不直接代表整体状态。
  const emotionRecent = (psych?.emotion_history || []).slice(-3);
  const emotionScore = emotionRecent.length
    ? Math.round(emotionRecent.reduce((sum, item) => sum + (item.emotion_score || 0), 0) / emotionRecent.length)
    : null;
  const emotionBand = moodBand(emotionScore || 0);

  const topScores = [...list]
    .sort((a, b) => scoreMeta(b).percent - scoreMeta(a).percent)
    .slice(0, 5);
  return `
  <div class="page-head">
    <div>
      <h2>你好，${esc(ctx.user.real_name)}</h2>
      <p>这里是你的学习档案：成绩、请假与反馈都在这一页汇总。</p>
    </div>
    <a class="btn btn-sm" href="#/student/feedback">提交反馈</a>
  </div>

  ${freshCount ? `<a class="notice notice--info mb-16" href="#/student/leaves" style="text-decoration:none;color:inherit">
    ${icon('alert', 16)}
    <span><b>${freshCount} 条申请有新进度</b>：请假 ${progress.leaves} 条、反馈 ${progress.feedback} 条。点开对应的申请即可查看审批结果与处理方案。</span>
  </a>` : ''}

  <div class="card card--mood mb-16">
    <div class="row-between mb-12" style="gap:12px;align-items:baseline">
      <h3 style="font-size:15px">今天，你的心情是？</h3>
      <span class="tiny muted">轻点选择，会计入情绪画像 · 每天记一条，可随时改</span>
    </div>
    <div class="mood-grid">
      ${MOOD_OPTIONS.map((item) => `
        <button class="mood-btn" type="button" data-mood="${item.key}">
          <span class="mood-emoji" aria-hidden="true">${item.emoji}</span>
          <span>${esc(item.label)}</span>
        </button>`).join('')}
    </div>
  </div>

  <div class="tiles">
    <div class="tile tile--accent">
      <span class="label">${icon('chart', 14)} 百分制均分</span>
      <span class="value">${percentAvg ? num(percentAvg, 1) : '—'}<small>分</small></span>
      <span class="foot">${list.length} 门成绩${ieltsAvg ? ` · 雅思另计 ${num(ieltsAvg, 1)}` : ''}</span>
    </div>
    <div class="tile">
      <span class="label">${icon('calendar', 14)} 待审批请假</span>
      <span class="value">${pendingLeaves}<small>条</small></span>
      <span class="foot">班主任审批后会更新状态</span>
    </div>
    <div class="tile">
      <span class="label">${icon('chat', 14)} 处理中反馈</span>
      <span class="value">${openTickets}<small>条</small></span>
      <span class="foot">已解决会标注处理方案</span>
    </div>
    <div class="tile ${emotionScore === null ? '' : emotionScore >= 70 ? 'tile--danger' : emotionScore >= 45 ? 'tile--gold' : ''}">
      <span class="label">${icon('shield', 14)} 情绪评分</span>
      <span class="value" style="${emotionScore === null ? '' : `color:${emotionBand.color}`}">${emotionScore ?? '—'}<small>/100</small></span>
      <span class="foot">${emotionScore === null ? '还没有情绪记录' : `${emotionBand.label} · 近 3 次平均`}</span>
    </div>
  </div>

  <div class="grid mt-24" style="grid-template-columns:1.35fr 1fr;gap:20px;align-items:stretch">
    <div class="card">
      <div class="card-head">
        <div><h3>成绩分布</h3><p class="sub">按分数排序，满分 100</p></div>
        <a class="btn-link small" href="#/student/scores">全部成绩 ${icon('arrow', 14)}</a>
      </div>
      ${topScores.length ? `<div class="bars">
        ${topScores.map((item) => {
          const meta = scoreMeta(item);
          return `
          <div class="bar-row">
            <span class="clip-2" style="font-size:12.5px">${esc(item.course_name)}</span>
            <span class="track"><span class="fill" style="width:${Math.min(100, meta.percent)}%"></span></span>
            <span class="val">${num(item.score, 1)}<small class="tiny muted" style="margin-left:3px">${meta.scale === 'PERCENT' ? '' : '分制'}</small></span>
          </div>`;
        }).join('')}
      </div>` : emptyState('暂无成绩记录', '成绩由班主任或任课老师录入')}
    </div>

    <div class="card">
      <div class="card-head"><h3>最近请假</h3><a class="btn-link small" href="#/student/leaves">详情</a></div>
      ${(leaves || []).length ? `<div class="stack" style="gap:12px">
        ${(leaves || []).slice(0, 3).map((item) => `
          <div>
            <div class="row-between" style="gap:8px">
              <span class="small" style="font-weight:600">${esc(item.reason.slice(0, 18))}${item.reason.length > 18 ? '…' : ''}</span>
              ${badge('leave', item.status)}
            </div>
            <div class="tiny muted mt-8">${esc(fmtDate(item.start_time))} 起 · 提交于 ${esc(fmtDate(item.created_at))}</div>
          </div>`).join('')}
      </div>` : emptyState('还没有请假记录')}
    </div>
  </div>`;
}

/**
 * 学习概览的挂载：心情打卡。
 *
 * 打卡会改变「情绪评分」卡片的近 3 次平均，所以写入成功后重渲染一次；
 * 重渲染会换掉 DOM，选中态在新节点上重新标记。
 */
/**
 * 当日心情的本地记忆。
 *
 * 打卡会写进情绪画像，但页面重渲染后按钮选中态会丢，切一次页面回来就得重新点。
 * 这里按「用户 + 日期」记一份在本地，渲染后恢复；跨天自动失效。
 */
const MOOD_STORAGE_PREFIX = 'yj_mood_today_';

function moodStorageKey(userId) {
  return `${MOOD_STORAGE_PREFIX}${userId}_${todayISO()}`;
}

function mountStudentHome(root, ctx) {
  const userId = ctx?.user?.id;
  const storageKey = userId ? moodStorageKey(userId) : null;
  if (storageKey) {
    const saved = localStorage.getItem(storageKey);
    if (saved) root.querySelector(`[data-mood="${saved}"]`)?.classList.add('is-active');
  }

  root.querySelectorAll('[data-mood]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (button.classList.contains('is-busy')) return;
      const key = button.dataset.mood;
      const label = MOOD_OPTIONS.find((item) => item.key === key)?.label || '';
      root.querySelectorAll('[data-mood]').forEach((item) => {
        item.classList.add('is-busy');
        item.classList.remove('is-active');
      });
      button.classList.add('is-active');
      try {
        await studentApi.checkMood(key);
        toast(`已记录今天的心情：${label}`);
        if (storageKey) localStorage.setItem(storageKey, key);
        await render();
        document.querySelector(`[data-mood="${key}"]`)?.classList.add('is-active');
      } catch (error) {
        root.querySelectorAll('[data-mood]').forEach((item) => item.classList.remove('is-busy'));
        button.classList.remove('is-active');
        toast(error.message || '记录失败，请稍后再试', 'err');
      }
    });
  });
}

/* ------------------------------------------------------------------ 成绩 */

async function renderScores(ctx) {
  const filters = {
    course_name: ctx.query.course_name || '',
    semester: ctx.query.semester || '',
    min_score: ctx.query.min_score || '',
    max_score: ctx.query.max_score || '',
  };
  const scores = await studentApi.scores(filters).catch((error) => {
    if (error.status === 400) return [];
    throw error;
  });
  const list = scores || [];
  const averages = groupedAverage(list);
  const percentAvg = averages.PERCENT;
  const ieltsAvg = averages.IELTS;
  const percentCount = list.filter((item) => scoreMeta(item).scale === 'PERCENT').length;
  const ieltsCount = list.filter((item) => scoreMeta(item).scale === 'IELTS').length;
  // 跨量表只能按换算后的百分比比高低，不能直接拿 90 分和 7 分比。
  const best = list.reduce((top, item) => (
    !top || scoreMeta(item).percent > scoreMeta(top).percent ? item : top
  ), null);
  const sorted = [...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

  return `
  <div class="page-head">
    <div><h2>我的成绩</h2><p>成绩由班主任或任课老师录入，可按课程、学期与分数区间筛选，如有疑问可在反馈中提出。</p></div>
    ${exportMenu('student.scores')}
  </div>

  ${filterStrip({
    path: '/student/scores',
    filters,
    count: list.length,
    fields: [
      { key: 'course_name', type: 'text', placeholder: '课程名称', width: 150 },
      { key: 'semester', type: 'text', placeholder: '学期，如 2026秋', width: 160 },
      { key: 'min_score', type: 'text', placeholder: '分数下限', width: 100 },
      { key: 'max_score', type: 'text', placeholder: '分数上限', width: 100 },
    ],
  })}

  <div class="tiles mb-24" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
    <div class="tile tile--accent">
      <span class="label">百分制均分</span>
      <span class="value">${percentAvg !== undefined ? num(percentAvg, 1) : '—'}</span>
      <span class="foot">${percentCount ? `${percentCount} 门课程` : '暂无百分制成绩'}</span>
    </div>
    <div class="tile">
      <span class="label">雅思均分</span>
      <span class="value">${ieltsAvg !== undefined ? num(ieltsAvg, 1) : '—'}</span>
      <span class="foot">${ieltsCount ? `${ieltsCount} 项 · 9 分制` : '暂无雅思成绩'}</span>
    </div>
    <div class="tile">
      <span class="label">最高分课程</span>
      <span class="value" style="font-size:19px">${best ? esc(best.course_name) : '—'}</span>
      <span class="foot">${best ? `${num(best.score, 1)} ${scoreMeta(best).scale === 'PERCENT' ? '分' : '/ ' + scoreMeta(best).full}` : '暂无'}</span>
    </div>
    <div class="tile">
      <span class="label">最近录入</span>
      <span class="value" style="font-size:19px">${sorted[0] ? esc(sorted[0].semester || '—') : '—'}</span>
      <span class="foot">${sorted[0] ? `${esc(sorted[0].course_name)} · ${esc(fmtDate(sorted[0].created_at))}` : '暂无'}</span>
    </div>
  </div>

  <div class="notice notice--info small mb-16">
    不同考试的分制不同：专业与通识课按百分制计，雅思按 9 分制计，两者不做混合平均。
    下面的对照条已按各自满分换算成占比，便于横向比较。
  </div>

  <div class="grid" style="grid-template-columns:1fr 1.2fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>分数对照</h3><span class="badge badge-plain">按各自满分换算</span></div>
      ${list.length ? `<div class="bars">
        ${[...list].sort((a, b) => scoreMeta(b).percent - scoreMeta(a).percent).map((item) => {
          const meta = scoreMeta(item);
          return `
          <div class="bar-row">
            <span class="clip-2" style="font-size:12.5px">${esc(item.course_name)}</span>
            <span class="track"><span class="fill" style="width:${Math.min(100, meta.percent)}%;background:${meta.percent >= 85 ? 'var(--ok)' : meta.percent >= 60 ? 'var(--navy)' : 'var(--danger)'}"></span></span>
            <span class="val">${num(item.score, 1)}${meta.scale === 'PERCENT' ? '' : `<small class="tiny muted">/${meta.full}</small>`}</span>
          </div>`;
        }).join('')}
      </div>` : emptyState('暂无成绩记录')}
    </div>

    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>课程</th><th>分数</th><th>计分方式</th><th>学期</th><th>录入时间</th></tr></thead>
        <tbody>
          ${sorted.length ? sorted.map((item) => {
            const meta = scoreMeta(item);
            return `
            <tr>
              <td class="primary">${esc(item.course_name)}</td>
              <td class="num"><b>${num(item.score, 1)}</b></td>
              <td class="muted">${esc(meta.label)}</td>
              <td>${esc(item.semester || '—')}</td>
              <td class="muted">${esc(fmtDate(item.created_at))}</td>
            </tr>`;
          }).join('') : `<tr><td colspan="5">${emptyState(
            (filters.course_name || filters.semester || filters.min_score || filters.max_score) ? '没有匹配的成绩' : '暂无成绩',
            (filters.course_name || filters.semester || filters.min_score || filters.max_score) ? '试试放宽课程、学期或分数区间' : '',
          )}</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>`;
}

function mountScores(root) {
  bindFilterStrip(root, '/student/scores', (params) => {
    const { min_score: min, max_score: max } = params;
    if (min !== undefined && Number.isNaN(Number(min))) {
      toast('分数下限请填写数字', 'err');
      return true;
    }
    if (max !== undefined && Number.isNaN(Number(max))) {
      toast('分数上限请填写数字', 'err');
      return true;
    }
    if (min !== undefined && max !== undefined && Number(min) > Number(max)) {
      toast('分数下限不能大于上限', 'err');
      return true;
    }
    return false;
  });
}

/* ------------------------------------------------------------------ 请假 */

async function renderLeaves(ctx) {
  const filters = {
    keyword: ctx.query.keyword || '',
    status: ctx.query.status || '',
    start_date: ctx.query.start_date || '',
    end_date: ctx.query.end_date || '',
  };
  const leaves = await studentApi.leaves(filters).catch((error) => {
    if (error.status === 400) return [];
    throw error;
  });
  return `
  <div class="page-head">
    <div><h2>请假申请</h2><p>提交后自动流转到你的班主任，审批结果会更新在下方的记录里。</p></div>
    ${exportMenu('student.leaves')}
  </div>

  ${filterStrip({
    path: '/student/leaves',
    filters,
    count: (leaves || []).length,
    fields: [
      { key: 'keyword', type: 'text', placeholder: '请假事由', width: 150 },
      { key: 'status', type: 'select', options: LEAVE_STATUS_OPTIONS, width: 120 },
      { key: 'start_date', type: 'date', label: '提交时间', width: 140 },
      { key: 'end_date', type: 'date', label: '至', width: 140 },
    ],
  })}

  <div class="grid" style="grid-template-columns:1fr 1.15fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>发起申请</h3><p class="sub">只能申请今天及以后的日期，最长 60 天</p></div>
      <form data-leave-form>
        <div class="stack" style="gap:14px">
          <div class="field">
            <label for="lv-reason">请假事由 *</label>
            <textarea class="textarea" id="lv-reason" name="reason" required maxlength="2000" placeholder="例如：感冒发烧需就医休息两天"></textarea>
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="lv-start">开始时间</label>
              <input class="input" id="lv-start" name="start_time" type="datetime-local">
            </div>
            <div class="field">
              <label for="lv-end">结束时间</label>
              <input class="input" id="lv-end" name="end_time" type="datetime-local">
            </div>
          </div>
          <div class="notice notice--info small">紧急情况请同时联系班主任，系统审批不能替代即时沟通。</div>
          <div class="form-actions"><button class="btn" type="submit">提交申请</button></div>
        </div>
      </form>
    </div>

    <div class="stack">
      <div class="card">
        <div class="card-head"><h3>申请记录</h3><span class="badge badge-plain">${(leaves || []).length} 条</span></div>
        ${(leaves || []).length ? `<div class="stack" style="gap:0">
          ${(leaves || []).map((item, index) => `
            <div style="padding:14px 0;${index ? 'border-top:1px solid var(--line-soft)' : ''}">
              <div class="row-between" style="gap:10px">
                <span class="small" style="font-weight:600">${esc(item.reason)}</span>
                ${badge('leave', item.status)}
              </div>
              <div class="kv-inline mt-8">
                <span>${esc(fmtDateTime(item.start_time))} → ${esc(fmtDateTime(item.end_time))}</span>
                <span>提交 ${esc(fmtDate(item.created_at))}</span>
              </div>
              ${item.approval_note ? `<div class="notice small mt-12" style="background:var(--ok-bg);border-color:#CDE7DA;color:#1B5E43">审批意见：${esc(item.approval_note)}</div>` : ''}
              ${item.status === 'PENDING' ? `<div class="row mt-8" style="gap:8px">
                <button class="btn btn-ghost btn-sm" type="button" data-cancel-leave="${item.id}">撤回申请</button>
              </div>` : ''}
            </div>`).join('')}
        </div>` : emptyState(
          (filters.keyword || filters.status || filters.start_date || filters.end_date) ? '没有匹配的请假记录' : '还没有提交过请假申请',
          (filters.keyword || filters.status || filters.start_date || filters.end_date) ? '试试放宽状态或日期范围' : '',
        )}
      </div>
    </div>
  </div>`;
}

function mountLeaves(root) {
  // 打开列表即视为已查看，清掉侧栏与工作台上的「新进度」提醒。
  studentApi.markViewed('leaves').then(() => refreshNavBadges()).catch(() => {});
  bindFilterStrip(root, '/student/leaves', (params) => {
    if (params.start_date && params.end_date && params.start_date > params.end_date) {
      toast('提交时间的起始日期不能晚于结束日期', 'err');
      return true;
    }
    return false;
  });
  root.querySelectorAll('[data-cancel-leave]').forEach((button) => {
    button.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: '撤回这条请假申请？',
        message: '撤回后这条申请会变成「已撤回」，班主任不再审批；如需请假可以重新提交。',
        confirmText: '撤回申请',
      });
      if (!ok) return;
      button.disabled = true;
      try {
        await studentApi.cancelLeave(button.dataset.cancelLeave);
        toast('已撤回请假申请');
        await render();
      } catch (error) {
        button.disabled = false;
        toast(error.message || '撤回失败，请稍后再试', 'err');
      }
    });
  });

  const form = root.querySelector('[data-leave-form]');
  const startInput = form.querySelector('[name="start_time"]');
  const endInput = form.querySelector('[name="end_time"]');
  const today = todayISO();
  const minStart = `${today}T00:00`;
  startInput.min = minStart;
  endInput.min = minStart;
  // 结束时间不允许早于开始时间，选择开始时间后同步一次下限。
  startInput.addEventListener('change', () => {
    endInput.min = startInput.value || minStart;
  });

  bindSubmit(form, async (values) => {
    if (values.start_time && values.start_time.slice(0, 10) < today) {
      throw new Error('请假开始日期不能早于今天，请重新选择');
    }
    if (values.start_time && values.end_time) {
      if (values.end_time <= values.start_time) {
        throw new Error('结束时间必须晚于开始时间');
      }
      const startDate = new Date(values.start_time.slice(0, 10));
      const endDate = new Date(values.end_time.slice(0, 10));
      const days = Math.round((endDate - startDate) / 86400000) + 1;
      if (days > 60) {
        throw new Error('单次请假不能超过 60 天，请缩短区间或联系班主任说明情况');
      }
    }
    await studentApi.submitLeave({
      reason: values.reason,
      start_time: values.start_time || null,
      end_time: values.end_time || null,
    });
    toast('请假申请已提交，等待班主任审批');
    await render();
  });
}

/* ------------------------------------------------------------------ 反馈 */

async function renderFeedback(ctx) {
  const filters = {
    keyword: ctx.query.keyword || '',
    status: ctx.query.status || '',
    start_date: ctx.query.start_date || '',
    end_date: ctx.query.end_date || '',
  };
  const tickets = await studentApi.feedback(filters).catch((error) => {
    if (error.status === 400) return [];
    throw error;
  });
  return `
  <div class="page-head">
    <div><h2>反馈与投诉</h2><p>提交后班主任会跟进处理，处理完会填写处理方案并通知你。</p></div>
    ${exportMenu('student.feedback')}
  </div>

  ${filterStrip({
    path: '/student/feedback',
    filters,
    count: (tickets || []).length,
    fields: [
      { key: 'keyword', type: 'text', placeholder: '问题关键词', width: 150 },
      { key: 'status', type: 'select', options: TICKET_STATUS_OPTIONS, width: 120 },
      { key: 'start_date', type: 'date', label: '提交时间', width: 140 },
      { key: 'end_date', type: 'date', label: '至', width: 140 },
    ],
  })}

  <div class="grid" style="grid-template-columns:1fr 1.15fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>提交新反馈</h3><p class="sub">描述越具体，处理越快</p></div>
      <form data-feedback-form>
        <div class="stack" style="gap:14px">
          <div class="field">
            <label for="fb-content">问题概述 *</label>
            <input class="input" id="fb-content" name="content" required maxlength="500" placeholder="例如：课程排期与个人时间冲突">
          </div>
          <div class="field">
            <label for="fb-detail">补充说明</label>
            <textarea class="textarea" id="fb-detail" name="detail" maxlength="5000" placeholder="期望的处理方式、可配合的时间等"></textarea>
          </div>
          <div class="form-actions"><button class="btn" type="submit">提交反馈</button></div>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3>我的反馈</h3><span class="badge badge-plain">${(tickets || []).length} 条</span></div>
      ${(tickets || []).length ? `<div class="timeline">
        ${(tickets || []).map((item) => `
          <div class="timeline-item">
            <div class="when">${esc(fmtDateTime(item.created_at))}</div>
            <div class="row-between" style="gap:10px;margin-top:2px">
              <span class="what" style="font-weight:600">${esc(item.content)}</span>
              ${badge('ticket', item.status)}
            </div>
            ${item.detail ? `<p class="small muted mt-8">${esc(item.detail)}</p>` : ''}
            ${item.solution ? `<div class="notice small mt-12" style="background:var(--ok-bg);border-color:#CDE7DA;color:#1B5E43">
              处理方案：${esc(item.solution)}${item.is_notified ? '' : '（尚未标记已通知）'}
            </div>` : ''}
          </div>`).join('')}
      </div>` : emptyState(
        (filters.keyword || filters.status || filters.start_date || filters.end_date) ? '没有匹配的反馈' : '还没有提交过反馈',
        (filters.keyword || filters.status || filters.start_date || filters.end_date) ? '试试换关键词或放宽日期范围' : '',
      )}
    </div>
  </div>`;
}

function mountFeedback(root) {
  // 同上：打开反馈列表即认为学员已看过处理进度。
  studentApi.markViewed('feedback').then(() => refreshNavBadges()).catch(() => {});
  bindFilterStrip(root, '/student/feedback', (params) => {
    if (params.start_date && params.end_date && params.start_date > params.end_date) {
      toast('提交时间的起始日期不能晚于结束日期', 'err');
      return true;
    }
    return false;
  });
  const form = root.querySelector('[data-feedback-form]');
  bindSubmit(form, async (values) => {
    await studentApi.submitFeedback({ content: values.content, detail: values.detail || null });
    toast('反馈已提交');
    await render();
  });
}

/* ------------------------------------------------------------ 情感树洞（心理关怀） */

/** 心情打卡选项：与后端 MOOD_OPTIONS 一一对应，选中即计入情绪画像。 */
const MOOD_OPTIONS = [
  { key: 'GREAT', emoji: '😄', label: '很好' },
  { key: 'GOOD', emoji: '🙂', label: '还不错' },
  { key: 'OK', emoji: '😐', label: '一般' },
  { key: 'HARD', emoji: '😔', label: '有点难' },
];

function renderWellbeing() {
  return `
  <div class="page-head">
    <div><h2>情感树洞</h2><p>想说什么就写什么。</p></div>
  </div>

  <div class="grid" style="grid-template-columns:1fr 1fr;gap:20px;align-items:stretch">
    <div class="card">
      <div class="card-head"><h3>写下今天的状态</h3><p class="sub">不需要写得很正式，想到什么写什么</p></div>
      <form data-wellbeing-form>
        <div class="stack" style="gap:14px">
          <div class="field">
            <label for="wb-text">今天的感受 *</label>
            <textarea class="textarea" id="wb-text" name="text" required maxlength="5000" style="min-height:150px"
              placeholder="例如：最近作业很多，晚上总是睡不着，有点担心跟不上进度"></textarea>
          </div>
          <div class="form-actions"><button class="btn" type="submit">完成记录</button></div>
        </div>
      </form>
      <div class="mt-20" data-assess-result></div>
    </div>

    <div class="card profile-card" data-profile-card>
      <div class="card-head"><h3>我的情绪画像</h3></div>
      <div class="skeleton" style="height:140px"></div>
    </div>
  </div>`;
}

/**
 * 情绪分越高代表状态越差，按分段给圆环、数字和等级标签上色：
 * ≥70 高风险（红）、45–69 需关注（琥珀）、<45 平稳（绿）。
 */
function moodBand(score) {
  if (score >= 70) return { color: 'var(--danger)', label: '高风险', bg: 'var(--danger-bg)' };
  if (score >= 45) return { color: '#C08A2E', label: '需关注', bg: '#FBF3E2' };
  return { color: 'var(--ok)', label: '平稳', bg: '#E9F3EE' };
}

function renderProfile(profile) {
  const history = (profile?.emotion_history || []).slice(-8).reverse();
  const latest = profile?.latest_emotion_tag;
  // 画像取「近 3 次平均」：单次波动大，平均分更能反映近期整体状态。
  const recent = (profile?.emotion_history || []).slice(-3);
  const score = recent.length
    ? Math.round(recent.reduce((sum, item) => sum + (item.emotion_score || 0), 0) / recent.length)
    : null;
  const band = moodBand(score || 0);
  const points = [...history].reverse().map((item, index) => ({ label: `${index + 1}`, values: [item.emotion_score || 0] }));
  // 最近一次不是低风险时，旁边再挂一个「平稳」的平均档位会让人误解，直接不显示。
  const latestRisk = (profile?.emotion_history || []).slice(-1)[0]?.risk_level || 'LOW';

  return `
    <div class="card-head"><h3>我的情绪画像</h3>${recent.length ? `<span class="badge badge-plain">近 ${recent.length} 次平均</span>` : ''}</div>
    ${latest ? `
      <div class="row" style="gap:20px;align-items:center">
        <div style="position:relative;flex:none">
          <svg width="112" height="112" viewBox="0 0 112 112">
            <circle cx="56" cy="56" r="46" fill="none" stroke="#F1EFE9" stroke-width="12"/>
            <circle cx="56" cy="56" r="46" fill="none" stroke="${band.color}" stroke-width="12"
              stroke-linecap="round" stroke-dasharray="${((score || 0) / 100 * 2 * Math.PI * 46).toFixed(1)} ${(2 * Math.PI * 46).toFixed(1)}"
              transform="rotate(-90 56 56)"/>
            <text x="56" y="54" text-anchor="middle" font-size="24" font-family="Songti SC,serif" fill="${band.color}">${score ?? '—'}</text>
            <text x="56" y="72" text-anchor="middle" font-size="10" fill="#8A959D">情绪评分</text>
          </svg>
        </div>
        <div class="stack grow" style="gap:6px">
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <span class="badge badge-plain">最近标签</span><b>${esc(latest)}</b>
            ${/* 最近一次已判为高危时，不再在标签旁挂「平稳」这类平均档位，避免自相矛盾 */ ''}
            ${band.label === latest || latestRisk !== 'LOW' ? '' : `<span class="badge" style="background:${band.bg};color:${band.color}">${band.label}</span>`}
          </div>
          <div class="small muted">最近记录：${esc(fromNow(profile.last_interaction_at))}</div>
          <div class="small muted">共 ${(profile?.emotion_history || []).length} 次记录</div>
        </div>
      </div>
      ${points.length > 1 ? `<div class="mt-16 profile-chart">${lineChart(points, { height: 116, series: ['#12395B'] })}</div>` : ''}
    ` : `<div class="empty">
      ${icon('shield', 30)}
      <div>还没有情绪记录</div>
      <div class="tiny mt-8" style="color:#A9B1B7">完成左侧的一次记录后，这里会生成你的情绪趋势</div>
    </div>`}`;
}

/**
 * 高风险安抚弹窗：只在高风险时出现，语气以陪伴和鼓励求助为主。
 *
 * 两种触发口径：
 * 1. 画像层面——近 3 次平均 ≥70；
 * 2. 单次层面——最近一次评估被识别为高危（含刚提交的这一次）。
 * 第 1 种同一会话只提示一次，避免反复打断；第 2 种每次都提示——
 * 学员刚写下高危内容时最需要被接住，这一刻不应被「已经弹过」吞掉。
 */
function highRiskReached(profile) {
  const recent = (profile?.emotion_history || []).slice(-3);
  const avg = recent.length
    ? recent.reduce((sum, item) => sum + (item.emotion_score || 0), 0) / recent.length
    : 0;
  return avg >= 70 || (profile?.emotion_score || 0) >= 70;
}

/**
 * 关心提示弹窗。情绪画像判定高危、或智能助手识别到高危表达时都会调用；
 * 已经开着就不再叠一层（学生连发几条高危消息也只弹一个）。
 */
function showComfortDialog() {
  if (document.querySelector('.comfort-note')) return;

  openModal({
    title: '想先和你说几句',
    subtitle: '不用急着回应，看完就好',
    body: `
      <div class="comfort-note">
        <div class="comfort-emoji" aria-hidden="true">💛</div>
        <p>看到你最近的状态，想先抱抱你。愿意把这些写下来，本身就很不容易。</p>
        <p>这段时间也许真的很难熬。但这不是你的错，你也不需要一个人扛着。</p>
        <p>可以试着和班主任或家人说一句「我最近有点撑不住」，哪怕只说这一句——他们愿意听，也会认真对待。</p>
        <p>你的班主任会主动来找你，和你一起想办法。在那之前，先对自己温柔一点：按时吃饭、早点睡，难受的时候允许自己停下来。</p>
        <p class="tiny muted">如果此刻特别难受，也可以拨打当地心理援助热线，或联系一位你信任的老师。</p>
      </div>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>先歇一会儿</button>
             <button class="btn btn-sm" type="button" data-contact>给班主任留言</button>`,
    onMount(modal, close) {
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-contact]').addEventListener('click', () => {
        close();
        go('/student/feedback');
      });
    },
  });
}

function maybeComfortStudent(userId, profile, { force = false } = {}) {
  if (!highRiskReached(profile)) return;
  const key = `yj_comfort_notice_${userId}`;
  if (!force && sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, '1');
  showComfortDialog();
}

// 智能助手（页面内对话或右下角悬浮窗）判定高危时，同样弹一次关心提示。
// 事件由 core/chat.js 与 assistant.js 广播，只对学员对话生效。
if (!window.__yjCrisisBound) {
  window.__yjCrisisBound = true;
  window.addEventListener('yj:student-crisis', () => showComfortDialog());
}

async function mountWellbeing(root, ctx) {
  const card = root.querySelector('[data-profile-card]');
  const userId = ctx?.user?.id;
  const loadProfile = async (checkHighRisk = false, forceComfort = false) => {
    try {
      const profile = await studentApi.psychProfile();
      card.innerHTML = renderProfile(profile);
      if (checkHighRisk && userId) maybeComfortStudent(userId, profile, { force: forceComfort });
      return profile;
    } catch (error) {
      card.innerHTML = `<div class="empty">${esc(error.message)}</div>`;
      return null;
    }
  };
  // 落地时若已处于高风险，同样给出安抚提示（每会话一次）。
  loadProfile(true);

  bindSubmit(root.querySelector('[data-wellbeing-form]'), async (values) => {
    const result = await studentApi.assess(values.text);
    const box = root.querySelector('[data-assess-result]');
    // 返回文案不带分值与风险等级，用能接住情绪的话回应；风险高低只体现在措辞的轻重上。
    const warmReply = {
      HIGH: '班主任会主动来找你，和你一起想办法；在那之前，先照顾好自己，别一个人扛。',
      MEDIUM: '听起来这段时间不太容易，可以找班主任或家人聊一聊，他们愿意听。',
      LOW: '现在的你听起来还算平稳，今天就对自己好一点，累了就早点休息。',
    }[result.risk_level] || '';
    box.innerHTML = `<div class="notice small ${result.alerted ? '' : 'notice--info'}">
      <div>
        <b>已经记下来了，谢谢你愿意说说。</b>
        <p class="mt-8">${warmReply}</p>
      </div>
    </div>`;
    toast('已经记下来了');
    // 这一次被识别为高危时强制弹窗：即使本会话已经提示过，也要让学员立刻被接住。
    const latestHigh = result.emotion_score >= 70 || result.risk_level === 'HIGH';
    await loadProfile(true, latestHigh);
  });
}

/* --------------------------------------------------------- 智能助手（Dify 学生智能体） */

const STUDENT_QUESTIONS = [
  '帮我查一下我的成绩',
  '我想请假三天，怎么提交',
  '我的反馈处理到哪一步了',
  '最近总是睡不好，有点焦虑',
];

const STUDENT_HELP = [
  { icon: 'chart', title: '成绩与考务', desc: '查询本人成绩、均分与最近录入的课程' },
  { icon: 'calendar', title: '请假与反馈', desc: '说明事由后提交请假，查反馈处理进度' },
  { icon: 'shield', title: '情绪陪伴', desc: '聊聊最近的困扰，必要时提示联系班主任' },
];

function renderStudentAssistant() {
  return `
  <div class="page-head">
    <div>
      <h2>智能助手</h2>
      <p>成绩、请假、反馈进度都可以直接问，情绪上的困扰也可以说——它只读取你本人的数据。</p>
    </div>
    <span class="badge badge-plain" data-agent-status>连接中…</span>
  </div>

  <div class="grid" style="grid-template-columns:1.45fr 1fr;gap:20px;align-items:start">
    <div class="card card--flush">
      <div class="row" style="gap:10px;padding:14px 18px;border-bottom:1px solid var(--line-soft)">
        <span class="avatar" style="background:var(--navy);color:#fff">${icon('spark', 16)}</span>
        <div class="grow">
          <b style="font-size:14px">我的学习助手</b>
          <div class="tiny muted">无需重复报学号，登录身份会自动带入</div>
        </div>
        <button class="btn btn-ghost btn-sm" type="button" data-reset>${icon('refresh', 14)} 新对话</button>
      </div>
      <div data-chat style="height:min(520px,calc(100vh - 300px))"></div>
    </div>

    <div class="stack">
      <div class="card">
        <div class="card-head"><h3>可以这样问</h3></div>
        <div class="stack" style="gap:9px">
          ${STUDENT_QUESTIONS.map((text) => `
            <button class="row" type="button" data-ask="${esc(text)}"
              style="gap:10px;padding:10px 12px;border:1px solid var(--line-soft);border-radius:9px;background:#fff;text-align:left">
              ${icon('arrow', 14)}<span class="small">${esc(text)}</span>
            </button>`).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>它能帮你做什么</h3></div>
        <div class="stack" style="gap:14px">
          ${STUDENT_HELP.map((item) => `
            <div class="row" style="gap:11px;align-items:flex-start">
              <span style="width:28px;height:28px;border-radius:8px;background:var(--paper-deep);color:var(--navy);display:grid;place-items:center;flex:none">${icon(item.icon, 15)}</span>
              <div>
                <b class="small">${esc(item.title)}</b>
                <div class="tiny muted mt-8" style="line-height:1.55">${esc(item.desc)}</div>
              </div>
            </div>`).join('')}
        </div>
      </div>

      <div class="card card--quiet" style="background:#FCFAF4;border-color:#EFE2C6">
        <div class="tiny" style="color:var(--gold);font-weight:700;letter-spacing:.08em">隐私说明</div>
        <p class="small muted mt-8">
          对话只用于回答你自己的问题，成绩与请假数据按学号校验；情绪相关的记录仅你本人与负责班主任可见。
          若出现自伤念头，请立即联系班主任或拨打当地心理援助热线。
        </p>
      </div>
    </div>
  </div>`;
}

function mountStudentAssistant(root) {
  const statusEl = root.querySelector('[data-agent-status]');
  const chat = mountChat(root.querySelector('[data-chat]'), {
    app: 'student',
    placeholder: '例如：帮我查一下这学期的成绩',
    // 助手离线时用学员自己的接口兜底，避免只回一句“未连接”而没有可用信息。
    fallback: async (text) => {
      const question = String(text || '');
      try {
        if (/成绩|分数|考了/.test(question)) {
          const scores = await studentApi.scores();
          if (!scores.length) return '你还没有成绩记录，等老师录入后这里就能看到。';
          return `你的成绩：\n${scores
            .map((item) => `- ${item.course_name}：${item.score}${item.semester ? `（${item.semester}）` : ''}`)
            .join('\n')}`;
        }
        if (/请假|病假|事假/.test(question)) {
          const leaves = await studentApi.leaves();
          if (!leaves.length) return '你还没有提交过请假申请，可以在「请假申请」页面提交。';
          return `你的请假记录：\n${leaves
            .slice(0, 5)
            .map((item) => `- ${String(item.start_time || '').slice(0, 10)} 至 ${String(item.end_time || '').slice(0, 10)}：${statusLabel('leave', item.status)}`)
            .join('\n')}`;
        }
        if (/反馈|投诉|建议/.test(question)) {
          const tickets = await studentApi.feedback();
          if (!tickets.length) return '你还没有提交过反馈，可以在「意见反馈」页面提交。';
          return `你的反馈进度：\n${tickets
            .slice(0, 5)
            .map((item) => `- 反馈 ${item.id}：${statusLabel('ticket', item.status)}${item.solution ? `，处理方案：${item.solution}` : ''}`)
            .join('\n')}`;
        }
      } catch {
        /* 接口也不可用时退回下面的统一说明 */
      }
      return '智能助手暂时未连接。成绩、请假、反馈可以在左侧对应页面查看；如果情况紧急，请直接联系班主任。';
    },
    onStatus: ({ online, identity }) => {
      if (!statusEl) return;
      statusEl.textContent = online ? `在线${identity ? `，${identity}` : ''}` : '助手暂未连接';
      statusEl.className = `badge ${online ? 'badge-ok' : 'badge-plain'}`;
    },
  });

  root.querySelector('[data-reset]')?.addEventListener('click', () => chat.reset());
  root.querySelectorAll('[data-ask]').forEach((button) => {
    button.addEventListener('click', () => chat.ask(button.dataset.ask));
  });
}

/* ------------------------------------------------------------------ 导出路由 */

const layout = 'app';

export const studentRoutes = [
  { path: '/student', title: '学习概览', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderStudentHome, mounted: mountStudentHome },
  { path: '/student/scores', title: '我的成绩', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderScores, mounted: mountScores },
  { path: '/student/leaves', title: '请假申请', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderLeaves, mounted: mountLeaves },
  { path: '/student/feedback', title: '我的反馈', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderFeedback, mounted: mountFeedback },
  { path: '/student/wellbeing', title: '情感树洞', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderWellbeing, mounted: mountWellbeing },
  { path: '/student/assistant', title: '智能助手', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderStudentAssistant, mounted: mountStudentAssistant },
];
