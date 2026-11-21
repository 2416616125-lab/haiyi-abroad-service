/**
 * 员工端页面。
 *
 * 角色差异在同一套页面内体现：
 * - 顾问（ADVISOR）：客户线索、日报、指令助手；
 * - 班主任（CLASS_TEACHER）：学生事务、心理预警、日报、指令助手；
 * - 领导（LEADER）：以上部分能力之外，额外拥有团队看板与日报汇总。
 * 后端仍会按角色和数据范围二次校验，前端隐藏入口只是体验层。
 */

import { employeeApi, leaderApi } from '../core/api.js';
import { badge, bindSubmit, delegate, donutChart, emptyState, esc, fmtDate, fmtDateShort, fmtDateTime,
  icon, lineChart, num, openModal, ROLE_LABEL, statusLabel, toast, todayISO,
} from '../core/ui.js';
import { render } from '../core/router.js';
import { mountChat } from '../core/chat.js';

const hasRole = (user, code) => (user?.roles || []).includes(code);
const isLeader = (user) => hasRole(user, 'LEADER');
const isTeacher = (user) => hasRole(user, 'CLASS_TEACHER');
const isAdvisor = (user) => ['ADVISOR', 'LEADER', 'ADMIN'].some((code) => hasRole(user, code));
const employeeGuard = (user) => user && user.user_type === 'EMPLOYEE';

function roleSummary(user) {
  const parts = [];
  if (hasRole(user, 'ADMIN')) parts.push('管理员');
  if (hasRole(user, 'LEADER')) parts.push('部门负责人');
  if (hasRole(user, 'CLASS_TEACHER')) parts.push('班主任');
  if (hasRole(user, 'ADVISOR')) parts.push('顾问');
  return parts.join(' · ') || '员工';
}

/* ------------------------------------------------------------------ 工作台 */

async function renderWorkbench(ctx) {
  const user = ctx.user;
  const tasks = [];
  const tiles = [];

  const [myReports, overview] = await Promise.all([
    employeeApi.dailyReports({ employee_id: user.id, report_date: todayISO() }).catch(() => []),
    isLeader(user) ? leaderApi.overview().catch(() => null) : Promise.resolve(null),
  ]);

  const reportedToday = (myReports || []).length > 0;

  if (isTeacher(user)) {
    const [leaves, tickets, alerts] = await Promise.all([
      employeeApi.leaves({ status: 'PENDING' }).catch(() => []),
      employeeApi.tickets({ status: 'PENDING' }).catch(() => []),
      employeeApi.alerts('OPEN').catch(() => []),
    ]);
    tiles.push(
      { label: '待审批请假', value: (leaves || []).length, unit: '条', foot: '班主任负责范围内', href: '/employee/students' },
      { label: '待处理反馈', value: (tickets || []).length, unit: '条', foot: '含未分配方案工单', href: '/employee/students' },
      { label: '待介入预警', value: (alerts || []).length, unit: '条', foot: '心理风险需人工确认', href: '/employee/alerts' },
    );
    (leaves || []).slice(0, 4).forEach((item) => tasks.push({
      title: `请假待审批 #${item.id}`,
      desc: item.reason,
      tag: ['待审批', 'badge-warn'],
      href: '/employee/students',
    }));
    (alerts || []).slice(0, 3).forEach((item) => tasks.push({
      title: `心理预警 #${item.id} · ${statusLabel('risk', item.risk_level)}`,
      desc: item.trigger_reason,
      tag: ['需介入', 'badge-danger'],
      href: '/employee/alerts',
    }));
  }

  if (isAdvisor(user)) {
    const leads = await employeeApi.leads().catch(() => []);
    const list = leads || [];
    const following = list.filter((item) => ['NEW', 'FOLLOWING_UP'].includes(item.status));
    tiles.push(
      { label: '我的线索', value: list.length, unit: '条', foot: '可访问范围内的线索', href: '/employee/crm' },
      { label: '待跟进', value: following.length, unit: '条', foot: '新线索与跟进中', href: '/employee/crm' },
    );
    following.slice(0, 4).forEach((item) => tasks.push({
      title: `跟进客户 · ${item.customer_name}`,
      desc: item.background_info || '暂无背景说明',
      tag: [statusLabel('lead', item.status), 'badge-info'],
      href: '/employee/crm',
    }));
  }

  if (isLeader(user) && overview) {
    tiles.push(
      { label: '团队人数', value: overview.team_size, unit: '人', foot: overview.department_name || '未归属部门', href: '/employee/team' },
      { label: '今日日报', value: `${overview.reported_today}/${overview.team_size}`, unit: '', foot: `未提交 ${overview.reports_missing_today} 人`, href: '/employee/reports/team' },
    );
  }

  tiles.push({
    label: '今日日报',
    value: reportedToday ? '已提交' : '未提交',
    unit: '',
    foot: reportedToday ? '点击可继续补充' : '今天的工作记录还没写',
    href: '/employee/reports',
    accent: !reportedToday,
  });

  const quickLinks = [
    isAdvisor(user) ? { href: '/employee/crm', icon: 'target', title: '客户线索', desc: '录入、跟进与状态流转' } : null,
    isTeacher(user) ? { href: '/employee/students', icon: 'users', title: '学生事务', desc: '请假审批、反馈处理、成绩录入' } : null,
    isTeacher(user) ? { href: '/employee/alerts', icon: 'shield', title: '心理预警', desc: '查看待介入风险并记录处置' } : null,
    isLeader(user) ? { href: '/employee/team', icon: 'chart', title: '团队看板', desc: '部门线索、日报与成员进度' } : null,
    { href: '/employee/reports', icon: 'file', title: '我的日报', desc: '记录当日进展与明日计划' },
    { href: '/employee/assistant', icon: 'spark', title: '指令助手', desc: '用一句话完成查询与审批' },
  ].filter(Boolean);

  return `
  <div class="page-head">
    <div>
      <h2>${esc(greeting())}，${esc(user.real_name)}</h2>
      <p>${esc(roleSummary(user))}${overview?.department_name ? ` · ${esc(overview.department_name)}` : ''} · ${esc(fmtDate(todayISO()))} ${esc(weekdayName())}</p>
    </div>
    <div class="row" style="gap:8px">
      <a class="btn btn-ghost btn-sm" href="#/employee/assistant">${icon('spark', 15)} 指令助手</a>
      <a class="btn btn-sm" href="#/employee/reports">写今日日报</a>
    </div>
  </div>

  <div class="tiles">
    ${tiles.map((tile) => `
      <a class="tile ${tile.accent ? 'tile--gold' : ''}" href="#${tile.href}" style="text-decoration:none;color:inherit">
        <span class="label">${esc(tile.label)}</span>
        <span class="value" style="font-size:${String(tile.value).length > 4 ? '20px' : '30px'}">${esc(tile.value)}${tile.unit ? `<small>${esc(tile.unit)}</small>` : ''}</span>
        <span class="foot">${esc(tile.foot)}</span>
      </a>`).join('')}
  </div>

  <div class="grid mt-24" style="grid-template-columns:1.3fr 1fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head">
        <div><h3>待办事项</h3><p class="sub">按优先级排列，处理完成后会自动消失</p></div>
        <span class="badge badge-plain">${tasks.length} 项</span>
      </div>
      ${tasks.length ? `<div class="stack" style="gap:0">
        ${tasks.map((task, index) => `
          <a href="#${task.href}" style="display:flex;gap:14px;align-items:flex-start;padding:14px 0;${index ? 'border-top:1px solid var(--line-soft)' : ''}">
            <span class="badge ${task.tag[1]} badge-dot" style="margin-top:2px">${esc(task.tag[0])}</span>
            <span class="grow">
              <span style="font-size:13.8px;font-weight:600;display:block">${esc(task.title)}</span>
              <span class="small muted clip-2" style="display:block;margin-top:2px">${esc(task.desc)}</span>
            </span>
            ${icon('arrow', 15)}
          </a>`).join('')}
      </div>` : `<div class="empty">${icon('check', 26)}<div>暂时没有待办，保持这个节奏</div></div>`}
    </div>

    <div class="stack">
      <div class="card">
        <div class="card-head"><h3>快捷入口</h3></div>
        <div class="stack" style="gap:8px">
          ${quickLinks.map((link) => `
            <a href="#${link.href}" class="row" style="gap:12px;padding:10px;border-radius:10px;border:1px solid var(--line-soft)">
              <span style="width:34px;height:34px;border-radius:9px;background:var(--navy-tint);color:var(--navy);display:grid;place-items:center;flex:none">${icon(link.icon, 17)}</span>
              <span class="grow">
                <b style="font-size:13.5px;display:block">${esc(link.title)}</b>
                <span class="tiny muted">${esc(link.desc)}</span>
              </span>
              ${icon('arrow', 14)}
            </a>`).join('')}
        </div>
      </div>

      ${isLeader(user) && overview ? `
      <div class="card">
        <div class="card-head"><h3>部门线索</h3><a class="btn-link small" href="#/employee/team">看板</a></div>
        ${donutChart([
          { label: '新线索', value: overview.lead_new, color: '#21618C' },
          { label: '跟进中', value: overview.lead_following_up, color: '#B58A3F' },
          { label: '已签约', value: overview.lead_signed, color: '#1E7550' },
          { label: '已流失', value: overview.lead_lost, color: '#D8D3C6' },
        ], { size: 116, thickness: 13 })}
      </div>` : ''}
    </div>
  </div>`;
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function weekdayName() {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date().getDay()];
}

