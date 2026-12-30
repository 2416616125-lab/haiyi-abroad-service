/**
 * 员工端页面。
 *
 * 角色差异在同一套页面内体现：
 * - 顾问（ADVISOR）：客户线索、日报、指令助手；
 * - 班主任（CLASS_TEACHER）：学生事务、心理预警、日报、指令助手；
 * - 领导（LEADER）：团队看板、日报汇总、部门员工；教学部负责人另有学员查询，客户线索只给销售侧。
 * 后端仍会按角色和数据范围二次校验，前端隐藏入口只是体验层。
 */

import { employeeApi, leaderApi } from '../core/api.js';
import { badge, bindSubmit, confirmDialog, delegate, donutChart, emptyState, esc, fmtDate, fmtDateShort, fmtDateTime, fmtTime,
  icon, lineChart, num, openModal, ROLE_LABEL, statusLabel, toast, todayISO,
} from '../core/ui.js';
import { render, go } from '../core/router.js';
import { mountChat } from '../core/chat.js';
import { exportMenu } from '../core/export.js';

const hasRole = (user, code) => (user?.roles || []).includes(code);
const isLeader = (user) => hasRole(user, 'LEADER');
const isTeacher = (user) => hasRole(user, 'CLASS_TEACHER');
const isAdvisor = (user) => hasRole(user, 'ADVISOR') || hasRole(user, 'ADMIN')
  || (isLeader(user) && (user.dept_roles || []).includes('ADVISOR'));
const isTeachingDept = (user) => isLeader(user) && (user.dept_roles || []).includes('CLASS_TEACHER');
const employeeGuard = (user) => user && user.user_type === 'EMPLOYEE';

