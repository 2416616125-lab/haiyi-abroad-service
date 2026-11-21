/**
 * 学员端页面：学习概览、成绩、请假、反馈与心理关怀。
 * 数据全部来自 /api/student/*，每个接口都只返回本人记录。
 */

import { studentApi } from '../core/api.js';
import {
  badge, bindSubmit, emptyState, esc, fmtDate, fmtDateTime, icon, lineChart,
  statusLabel, toast, fromNow, num,
} from '../core/ui.js';
import { render } from '../core/router.js';
import { mountChat } from '../core/chat.js';

const studentGuard = (user) => user && user.user_type === 'STUDENT';

/* ------------------------------------------------------------------ 概览 */

async function renderStudentHome(ctx) {
  const [scores, leaves, tickets, psych] = await Promise.all([
    studentApi.scores().catch(() => []),
    studentApi.leaves().catch(() => []),
    studentApi.feedback().catch(() => []),
    studentApi.psychProfile().catch(() => null),
  ]);

  const list = scores || [];
  const avg = list.length ? list.reduce((sum, item) => sum + Number(item.score || 0), 0) / list.length : 0;
  const pendingLeaves = (leaves || []).filter((item) => item.status === 'PENDING').length;
  const openTickets = (tickets || []).filter((item) => item.status !== 'RESOLVED').length;
  const emotionScore = psych?.emotion_score;
  const emotionTag = psych?.latest_emotion_tag || '暂无记录';

  const topScores = [...list].sort((a, b) => Number(b.score) - Number(a.score)).slice(0, 5);
  const history = (psych?.emotion_history || []).slice(-7).map((item, index, arr) => ({
    label: `${index + 1}`,
    values: [item.emotion_score || 0],
  }));

  return `
  <div class="page-head">
    <div>
      <h2>你好，${esc(ctx.user.real_name)}</h2>
      <p>这里是你的学习档案：成绩、请假与反馈都在这一页汇总。</p>
    </div>
    <a class="btn btn-sm" href="#/student/feedback">提交反馈</a>
  </div>

  <div class="tiles">
    <div class="tile tile--accent">
      <span class="label">${icon('chart', 14)} 成绩均分</span>
      <span class="value">${avg ? num(avg, 1) : '—'}<small>分</small></span>
      <span class="foot">共 ${list.length} 门课程记录</span>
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
    <div class="tile ${emotionScore !== undefined && emotionScore !== null && emotionScore < 50 ? 'tile--gold' : ''}">
      <span class="label">${icon('shield', 14)} 最近情绪评分</span>
      <span class="value">${emotionScore ?? '—'}<small>/100</small></span>
      <span class="foot">${esc(emotionTag)}</span>
    </div>
  </div>

  <div class="grid mt-24" style="grid-template-columns:1.35fr 1fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head">
        <div><h3>成绩分布</h3><p class="sub">按分数排序，满分 100</p></div>
        <a class="btn-link small" href="#/student/scores">全部成绩 ${icon('arrow', 14)}</a>
      </div>
      ${topScores.length ? `<div class="bars">
        ${topScores.map((item) => `
          <div class="bar-row">
            <span class="clip-2" style="font-size:12.5px">${esc(item.course_name)}</span>
            <span class="track"><span class="fill" style="width:${Math.min(100, Number(item.score))}%"></span></span>
            <span class="val">${num(item.score, 1)}</span>
          </div>`).join('')}
      </div>` : emptyState('暂无成绩记录', '成绩由班主任或任课老师录入')}
    </div>

    <div class="stack">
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

      <div class="card">
        <div class="card-head"><h3>心理关怀</h3><a class="btn-link small" href="#/student/wellbeing">去记录</a></div>
        <p class="small muted">情绪记录只用于班主任提供支持，不会对外公开。</p>
        ${history.length > 1 ? `<div class="mt-12">${lineChart(history, { height: 108, series: ['#12395B'] })}</div>`
          : `<div class="notice mt-12 small">还没有足够的情绪记录，写下今天的状态即可生成趋势。</div>`}
      </div>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ 成绩 */

async function renderScores() {
  const scores = await studentApi.scores().catch(() => []);
  const list = scores || [];
  const avg = list.length ? list.reduce((sum, item) => sum + Number(item.score || 0), 0) / list.length : 0;
  const best = list.reduce((top, item) => (!top || Number(item.score) > Number(top.score) ? item : top), null);
  const sorted = [...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

  return `
  <div class="page-head">
    <div><h2>我的成绩</h2><p>成绩由班主任或任课老师录入，如有疑问可在反馈中提出。</p></div>
  </div>

  <div class="tiles mb-24" style="grid-template-columns:repeat(3,minmax(0,1fr))">
    <div class="tile tile--accent">
      <span class="label">平均分</span>
      <span class="value">${list.length ? num(avg, 1) : '—'}</span>
      <span class="foot">${list.length} 条记录</span>
    </div>
    <div class="tile">
      <span class="label">最高分课程</span>
      <span class="value" style="font-size:19px">${best ? esc(best.course_name) : '—'}</span>
      <span class="foot">${best ? `${num(best.score, 1)} 分` : '暂无'}</span>
    </div>
    <div class="tile">
      <span class="label">最近录入</span>
      <span class="value" style="font-size:19px">${sorted[0] ? esc(sorted[0].semester || '—') : '—'}</span>
      <span class="foot">${sorted[0] ? `${esc(sorted[0].course_name)} · ${esc(fmtDate(sorted[0].created_at))}` : '暂无'}</span>
    </div>
  </div>

  <div class="grid" style="grid-template-columns:1fr 1.2fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>分数对照</h3><span class="badge badge-plain">满分 100</span></div>
      ${list.length ? `<div class="bars">
        ${[...list].sort((a, b) => Number(b.score) - Number(a.score)).map((item) => `
          <div class="bar-row">
            <span class="clip-2" style="font-size:12.5px">${esc(item.course_name)}</span>
            <span class="track"><span class="fill" style="width:${Math.min(100, Number(item.score))}%;background:${Number(item.score) >= 85 ? 'var(--ok)' : Number(item.score) >= 60 ? 'var(--navy)' : 'var(--danger)'}"></span></span>
            <span class="val">${num(item.score, 1)}</span>
          </div>`).join('')}
      </div>` : emptyState('暂无成绩记录')}
    </div>

    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>课程</th><th>分数</th><th>学期</th><th>录入时间</th></tr></thead>
        <tbody>
          ${sorted.length ? sorted.map((item) => `
            <tr>
              <td class="primary">${esc(item.course_name)}</td>
              <td class="num"><b>${num(item.score, 1)}</b></td>
              <td>${esc(item.semester || '—')}</td>
              <td class="muted">${esc(fmtDate(item.created_at))}</td>
            </tr>`).join('') : `<tr><td colspan="4">${emptyState('暂无成绩')}</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ 请假 */

async function renderLeaves() {
  const leaves = await studentApi.leaves().catch(() => []);
  return `
  <div class="page-head">
    <div><h2>请假申请</h2><p>提交后自动流转到你的班主任，审批结果会更新在下方的记录里。</p></div>
  </div>

  <div class="grid" style="grid-template-columns:1fr 1.15fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>发起申请</h3><p class="sub">时间可先留空，由班主任根据说明确认</p></div>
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
            </div>`).join('')}
        </div>` : emptyState('还没有提交过请假申请')}
      </div>
    </div>
  </div>`;
}

function mountLeaves(root) {
  const form = root.querySelector('[data-leave-form]');
  bindSubmit(form, async (values) => {
    if (values.start_time && values.end_time && values.start_time > values.end_time) {
      throw new Error('结束时间不能早于开始时间');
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

async function renderFeedback() {
  const tickets = await studentApi.feedback().catch(() => []);
  return `
  <div class="page-head">
    <div><h2>反馈与投诉</h2><p>提交后生成工单，班主任处理完毕会填写处理方案并通知你。</p></div>
  </div>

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
          <div class="form-actions"><button class="btn" type="submit">提交工单</button></div>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3>我的工单</h3><span class="badge badge-plain">${(tickets || []).length} 条</span></div>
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
      </div>` : emptyState('还没有提交过反馈')}
    </div>
  </div>`;
}