/* ------------------------------------------------------------------ 客户线索 */

const LEAD_STATUS = [
  ['', '全部'],
  ['NEW', '新线索'],
  ['FOLLOWING_UP', '跟进中'],
  ['SIGNED', '已签约'],
  ['LOST', '已流失'],
];

async function renderCrm(ctx) {
  const status = ctx.query.status || '';
  const keyword = ctx.query.q || '';
  const leads = await employeeApi.leads({ status, keyword }).catch((error) => {
    if (error.status === 403) return [];
    throw error;
  });
  const list = leads || [];

  return `
  <div class="page-head">
    <div><h2>客户线索</h2><p>可访问范围由角色决定：顾问看本人线索，领导看本部门线索。</p></div>
    <button class="btn btn-sm" type="button" data-new-lead>${icon('plus', 15)} 录入线索</button>
  </div>

  <div class="card" style="padding:16px 20px">
    <div class="row-between" style="flex-wrap:wrap;gap:12px">
      <div class="row" style="gap:8px;flex-wrap:wrap" data-status-list>
        ${LEAD_STATUS.map(([value, label]) => `
          <button class="chip ${status === value ? 'is-active' : ''}" type="button" data-status="${value}">${label}</button>`).join('')}
      </div>
      <div class="row" style="gap:8px">
        <input class="input" style="width:220px" placeholder="搜索客户姓名 / 电话" data-keyword value="${esc(keyword)}">
        <button class="btn btn-ghost btn-sm" type="button" data-search>${icon('search', 15)} 筛选</button>
      </div>
    </div>
  </div>

  <div class="table-wrap mt-16">
    <table class="data">
      <thead>
        <tr><th>客户</th><th>联系方式</th><th>来源背景</th><th>状态</th><th>更新时间</th><th style="text-align:right">操作</th></tr>
      </thead>
      <tbody>
        ${list.length ? list.map((lead) => `
          <tr>
            <td class="primary">${esc(lead.customer_name)}</td>
            <td class="mono">${esc(lead.contact_phone || lead.contact_email || '—')}</td>
            <td class="muted clip-2" style="max-width:280px">${esc(lead.background_info || '—')}</td>
            <td>${badge('lead', lead.status)}</td>
            <td class="muted nowrap">${esc(fmtDate(lead.updated_at))}</td>
            <td><div class="actions"><button class="btn btn-ghost btn-xs" type="button" data-lead="${lead.id}">跟进详情</button></div></td>
          </tr>`).join('') : `<tr><td colspan="6">${emptyState('当前筛选条件下没有线索', '点右上角「录入线索」新增一条')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountCrm(root, ctx) {
  const goFilter = (nextStatus, nextKeyword) => {
    const params = new URLSearchParams();
    if (nextStatus) params.set('status', nextStatus);
    if (nextKeyword) params.set('q', nextKeyword);
    const query = params.toString();
    window.location.hash = `/employee/crm${query ? `?${query}` : ''}`;
  };

  root.querySelector('[data-status-list]').addEventListener('click', (event) => {
    const button = event.target.closest('[data-status]');
    if (button) goFilter(button.dataset.status, root.querySelector('[data-keyword]').value.trim());
  });

  const search = () => goFilter(
    root.querySelector('[data-status].is-active')?.dataset.status || '',
    root.querySelector('[data-keyword]').value.trim(),
  );
  root.querySelector('[data-search]').addEventListener('click', search);
  root.querySelector('[data-keyword]').addEventListener('keydown', (event) => { if (event.key === 'Enter') search(); });

  root.querySelector('[data-new-lead]').addEventListener('click', openLeadCreate);

  delegate(root, 'click', '[data-lead]', async (button) => {
    try {
      const lead = await employeeApi.lead(button.dataset.lead);
      openLeadDetail(lead);
    } catch (error) {
      toast(error.message, 'err');
    }
  });
}

function openLeadCreate() {
  openModal({
    title: '录入意向客户',
    subtitle: '录入后可继续补充跟进记录',
    body: `<form data-lead-form>
      <div class="form-grid">
        <div class="field">
          <label for="ld-name">客户姓名 *</label>
          <input class="input" id="ld-name" name="customer_name" required maxlength="150">
        </div>
        <div class="field">
          <label for="ld-phone">联系电话</label>
          <input class="input" id="ld-phone" name="contact_phone" maxlength="40">
        </div>
        <div class="field span-2">
          <label for="ld-email">邮箱</label>
          <input class="input" id="ld-email" name="contact_email" maxlength="254">
        </div>
        <div class="field span-2">
          <label for="ld-info">背景与意向</label>
          <textarea class="textarea" id="ld-info" name="background_info" maxlength="5000"
            placeholder="例如：孩子高二在读，关注新加坡本科路径，预算 30 万内"></textarea>
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>保存线索</button>`,
    onMount(root, close) {
      const form = root.querySelector('[data-lead-form]');
      root.querySelector('[data-cancel]').addEventListener('click', close);
      root.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        await employeeApi.createLead({
          customer_name: values.customer_name,
          contact_phone: values.contact_phone || null,
          contact_email: values.contact_email || null,
          background_info: values.background_info || null,
        });
        close();
        toast('线索已录入');
        await render();
      });
      root.querySelector('#ld-name').focus();
    },
  });
}