/** 受控指令的意图代码翻译：兜底回复里不能把 QUERY_SCORE 这类内部值直接给员工看。 */
const COMMAND_LABELS = {
  QUERY_SCORE: '查成绩',
  QUERY_DAILY_REPORT: '查日报',
  QUERY_CUSTOMER: '查客户',
  QUERY_FEEDBACK: '查投诉/反馈',
  DECIDE_LEAVE: '审批请假',
  UPDATE_CRM_STATUS: '更新客户状态',
  UPDATE_FEEDBACK_STATUS: '更新投诉状态',
};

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
      employeeApi.alerts({ status: 'OPEN' }).catch(() => []),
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
    isTeacher(user) ? { href: '/employee/students', icon: 'users', title: '学生事务', desc: '请假审批与反馈处理' } : null,
    isTeacher(user) ? { href: '/employee/scores', icon: 'book', title: '成绩管理', desc: '录入、修改与分段标识' } : null,
    isTeacher(user) ? { href: '/employee/alerts', icon: 'shield', title: '心理预警', desc: '查看待介入风险并记录处置' } : null,
    isLeader(user) ? {
      href: '/employee/team',
      icon: 'chart',
      title: '团队看板',
      // 教学部看成绩与心理风险，市场部看线索与跟进。
      desc: isTeachingDept(user) ? '学员成绩、心理风险与成员进度' : '部门线索、日报与成员进度',
    } : null,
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

  <div class="grid workbench-grid mt-24" style="grid-template-columns:1.3fr 1fr;gap:20px;align-items:start">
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

      ${isAdvisor(user) && overview ? `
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

function mountWorkbench(root, ctx) {
  // 工作台是登录后的落地页：班主任在此第一时间看到高风险个案提醒。
  maybeWarnHighRiskAlerts(ctx.user);
}

/**
 * 高风险预警登录提醒。
 *
 * 只针对班主任，且只统计自己负责学生中「高风险 + 待介入」的预警；
 * 同一浏览器会话只弹一次，避免每次切页面都打断工作，但侧栏数字会持续提示。
 */
async function maybeWarnHighRiskAlerts(user) {
  if (!isTeacher(user)) return;
  const key = `yj_high_risk_notice_${user.id}`;
  const alerts = await employeeApi.alerts({ risk_level: 'HIGH', status: 'OPEN' }).catch(() => []);
  if (!alerts || !alerts.length) return;
  // 记住「已经提示到哪一条」：同一条不重复打扰，但期间新增的高危个案要再提醒一次。
  const newestId = Math.max(...alerts.map((alert) => Number(alert.id) || 0));
  const seenId = Number(sessionStorage.getItem(key) || 0);
  if (newestId <= seenId) return;
  sessionStorage.setItem(key, String(newestId));

  const students = await employeeApi.students().catch(() => []);
  const studentOf = (id) => (students || []).find((item) => item.student_id === id) || {};
  // 同一名学生可能有多条预警，按人合并，取最高分与最近一次触发原因。
  const grouped = new Map();
  alerts.forEach((alert) => {
    const current = grouped.get(alert.student_id);
    if (!current) {
      grouped.set(alert.student_id, {
        count: 1,
        score: alert.risk_score,
        reason: alert.trigger_reason,
        at: alert.created_at,
      });
      return;
    }
    current.count += 1;
    if (alert.risk_score >= current.score) {
      current.score = alert.risk_score;
      current.reason = alert.trigger_reason;
      current.at = alert.created_at;
    }
  });
  const cases = [...grouped.entries()];

  openModal({
    title: '高风险心理预警提醒',
    subtitle: `${cases.length} 名学生出现高风险信号，建议 24 小时内完成首次沟通并记录处置`,
    body: `
      <div class="notice small mb-16" style="background:var(--danger-bg);border-color:#EFC9C2;color:var(--danger)">
        ${icon('alert', 16)}
        <span>这类预警代表学生近期情绪风险较高，请优先安排一对一面谈；如出现自伤或伤人倾向，请立即联系家长与学校心理老师。</span>
      </div>
      <div class="stack" style="gap:0">
        ${cases.map(([studentId, info], index) => {
          const student = studentOf(studentId);
          const phone = (student.contact_phone || '').trim();
          return `<div style="padding:14px 0;${index ? 'border-top:1px solid var(--line-soft)' : ''}">
            <div class="row-between" style="gap:12px;align-items:flex-start">
              <div class="grow">
                <div class="row" style="gap:8px">
                  <b style="font-size:14.5px">${esc(student.real_name || `学生 #${studentId}`)}</b>
                  <span class="badge badge-danger">${info.score}/100</span>
                  <span class="tiny muted">${info.count} 条预警待介入</span>
                </div>
                <div class="small muted mt-8">最近触发：${esc(info.reason || '—')} · ${esc(fmtDateTime(info.at))}</div>
              </div>
              ${phone ? `<a class="btn btn-ghost btn-sm nowrap" href="tel:${esc(phone)}">${icon('phone', 14)} 拨打</a>` : ''}
            </div>
          </div>`;
        }).join('')}
      </div>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>稍后处理</button>
             <button class="btn btn-sm" type="button" data-open-alerts>立即查看预警</button>`,
    onMount(modal, close) {
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-open-alerts]').addEventListener('click', () => {
        close();
        go('/employee/alerts?risk=HIGH&status=OPEN');
      });
    },
  });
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
  const owner = ctx.query.owner || '';
  const createdDate = ctx.query.date || '';
  const viewerIsLeader = isLeader(ctx.user) || hasRole(ctx.user, 'ADMIN');

  const [leads, owners] = await Promise.all([
    employeeApi.leads({
      status,
      keyword,
      owner_employee_id: owner || undefined,
      created_date: createdDate || undefined,
    }).catch((error) => {
      if (error.status === 403) return [];
      throw error;
    }),
    // 只有领导 / 管理员能转派，普通顾问不需要负责人下拉
    viewerIsLeader ? leaderApi.teamEmployees().catch(() => []) : Promise.resolve([]),
  ]);
  const ownerMap = new Map((owners || []).map((item) => [item.user_id, item.real_name]));
  // 顾问只看自己的线索，负责人一栏直接写「本人」；领导按部门成员映射姓名
  const list = (leads || []).map((lead) => ({
    ...lead,
    ownerLabel: ownerMap.get(lead.owner_employee_id)
      || (lead.owner_employee_id === ctx.user.id ? '本人' : '—'),
  }));

  return `
  <div class="page-head">
    <div><h2>客户线索</h2><p>可访问范围由角色决定：顾问看本人线索，领导看本部门线索并可转派、删除。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu('employee.crm')}
      <button class="btn btn-sm" type="button" data-new-lead>${icon('plus', 15)} 录入线索</button>
    </div>
  </div>

  <div class="card" style="padding:16px 20px">
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
      <div class="row" style="gap:8px;flex-wrap:wrap" data-status-list>
        ${LEAD_STATUS.map(([value, label]) => `
          <button class="chip ${status === value ? 'is-active' : ''}" type="button" data-status="${value}">${label}</button>`).join('')}
      </div>
      <input class="input" style="width:190px;height:36px" placeholder="客户姓名 / 电话" data-keyword value="${esc(keyword)}">
      ${viewerIsLeader ? `<select class="select" style="width:140px;height:36px" data-owner>
        <option value="">全部负责人</option>
        ${(owners || []).map((item) => `<option value="${item.user_id}" ${owner === String(item.user_id) ? 'selected' : ''}>${esc(item.real_name)}</option>`).join('')}
      </select>` : ''}
      <input class="input" style="width:150px;height:36px" type="date" data-created value="${esc(createdDate)}" title="按创建日期筛选">
      <button class="btn" style="height:36px" type="button" data-search>${icon('search', 15)} 筛选</button>
      <button class="btn btn-ghost" style="height:36px" type="button" data-reset>重置</button>
      <span class="tiny muted" style="margin-left:auto">共 ${list.length} 条</span>
    </div>
  </div>

  <div class="table-wrap mt-16">
    <table class="data">
      <thead>
        <tr><th>客户</th><th>联系方式</th><th>来源背景</th><th>负责人</th><th>状态</th><th>更新时间</th><th style="text-align:right">操作</th></tr>
      </thead>
      <tbody>
        ${list.length ? list.map((lead) => `
          <tr>
            <td class="primary nowrap">${esc(lead.customer_name)}</td>
            <td class="mono nowrap">${esc(lead.contact_phone || lead.contact_email || '—')}</td>
            <td class="muted clip-2" style="max-width:200px"><span>${esc(lead.background_info || '—')}</span></td>
            <td class="nowrap">${esc(lead.ownerLabel)}</td>
            <td>${badge('lead', lead.status)}</td>
            <td class="muted nowrap">${esc(fmtDate(lead.updated_at))}</td>
            <td><div class="actions">
              <button class="btn btn-ghost btn-xs" type="button" data-lead="${lead.id}">跟进</button>
              <button class="btn btn-ghost btn-xs" type="button" data-edit-lead='${esc(JSON.stringify(lead))}'>编辑</button>
              ${viewerIsLeader ? `<button class="btn btn-ghost btn-xs" type="button" data-delete-lead="${lead.id}" data-name="${esc(lead.customer_name)}">删除</button>` : ''}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="7">${emptyState('当前筛选条件下没有线索', '点右上角「录入线索」新增一条')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountCrm(root, ctx) {
  const viewerIsLeader = isLeader(ctx.user) || hasRole(ctx.user, 'ADMIN');
  const goFilter = (nextStatus, nextKeyword) => {
    const params = new URLSearchParams();
    if (nextStatus) params.set('status', nextStatus);
    if (nextKeyword) params.set('q', nextKeyword);
    const nextOwner = viewerIsLeader ? (root.querySelector('[data-owner]')?.value || '') : '';
    if (nextOwner) params.set('owner', nextOwner);
    const nextDate = root.querySelector('[data-created]')?.value || '';
    if (nextDate) params.set('date', nextDate);
    const query = params.toString();
    window.location.hash = `/employee/crm${query ? `?${query}` : ''}`;
  };

  root.querySelector('[data-status-list]')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-status]');
    if (button) {
      goFilter(button.dataset.status, root.querySelector('[data-keyword]').value.trim());
    }
  });

  const search = () => goFilter(
    root.querySelector('[data-status].is-active')?.dataset.status || '',
    root.querySelector('[data-keyword]').value.trim(),
  );
  root.querySelector('[data-search]')?.addEventListener('click', search);
  root.querySelector('[data-keyword]')?.addEventListener('keydown', (event) => { if (event.key === 'Enter') search(); });
  root.querySelector('[data-owner]')?.addEventListener('change', search);
  root.querySelector('[data-created]')?.addEventListener('change', search);
  root.querySelector('[data-reset]')?.addEventListener('click', () => { window.location.hash = '/employee/crm'; });

  root.querySelector('[data-new-lead]')?.addEventListener('click', openLeadCreate);

  delegate(root, 'click', '[data-lead]', async (button) => {
    try {
      const lead = await employeeApi.lead(button.dataset.lead);
      openLeadDetail(lead);
    } catch (error) {
      toast(error.message, 'err');
    }
  });

  delegate(root, 'click', '[data-edit-lead]', (button) => openLeadEdit(JSON.parse(button.dataset.editLead), viewerIsLeader));
  delegate(root, 'click', '[data-delete-lead]', async (button) => {
    const ok = await confirmDialog({
      title: '删除客户线索',
      message: `删除「${button.dataset.name}」后不再出现在线索列表与统计中，历史跟进记录一并隐藏；如需清理长期无效线索可以用它。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await employeeApi.deleteLead(button.dataset.deleteLead);
      toast('已删除');
      await render();
    } catch (error) {
      toast(error.message || '删除失败', 'err');
    }
  });
}

/** 编辑线索：资料、状态与负责人（负责人只给领导 / 管理员）。 */
async function openLeadEdit(lead, canReassign) {
  const owners = canReassign ? ((await leaderApi.teamEmployees().catch(() => [])) || []) : [];

  openModal({
    title: '编辑客户线索',
    subtitle: `${lead.customer_name} · ${lead.contact_phone || '无联系电话'}`,
    wide: true,
    body: `<form data-lead-edit>
      <div class="form-grid">
        <div class="field">
          <label for="le-name">客户姓名 *</label>
          <input class="input" id="le-name" name="customer_name" required maxlength="150" value="${esc(lead.customer_name)}">
        </div>
        <div class="field">
          <label for="le-phone">联系电话</label>
          <input class="input" id="le-phone" name="contact_phone" maxlength="40" value="${esc(lead.contact_phone || '')}">
        </div>
        <div class="field">
          <label for="le-email">邮箱</label>
          <input class="input" id="le-email" name="contact_email" maxlength="254" value="${esc(lead.contact_email || '')}">
        </div>
        <div class="field">
          <label for="le-status">状态</label>
          <select class="select" id="le-status" name="status">
            ${LEAD_STATUS.filter(([value]) => value).map(([value, label]) => `<option value="${value}" ${lead.status === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
        ${canReassign ? `<div class="field span-2">
          <label for="le-owner">负责人</label>
          <select class="select" id="le-owner" name="owner_employee_id">
            <option value="">保持当前（${esc(owners.find((item) => item.user_id === lead.owner_employee_id)?.real_name || '未分配')}）</option>
            ${owners.map((item) => `<option value="${item.user_id}" ${lead.owner_employee_id === item.user_id ? 'selected' : ''}>${esc(item.real_name)}${item.job_title ? ` · ${esc(item.job_title)}` : ''}</option>`).join('')}
          </select>
          <span class="hint">只能转派给本部门员工，部门会随负责人一起调整</span>
        </div>` : ''}
        <div class="field span-2">
          <label for="le-info">背景与意向</label>
          <textarea class="textarea" id="le-info" name="background_info" maxlength="5000" rows="3">${esc(lead.background_info || '')}</textarea>
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>保存修改</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-lead-edit]');
      const save = modal.querySelector('[data-save]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      save.addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        const payload = {
          customer_name: values.customer_name,
          contact_phone: values.contact_phone || null,
          contact_email: values.contact_email || null,
          background_info: values.background_info || null,
        };
        if (canReassign && values.owner_employee_id) {
          payload.owner_employee_id = Number(values.owner_employee_id);
        }
        await employeeApi.updateLead(lead.id, payload);
        if (values.status && values.status !== lead.status) {
          await employeeApi.updateLeadStatus(lead.id, values.status, '在客户线索页调整状态');
        }
        close();
        toast('线索已更新');
        await render();
      }, { submitButton: save });
    },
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
  ];

  return `
  <div class="page-head">
    <div><h2>学生事务</h2><p>只显示你作为班主任负责的学生，其他学生的记录不会出现在这里。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu(tab === 'leaves' ? 'employee.leaves' : 'employee.tickets')}
      <span class="badge badge-plain">负责学生 ${(students || []).length} 人</span>
    </div>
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
  ${tab === 'tickets' ? renderTicketsTab(tickets || [], nameOf) : ''}`;
}

function renderLeavesTab(leaves, nameOf) {
  return `<div class="table-wrap">
    <table class="data">
      <thead><tr><th>学生</th><th>事由</th><th>请假时段</th><th>提交时间</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${leaves.length ? leaves.map((item) => `
          <tr>
            <td class="primary">${esc(nameOf(item.student_id))}</td>
            <td class="clip-2" style="max-width:240px"><span>${esc(item.reason)}</span></td>
            <td class="muted nowrap">${esc(fmtDate(item.start_time))} → ${esc(fmtDate(item.end_time))}</td>
            <td class="muted nowrap">${esc(fmtDateShort(item.created_at))} ${esc(fmtTime(item.created_at))}</td>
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
        toast('工单已解决，已同步通知学生');
        await render();
      });
    },
  });
}

/* ------------------------------------------------------------ 学生信息（班主任） */

/**
 * 班主任的「学生信息」查询页：只看自己负责的学员。
 *
 * 与「请假与反馈」分开：这里是档案与联系方式，用于日常联系、家校沟通，
 * 不承载审批动作，因此只读，不提供编辑/删除入口。
 */
async function renderMyStudents(ctx) {
  if (!isTeacher(ctx.user)) {
    return `<div class="card">${emptyState('当前账号没有学生信息查询权限', '该功能仅对班主任开放')}</div>`;
  }
  const filters = {
    name: ctx.query.name || '',
    number: ctx.query.number || '',
    phone: ctx.query.phone || '',
    email: ctx.query.email || '',
    enrollment: ctx.query.enrollment || '',
  };
  const hasFilter = Boolean(filters.name || filters.number || filters.phone || filters.email || filters.enrollment);
  const students = await employeeApi.students({
    keyword: filters.name,
    student_number: filters.number,
    contact_phone: filters.phone,
    contact_email: filters.email,
    enrollment_status: filters.enrollment,
  }).catch((error) => {
    if (error.status === 403) return [];
    throw error;
  });
  const list = students || [];
  const total = list.length;

  return `
  <div class="page-head">
    <div><h2>学生信息</h2><p>只显示你作为班主任负责的学员档案，可按姓名、学号、联系方式查询，并查看最近成绩。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu('employee.students')}
      <a class="btn btn-ghost btn-sm" href="#/employee/scores">${icon('book', 15)} 成绩管理</a>
      <span class="badge badge-plain">负责学生 ${total} 人</span>
    </div>
  </div>

  <div class="card">
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
      <input class="input" style="width:120px;height:36px" data-filter="name" placeholder="学生姓名" value="${esc(filters.name)}">
      <input class="input" style="width:110px;height:36px" data-filter="number" placeholder="学号" value="${esc(filters.number)}">
      <input class="input" style="width:140px;height:36px" data-filter="phone" placeholder="联系手机" value="${esc(filters.phone)}">
      <input class="input" style="width:170px;height:36px" data-filter="email" placeholder="联系邮箱" value="${esc(filters.email)}">
      <select class="select" style="width:140px;height:36px" data-filter="enrollment">
        ${ENROLLMENT_OPTIONS.map(([value, label]) => `
          <option value="${value}" ${filters.enrollment === value ? 'selected' : ''}>${label}</option>`).join('')}
      </select>
      <button class="btn" style="height:36px" type="button" data-apply>查询</button>
      <button class="btn btn-ghost" style="height:36px" type="button" data-reset>重置</button>
      <span class="tiny muted" style="margin-left:auto">共 ${total} 人</span>
    </div>
  </div>

  <div class="table-wrap card mt-16">
    <table class="data">
      <thead><tr>
        <th>学生</th><th>学号</th><th>入学状态</th><th>联系手机</th><th>联系邮箱</th><th>班主任</th>
        <th style="width:112px;text-align:center">成绩</th>
      </tr></thead>
      <tbody>
        ${list.length ? list.map((item) => `
          <tr>
            <td class="primary nowrap">${esc(item.real_name)}</td>
            <td class="mono">${esc(item.student_number || '—')}</td>
            <td>${badge('enrollment', item.enrollment_status)}</td>
            <td class="mono nowrap">${item.contact_phone ? esc(item.contact_phone) : '<span class="muted">未登记</span>'}</td>
            <td class="small nowrap">${item.contact_email ? esc(item.contact_email) : '<span class="muted">未登记</span>'}</td>
            <td class="small">${item.class_teachers?.length ? item.class_teachers.map((name) => esc(name)).join('、') : '<span class="muted">未分配</span>'}</td>
            <td style="text-align:center"><div class="actions" style="justify-content:center">
              <button class="btn btn-ghost btn-xs" type="button" data-view-student='${esc(JSON.stringify(item))}'>查看成绩</button>
            </div></td>
          </tr>`).join('') : `<tr><td colspan="7">${emptyState(
            '没有匹配的学生',
            hasFilter ? '试试放宽筛选条件' : '还没有负责的学员，请联系管理员配置负责关系',
          )}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountMyStudents(root, ctx) {
  const apply = () => {
    const params = {};
    root.querySelectorAll('[data-filter]').forEach((input) => {
      const value = (input.value || '').trim();
      if (value) params[input.dataset.filter] = value;
    });
    goQuery('/employee/my-students', params);
  };
  root.querySelector('[data-apply]')?.addEventListener('click', apply);
  root.querySelector('[data-reset]')?.addEventListener('click', () => goQuery('/employee/my-students', {}));
  root.querySelectorAll('[data-filter]').forEach((input) => {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') apply();
    });
  });

  delegate(root, 'click', '[data-view-student]', (button) => openStudentDetail(JSON.parse(button.dataset.viewStudent)));
}

/** 学生成绩详情：按「查看成绩」的入口，弹层只列成绩，基本信息压成一行副标题。 */
async function openStudentDetail(student) {
  const scores = await employeeApi.scores(student.student_id).catch(() => []);
  const rows = (scores || []).slice(0, 6);
  const teachers = student.class_teachers?.length ? student.class_teachers.join('、') : '未分配';
  openModal({
    title: `${student.real_name} · 成绩`,
    subtitle: `${student.student_number || '未分配学号'} · ${statusLabel('enrollment', student.enrollment_status)} · 班主任：${esc(teachers)}`,
    body: `
      <div class="tiny muted mb-8">最近成绩（最多 6 条，按录入时间倒序）</div>
      ${rows.length ? `<div class="table-wrap">
        <table class="data">
          <thead><tr><th>课程</th><th>分数</th><th>学期</th><th>录入时间</th></tr></thead>
          <tbody>${rows.map((item) => `
            <tr>
              <td>${esc(item.course_name)}</td>
              <td>${scoreChip(item)}</td>
              <td class="muted nowrap">${esc(item.semester || '—')}</td>
              <td class="muted nowrap">${esc(fmtDate(item.created_at))}</td>
            </tr>`).join('')}</tbody>
        </table>
      </div>` : '<div class="notice">该学生还没有成绩记录。</div>'}
      ${(scores || []).length > rows.length ? `<div class="tiny muted mt-8">共 ${scores.length} 条，全部记录请在「成绩管理」中按学生筛选查看。</div>` : ''}
    `,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>关闭</button>`,
    onMount(modal, close) {
      modal.querySelector('[data-cancel]').addEventListener('click', close);
    },
  });
}

/* ------------------------------------------------------------------ 心理预警 */

async function renderAlerts(ctx) {
  const status = ctx.query.status || '';
  const risk = ctx.query.risk || '';
  const [alerts, students] = await Promise.all([
    employeeApi.alerts({ status, risk_level: risk }).catch(() => []),
    employeeApi.students().catch(() => []),
  ]);
  const nameOf = (id) => (students || []).find((item) => item.student_id === id)?.real_name || `学生 #${id}`;
  const studentOf = (id) => (students || []).find((item) => item.student_id === id);
  // 预警需要班主任主动联系，卡片上直接给出学生电话与邮箱，避免再去学生名单里翻。
  const contactRow = (id) => {
    const student = studentOf(id) || {};
    const phone = (student.contact_phone || '').trim();
    const email = (student.contact_email || '').trim();
    if (!phone && !email) {
      return `<div class="row tiny muted">${icon('phone', 13)}<span>学生未登记联系方式，请联系管理员在学生信息中补充</span></div>`;
    }
    return `<div class="row tiny" style="gap:16px;flex-wrap:wrap;color:var(--ink-soft)">
      ${phone ? `<a class="row" href="tel:${esc(phone)}" style="gap:6px;color:var(--ink-soft);text-decoration:none">${icon('phone', 13)}<span class="mono">${esc(phone)}</span></a>` : ''}
      ${email ? `<a class="row" href="mailto:${esc(email)}" style="gap:6px;color:var(--ink-soft);text-decoration:none">${icon('mail', 13)}<span>${esc(email)}</span></a>` : ''}
    </div>`;
  };
  const list = alerts || [];
  const open = list.filter((item) => item.status === 'OPEN').length;

  return `
  <div class="page-head">
    <div>
      <h2>心理预警</h2>
      <p>系统根据情绪记录触发预警。介入时请以关怀为主，处置说明会留档。</p>
    </div>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      ${exportMenu('employee.alerts')}
      <select class="select" style="width:150px;height:36px" data-alert-risk>
        <option value="" ${risk === '' ? 'selected' : ''}>全部风险</option>
        <option value="HIGH" ${risk === 'HIGH' ? 'selected' : ''}>高风险</option>
        <option value="MEDIUM" ${risk === 'MEDIUM' ? 'selected' : ''}>中风险</option>
        <option value="LOW" ${risk === 'LOW' ? 'selected' : ''}>低风险</option>
      </select>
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
        ${contactRow(alert.student_id)}
        <p class="small mt-12" style="color:var(--ink-soft)">${esc(alert.trigger_reason)}</p>
        <div class="row mt-12" style="gap:18px">
          <div class="grow">
            <div class="tiny muted mb-8">风险分值</div>
            <div class="progress"><i style="width:${Math.min(100, alert.risk_score)}%;background:${alert.risk_level === 'HIGH' ? 'var(--danger)' : alert.risk_level === 'MEDIUM' ? 'var(--gold)' : 'var(--ok)'}"></i></div>
          </div>
          <span class="mono">${alert.risk_score}/100</span>
        </div>
        ${alert.resolution_note ? `<div class="notice ${alert.status === 'RESOLVED' ? 'small mt-12' : 'notice--info small mt-12'}"${alert.status === 'RESOLVED' ? ' style="background:var(--ok-bg);border-color:#CDE7DA;color:#1B5E43"' : ''}>${alert.status === 'RESOLVED' ? '处置记录' : '跟进记录'}：${esc(alert.resolution_note)}</div>` : ''}
        ${alert.status !== 'RESOLVED' ? `
          <div class="row mt-16" style="gap:8px;justify-content:flex-end">
            ${alert.status === 'OPEN' ? `<button class="btn btn-ghost btn-sm" type="button" data-follow="${alert.id}">开始跟进</button>` : ''}
            <button class="btn btn-sm" type="button" data-close-alert="${alert.id}">记录处置并解除</button>
          </div>` : ''}
      </div>`).join('') : `<div class="card">${emptyState('当前没有预警记录', status || risk ? '试试放宽风险等级或状态筛选' : '系统检测到持续情绪低落时会自动生成预警')}</div>`}
  </div>`;
}

function mountAlerts(root) {
  const statusSelect = root.querySelector('[data-alert-status]');
  const riskSelect = root.querySelector('[data-alert-risk]');
  const applyFilters = () => {
    const params = new URLSearchParams();
    if (riskSelect?.value) params.set('risk', riskSelect.value);
    if (statusSelect?.value) params.set('status', statusSelect.value);
    const query = params.toString();
    window.location.hash = `/employee/alerts${query ? `?${query}` : ''}`;
  };
  statusSelect?.addEventListener('change', applyFilters);
  riskSelect?.addEventListener('change', applyFilters);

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
    <div class="row" style="gap:8px">
      ${exportMenu('employee.reports')}
      <span class="badge ${current ? 'badge-ok' : 'badge-warn'} badge-dot">${current ? '今日已提交' : '今日未提交'}</span>
    </div>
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

/**
 * 教学部团队看板：学员成绩与心理健康的部门汇总。
 *
 * 与销售侧看板并列——教学部负责人不需要线索数据，关心的是学员规模、成绩分布
 * 与心理风险；只看聚合数字，个案细节仍由班主任在心理预警页处理。
 */
async function renderTeachingBoard(ctx) {
  const data = await leaderApi.teachingOverview().catch((error) => {
    if (error.status === 403) return null;
    throw error;
  });
  if (!data || !data.department_id) {
    return `<div class="card">${emptyState('你还没有归属部门', '请联系管理员在「账号管理」中设置部门后再查看团队数据')}</div>`;
  }

  const bands = data.score_bands || {};
  const alertBands = data.alert_bands || {};
  const scoreRates = data.score_rates || {};
  const scoreExams = data.score_exams || [];
  const alertStatus = data.alert_status || {};
  const alertTotal = (alertStatus.OPEN || 0) + (alertStatus.FOLLOWING_UP || 0) + (alertStatus.RESOLVED || 0);
  const members = data.members || [];
  const alertByTeacher = data.alert_by_teacher || [];
  const alertCases = data.alert_cases || [];

  return `
  <div class="page-head">
    <div>
      <h2>${esc(data.department_name)} · 团队看板</h2>
      <p>${esc(data.job_title || '部门负责人')}视角：学员成绩与心理健康的部门汇总，个案仍由班主任处理；心理预警仅在高危时生成，中低风险只进情绪画像。</p>
    </div>
    <div class="row" style="gap:8px">
      <a class="btn btn-ghost btn-sm" href="#/employee/directory/students">${icon('users', 15)} 学员查询</a>
      <a class="btn btn-ghost btn-sm" href="#/employee/reports/team">${icon('layers', 15)} 日报汇总</a>
    </div>
  </div>

  <div class="tiles">
    <div class="tile tile--accent">
      <span class="label">团队成员</span>
      <span class="value">${data.team_size}<small>人</small></span>
      <span class="foot">今日已交日报 ${data.reported_today} 人</span>
    </div>
    <div class="tile">
      <span class="label">负责学员</span>
      <span class="value">${data.student_count}<small>人</small></span>
      <span class="foot">部门在册学员</span>
    </div>
    <div class="tile">
      <span class="label">成绩记录</span>
      <span class="value">${data.score_total}<small>条</small></span>
      <span class="foot">近 7 天录入 ${data.score_recent} 条${data.score_avg_percent !== null ? ` · 百分制均分 ${num(data.score_avg_percent, 1)}` : ''}</span>
    </div>
    <div class="tile ${data.high_risk_students ? 'tile--danger' : ''}">
      <span class="label">待介入心理预警</span>
      <span class="value">${data.alerts_open}<small>条</small></span>
      <span class="foot">涉及 ${data.high_risk_students} 名学生 · 高危 ${alertBands.HIGH || 0} 条</span>
    </div>
  </div>

  <div class="grid mt-24" style="grid-template-columns:1fr 1fr;gap:20px;align-items:stretch">
    <div class="card">
      <div class="card-head">
        <div><h3>成绩质量</h3><p class="sub">按各自量表判定，共 ${data.score_total} 条成绩</p></div>
        <span class="badge badge-plain">百分制均分 ${data.score_avg_percent ?? '—'}</span>
      </div>
      ${data.score_total ? `
      <div class="rate-grid">
        ${[
          ['优秀率', scoreRates.excellent, '#1E7550'],
          ['合格率', scoreRates.qualified, '#21618C'],
          ['不及格率', scoreRates.fail, '#B0382C'],
        ].map(([label, value, color]) => `
          <div class="rate-cell">
            <span class="rate-label">${label}</span>
            <b class="rate-value" style="color:${color}">${value}<small>%</small></b>
            <span class="rate-track"><span class="rate-fill" style="width:${Math.min(100, value)}%;background:${color}"></span></span>
          </div>`).join('')}
      </div>

      <div class="row-between mt-16 mb-8 score-hint">
        <span class="tiny muted">考试序次</span>
        <span class="tiny muted">优秀率与不及格率按每次考试单独计算</span>
      </div>
      <div class="exam-list">
        ${scoreExams.map((exam) => `
          <div class="exam-row">
            <span class="exam-index">第 ${exam.index} 次</span>
            <span class="exam-date">${esc(examDateLabel(exam.label))}</span>
            <span class="tiny muted">${exam.total} 条</span>
            <span class="grow"></span>
            <span class="exam-rates">
              <span style="color:#1E7550">优秀 ${exam.excellent_rate}%</span>
              <span class="sep">·</span>
              <span class="muted">合格 ${exam.qualified_rate}%</span>
              <span class="sep">·</span>
              <span style="color:${exam.fail_rate > 0 ? '#B0382C' : 'var(--muted)'}">不及格 ${exam.fail_rate}%</span>
            </span>
          </div>`).join('')}
      </div>` : `<div class="empty">${icon('book', 26)}<div>还没有成绩记录</div></div>`}
    </div>

    <div class="card alert-progress-card">
      <div class="card-head"><h3>预警处置进度</h3><span class="badge badge-plain">共 ${alertTotal} 条</span></div>
      ${alertTotal ? `<div class="donut-wrap">${donutChart([
        { label: '待介入', value: alertStatus.OPEN || 0, color: '#B0382C' },
        { label: '跟进中', value: alertStatus.FOLLOWING_UP || 0, color: '#B58A3F' },
        { label: '已解除', value: alertStatus.RESOLVED || 0, color: '#1E7550' },
      ], { size: 132, thickness: 14 })}</div>` : `<div class="empty">${icon('shield', 26)}<div>当前还没有心理预警</div></div>`}
    </div>
  </div>

  <div class="card mt-24">
    <div class="card-head">
      <div><h3>风险概览</h3><p class="sub">按负责班主任查看待介入预警，点名字进入学员名单</p></div>
    </div>
    <div class="kv-inline mb-16">
      <span>高危学生：<b>${data.high_risk_students} 人</b></span>
      <span>待处理反馈：<b>${data.open_tickets} 条</b></span>
      <span>未交日报：<b>${data.reports_missing_today} 人</b></span>
    </div>

    <div class="tiny muted mb-8">预警按班主任</div>
    ${alertByTeacher.length ? `<div class="stack" style="gap:0">
      ${alertByTeacher.map((row, index) => `
        <button type="button" class="alert-teacher-row"
                data-teacher="${esc(JSON.stringify({ ...row, department: data.department_name }))}"
                style="${index ? 'border-top:1px solid var(--line-soft)' : ''}">
          <span class="grow" style="text-align:left">
            <b style="font-size:13.8px">${esc(row.real_name)}</b>
            <span class="tiny muted"> · 涉及 ${row.students} 名学生</span>
            <span class="tiny muted"> · 点击查看联系方式</span>
          </span>
          ${row.high ? `<span class="badge badge-danger">高危 ${row.high} 条</span>` : ''}
          <span class="badge badge-plain">待介入 ${row.total} 条</span>
          ${icon('arrow', 14)}
        </button>`).join('')}
    </div>` : `<div class="empty">${icon('check', 24)}<div>当前没有待介入预警</div></div>`}

    <p class="small muted mt-16" style="line-height:1.8">
      此页只呈现部门整体情况，不含学生的情绪记录原文。具体个案由班主任在「心理预警」中联系、记录与解除；
      点上方姓名可查看该班主任的联系方式，个案摘要见下方「高危预警明细」。
    </p>
    <div class="row mt-16" style="gap:8px;flex-wrap:wrap">
      <a class="btn btn-ghost btn-sm" href="#/employee/directory/students">查看全部学员</a>
      <a class="btn btn-ghost btn-sm" href="#/employee/reports/team">催交日报</a>
    </div>
  </div>

  <div class="card mt-24">
    <div class="card-head">
      <div><h3>高危预警明细</h3><p class="sub">按风险分排序，只给触发摘要，具体沟通由班主任完成</p></div>
      <span class="badge badge-plain">待介入 ${data.alerts_open} 条</span>
    </div>
    ${alertCases.length ? `<div class="table-wrap">
      <table class="data">
        <thead><tr><th>学生</th><th>风险分</th><th>触发摘要</th><th>触发时间</th><th>负责班主任</th></tr></thead>
        <tbody>
          ${alertCases.map((item) => `
            <tr>
              <td class="primary">${esc(item.student_name || '—')}</td>
              <td><b style="color:#B0382C">${item.risk_score}</b><span class="tiny muted">/100</span></td>
              <td class="muted">${esc(item.reason || '—')}</td>
              <td class="muted nowrap">${esc(item.created_at ? item.created_at.slice(0, 16) : '—')}</td>
              <td>${esc(item.teacher_name || '未分配')}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p class="tiny muted mt-12" style="line-height:1.7">这里只呈现预警触发摘要与处置归属，不含学生情绪记录原文；如需进一步了解，请与负责班主任沟通。</p>`
    : `<div class="empty">${icon('check', 24)}<div>当前没有待介入的高危预警</div></div>`}
  </div>

  <div class="card mt-24">
    <div class="card-head">
      <div><h3>成员进度</h3><p class="sub">今日日报与负责学员一屏可见</p></div>
      <a class="btn-link small" href="#/employee/reports/team">按日期查看 ${icon('arrow', 14)}</a>
    </div>
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>成员</th><th>岗位</th><th>角色</th><th>负责学员</th><th>今日日报</th><th>最近日报</th></tr></thead>
        <tbody>
          ${members.length ? members.map((member) => `
            <tr>
              <td class="primary">${esc(member.real_name)}</td>
              <td class="muted">${esc(member.job_title || '—')}</td>
              <td class="tiny muted">${esc((member.roles || []).map((code) => ROLE_LABEL[code] || code).join(' / ') || '—')}</td>
              <td class="num">${member.student_count}</td>
              <td>${member.reported_today ? '<span class="badge badge-ok badge-dot">已提交</span>' : '<span class="badge badge-warn badge-dot">未提交</span>'}</td>
              <td class="muted nowrap">${esc(member.last_report_date ? fmtDate(member.last_report_date) : '—')}</td>
            </tr>`).join('') : `<tr><td colspan="6">${emptyState('部门暂无成员')}</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>`;
}

/**
 * 班主任联系方式弹窗。
 *
 * 负责人看到预警的第一动作通常是先打电话问情况，所以把电话、邮箱直接摆出来，
 * 而不是跳去学员名单再自己找人。
 */
function openTeacherContact(info) {
  const phone = (info.contact_phone || '').trim();
  const email = (info.contact_email || '').trim();
  const name = info.real_name || '班主任';
  openModal({
    title: `${name}的联系方式`,
    subtitle: '这些预警由这位班主任跟进，可以直接联系',
    body: `
      <div class="stack" style="gap:10px">
        <div class="row-between" style="gap:10px;flex-wrap:wrap">
          <b>${esc(name)}</b>
          <span class="tiny muted">${esc(info.job_title || '班主任')} · ${esc(info.department || '—')}</span>
        </div>
        ${phone ? `<a class="consult-way" href="tel:${esc(phone.replace(/\s/g, ''))}">
            <span class="consult-way__label">电话</span>
            <b class="consult-way__value">${esc(phone)}</b>
            <span class="consult-way__hint">工作时间可直接拨打</span>
          </a>` : `<div class="notice small">还没填写联系电话，可到「部门员工」里补充。</div>`}
        ${email ? `<a class="consult-way" href="mailto:${esc(email)}">
            <span class="consult-way__label">邮箱</span>
            <b class="consult-way__value">${esc(email)}</b>
            <span class="consult-way__hint">适合把情况说明一并发过去</span>
          </a>` : ''}
      </div>
      <div class="kv-inline mt-16">
        <span>待介入：<b>${info.total} 条</b></span>
        <span>高危：<b>${info.high} 条</b></span>
        <span>负责学员：<b>${info.students} 名</b></span>
      </div>`,
    footer: `<div class="consult-foot">
               <button class="btn btn-ghost btn-sm" type="button" data-contact-close>关闭</button>
               <a class="btn btn-ghost btn-sm" href="#/employee/directory/students?teacher=${encodeURIComponent(name)}" data-contact-students>查看 TA 的学员</a>
               ${phone ? `<a class="btn btn-sm" href="tel:${esc(phone.replace(/\s/g, ''))}">拨打电话</a>` : ''}
             </div>`,
    onMount(modalEl, close) {
      modalEl.querySelector('[data-contact-close]')?.addEventListener('click', close);
      modalEl.querySelector('[data-contact-students]')?.addEventListener('click', () => close());
    },
  });
}

function mountTeachingBoard(root) {
  root.querySelectorAll('[data-teacher]').forEach((button) => {
    button.addEventListener('click', () => {
      try {
        openTeacherContact(JSON.parse(button.dataset.teacher));
      } catch {
        toast('联系方式读取失败，请刷新后重试', 'err');
      }
    });
  });
}

/** 考试日期标签：完整日期取月日，未标注考试保留原文字。 */
function examDateLabel(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value).slice(5) : String(value || '未标注');
}

async function renderTeam(ctx) {
  if (!isLeader(ctx.user)) {
    return `<div class="card">${emptyState('当前账号没有团队看板权限', '该功能仅对部门负责人开放')}</div>`;
  }
  // 教学部不做客户线索，看板换成学员成绩与心理健康的汇总。
  if (isTeachingDept(ctx.user)) return renderTeachingBoard(ctx);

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
      ${exportMenu('employee.reports')}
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
      <p>用一句话完成查询与审批。助手负责理解你的意图，实际执行仍走受控接口，不会直接改动数据库。</p>
    </div>
    <span class="badge badge-plain" data-agent-status>连接中…</span>
  </div>

  <div class="grid assistant-grid" style="grid-template-columns:1.5fr 1fr;gap:20px;align-items:start">
    <div class="card card--flush">
      <div class="row" style="gap:10px;padding:14px 18px;border-bottom:1px solid var(--line-soft)">
        <span class="avatar" style="background:var(--navy);color:#fff">${icon('spark', 16)}</span>
        <div class="grow">
          <b style="font-size:14px">海驿跨境留学智服系统 · 业务助手</b>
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
          助手未连通时会自动切回受控指令解析，只识别「查客户 陈先生」「审批请假 1 通过」这类固定格式，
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
      statusEl.textContent = online ? `在线${identity ? `，${identity}` : ''}` : '受控指令模式';
      statusEl.className = `badge ${online ? 'badge-ok' : 'badge-plain'}`;
    },
    fallback: async (text) => {
      try {
        const result = await employeeApi.command(text);
        const label = COMMAND_LABELS[result.intent] || '受控指令';
        return `**已按「${label}」执行**\n\n${result.message}`;
      } catch (error) {
        const hint = [
          '离线状态下只支持受控指令，可以这样说：',
          '- 查成绩 李思远',
          '- 查日报',
          '- 查客户 梁女士',
          '- 查投诉 12',
          '- 审批请假 12 通过',
        ].join('\n');
        // 后端 422 会把全部指令格式带回来，对员工太长，这里只保留一句原因。
        const reason = /未识别指令|Not supported|422/.test(error.message || '')
          ? '这句话没能识别成受控指令。'
          : (error.message || '这条指令暂时无法执行');
        return `${reason}\n\n${hint}`;
      }
    },
  });

  root.querySelector('[data-reset]')?.addEventListener('click', () => chat.reset());
}

/* ------------------------------------------------------------------ 成绩管理（班主任） */

// 分段按各考试的实际门槛，不做百分比换算：雅思 6.5 是多数项目直录线，不应显示成「及格」
const SCORE_BANDS = [
  { key: 'excellent', label: '优秀', percent: '百分制 ≥90', ielts: '雅思 ≥7.0', toefl: '托福 ≥100' },
  { key: 'good', label: '良好', percent: '百分制 80–89', ielts: '雅思 6.0–6.5', toefl: '托福 80–99' },
  { key: 'pass', label: '及格', percent: '百分制 60–79', ielts: '雅思 5.0–5.5', toefl: '托福 60–79' },
  { key: 'fail', label: '不及格', percent: '百分制 <60', ielts: '雅思 <5.0', toefl: '托福 <60' },
];

/** 分段由后端按考试门槛判定，这里只做展示兜底。 */
function scoreChip(record) {
  const fallbackPercent = Number(record.percent ?? 0);
  const band = record.band
    || (fallbackPercent >= 90 ? 'excellent' : fallbackPercent >= 75 ? 'good' : fallbackPercent >= 60 ? 'pass' : 'fail');
  const label = record.band_label
    || (SCORE_BANDS.find((item) => item.key === band)?.label || '');
  const tip = `${record.scale_label || '百分制'}｜${label}`;
  return `<span class="score-chip score-chip--${band}" title="${esc(tip)}">${num(record.score, 1)}<em>${esc(label)}</em></span>`;
}

async function renderScoreManage(ctx) {
  if (!isTeacher(ctx.user)) {
    return `<div class="card">${emptyState('当前账号没有成绩管理权限', '该功能仅对班主任开放')}</div>`;
  }
  const filters = {
    name: ctx.query.name || '',
    course: ctx.query.course || '',
    semester: ctx.query.semester || '',
    min: ctx.query.min || '',
    max: ctx.query.max || '',
  };
  const [students, records] = await Promise.all([
    employeeApi.students().catch(() => []),
    employeeApi.scoreRecords({
      student_name: filters.name,
      course_name: filters.course,
      semester: filters.semester,
      min_score: filters.min,
      max_score: filters.max,
    }).catch((error) => {
      if (error.status === 403) return [];
      throw error;
    }),
  ]);
  const nameOf = (studentId) => (students || []).find((item) => item.student_id === studentId)?.real_name || `学生 #${studentId}`;
  const list = records || [];

  return `
  <div class="page-head">
    <div><h2>成绩管理</h2><p>只显示你负责学生的成绩。可按学生、课程、学期与分数区间筛选，分数按分段着色。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu('employee.scores')}
      <button class="btn btn-sm" type="button" data-new-score>${icon('plus', 15)} 录入成绩</button>
    </div>
  </div>

  <div class="card">
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
      <input class="input" style="width:130px;height:36px" data-filter="name" placeholder="学生姓名" value="${esc(filters.name)}">
      <input class="input" style="width:150px;height:36px" data-filter="course" placeholder="课程名称" value="${esc(filters.course)}">
      <input class="input" style="width:160px;height:36px" data-filter="semester" placeholder="学期，如 2026秋" value="${esc(filters.semester)}">
      <div class="row" style="gap:6px;align-items:center">
        <input class="input" style="width:90px;height:36px" type="number" min="0" step="0.5" data-filter="min" placeholder="分数下限" value="${esc(filters.min)}">
        <span class="muted small">—</span>
        <input class="input" style="width:90px;height:36px" type="number" min="0" step="0.5" data-filter="max" placeholder="分数上限" value="${esc(filters.max)}">
      </div>
      <button class="btn" style="height:36px" type="button" data-apply>查询</button>
      <button class="btn btn-ghost" style="height:36px" type="button" data-reset>重置</button>
      <span class="tiny muted" style="margin-left:auto">共 ${list.length} 条</span>
    </div>
  </div>

  <div class="table-wrap card mt-16">
    <table class="data">
      <thead><tr><th>学生</th><th>课程</th><th>分数</th><th>学期</th><th>录入时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${list.length ? list.map((item) => `
          <tr>
            <td class="primary nowrap">${esc(nameOf(item.student_id))}</td>
            <td>${esc(item.course_name)}</td>
            <td>${scoreChip(item)}</td>
            <td class="muted nowrap">${esc(item.semester || '—')}</td>
            <td class="muted nowrap">${esc(fmtDate(item.created_at))}</td>
            <td><div class="actions">
              <button class="btn btn-ghost btn-xs" type="button" data-edit-score='${esc(JSON.stringify(item))}'>编辑</button>
              <button class="btn btn-ghost btn-xs" type="button" data-delete-score="${item.id}"
                data-label="${esc(`${nameOf(item.student_id)} · ${item.course_name}`)}">删除</button>
            </div></td>
          </tr>`).join('') : `<tr><td colspan="6">${emptyState('没有匹配的成绩', '试试调整筛选，或录入一条新成绩')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountScoreManage(root, ctx) {
  const apply = () => {
    const params = {};
    root.querySelectorAll('[data-filter]').forEach((input) => {
      const value = (input.value || '').trim();
      if (value) params[input.dataset.filter] = value;
    });
    if (params.min && params.max && Number(params.min) > Number(params.max)) {
      toast('分数下限不能大于上限', 'err');
      return;
    }
    goQuery('/employee/scores', params);
  };
  root.querySelector('[data-apply]')?.addEventListener('click', apply);
  root.querySelector('[data-reset]')?.addEventListener('click', () => goQuery('/employee/scores', {}));
  root.querySelectorAll('[data-filter]').forEach((input) => {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') apply();
    });
  });

  delegate(root, 'click', '[data-new-score]', async () => {
    const students = await employeeApi.students().catch(() => []);
    openScoreForm(students || [], null);
  });
  delegate(root, 'click', '[data-edit-score]', async (button) => {
    const students = await employeeApi.students().catch(() => []);
    openScoreForm(students || [], JSON.parse(button.dataset.editScore));
  });
  delegate(root, 'click', '[data-delete-score]', async (button) => {
    const ok = await confirmDialog({
      title: '删除成绩记录',
      message: `删除「${button.dataset.label}」后不再出现在成绩列表与统计中；如需找回，可由管理员在后台恢复。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await employeeApi.deleteScore(button.dataset.deleteScore);
      toast('已删除该成绩');
      await render();
    } catch (error) {
      toast(error.message || '删除失败', 'err');
    }
  });
}

function openScoreForm(students, record) {
  const isEdit = Boolean(record);
  openModal({
    title: isEdit ? '编辑成绩' : '录入成绩',
    subtitle: isEdit ? `${record.course_name} · ${num(record.score, 1)} 分` : '分数支持 0–150，雅思等小分制会自动换算',
    body: `<form data-score-edit>
      <div class="form-grid">
        <div class="field span-2">
          <label for="sm-student">学生 *</label>
          <select class="select" id="sm-student" name="student_id" required>
            <option value="">请选择学生</option>
            ${(students || []).map((item) => `<option value="${item.student_id}" ${record?.student_id === item.student_id ? 'selected' : ''}>${esc(item.real_name)}${item.student_number ? `（${esc(item.student_number)}）` : ''}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="sm-course">课程名称 *</label>
          <input class="input" id="sm-course" name="course_name" required maxlength="200"
            placeholder="例如：雅思听力 / 德语 A1" value="${esc(record?.course_name || '')}">
        </div>
        <div class="field">
          <label for="sm-score">分数 *</label>
          <input class="input" id="sm-score" name="score" type="number" min="0" max="150" step="0.5" required
            value="${record ? num(record.score, 1) : ''}">
        </div>
        <div class="field span-2">
          <label for="sm-semester">学期</label>
          <input class="input" id="sm-semester" name="semester" maxlength="100" placeholder="如 2026秋" value="${esc(record?.semester || '')}">
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>${isEdit ? '保存修改' : '保存成绩'}</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-score-edit]');
      const save = modal.querySelector('[data-save]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      save.addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        const payload = {
          student_id: Number(values.student_id),
          course_name: values.course_name,
          score: Number(values.score),
          semester: values.semester || null,
        };
        if (isEdit) await employeeApi.updateScore(record.id, payload);
        else await employeeApi.createScore(payload);
        close();
        toast(isEdit ? '成绩已更新' : '成绩已保存');
        await render();
      }, { submitButton: save });
    },
  });
}

/* ------------------------------------------------------------------ 部门员工 / 学员（部门负责人） */

/** 带查询参数的站内跳转：空值不写进 URL，避免地址栏出现一堆 &x=。 */
function goQuery(path, params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  });
  const text = search.toString();
  window.location.hash = `${path}${text ? `?${text}` : ''}`;
}

const ENROLLMENT_OPTIONS = [['', '全部入学状态'], ['ACTIVE', '在读'], ['GRADUATED', '已毕业'], ['WITHDRAWN', '已退学']];
const TEAM_ROLE_OPTIONS = [['', '全部角色'], ['ADVISOR', '顾问'], ['CLASS_TEACHER', '班主任']];

async function renderTeamEmployees(ctx) {
  if (!isLeader(ctx.user)) {
    return `<div class="card">${emptyState('当前账号没有部门员工权限', '该功能仅对部门负责人开放')}</div>`;
  }
  const filters = {
    keyword: ctx.query.q || '',
    job: ctx.query.job || '',
    role: ctx.query.role || '',
    status: ctx.query.status || '',
  };
  const rows = await leaderApi.teamEmployees({
    keyword: filters.keyword,
    job_title: filters.job,
    role: filters.role,
    account_status: filters.status,
  });
  const list = rows || [];

  return `
  <div class="page-head">
    <div>
      <h2>部门员工</h2>
      <p>只显示你所在部门的成员（不含平台管理员）。可新增账号、改岗位与角色；停用账号由平台管理员在「账号管理」处理。</p>
    </div>
    <button class="btn btn-sm" type="button" data-new-employee>${icon('plus', 15)} 新增成员</button>
  </div>

  <div class="card">
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
      <input class="input" style="width:150px;height:36px" data-filter="keyword" placeholder="姓名" value="${esc(filters.keyword)}">
      <input class="input" style="width:150px;height:36px" data-filter="job" placeholder="岗位" value="${esc(filters.job)}">
      <select class="select" style="width:130px;height:36px" data-filter="role">
        ${TEAM_ROLE_OPTIONS.map(([value, label]) => `<option value="${value}" ${filters.role === value ? 'selected' : ''}>${label}</option>`).join('')}
      </select>
      <select class="select" style="width:130px;height:36px" data-filter="status">
        ${[['', '全部状态'], ['ACTIVE', '正常'], ['DISABLED', '已停用']].map(([value, label]) => `<option value="${value}" ${filters.status === value ? 'selected' : ''}>${label}</option>`).join('')}
      </select>
      <button class="btn" style="height:36px" type="button" data-apply>查询</button>
      <button class="btn btn-ghost" style="height:36px" type="button" data-reset>重置</button>
      <span class="tiny muted" style="margin-left:auto">共 ${list.length} 人</span>
    </div>
  </div>

  <div class="table-wrap card mt-16">
    <table class="data">
      <thead><tr><th>姓名</th><th>登录名</th><th>岗位</th><th>角色</th><th>账号</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${list.length ? list.map((item) => `
          <tr>
            <td class="primary">${esc(item.real_name)}${item.user_id === ctx.user.id ? ' <span class="tiny muted">本人</span>' : ''}</td>
            <td class="mono">${esc(item.username)}</td>
            <td class="muted">${esc(item.job_title || '—')}</td>
            <td><div class="tag-list">${(item.roles || []).map((code) => `<span class="tag">${esc(ROLE_LABEL[code] || code)}</span>`).join('') || '—'}</div></td>
            <td>${badge('account', item.account_status)}</td>
            <td><div class="actions">
              <button class="btn btn-ghost btn-xs" type="button" data-edit-employee='${esc(JSON.stringify(item))}'>编辑</button>
            </div></td>
          </tr>`).join('') : `<tr><td colspan="6">${emptyState('没有匹配的成员', '试试调整筛选，或新增一位成员')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountTeamEmployees(root) {
  const apply = () => {
    const params = {};
    root.querySelectorAll('[data-filter]').forEach((input) => {
      const value = (input.value || '').trim();
      if (!value) return;
      const key = input.dataset.filter;
      // 姓名走 q，其余字段直接沿用接口参数名
      params[key === 'keyword' ? 'q' : key] = value;
    });
    goQuery('/employee/directory/employees', params);
  };
  root.querySelector('[data-apply]')?.addEventListener('click', apply);
  root.querySelector('[data-reset]')?.addEventListener('click', () => goQuery('/employee/directory/employees', {}));
  root.querySelectorAll('[data-filter]').forEach((input) => {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') apply();
    });
  });

  delegate(root, 'click', '[data-new-employee]', () => openTeamEmployeeForm(null));
  delegate(root, 'click', '[data-edit-employee]', (button) => openTeamEmployeeForm(JSON.parse(button.dataset.editEmployee)));
}

function openTeamEmployeeForm(employee) {
  const isEdit = Boolean(employee);
  const hasRole = (code) => (employee?.roles || []).includes(code);

  openModal({
    title: isEdit ? '编辑员工' : '新增员工',
    subtitle: isEdit ? `${employee.real_name} · ${employee.username}` : '账号会落在你所在的部门',
    wide: true,
    body: `<form data-employee-form>
      <div class="form-grid">
        <div class="field">
          <label for="te-name">姓名 *</label>
          <input class="input" id="te-name" name="real_name" required maxlength="50" value="${esc(employee?.real_name || '')}">
        </div>
        <div class="field">
          <label for="te-job">岗位</label>
          <input class="input" id="te-job" name="job_title" maxlength="100" placeholder="如 班主任 / 留学顾问" value="${esc(employee?.job_title || '')}">
        </div>
        ${isEdit ? `<div class="field">
          <label for="te-status">在职状态</label>
          <select class="select" id="te-status" name="employment_status">
            ${[['ACTIVE', '在职'], ['INACTIVE', '离职']].map(([value, label]) => `<option value="${value}" ${employee.employment_status === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>` : `<div class="field">
          <label for="te-username">登录名 *</label>
          <input class="input" id="te-username" name="username" required minlength="3" maxlength="50"
            pattern="[A-Za-z0-9_.\\-]+" placeholder="例如 teacher03" value="">
        </div>
        <div class="field">
          <label for="te-password">初始密码 *</label>
          <input class="input" id="te-password" name="password" type="password" required minlength="8" maxlength="64" placeholder="至少 8 位，含字母与数字">
        </div>`}
        <div class="field span-2">
          <label>角色 *</label>
          <div class="row" style="gap:18px">
            <label class="check-inline"><input type="checkbox" data-team-role="CLASS_TEACHER" ${hasRole('CLASS_TEACHER') ? 'checked' : ''}> 班主任</label>
            <label class="check-inline"><input type="checkbox" data-team-role="ADVISOR" ${hasRole('ADVISOR') ? 'checked' : ''}> 顾问</label>
          </div>
          <span class="hint">只能分配班主任或顾问；管理员与负责人角色请找平台管理员</span>
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>${isEdit ? '保存修改' : '创建账号'}</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-employee-form]');
      const save = modal.querySelector('[data-save]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      save.addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        const roles = [...form.querySelectorAll('[data-team-role]:checked')].map((input) => input.dataset.teamRole);
        if (!roles.length) throw new Error('请至少选择一个角色');
        if (isEdit) {
          await leaderApi.updateTeamEmployee(employee.user_id, {
            real_name: values.real_name,
            job_title: values.job_title || null,
            employment_status: values.employment_status,
            roles,
          });
        } else {
          await leaderApi.createTeamEmployee({
            username: values.username,
            password: values.password,
            real_name: values.real_name,
            job_title: values.job_title || null,
            roles,
          });
        }
        close();
        toast(isEdit ? '已保存修改' : '已新增成员');
        await render();
      }, { submitButton: save });
    },
  });
}

async function renderTeamStudents(ctx) {
  if (!isLeader(ctx.user)) {
    return `<div class="card">${emptyState('当前账号没有学员查询权限', '该功能仅对部门负责人开放')}</div>`;
  }
  const filters = {
    keyword: ctx.query.q || '',
    number: ctx.query.number || '',
    teacher: ctx.query.teacher || '',
    enrollment: ctx.query.enrollment || '',
  };
  const rows = await leaderApi.teamStudents({
    keyword: filters.keyword,
    student_number: filters.number,
    teacher_name: filters.teacher,
    enrollment_status: filters.enrollment,
  });
  const list = rows || [];

  return `
  <div class="page-head">
    <div>
      <h2>学员查询</h2>
      <p>只显示本部门范围内的学员。可新增学员、改学号与入学状态；班主任在「班主任设置」里单独指定，停用账号由平台管理员处理。</p>
    </div>
    <button class="btn btn-sm" type="button" data-new-student>${icon('plus', 15)} 新增学员</button>
  </div>

  <div class="card">
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
      <input class="input" style="width:140px;height:36px" data-filter="q" placeholder="姓名" value="${esc(filters.keyword)}">
      <input class="input" style="width:140px;height:36px" data-filter="number" placeholder="学号" value="${esc(filters.number)}">
      <input class="input" style="width:140px;height:36px" data-filter="teacher" placeholder="班主任" value="${esc(filters.teacher)}">
      <select class="select" style="width:140px;height:36px" data-filter="enrollment">
        ${ENROLLMENT_OPTIONS.map(([value, label]) => `<option value="${value}" ${filters.enrollment === value ? 'selected' : ''}>${label}</option>`).join('')}
      </select>
      <button class="btn" style="height:36px" type="button" data-apply>查询</button>
      <button class="btn btn-ghost" style="height:36px" type="button" data-reset>重置</button>
      <span class="tiny muted" style="margin-left:auto">共 ${list.length} 人</span>
    </div>
  </div>

  <div class="table-wrap card mt-16">
    <table class="data">
      <thead><tr><th>姓名</th><th>学号</th><th>班主任</th><th>入学状态</th><th>账号</th><th>班主任设置</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${list.length ? list.map((item) => `
          <tr>
            <td class="primary">${esc(item.real_name)}</td>
            <td class="mono">${esc(item.student_number || '—')}</td>
            <td>${(item.class_teachers || []).length ? esc(item.class_teachers.join('、')) : '<span class="muted">未分配</span>'}</td>
            <td>${badge('enrollment', item.enrollment_status)}</td>
            <td>${badge('account', item.account_status)}</td>
            <td><button class="btn btn-ghost btn-xs" type="button" data-set-teacher='${esc(JSON.stringify(item))}'>${(item.class_teachers || []).length ? '调整' : '指定'}</button></td>
            <td><div class="actions">
              <button class="btn btn-ghost btn-xs" type="button" data-edit-student='${esc(JSON.stringify(item))}'>编辑</button>
            </div></td>
          </tr>`).join('') : `<tr><td colspan="7">${emptyState('没有匹配的学员', '试试调整筛选，或新增一位学员')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountTeamStudents(root) {
  const apply = () => {
    const params = {};
    root.querySelectorAll('[data-filter]').forEach((input) => {
      const value = (input.value || '').trim();
      if (value) params[input.dataset.filter] = value;
    });
    goQuery('/employee/directory/students', params);
  };
  root.querySelector('[data-apply]')?.addEventListener('click', apply);
  root.querySelector('[data-reset]')?.addEventListener('click', () => goQuery('/employee/directory/students', {}));
  root.querySelectorAll('[data-filter]').forEach((input) => {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') apply();
    });
  });

  delegate(root, 'click', '[data-new-student]', () => openTeamStudentForm(null));
  delegate(root, 'click', '[data-edit-student]', (button) => openTeamStudentForm(JSON.parse(button.dataset.editStudent)));
  delegate(root, 'click', '[data-set-teacher]', (button) => openTeacherPicker(JSON.parse(button.dataset.setTeacher)));
}

function openTeamStudentForm(student) {
  const isEdit = Boolean(student);

  openModal({
    title: isEdit ? '编辑学员' : '新增学员',
    subtitle: isEdit ? `${student.real_name} · ${student.student_number || '无学号'}` : '学号留空会按现有编号顺延生成；班主任可在列表里单独设置',
    wide: true,
    body: `<form data-student-form>
      <div class="form-grid">
        <div class="field">
          <label for="ts-name">姓名 *</label>
          <input class="input" id="ts-name" name="real_name" required maxlength="50" value="${esc(student?.real_name || '')}">
        </div>
        <div class="field">
          <label for="ts-number">学号</label>
          <input class="input" id="ts-number" name="student_number" maxlength="80" placeholder="留空自动生成" value="${esc(student?.student_number || '')}">
        </div>
        ${isEdit ? `<div class="field">
          <label for="ts-enrollment">入学状态</label>
          <select class="select" id="ts-enrollment" name="enrollment_status">
            ${ENROLLMENT_OPTIONS.slice(1).map(([value, label]) => `<option value="${value}" ${student.enrollment_status === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>` : `<div class="field">
          <label for="ts-username">登录名 *</label>
          <input class="input" id="ts-username" name="username" required minlength="3" maxlength="50"
            pattern="[A-Za-z0-9_.\\-]+" placeholder="例如 student03" value="">
        </div>
        <div class="field">
          <label for="ts-password">初始密码 *</label>
          <input class="input" id="ts-password" name="password" type="password" required minlength="8" maxlength="64" placeholder="至少 8 位，含字母与数字">
        </div>`}
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>${isEdit ? '保存修改' : '创建学员'}</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-student-form]');
      const save = modal.querySelector('[data-save]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      save.addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        if (isEdit) {
          await leaderApi.updateTeamStudent(student.student_profile_id, {
            real_name: values.real_name,
            student_number: values.student_number || '',
            enrollment_status: values.enrollment_status,
          });
        } else {
          await leaderApi.createTeamStudent({
            username: values.username,
            password: values.password,
            real_name: values.real_name,
            student_number: values.student_number || null,
            class_teacher_ids: [],
          });
        }
        close();
        toast(isEdit ? '已保存修改' : '已新增学员');
        await render();
      }, { submitButton: save });
    },
  });
}

/** 班主任设置：输入姓名模糊筛选本部门班主任，勾选后一次保存。 */
async function openTeacherPicker(student) {
  const teachers = (await leaderApi.teamEmployees({ role: 'CLASS_TEACHER' }).catch(() => [])) || [];
  const selected = new Set(student.class_teacher_ids || []);

  openModal({
    title: '设置班主任',
    subtitle: `${student.real_name} · ${student.student_number || '无学号'} · 当前 ${student.class_teachers?.length ? student.class_teachers.join('、') : '未分配'}`,
    wide: true,
    body: `<div class="stack" style="gap:12px">
      <input class="input" data-teacher-search placeholder="输入姓名模糊搜索，如「赵」" autocomplete="off">
      <div class="stack" style="gap:6px;max-height:300px;overflow:auto" data-teacher-list>
        ${teachers.length ? teachers.map((teacher) => `
          <label class="check-inline" data-teacher-item data-name="${esc(teacher.real_name)}">
            <input type="checkbox" data-teacher-id="${teacher.user_id}" ${selected.has(teacher.user_id) ? 'checked' : ''}>
            ${esc(teacher.real_name)}${teacher.job_title ? `<span class="tiny muted"> · ${esc(teacher.job_title)}</span>` : ''}
          </label>`).join('')
          : '<div class="tiny muted">本部门还没有班主任角色员工，请先在「部门员工」里新增</div>'}
      </div>
      <div class="tiny muted" data-teacher-empty hidden>没有匹配的班主任</div>
    </div>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>确定</button>`,
    onMount(modal, close) {
      const search = modal.querySelector('[data-teacher-search]');
      const list = modal.querySelector('[data-teacher-list]');
      const empty = modal.querySelector('[data-teacher-empty]');
      const items = [...modal.querySelectorAll('[data-teacher-item]')];

      const filter = () => {
        const keyword = (search.value || '').trim();
        let visible = 0;
        items.forEach((item) => {
          const hit = !keyword || (item.dataset.name || '').includes(keyword);
          // .check-inline 自带 display:inline-flex，hidden 属性会被样式覆盖，这里直接控制 display
          item.style.display = hit ? '' : 'none';
          if (hit) visible += 1;
        });
        if (empty) empty.style.display = (visible === 0 && items.length) ? '' : 'none';
      };
      search.addEventListener('input', filter);
      search.focus();

      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-save]').addEventListener('click', async () => {
        const ids = [...list.querySelectorAll('[data-teacher-id]:checked')].map((input) => Number(input.dataset.teacherId));
        try {
          await leaderApi.updateTeamStudent(student.student_profile_id, { class_teacher_ids: ids });
          close();
          toast(ids.length ? `已设置 ${ids.length} 位班主任` : '已清空班主任');
          await render();
        } catch (error) {
          toast(error.message || '设置失败', 'err');
        }
      });
    },
  });
}

/* ------------------------------------------------------------------ 导出路由 */

const layout = 'app';

export const employeeRoutes = [
  { path: '/employee', title: '工作台', layout, requiresAuth: true, allow: employeeGuard, denyTo: '/login', render: renderWorkbench, mounted: mountWorkbench },
  { path: '/employee/crm', title: '客户线索', layout, requiresAuth: true, allow: isAdvisor, denyTo: '/employee', render: renderCrm, mounted: mountCrm },
  { path: '/employee/students', title: '学生事务', layout, requiresAuth: true, allow: isTeacher, denyTo: '/employee', render: renderStudents, mounted: mountStudents },
  { path: '/employee/my-students', title: '学生信息', layout, requiresAuth: true, allow: isTeacher, denyTo: '/employee', render: renderMyStudents, mounted: mountMyStudents },
  { path: '/employee/scores', title: '成绩管理', layout, requiresAuth: true, allow: isTeacher, denyTo: '/employee', render: renderScoreManage, mounted: mountScoreManage },
  { path: '/employee/alerts', title: '心理预警', layout, requiresAuth: true, allow: isTeacher, denyTo: '/employee', render: renderAlerts, mounted: mountAlerts },
  { path: '/employee/reports', title: '我的日报', layout, requiresAuth: true, allow: employeeGuard, denyTo: '/login', render: renderDailyReport, mounted: mountDailyReport },
  { path: '/employee/reports/team', title: '日报汇总', layout, requiresAuth: true, allow: isLeader, denyTo: '/employee', render: renderTeamReports, mounted: mountTeamReports },
  { path: '/employee/team', title: '团队看板', layout, requiresAuth: true, allow: isLeader, denyTo: '/employee', render: renderTeam, mounted: mountTeachingBoard },
  { path: '/employee/directory/employees', title: '部门员工', layout, requiresAuth: true, allow: isLeader, denyTo: '/employee', render: renderTeamEmployees, mounted: mountTeamEmployees },
  { path: '/employee/directory/students', title: '学员查询', layout, requiresAuth: true, allow: isTeachingDept, denyTo: '/employee', render: renderTeamStudents, mounted: mountTeamStudents },
  { path: '/employee/assistant', title: '指令助手', layout, requiresAuth: true, allow: employeeGuard, denyTo: '/login', render: renderCommand, mounted: mountCommand },
];