function mountFeedback(root) {
  const form = root.querySelector('[data-feedback-form]');
  bindSubmit(form, async (values) => {
    await studentApi.submitFeedback({ content: values.content, detail: values.detail || null });
    toast('反馈已提交');
    await render();
  });
}

/* ------------------------------------------------------------------ 心理关怀 */

function renderWellbeing() {
  return `
  <div class="page-head">
    <div><h2>心理关怀</h2><p>记录当下的状态，系统会识别情绪趋势；出现高风险信号时班主任会主动联系你。</p></div>
  </div>

  <div class="grid" style="grid-template-columns:1fr 1fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>写下今天的状态</h3><p class="sub">不需要写得很正式，想到什么写什么</p></div>
      <form data-wellbeing-form>
        <div class="stack" style="gap:14px">
          <div class="field">
            <label for="wb-text">今天的感受 *</label>
            <textarea class="textarea" id="wb-text" name="text" required maxlength="5000" style="min-height:150px"
              placeholder="例如：最近作业很多，晚上总是睡不着，有点担心跟不上进度"></textarea>
          </div>
          <div class="notice small">你的记录只有你本人和负责你的班主任可见。若出现自伤念头，请立即联系班主任或拨打当地心理援助热线。</div>
          <div class="form-actions"><button class="btn" type="submit">完成记录</button></div>
        </div>
      </form>
      <div class="mt-20" data-assess-result></div>
    </div>

    <div class="stack">
      <div class="card" data-profile-card>
        <div class="card-head"><h3>我的情绪画像</h3><span class="badge badge-plain">仅本人与班主任可见</span></div>
        <div class="skeleton" style="height:140px"></div>
      </div>
      <div class="card card--quiet" style="background:#FCFAF4;border-color:#EFE2C6">
        <div class="row-between" style="gap:14px;align-items:flex-start">
          <div>
            <b class="small">想找个人说说？</b>
            <p class="tiny muted mt-8" style="line-height:1.55">
              智能助手可以陪你梳理当下的状态；出现高风险信号时，班主任会主动联系你。
            </p>
          </div>
          <a class="btn btn-sm" href="#/student/assistant" style="flex:none">去聊聊</a>
        </div>
      </div>
    </div>
  </div>`;
}