function openLeadDetail(lead) {
  const followUps = lead.follow_ups || [];
  openModal({
    title: lead.customer_name,
    subtitle: `线索 #${lead.id} · ${statusLabel('lead', lead.status)}`,
    wide: true,
    body: `
      <div class="def-list">
        <dt>联系电话</dt><dd class="mono">${esc(lead.contact_phone || '—')}</dd>
        <dt>邮箱</dt><dd>${esc(lead.contact_email || '—')}</dd>
        <dt>背景说明</dt><dd>${esc(lead.background_info || '—')}</dd>
        <dt>创建时间</dt><dd>${esc(fmtDateTime(lead.created_at))}</dd>
      </div>

      <hr class="divider mt-20 mb-16">

      <div class="row-between mb-12">
        <h4 style="font-size:14.5px">跟进记录</h4>
        <span class="badge badge-plain">${followUps.length} 条</span>
      </div>
      ${followUps.length ? `<div class="timeline">
        ${followUps.map((item) => `
          <div class="timeline-item">
            <div class="when">${esc(fmtDateTime(item.follow_up_at))}</div>
            <div class="what">${esc(item.content)}</div>
            ${item.next_action_at ? `<div class="tiny muted mt-8">下次行动：${esc(fmtDate(item.next_action_at))}</div>` : ''}
          </div>`).join('')}
      </div>` : `<div class="notice small">还没有跟进记录，添加第一条方便交接与回顾。</div>`}

      <form class="mt-20" data-follow-form>
        <div class="field">
          <label for="fu-content">新增跟进</label>
          <textarea class="textarea" id="fu-content" name="content" required maxlength="5000" placeholder="本次沟通内容与客户反馈"></textarea>
        </div>
        <div class="form-grid mt-12">
          <div class="field">
            <label for="fu-next">下次行动时间</label>
            <input class="input" id="fu-next" name="next_action_at" type="datetime-local">
          </div>
          <div class="field">
            <label for="fu-status">变更状态</label>
            <select class="select" id="fu-status" name="status">
              <option value="">保持不变</option>
              <option value="FOLLOWING_UP">跟进中</option>
              <option value="SIGNED">已签约</option>
              <option value="LOST">已流失</option>
            </select>
          </div>
        </div>
        <div class="form-actions">
          <button class="btn btn-sm" type="submit">保存跟进</button>
        </div>
      </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-close>关闭</button>`,
    onMount(root, close) {
      root.querySelector('[data-close]').addEventListener('click', close);
      bindSubmit(root.querySelector('[data-follow-form]'), async (values) => {
        await employeeApi.addFollowUp(lead.id, {
          content: values.content,
          next_action_at: values.next_action_at || null,
        });
        if (values.status && values.status !== lead.status) {
          await employeeApi.updateLeadStatus(lead.id, values.status, '员工在跟进记录中更新状态');
        }
        close();
        toast('跟进记录已保存');
        await render();
      });
    },
  });
}

/* ------------------------------------------------------------------ 学生事务 */

async function renderStudents(ctx) {
  const tab = ctx.query.tab || 'leaves';
  const [students, leaves, tickets] = await Promise.all([
    employeeApi.students().catch(() => []),
    employeeApi.leaves().catch(() => []),
    employeeApi.tickets().catch(() => []),
  ]);
  const nameOf = (studentId) => (students || []).find((item) => item.student_id === studentId)?.real_name || `学生 #${studentId}`;
  const pendingLeaves = (leaves || []).filter((item) => item.status === 'PENDING');
  const openTickets = (tickets || []).filter((item) => item.status !== 'RESOLVED');

  const tabs = [
    ['leaves', `请假审批${pendingLeaves.length ? ` (${pendingLeaves.length})` : ''}`],
    ['tickets', `反馈工单${openTickets.length ? ` (${openTickets.length})` : ''}`],
    ['scores', '成绩录入'],
  ];

  return `
  <div class="page-head">
    <div><h2>学生事务</h2><p>只显示你作为班主任负责的学生，其他学生的记录不会出现在这里。</p></div>
    <span class="badge badge-plain">负责学生 ${(students || []).length} 人</span>
  </div>

  <div class="card mb-16" style="padding:14px 18px">
    <div class="row-between" style="flex-wrap:wrap;gap:10px">
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <span class="tiny muted" style="margin-right:2px">负责学生</span>
        ${(students || []).length
          ? students.map((item) => `<span class="tag">${esc(item.real_name)}${item.student_number ? ` · ${esc(item.student_number)}` : ''}</span>`).join('')
          : '<span class="tiny muted">暂无负责关系，请联系管理员配置</span>'}
      </div>
      <span class="tiny muted">${(students || []).length} 人</span>
    </div>
  </div>

  <div class="row mb-16" style="gap:8px;flex-wrap:wrap" data-tab-list>
    ${tabs.map(([key, label]) => `
      <button class="chip ${tab === key ? 'is-active' : ''}" type="button" data-tab="${key}">${esc(label)}</button>`).join('')}
  </div>

  ${tab === 'leaves' ? renderLeavesTab(leaves || [], nameOf) : ''}
  ${tab === 'tickets' ? renderTicketsTab(tickets || [], nameOf) : ''}
  ${tab === 'scores' ? renderScoresTab(students || []) : ''}`;
}

function renderLeavesTab(leaves, nameOf) {
  return `<div class="table-wrap">
    <table class="data">
      <thead><tr><th>学生</th><th>事由</th><th>请假时段</th><th>提交时间</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${leaves.length ? leaves.map((item) => `
          <tr>
            <td class="primary">${esc(nameOf(item.student_id))}</td>
            <td class="clip-2" style="max-width:240px">${esc(item.reason)}</td>
            <td class="muted nowrap">${esc(fmtDate(item.start_time))} → ${esc(fmtDate(item.end_time))}</td>
            <td class="muted nowrap">${esc(fmtDateShort(item.created_at))}</td>
            <td>${badge('leave', item.status)}</td>
            <td><div class="actions">
              ${item.status === 'PENDING'
                ? `<button class="btn btn-sm" type="button" data-approve="${item.id}">审批</button>`
                : `<span class="tiny muted">${esc(item.approval_note || '已处理')}</span>`}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="6">${emptyState('暂无请假记录')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function renderTicketsTab(tickets, nameOf) {
  return `<div class="stack">
    ${tickets.length ? tickets.map((item) => `
      <div class="card">
        <div class="row-between mb-8">
          <div class="row" style="gap:10px">
            <span class="avatar avatar--ghost" style="width:30px;height:30px;font-size:12px">${esc(nameOf(item.student_id).slice(0, 1))}</span>
            <div>
              <b style="font-size:14px">${esc(item.content)}</b>
              <div class="tiny muted">${esc(nameOf(item.student_id))} · 工单 #${item.id} · ${esc(fmtDateTime(item.created_at))}</div>
            </div>
          </div>
          ${badge('ticket', item.status)}
        </div>
        ${item.detail ? `<p class="small muted">${esc(item.detail)}</p>` : ''}
        ${item.solution ? `<div class="notice small mt-12" style="background:var(--ok-bg);border-color:#CDE7DA;color:#1B5E43">处理方案：${esc(item.solution)}</div>` : ''}
        <div class="row mt-16" style="gap:8px;justify-content:flex-end">
          ${item.status !== 'RESOLVED'
            ? `<button class="btn btn-ghost btn-sm" type="button" data-resolve="${item.id}">填写处理方案</button>`
            : `<button class="btn btn-ghost btn-sm" type="button" data-notify="${item.id}" ${item.is_notified ? 'disabled' : ''}>${item.is_notified ? '已通知学生' : '标记已通知'}</button>`}
        </div>
      </div>`).join('') : `<div class="card">${emptyState('暂无反馈工单')}</div>`}
  </div>`;
}

function renderScoresTab(students) {
  return `<div class="grid" style="grid-template-columns:380px 1fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>录入成绩</h3><p class="sub">分数范围 0–100</p></div>
      <form data-score-form>
        <div class="stack" style="gap:14px">
          <div class="field">
            <label for="sc-student">学生 *</label>
            <select class="select" id="sc-student" name="student_id" required>
              <option value="">请选择学生</option>
              ${students.map((item) => `<option value="${item.student_id}">${esc(item.real_name)}${item.student_number ? `（${esc(item.student_number)}）` : ''}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="sc-course">课程名称 *</label>
            <input class="input" id="sc-course" name="course_name" required maxlength="200" placeholder="例如：雅思听力">
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="sc-score">分数 *</label>
              <input class="input" id="sc-score" name="score" type="number" min="0" max="100" step="0.5" required>
            </div>
            <div class="field">
              <label for="sc-semester">学期</label>
              <input class="input" id="sc-semester" name="semester" maxlength="100" placeholder="2026秋">
            </div>
          </div>
          <div class="form-actions"><button class="btn btn-sm" type="submit">保存成绩</button></div>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3>学生成绩</h3><span class="badge badge-plain" data-score-student>未选择</span></div>
      <div data-score-list>${emptyState('先在左侧选择学生', '选择后会显示该学生的成绩记录')}</div>
    </div>
  </div>`;
}

function mountStudents(root) {
  root.querySelector('[data-tab-list]').addEventListener('click', (event) => {
    const button = event.target.closest('[data-tab]');
    if (!button) return;
    const next = button.dataset.tab;
    window.location.hash = `/employee/students${next === 'leaves' ? '' : `?tab=${next}`}`;
  });

  delegate(root, 'click', '[data-approve]', (button) => openDecision(button.dataset.approve));
  delegate(root, 'click', '[data-resolve]', (button) => openResolve(button.dataset.resolve));
  delegate(root, 'click', '[data-notify]', async (button) => {
    try {
      await employeeApi.markNotified(button.dataset.notify);
      toast('已标记通知学生');
      await render();
    } catch (error) {
      toast(error.message, 'err');
    }
  });

  const scoreForm = root.querySelector('[data-score-form]');
  if (scoreForm) {
    const studentSelect = scoreForm.querySelector('[name="student_id"]');
    const listBox = root.querySelector('[data-score-list]');
    const labelBox = root.querySelector('[data-score-student]');

    const loadScores = async () => {
      const studentId = studentSelect.value;
      if (!studentId) {
        labelBox.textContent = '未选择';
        listBox.innerHTML = emptyState('先在左侧选择学生');
        return;
      }
      labelBox.textContent = studentSelect.selectedOptions[0].textContent;
      listBox.innerHTML = `<div class="skeleton" style="height:120px"></div>`;
      try {
        const scores = await employeeApi.scores(studentId);
        listBox.innerHTML = (scores || []).length ? `<div class="table-wrap">
          <table class="data">
            <thead><tr><th>课程</th><th>分数</th><th>学期</th><th>录入时间</th></tr></thead>
            <tbody>
              ${scores.map((item) => `<tr>
                <td class="primary">${esc(item.course_name)}</td>
                <td class="num"><b>${num(item.score, 1)}</b></td>
                <td>${esc(item.semester || '—')}</td>
                <td class="muted">${esc(fmtDate(item.created_at))}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>` : emptyState('该学生还没有成绩记录');
      } catch (error) {
        listBox.innerHTML = `<div class="notice">${esc(error.message)}</div>`;
      }
    };
    studentSelect.addEventListener('change', loadScores);

    bindSubmit(scoreForm, async (values) => {
      await employeeApi.createScore({
        student_id: Number(values.student_id),
        course_name: values.course_name,
        score: Number(values.score),
        semester: values.semester || null,
      });
      toast('成绩已保存');
      scoreForm.reset();
      await render();
    });
  }
}

function openDecision(leaveId) {
  openModal({
    title: '审批请假申请',
    subtitle: `申请编号 #${leaveId}`,
    body: `<form data-decision-form>
      <div class="field">
        <label for="dc-note">审批意见</label>
        <textarea class="textarea" id="dc-note" name="note" maxlength="1000" placeholder="例如：已核实，准假；或说明驳回原因"></textarea>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-reject>驳回</button>
             <button class="btn btn-sm" type="button" data-approve-submit>通过</button>`,
    onMount(root, close) {
      const submit = async (approved) => {
        const note = root.querySelector('#dc-note').value.trim();
        try {
          await employeeApi.decideLeave(leaveId, approved, note);
          close();
          toast(approved ? '已通过该请假申请' : '已驳回该请假申请');
          await render();
        } catch (error) {
          toast(error.message, 'err');
        }
      };
      root.querySelector('[data-approve-submit]').addEventListener('click', () => submit(true));
      root.querySelector('[data-reject]').addEventListener('click', () => submit(false));
    },
  });
}

function openResolve(ticketId) {
  openModal({
    title: '填写处理方案',
    subtitle: `工单 #${ticketId}`,
    body: `<form data-resolve-form>
      <div class="field">
        <label for="rs-solution">处理方案 *</label>
        <textarea class="textarea" id="rs-solution" name="solution" required maxlength="5000"
          placeholder="说明处理过程与结果，学生端会看到这段内容"></textarea>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>提交并解决</button>`,
    onMount(root, close) {
      const form = root.querySelector('[data-resolve-form]');
      root.querySelector('[data-cancel]').addEventListener('click', close);
      root.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        await employeeApi.resolveTicket(ticketId, values.solution);
        close();
        toast('工单已解决');
        await render();
      });
    },
  });
}