function scoreColor(score) {
  if (score >= 75) return 'var(--ok)';
  if (score >= 50) return 'var(--gold)';
  return 'var(--danger)';
}

function renderProfile(profile) {
  const history = (profile?.emotion_history || []).slice(-8).reverse();
  const latest = profile?.latest_emotion_tag;
  const score = profile?.emotion_score;
  const points = [...history].reverse().map((item, index) => ({ label: `${index + 1}`, values: [item.emotion_score || 0] }));

  return `
    <div class="card-head"><h3>我的情绪画像</h3><span class="badge badge-plain">仅本人与班主任可见</span></div>
    ${latest ? `
      <div class="row" style="gap:20px;align-items:center">
        <div style="position:relative;flex:none">
          <svg width="112" height="112" viewBox="0 0 112 112">
            <circle cx="56" cy="56" r="46" fill="none" stroke="#F1EFE9" stroke-width="12"/>
            <circle cx="56" cy="56" r="46" fill="none" stroke="${scoreColor(score || 0)}" stroke-width="12"
              stroke-linecap="round" stroke-dasharray="${((score || 0) / 100 * 2 * Math.PI * 46).toFixed(1)} ${(2 * Math.PI * 46).toFixed(1)}"
              transform="rotate(-90 56 56)"/>
            <text x="56" y="54" text-anchor="middle" font-size="24" font-family="Songti SC,serif" fill="#12395B">${score ?? '—'}</text>
            <text x="56" y="72" text-anchor="middle" font-size="10" fill="#8A959D">情绪评分</text>
          </svg>
        </div>
        <div class="stack grow" style="gap:6px">
          <div class="row" style="gap:8px"><span class="badge badge-plain">最近标签</span><b>${esc(latest)}</b></div>
          <div class="small muted">最近记录：${esc(fromNow(profile.last_interaction_at))}</div>
          <div class="small muted">共 ${history.length} 次记录</div>
        </div>
      </div>
      ${points.length > 1 ? `<div class="mt-16">${lineChart(points, { height: 116, series: ['#12395B'] })}</div>` : ''}
      <div class="mt-16">
        <div class="tiny muted mb-8">历史记录</div>
        <div class="timeline">
          ${history.map((item) => `
            <div class="timeline-item">
              <div class="when">${esc(fmtDateTime(item.occurred_at))}</div>
              <div class="row" style="gap:8px;margin-top:3px">
                <span class="small">${esc(item.emotion_tag)}</span>
                ${badge('risk', item.risk_level)}
                <span class="small muted">${item.emotion_score} 分</span>
              </div>
            </div>`).join('')}
        </div>
      </div>
    ` : `<div class="empty">
      ${icon('shield', 30)}
      <div>还没有情绪记录</div>
      <div class="tiny mt-8" style="color:#A9B1B7">完成左侧的一次记录后，这里会生成你的情绪趋势</div>
    </div>`}`;
}

async function mountWellbeing(root) {
  const card = root.querySelector('[data-profile-card]');
  const loadProfile = async () => {
    try {
      const profile = await studentApi.psychProfile();
      card.innerHTML = renderProfile(profile);
    } catch (error) {
      card.innerHTML = `<div class="empty">${esc(error.message)}</div>`;
    }
  };
  loadProfile();

  bindSubmit(root.querySelector('[data-wellbeing-form]'), async (values) => {
    const result = await studentApi.assess(values.text);
    const box = root.querySelector('[data-assess-result]');
    box.innerHTML = `<div class="notice small ${result.alerted ? '' : 'notice--info'}">
      <div>
        <b>本次识别：${esc(result.emotion_tag)}（${result.emotion_score} 分，${esc(statusLabel('risk', result.risk_level))}）</b>
        <p class="mt-8">${esc(result.message)}</p>
      </div>
    </div>`;
    toast('已记录本次状态');
    await loadProfile();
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
  { icon: 'calendar', title: '请假与反馈', desc: '说明事由后提交请假，查工单处理进度' },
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
    onStatus: ({ online, identity }) => {
      if (!statusEl) return;
      statusEl.textContent = online ? `Dify 智能体 · ${identity || '学员'}` : '助手未连接';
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
  { path: '/student', title: '学习概览', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderStudentHome },
  { path: '/student/scores', title: '我的成绩', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderScores },
  { path: '/student/leaves', title: '请假申请', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderLeaves, mounted: mountLeaves },
  { path: '/student/feedback', title: '反馈工单', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderFeedback, mounted: mountFeedback },
  { path: '/student/wellbeing', title: '心理关怀', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderWellbeing, mounted: mountWellbeing },
  { path: '/student/assistant', title: '智能助手', layout, requiresAuth: true, allow: studentGuard, denyTo: '/login', render: renderStudentAssistant, mounted: mountStudentAssistant },
];