/* ------------------------------------------------------------------ 心理预警 */

async function renderAlerts(ctx) {
  const status = ctx.query.status || '';
  const [alerts, students] = await Promise.all([
    employeeApi.alerts(status).catch(() => []),
    employeeApi.students().catch(() => []),
  ]);
  const nameOf = (id) => (students || []).find((item) => item.student_id === id)?.real_name || `学生 #${id}`;
  const list = alerts || [];
  const open = list.filter((item) => item.status === 'OPEN').length;

  return `
  <div class="page-head">
    <div>
      <h2>心理预警</h2>
      <p>系统根据情绪记录触发预警。介入时请以关怀为主，处置说明会留档。</p>
    </div>
    <div class="row" style="gap:8px">
      <select class="select" style="width:150px;height:36px" data-alert-status>
        <option value="" ${status === '' ? 'selected' : ''}>全部状态</option>
        <option value="OPEN" ${status === 'OPEN' ? 'selected' : ''}>待介入</option>
        <option value="FOLLOWING_UP" ${status === 'FOLLOWING_UP' ? 'selected' : ''}>跟进中</option>
        <option value="RESOLVED" ${status === 'RESOLVED' ? 'selected' : ''}>已解除</option>
      </select>
    </div>
  </div>

  ${open ? `<div class="notice mb-16">${icon('alert', 16)}<span>有 ${open} 条预警待介入。高风险个案建议 24 小时内完成首次沟通并记录。</span></div>` : ''}

  <div class="stack">
    ${list.length ? list.map((alert) => `
      <div class="card">
        <div class="row-between mb-12">
          <div class="row" style="gap:12px">
            <span class="avatar avatar--ghost">${esc(nameOf(alert.student_id).slice(0, 1))}</span>
            <div>
              <b style="font-size:14.5px">${esc(nameOf(alert.student_id))}</b>
              <div class="tiny muted">预警 #${alert.id} · 触发于 ${esc(fmtDateTime(alert.created_at))}</div>
            </div>
          </div>
          <div class="row" style="gap:8px">
            ${badge('risk', alert.risk_level)}
            ${badge('alert', alert.status)}
          </div>
        </div>
        <p class="small" style="color:var(--ink-soft)">${esc(alert.trigger_reason)}</p>
        <div class="row mt-12" style="gap:18px">
          <div class="grow">
            <div class="tiny muted mb-8">风险分值</div>
            <div class="progress"><i style="width:${Math.min(100, alert.risk_score)}%;background:${alert.risk_level === 'HIGH' ? 'var(--danger)' : alert.risk_level === 'MEDIUM' ? 'var(--gold)' : 'var(--ok)'}"></i></div>
          </div>
          <span class="mono">${alert.risk_score}/100</span>
        </div>
        ${alert.resolution_note ? `<div class="notice small mt-12" style="background:var(--ok-bg);border-color:#CDE7DA;color:#1B5E43">处置记录：${esc(alert.resolution_note)}</div>` : ''}
        ${alert.status !== 'RESOLVED' ? `
          <div class="row mt-16" style="gap:8px;justify-content:flex-end">
            ${alert.status === 'OPEN' ? `<button class="btn btn-ghost btn-sm" type="button" data-follow="${alert.id}">开始跟进</button>` : ''}
            <button class="btn btn-sm" type="button" data-close-alert="${alert.id}">记录处置并解除</button>
          </div>` : ''}
      </div>`).join('') : `<div class="card">${emptyState('当前没有预警记录', '系统检测到持续情绪低落时会自动生成预警')}</div>`}
  </div>`;
}

function mountAlerts(root) {
  const select = root.querySelector('[data-alert-status]');
  select.addEventListener('change', () => {
    window.location.hash = `/employee/alerts${select.value ? `?status=${select.value}` : ''}`;
  });

  delegate(root, 'click', '[data-follow]', async (button) => {
    try {
      await employeeApi.updateAlert(button.dataset.follow, 'FOLLOWING_UP', '已开始跟进');
      toast('已标记为跟进中');
      await render();
    } catch (error) {
      toast(error.message, 'err');
    }
  });

  delegate(root, 'click', '[data-close-alert]', (button) => {
    openModal({
      title: '记录处置结果',
      subtitle: `预警 #${button.dataset.closeAlert}`,
      body: `<form data-alert-form>
        <div class="field">
          <label for="al-note">处置说明 *</label>
          <textarea class="textarea" id="al-note" name="note" required maxlength="2000"
            placeholder="例如：已面谈，学生情绪平稳，安排每周一次跟进"></textarea>
        </div>
      </form>`,
      footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
               <button class="btn btn-sm" type="button" data-save>提交并解除</button>`,
      onMount(modal, close) {
        const form = modal.querySelector('[data-alert-form]');
        modal.querySelector('[data-cancel]').addEventListener('click', close);
        modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
        bindSubmit(form, async (values) => {
          await employeeApi.updateAlert(button.dataset.closeAlert, 'RESOLVED', values.note);
          close();
          toast('已记录处置并解除预警');
          await render();
        });
      },
    });
  });
}

/* ------------------------------------------------------------------ 我的日报 */

async function renderDailyReport(ctx) {
  const [reports, todayReport] = await Promise.all([
    employeeApi.dailyReports({ employee_id: ctx.user.id }).catch(() => []),
    employeeApi.dailyReports({ employee_id: ctx.user.id, report_date: todayISO() }).catch(() => []),
  ]);
  const current = (todayReport || [])[0];

  return `
  <div class="page-head">
    <div><h2>我的日报</h2><p>每天一份，重复提交会覆盖当天内容。领导看到的是汇总，不是原始草稿。</p></div>
    <span class="badge ${current ? 'badge-ok' : 'badge-warn'} badge-dot">${current ? '今日已提交' : '今日未提交'}</span>
  </div>

  <div class="grid" style="grid-template-columns:1fr 1fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>今日工作</h3><p class="sub">${esc(fmtDate(todayISO()))}</p></div>
      <form data-report-form>
        <div class="stack" style="gap:14px">
          <div class="field">
            <label for="rp-date">日报日期</label>
            <input class="input" id="rp-date" name="report_date" type="date" value="${todayISO()}" max="${todayISO()}">
          </div>
          <div class="field">
            <label for="rp-content">工作内容 *</label>
            <textarea class="textarea" id="rp-content" name="content" required maxlength="10000" style="min-height:170px"
              placeholder="建议写清：今日进展、关键产出、遇到的问题与需要的支持">${esc(current?.content || '')}</textarea>
          </div>
          <div class="form-actions"><button class="btn btn-sm" type="submit">保存日报</button></div>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3>历史记录</h3><span class="badge badge-plain">${(reports || []).length} 份</span></div>
      ${(reports || []).length ? `<div class="timeline">
        ${(reports || []).slice(0, 12).map((item) => `
          <div class="timeline-item">
            <div class="when">${esc(fmtDate(item.report_date))} · 提交于 ${esc(fmtDate(item.created_at))}</div>
            <div class="what" style="white-space:pre-line">${esc(item.content)}</div>
          </div>`).join('')}
      </div>` : emptyState('还没有提交过日报')}
    </div>
  </div>`;
}

function mountDailyReport(root) {
  bindSubmit(root.querySelector('[data-report-form]'), async (values) => {
    await employeeApi.saveReport({
      report_date: values.report_date || null,
      content: values.content,
    });
    toast('日报已保存');
    await render();
  });
}

/* ------------------------------------------------------------------ 团队看板 */

async function renderTeam(ctx) {
  if (!isLeader(ctx.user)) {
    return `<div class="card">${emptyState('当前账号没有团队看板权限', '该功能仅对部门负责人开放')}</div>`;
  }
  const [overview, team] = await Promise.all([
    leaderApi.overview(),
    leaderApi.team(),
  ]);

  if (!overview.department_id) {
    return `<div class="card">${emptyState('你还没有归属部门', '请联系管理员在「账号管理」中设置部门后再查看团队数据')}</div>`;
  }

  const trend = (overview.lead_trend || []).map((point) => ({
    label: String(point.stat_date).slice(5),
    values: [point.new_leads, point.follow_ups],
  }));

  return `
  <div class="page-head">
    <div>
      <h2>${esc(overview.department_name)} · 团队看板</h2>
      <p>${esc(overview.job_title || '部门负责人')}视角：只看本部门汇总，学生个案仍由班主任处理。</p>
    </div>
    <a class="btn btn-ghost btn-sm" href="#/employee/reports/team">${icon('layers', 15)} 日报汇总</a>
  </div>

  <div class="tiles">
    <div class="tile tile--accent">
      <span class="label">团队成员</span>
      <span class="value">${overview.team_size}<small>人</small></span>
      <span class="foot">今日已交日报 ${overview.reported_today} 人</span>
    </div>
    <div class="tile">
      <span class="label">部门线索</span>
      <span class="value">${overview.lead_total}<small>条</small></span>
      <span class="foot">待跟进 ${overview.lead_new + overview.lead_following_up} 条</span>
    </div>
    <div class="tile">
      <span class="label">签约率</span>
      <span class="value">${overview.signed_rate}<small>%</small></span>
      <span class="foot">已签约 ${overview.lead_signed} 条</span>
    </div>
    <div class="tile ${overview.pending_actions ? 'tile--gold' : ''}">
      <span class="label">逾期跟进</span>
      <span class="value">${overview.pending_actions}<small>项</small></span>
      <span class="foot">已设置下次行动且已到期</span>
    </div>
  </div>

  <div class="grid mt-24" style="grid-template-columns:1.4fr 1fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head">
        <div><h3>近 7 天线索趋势</h3><p class="sub">新增线索与跟进动作</p></div>
        <div class="chart-legend">
          <span><i style="background:#12395B"></i>新增线索</span>
          <span><i style="background:#B58A3F"></i>跟进次数</span>
        </div>
      </div>
      ${churnTrend(trend)}
    </div>

    <div class="card">
      <div class="card-head"><h3>线索结构</h3></div>
      ${donutChart([
        { label: '新线索', value: overview.lead_new, color: '#21618C' },
        { label: '跟进中', value: overview.lead_following_up, color: '#B58A3F' },
        { label: '已签约', value: overview.lead_signed, color: '#1E7550' },
        { label: '已流失', value: overview.lead_lost, color: '#D8D3C6' },
      ])}
    </div>
  </div>

  <div class="card mt-24">
    <div class="card-head">
      <div><h3>成员进度</h3><p class="sub">今日日报与线索归属一屏可见</p></div>
      <a class="btn-link small" href="#/employee/reports/team">按日期查看 ${icon('arrow', 14)}</a>
    </div>
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>成员</th><th>岗位</th><th>角色</th><th>今日日报</th><th>名下线索</th><th>已签约</th><th>最近日报</th></tr></thead>
        <tbody>
          ${(team.items || []).map((member) => `
            <tr>
              <td class="primary">${esc(member.real_name)}</td>
              <td class="muted">${esc(member.job_title || '—')}</td>
              <td class="tiny muted">${esc((member.roles || []).map((code) => ROLE_LABEL[code] || code).join(' / ') || '—')}</td>
              <td>${member.reported_today ? '<span class="badge badge-ok badge-dot">已提交</span>' : '<span class="badge badge-warn badge-dot">未提交</span>'}</td>
              <td class="num">${member.lead_count}</td>
              <td class="num">${member.signed_count}</td>
              <td class="muted nowrap">${esc(member.last_report_date ? fmtDate(member.last_report_date) : '—')}</td>
            </tr>`).join('') || `<tr><td colspan="7">${emptyState('部门暂无成员')}</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>`;
}

function churnTrend(points) {
  if (!points.length) return emptyState('暂无趋势数据');
  return lineChart(points.map((point) => ({ label: point.label, values: point.values })), { height: 196 });
}

/* ------------------------------------------------------------------ 日报汇总 */

async function renderTeamReports(ctx) {
  if (!isLeader(ctx.user)) {
    return `<div class="card">${emptyState('当前账号没有日报汇总权限')}</div>`;
  }
  const date = ctx.query.date || todayISO();
  const [reports, team] = await Promise.all([
    employeeApi.dailyReports({ report_date: date }),
    leaderApi.team(),
  ]);

  const reportByEmployee = new Map((reports || []).map((item) => [item.employee_id, item]));
  const members = team.items || [];
  const missing = members.filter((member) => !reportByEmployee.has(member.employee_id));

  return `
  <div class="page-head">
    <div><h2>日报汇总</h2><p>${esc(team.department_name || '本部门')} · 按日期查看成员提交情况</p></div>
    <div class="row" style="gap:8px">
      <input class="input" type="date" style="width:170px;height:36px" value="${esc(date)}" max="${todayISO()}" data-report-date>
    </div>
  </div>

  <div class="tiles mb-24" style="grid-template-columns:repeat(3,minmax(0,1fr))">
    <div class="tile tile--accent">
      <span class="label">提交人数</span>
      <span class="value">${(reports || []).length}<small>/ ${members.length}</small></span>
      <span class="foot">${esc(fmtDate(date))}</span>
    </div>
    <div class="tile ${missing.length ? 'tile--gold' : ''}">
      <span class="label">未提交</span>
      <span class="value">${missing.length}<small>人</small></span>
      <span class="foot">${missing.length ? missing.map((member) => member.real_name).join('、') : '全员已提交'}</span>
    </div>
    <div class="tile">
      <span class="label">提交率</span>
      <span class="value">${members.length ? Math.round(((reports || []).length / members.length) * 100) : 0}<small>%</small></span>
      <span class="foot">按部门在册成员计算</span>
    </div>
  </div>

  <div class="stack">
    ${(reports || []).length ? (reports || []).map((report) => `
      <div class="card">
        <div class="row-between mb-8">
          <div class="row" style="gap:10px">
            <span class="avatar avatar--ghost">${esc(String(report.employee_name).slice(0, 1))}</span>
            <div>
              <b style="font-size:14px">${esc(report.employee_name)}</b>
              <div class="tiny muted">${esc(fmtDate(report.report_date))} · 提交于 ${esc(fmtDateTime(report.created_at))}</div>
            </div>
          </div>
          <span class="badge badge-ok badge-dot">已提交</span>
        </div>
        <p class="small" style="white-space:pre-line;color:var(--ink-soft)">${esc(report.content)}</p>
      </div>`).join('') : `<div class="card">${emptyState('当天还没有成员提交日报')}</div>`}
  </div>`;
}

function mountTeamReports(root) {
  const input = root.querySelector('[data-report-date]');
  input.addEventListener('change', () => {
    window.location.hash = `/employee/reports/team?date=${input.value}`;
  });
}

/* ---------------------------------------------------- 指令助手（Dify 员工智能体） */

/**
 * 助手能力与推荐问题按角色区分。
 *
 * 顾问没有学生事务权限，班主任没有客户线索权限，领导关注团队汇总；
 * 把不属于该角色的入口摆出来，只会让人点进去撞权限墙。
 */
const CAP_LEADS = { icon: 'target', title: '客户线索', desc: '按姓名或状态查线索、登记新线索、更新跟进状态' };
const CAP_LEAVE = { icon: 'calendar', title: '请假审批', desc: '列出待审批请假，说明理由后通过或驳回' };
const CAP_TICKET = { icon: 'chat', title: '反馈工单', desc: '查看待处理反馈，填写处理方案' };
const CAP_PSYCH = { icon: 'shield', title: '心理预警', desc: '查看负责学生的高风险记录与最近情绪趋势' };
const CAP_REPORT = { icon: 'file', title: '我的日报', desc: '写完今天做了什么，交给它整理成一份日报' };
const CAP_TEAM_REPORT = { icon: 'layers', title: '团队日报汇总', desc: '按某一天查看部门成员谁交了、谁还没交' };
const CAP_TEAM_LEADS = { icon: 'chart', title: '部门经营情况', desc: '本部门线索总量、签约与流失情况' };

const QUESTIONS_ADVISOR = [
  '查一下我负责的客户线索',
  '把线索 3 标记为已签约，理由是已缴纳首期学费',
  '今天有哪些客户需要跟进？',
  '帮我整理今天的日报',
];
const QUESTIONS_TEACHER = [
  '今天有哪些待审批的请假？',
  '有哪些需要关注的心理预警？',
  '我负责的学生反馈处理到哪一步了？',
  '帮我整理今天的日报',
];
const QUESTIONS_LEADER = [
  '今天团队日报提交情况',
  '本部门这个月的线索情况',
  '团队成员谁还没交今天的日报',
  '帮我整理今天的日报',
];

function assistantProfile(user) {
  const leader = isLeader(user);
  const teacher = isTeacher(user);
  const advisor = isAdvisor(user) && !leader && !teacher;
  const caps = [];
  const questions = [];

  if (teacher) {
    caps.push(CAP_LEAVE, CAP_TICKET, CAP_PSYCH);
    questions.push(...QUESTIONS_TEACHER);
  }
  if (leader) {
    caps.push(CAP_TEAM_REPORT, CAP_TEAM_LEADS);
    questions.push(...QUESTIONS_LEADER);
  }
  if (advisor) {
    caps.push(CAP_LEADS);
    questions.push(...QUESTIONS_ADVISOR);
  }
  // 日报是三种角色都有的能力，放在最后。
  caps.push(CAP_REPORT);

  const seen = new Set();
  const uniqueCaps = caps.filter((item) => (seen.has(item.title) ? false : seen.add(item.title)));
  const uniqueQuestions = [...new Set(questions)].slice(0, 4);

  let intro = '客户线索、日报这类事务可以直接交给我。';
  if (teacher && leader) intro = '请假审批、心理预警、团队日报这些事务可以直接交给我。';
  else if (teacher) intro = '请假审批、反馈处理、心理预警这些事务可以直接交给我。';
  else if (leader) intro = '团队日报、部门经营情况这些汇总可以直接问，也可以让我帮你整理个人日报。';
  else if (advisor) intro = '客户线索查询、跟进记录、日报这些事务可以直接交给我。';

  return { caps: uniqueCaps, questions: uniqueQuestions, intro };
}

function renderCommand(ctx) {
  const profile = assistantProfile(ctx.user);
  return `
  <div class="page-head">
    <div>
      <h2>指令助手</h2>
      <p>用一句话完成查询与审批。对话由 Dify 员工智能体理解，实际执行仍走白名单接口，不会执行任意 SQL。</p>
    </div>
    <span class="badge badge-plain" data-agent-status>连接中…</span>
  </div>

  <div class="grid" style="grid-template-columns:1.5fr 1fr;gap:20px;align-items:start">
    <div class="card card--flush">
      <div class="row" style="gap:10px;padding:14px 18px;border-bottom:1px solid var(--line-soft)">
        <span class="avatar" style="background:var(--navy);color:#fff">${icon('spark', 16)}</span>
        <div class="grow">
          <b style="font-size:14px">粤教业务助手</b>
          <div class="tiny muted">查询、审批、状态更新都在你的权限与数据范围内执行</div>
        </div>
        <button class="btn btn-ghost btn-sm" type="button" data-reset>${icon('refresh', 14)} 新对话</button>
      </div>
      <div data-chat style="height:min(540px,calc(100vh - 300px))"></div>
    </div>

    <div class="stack">
      <div class="card">
        <div class="card-head"><h3>可以交给它的事</h3><p class="sub">按你的角色列出</p></div>
        <div class="stack" style="gap:14px">
          ${profile.caps.map((item) => `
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
        <div class="tiny" style="color:var(--gold);font-weight:700;letter-spacing:.08em">权限提示</div>
        <p class="small muted mt-8">
          你能查到的数据取决于角色与数据范围。跨部门或非本人负责的记录会直接返回无权限，
          不会因为换一种问法就绕过限制。
        </p>
      </div>

      <div class="card">
        <div class="card-head"><h3>降级说明</h3></div>
        <p class="small muted">
          Dify 未连通时会自动切回受控指令解析，只识别「查客户 陈先生」「审批请假 1 通过」这类固定格式，
          仍能完成基础操作。
        </p>
      </div>
    </div>
  </div>`;
}

function mountCommand(root, ctx) {
  const profile = assistantProfile(ctx.user);
  const statusEl = root.querySelector('[data-agent-status]');
  const chat = mountChat(root.querySelector('[data-chat]'), {
    app: 'employee',
    greeting: `你好，我是员工助手。${profile.intro}`,
    suggestions: profile.questions,
    placeholder: profile.questions[0] ? `例如：${profile.questions[0]}` : '直接说要办的事',
    onStatus: ({ online, identity }) => {
      if (!statusEl) return;
      statusEl.textContent = online ? `Dify 智能体 · ${identity || '员工'}` : '受控指令模式';
      statusEl.className = `badge ${online ? 'badge-ok' : 'badge-plain'}`;
    },
    fallback: async (text) => {
      const result = await employeeApi.command(text);
      return `**识别为：${result.intent}**\n\n${result.message}`;
    },
  });

  root.querySelector('[data-reset]')?.addEventListener('click', () => chat.reset());
}

/* ------------------------------------------------------------------ 导出路由 */

const layout = 'app';

export const employeeRoutes = [
  { path: '/employee', title: '工作台', layout, requiresAuth: true, allow: employeeGuard, denyTo: '/login', render: renderWorkbench },
  { path: '/employee/crm', title: '客户线索', layout, requiresAuth: true, allow: isAdvisor, denyTo: '/employee', render: renderCrm, mounted: mountCrm },
  { path: '/employee/students', title: '学生事务', layout, requiresAuth: true, allow: isTeacher, denyTo: '/employee', render: renderStudents, mounted: mountStudents },
  { path: '/employee/alerts', title: '心理预警', layout, requiresAuth: true, allow: isTeacher, denyTo: '/employee', render: renderAlerts, mounted: mountAlerts },
  { path: '/employee/reports', title: '我的日报', layout, requiresAuth: true, allow: employeeGuard, denyTo: '/login', render: renderDailyReport, mounted: mountDailyReport },
  { path: '/employee/reports/team', title: '日报汇总', layout, requiresAuth: true, allow: isLeader, denyTo: '/employee', render: renderTeamReports, mounted: mountTeamReports },
  { path: '/employee/team', title: '团队看板', layout, requiresAuth: true, allow: isLeader, denyTo: '/employee', render: renderTeam },
  { path: '/employee/assistant', title: '指令助手', layout, requiresAuth: true, allow: employeeGuard, denyTo: '/login', render: renderCommand, mounted: mountCommand },
];
