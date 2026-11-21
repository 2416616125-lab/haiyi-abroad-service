/**
 * 数据管理平台（管理员）。
 *
 * 覆盖账号与权限、员工与学生信息、组织架构、业务数据明细与内容发布。
 * 所有写操作都调用既有后台接口；前端只负责收集参数与展示结果。
 */

import { adminApi } from '../core/api.js';
import {
  badge, bindSubmit, confirmDialog, delegate, donutChart, emptyState, esc, fmtDate, fmtDateTime, icon, num,
  openModal, pager, ROLE_LABEL, toast, toDateTimeLocal,
} from '../core/ui.js';
import { render } from '../core/router.js';
import { exportMenu } from '../core/export.js';

const isAdmin = (user) => (user?.roles || []).includes('ADMIN');
const PAGE_SIZE = 12;
const ROLE_CODES = ['STUDENT', 'ADVISOR', 'CLASS_TEACHER', 'LEADER', 'ADMIN'];
// 员工信息页可分配的角色：管理员权限仍在账号管理里单独授予
const EMPLOYEE_ROLE_CODES = ['ADVISOR', 'CLASS_TEACHER', 'LEADER'];

function goQuery(path, params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  });
  const text = search.toString();
  window.location.hash = `${path}${text ? `?${text}` : ''}`;
}

function toolbar(selects, extra = '') {
  return `<div class="card" style="padding:14px 18px">
    <div class="row-between" style="flex-wrap:wrap;gap:12px">
      <div class="row" style="gap:10px;flex-wrap:wrap">${selects}</div>
      ${extra}
    </div>
  </div>`;
}

function statusSelect(options, current) {
  return `<select class="select" style="width:140px;height:36px" data-filter>
    ${options.map(([value, label]) => `<option value="${value}" ${current === value ? 'selected' : ''}>${label}</option>`).join('')}
  </select>`;
}

function keywordInput(value, placeholder = '搜索关键词') {
  return `<input class="input" style="width:210px;height:36px" placeholder="${esc(placeholder)}" data-keyword value="${esc(value || '')}">`;
}

function bindFilters(root, basePath) {
  root.querySelectorAll('[data-filter]').forEach((select) => {
    select.addEventListener('change', () => {
      const keyword = root.querySelector('[data-keyword]')?.value.trim() || '';
      goQuery(basePath, { status: select.value, q: keyword });
    });
  });
  const input = root.querySelector('[data-keyword]');
  if (input) {
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const status = root.querySelector('[data-filter]')?.value || '';
      goQuery(basePath, { status, q: input.value.trim() });
    });
  }
}

function bindPager(root, basePath, page) {
  root.querySelectorAll('[data-page]').forEach((button) => {
    button.addEventListener('click', () => {
      const status = root.querySelector('[data-filter]')?.value || '';
      const keyword = root.querySelector('[data-keyword]')?.value.trim() || '';
      goQuery(basePath, { status, q: keyword, offset: button.dataset.page });
    });
  });
}

/* ------------------------------------------------------------------ 概览 */

async function renderAdminHome(ctx) {
  const [overview, psych, leads, tickets, events] = await Promise.all([
    adminApi.overview(),
    adminApi.psychSummary().catch(() => null),
    adminApi.leads({ limit: 100 }).catch(() => ({ items: [] })),
    adminApi.tickets({ limit: 5 }).catch(() => ({ items: [] })),
    adminApi.events().catch(() => []),
  ]);

  const leadItems = leads.items || [];
  const countBy = (status) => leadItems.filter((item) => item.status === status).length;
  const publishedEvents = (events || []).filter((item) => item.status === 'PUBLISHED');

  return `
  <div class="page-head">
    <div>
      <h2>平台概览</h2>
      <p>账号、线索、工单与内容发布的全景数据。敏感个案不在此页展示。</p>
    </div>
    <div class="row" style="gap:8px">
      <a class="btn btn-ghost btn-sm" href="#/admin/users">${icon('plus', 15)} 新建账号</a>
      <a class="btn btn-sm" href="#/admin/leads">查看线索</a>
    </div>
  </div>

  <div class="tiles tiles--5">
    <div class="tile tile--accent">
      <span class="label">账号总数</span>
      <span class="value">${overview.user_count}</span>
      <span class="foot">学员 ${overview.student_count} · 员工 ${overview.employee_count}</span>
    </div>
    <div class="tile">
      <span class="label">活跃线索</span>
      <span class="value">${overview.active_lead_count}<small>条</small></span>
      <span class="foot">新线索与跟进中</span>
    </div>
    <div class="tile ${overview.open_alert_count ? 'tile--gold' : ''}">
      <span class="label">待介入预警</span>
      <span class="value">${overview.open_alert_count}<small>条</small></span>
      <span class="foot">需班主任跟进</span>
    </div>
    <div class="tile">
      <span class="label">待处理工单</span>
      <span class="value">${overview.open_ticket_count}<small>条</small></span>
      <span class="foot">不含已解决</span>
    </div>
    <div class="tile">
      <span class="label">活动报名</span>
      <span class="value">${overview.registration_count ?? 0}<small>条</small></span>
      <span class="foot">近 7 天新增 ${overview.registration_recent_count ?? 0} 条</span>
    </div>
  </div>

  <div class="grid mt-24" style="grid-template-columns:1fr 1fr 1.1fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>线索结构</h3><span class="badge badge-plain">最近 100 条</span></div>
      ${donutChart([
        { label: '新线索', value: countBy('NEW'), color: '#21618C' },
        { label: '跟进中', value: countBy('FOLLOWING_UP'), color: '#B58A3F' },
        { label: '已签约', value: countBy('SIGNED'), color: '#1E7550' },
        { label: '已流失', value: countBy('LOST'), color: '#D8D3C6' },
      ], { size: 124, thickness: 14 })}
    </div>

    <div class="card">
      <div class="card-head"><h3>心理预警</h3><a class="btn-link small" href="#/admin/psych">详情</a></div>
      <div class="stack" style="gap:14px">
        ${[
          ['待介入', psych?.open_count ?? 0, 'var(--danger)'],
          ['跟进中', psych?.following_up_count ?? 0, 'var(--gold)'],
          ['已解除', psych?.resolved_count ?? 0, 'var(--ok)'],
          ['高风险', psych?.high_risk_count ?? 0, 'var(--navy)'],
        ].map(([label, value, color]) => `
          <div>
            <div class="row-between"><span class="small muted">${label}</span><b class="small">${value}</b></div>
            <div class="progress mt-8"><i style="width:${Math.min(100, Number(value) * 12)}%;background:${color}"></i></div>
          </div>`).join('')}
      </div>
      <div class="notice notice--info small mt-16">此页只展示汇总数量，个案内容由班主任在其工作台处理。</div>
    </div>

    <div class="card">
      <div class="card-head"><h3>内容发布</h3><a class="btn-link small" href="#/admin/events">管理</a></div>
      <div class="kv-inline" style="gap:10px 24px">
        <span>已发布活动 <b>${publishedEvents.length}</b> 场</span>
        <span>活动总数 <b>${(events || []).length}</b> 场</span>
      </div>
      <div class="stack mt-16" style="gap:10px">
        ${publishedEvents.slice(0, 3).map((event) => `
          <div class="row" style="gap:10px">
            <span class="badge badge-plain">${esc(fmtDate(event.start_time))}</span>
            <span class="small clip-2">${esc(event.event_name)}</span>
          </div>`).join('') || `<span class="small muted">暂无已发布活动</span>`}
      </div>
      <div class="row mt-20" style="gap:8px">
        <a class="btn btn-ghost btn-sm" href="#/admin/courses">课程项目</a>
        <a class="btn btn-ghost btn-sm" href="#/admin/registrations">报名记录</a>
      </div>
    </div>
  </div>

  <div class="card mt-24">
    <div class="card-head">
      <div><h3>最新反馈工单</h3><p class="sub">按提交时间倒序</p></div>
      <a class="btn-link small" href="#/admin/tickets">全部工单 ${icon('arrow', 14)}</a>
    </div>
    ${(tickets.items || []).length ? `<div class="table-wrap">
      <table class="data">
        <thead><tr><th>学生</th><th>问题概述</th><th>状态</th><th>提交时间</th></tr></thead>
        <tbody>
          ${(tickets.items || []).map((item) => `
            <tr>
              <td class="primary">${esc(item.student_name)}</td>
              <td class="clip-2" style="max-width:380px"><span>${esc(item.content)}</span></td>
              <td>${badge('ticket', item.status)}</td>
              <td class="muted nowrap">${esc(fmtDateTime(item.created_at))}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>` : emptyState('暂无反馈工单')}
  </div>`;
}

/* ------------------------------------------------------------------ 账号管理 */

async function renderUsers(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const status = ctx.query.status || '';
  const userType = ctx.query.type || '';
  const keyword = ctx.query.q || '';

  const [data, departments] = await Promise.all([
    adminApi.users({ offset, limit: PAGE_SIZE, status, user_type: userType, keyword }),
    adminApi.departments().catch(() => []),
  ]);
  const items = data.items || [];
  const deptMap = new Map((departments || []).map((item) => [item.id, item.name]));

  return `
  <div class="page-head">
    <div><h2>账号管理</h2><p>创建账号、分配角色与部门、停用异常账号。角色决定后端可见的数据范围。</p></div>
    <button class="btn btn-sm" type="button" data-create-user>${icon('plus', 15)} 新建账号</button>
  </div>

  ${toolbar(`
    ${statusSelect([['', '全部状态'], ['ACTIVE', '正常'], ['DISABLED', '已停用']], status)}
    ${statusSelect2(userType)}
    ${keywordInput(keyword, '搜索姓名 / 登录名')}
  `, `<span class="badge badge-plain">共 ${data.total} 个账号</span>`)}

  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr><th>姓名</th><th>登录名</th><th>类型</th><th>角色</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${items.length ? items.map((user) => `
          <tr>
            <td class="primary">${esc(user.real_name)}</td>
            <td class="mono">${esc(user.username)}</td>
            <td>${user.user_type === 'STUDENT' ? '<span class="badge badge-plain">学员</span>' : '<span class="badge badge-plain">员工</span>'}</td>
            <td><div class="tag-list">${(user.roles || []).map((code) => `<span class="tag">${esc(ROLE_LABEL[code] || code)}</span>`).join('') || '—'}</div></td>
            <td>${badge('account', user.status)}</td>
            <td><div class="actions">
              <button class="btn btn-ghost btn-xs" type="button" data-edit-user="${user.id}" data-name="${esc(user.real_name)}" data-type="${user.user_type}" data-roles="${esc((user.roles || []).join(','))}">角色 / 部门</button>
              <button class="btn btn-ghost btn-xs" type="button" data-toggle-user="${user.id}" data-status="${user.status}" data-name="${esc(user.real_name)}">${user.status === 'ACTIVE' ? '停用' : '启用'}</button>
            </div></td>
          </tr>`).join('') : `<tr><td colspan="6">${emptyState('没有匹配的账号')}</td></tr>`}
      </tbody>
    </table>
  </div>
  ${pager({ total: data.total, offset: data.offset, limit: data.limit })}`;
}

function statusSelect2(current) {
  return `<select class="select" style="width:140px;height:36px" data-usertype>
    ${[['', '全部类型'], ['EMPLOYEE', '员工'], ['STUDENT', '学员']].map(([value, label]) => `
      <option value="${value}" ${current === value ? 'selected' : ''}>${label}</option>`).join('')}
  </select>`;
}

function mountUsers(root, ctx) {
  bindFilters(root, '/admin/users');
  const typeSelect = root.querySelector('[data-usertype]');
  typeSelect.addEventListener('change', () => {
    goQuery('/admin/users', {
      status: root.querySelector('[data-filter]').value,
      type: typeSelect.value,
      q: root.querySelector('[data-keyword]').value.trim(),
    });
  });
  bindPager(root, '/admin/users', ctx.query.offset);

  root.querySelector('[data-create-user]').addEventListener('click', () => openUserCreate());

  root.querySelectorAll('[data-edit-user]').forEach((button) => {
    button.addEventListener('click', () => openUserRoleEdit(button.dataset));
  });

  root.querySelectorAll('[data-toggle-user]').forEach((button) => {
    button.addEventListener('click', () => {
      const nextStatus = button.dataset.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
      openModal({
        title: nextStatus === 'DISABLED' ? '停用账号' : '启用账号',
        subtitle: button.dataset.name,
        body: `<form data-status-form>
          <div class="field">
            <label for="us-reason">操作原因 *</label>
            <textarea class="textarea" id="us-reason" name="reason" required minlength="3" maxlength="500"
              placeholder="例如：离职，回收系统权限"></textarea>
            <span class="hint">原因会写入后台审计记录</span>
          </div>
        </form>`,
        footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
                 <button class="btn btn-sm" type="button" data-save>确认${nextStatus === 'DISABLED' ? '停用' : '启用'}</button>`,
        onMount(modal, close) {
          const form = modal.querySelector('[data-status-form]');
          modal.querySelector('[data-cancel]').addEventListener('click', close);
          modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
          bindSubmit(form, async (values) => {
            await adminApi.setUserStatus(button.dataset.toggleUser, nextStatus, values.reason);
            close();
            toast(nextStatus === 'DISABLED' ? '账号已停用' : '账号已启用');
            await render();
          });
        },
      });
    });
  });
}

async function openUserCreate() {
  const departments = await adminApi.departments().catch(() => []);
  openModal({
    title: '新建账号',
    subtitle: '员工与学生共用一套账号体系，角色决定工作台入口',
    wide: true,
    body: `<form data-create-form>
      <div class="form-grid">
        <div class="field">
          <label for="cu-username">登录名 *</label>
          <input class="input" id="cu-username" name="username" required minlength="3" maxlength="100" placeholder="如 advisor03">
        </div>
        <div class="field">
          <label for="cu-realname">姓名 *</label>
          <input class="input" id="cu-realname" name="real_name" required maxlength="100" placeholder="真实姓名">
        </div>
        <div class="field">
          <label for="cu-password">初始密码 *</label>
          <input class="input" id="cu-password" name="password" required minlength="12" maxlength="200" placeholder="至少 12 位">
          <span class="hint">请通过安全渠道交付给本人，首次登录后建议修改</span>
        </div>
        <div class="field">
          <label for="cu-type">账号类型 *</label>
          <select class="select" id="cu-type" name="user_type" required>
            <option value="EMPLOYEE">员工</option>
            <option value="STUDENT">学员</option>
          </select>
        </div>
        <div class="field span-2">
          <label>角色 *</label>
          <div class="role-picker" data-role-picker>
            ${ROLE_CODES.map((code) => `
              <label><input type="checkbox" name="roles" value="${code}" ${['ADVISOR', 'CLASS_TEACHER'].includes(code) ? '' : ''}>${esc(ROLE_LABEL[code])}</label>`).join('')}
          </div>
          <span class="hint">学员账号请只勾选「学员」；员工可多选</span>
        </div>
        <div class="field">
          <label for="cu-dept">部门</label>
          <select class="select" id="cu-dept" name="department_id">
            <option value="">暂不分配</option>
            ${(departments || []).map((item) => `<option value="${item.id}">${esc(item.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="cu-phone">联系电话</label>
          <input class="input" id="cu-phone" name="contact_phone" maxlength="40">
        </div>
        <div class="field span-2">
          <label for="cu-email">邮箱</label>
          <input class="input" id="cu-email" name="contact_email" maxlength="254">
        </div>
        <div class="field span-2" data-student-number hidden>
          <label for="cu-number">学号</label>
          <input class="input" id="cu-number" name="student_number" maxlength="80" placeholder="如 S2026001">
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>创建账号</button>`,
    onMount(root, close) {
      const form = root.querySelector('[data-create-form]');
      const typeSelect = root.querySelector('#cu-type');
      typeSelect.addEventListener('change', () => {
        root.querySelector('[data-student-number]').hidden = typeSelect.value !== 'STUDENT';
      });
      root.querySelector('[data-cancel]').addEventListener('click', close);
      root.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        const roles = Array.from(form.querySelectorAll('input[name="roles"]:checked')).map((item) => item.value);
        if (!roles.length) throw new Error('请至少选择一个角色');
        await adminApi.createUser({
          username: values.username,
          password: values.password,
          real_name: values.real_name,
          user_type: values.user_type,
          roles,
          contact_phone: values.contact_phone || null,
          contact_email: values.contact_email || null,
          department_id: values.department_id ? Number(values.department_id) : null,
          student_number: values.student_number || null,
        });
        close();
        toast('账号已创建');
        await render();
      });
    },
  });
}

async function openUserRoleEdit(dataset) {
  const [departments, employees] = await Promise.all([
    adminApi.departments().catch(() => []),
    adminApi.employees().catch(() => []),
  ]);
  const currentRoles = (dataset.roles || '').split(',').filter(Boolean);
  const current = (employees || []).find((item) => String(item.user_id) === String(dataset.editUser));

  openModal({
    title: '调整角色与部门',
    subtitle: dataset.name,
    body: `<form data-edit-form>
      <div class="field">
        <label>角色</label>
        <div class="role-picker" data-role-picker>
          ${ROLE_CODES.map((code) => `
            <label><input type="checkbox" name="roles" value="${code}" ${currentRoles.includes(code) ? 'checked' : ''}>${esc(ROLE_LABEL[code])}</label>`).join('')}
        </div>
        <span class="hint">保存后会以勾选结果整体替换原有角色</span>
      </div>
      <div class="field mt-16">
        <label for="ed-dept">部门</label>
        <select class="select" id="ed-dept" name="department_id">
          <option value="">不归属部门</option>
          ${(departments || []).map((item) => `<option value="${item.id}" ${current?.department_id === item.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}
        </select>
      </div>
      ${dataset.type === 'STUDENT' ? `<div class="notice small mt-16">学员账号的部门仅影响组织归属，不影响可见数据范围。</div>` : ''}
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>保存</button>`,
    onMount(root, close) {
      const form = root.querySelector('[data-edit-form]');
      root.querySelector('[data-cancel]').addEventListener('click', close);
      root.querySelector('[data-save]').addEventListener('click', async () => {
        const roles = Array.from(form.querySelectorAll('input[name="roles"]:checked')).map((item) => item.value);
        if (!roles.length) {
          toast('请至少保留一个角色', 'err');
          return;
        }
        const departmentId = root.querySelector('#ed-dept').value;
        try {
          await adminApi.setRoles(dataset.editUser, roles);
          await adminApi.setDepartment(dataset.editUser, departmentId ? Number(departmentId) : null);
          close();
          toast('已更新角色与部门');
          await render();
        } catch (error) {
          toast(error.message, 'err');
        }
      });
    },
  });
}

/* ------------------------------------------------------------------ 组织架构 */
async function renderDepartments() {
  const [departments, employees] = await Promise.all([
    adminApi.departments(),
    adminApi.employees().catch(() => []),
  ]);
  const countOf = (id) => (employees || []).filter((item) => item.department_id === id).length;

  return `
  <div class="page-head">
    <div><h2>组织架构</h2><p>部门用于限定领导的数据范围（部门线索、部门日报），请先配置部门再分配人员。</p></div>
    <button class="btn btn-sm" type="button" data-new-dept>${icon('plus', 15)} 新建部门</button>
  </div>

  <div class="grid grid-3">
    ${(departments || []).map((dept) => `
      <div class="card">
        <div class="row-between mb-12">
          <div class="row" style="gap:10px">
            <span style="width:36px;height:36px;border-radius:10px;background:var(--navy-tint);color:var(--navy);display:grid;place-items:center">${icon('building', 18)}</span>
            <div>
              <b style="font-size:15px">${esc(dept.name)}</b>
              <div class="tiny muted">部门 #${dept.id}${dept.parent_id ? ` · 上级 #${dept.parent_id}` : ''}</div>
            </div>
          </div>
          ${badge('account', dept.status)}
        </div>
        <div class="kv-inline"><span>成员 <b>${countOf(dept.id)}</b> 人</span></div>
        <div class="row mt-16" style="gap:8px;justify-content:flex-end">
          <button class="btn btn-ghost btn-xs" type="button" data-edit-dept="${dept.id}" data-name="${esc(dept.name)}" data-status="${dept.status}">编辑</button>
          <a class="btn btn-ghost btn-xs" href="#/admin/employees?dept=${dept.id}">查看成员</a>
        </div>
      </div>`).join('') || `<div class="card">${emptyState('还没有部门', '点右上角新建第一个部门')}</div>`}
  </div>

  <div class="card mt-24">
    <div class="card-head"><h3>人员归属</h3><span class="badge badge-plain">${(employees || []).length} 名员工</span></div>
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>姓名</th><th>岗位</th><th>部门</th><th>角色</th></tr></thead>
        <tbody>
          ${(employees || []).map((item) => `
            <tr>
              <td class="primary">${esc(item.real_name)}</td>
              <td class="muted">${esc(item.job_title || '—')}</td>
              <td>${esc(item.department_name || '未分配')}</td>
              <td class="tiny muted">${esc((item.roles || []).map((code) => ROLE_LABEL[code] || code).join(' / ') || '—')}</td>
            </tr>`).join('') || `<tr><td colspan="4">${emptyState('暂无员工')}</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>`;
}

function mountDepartments(root) {
  root.querySelector('[data-new-dept]').addEventListener('click', () => {
    openModal({
      title: '新建部门',
      body: `<form data-dept-form>
        <div class="field">
          <label for="dp-name">部门名称 *</label>
          <input class="input" id="dp-name" name="name" required maxlength="150" placeholder="如 双元制事业部">
        </div>
      </form>`,
      footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
               <button class="btn btn-sm" type="button" data-save>创建</button>`,
      onMount(modal, close) {
        const form = modal.querySelector('[data-dept-form]');
        modal.querySelector('[data-cancel]').addEventListener('click', close);
        modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
        bindSubmit(form, async (values) => {
          await adminApi.createDepartment({ name: values.name, parent_id: null });
          close();
          toast('部门已创建');
          await render();
        });
      },
    });
  });

  root.querySelectorAll('[data-edit-dept]').forEach((button) => {
    button.addEventListener('click', () => {
      openModal({
        title: '编辑部门',
        body: `<form data-dept-edit>
          <div class="field">
            <label for="de-name">部门名称</label>
            <input class="input" id="de-name" name="name" value="${esc(button.dataset.name)}" maxlength="150">
          </div>
          <div class="field mt-16">
            <label for="de-status">状态</label>
            <select class="select" id="de-status" name="status">
              <option value="ACTIVE" ${button.dataset.status === 'ACTIVE' ? 'selected' : ''}>启用</option>
              <option value="INACTIVE" ${button.dataset.status === 'INACTIVE' ? 'selected' : ''}>停用</option>
            </select>
          </div>
        </form>`,
        footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
                 <button class="btn btn-sm" type="button" data-save>保存</button>`,
        onMount(modal, close) {
          const form = modal.querySelector('[data-dept-edit]');
          modal.querySelector('[data-cancel]').addEventListener('click', close);
          modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
          bindSubmit(form, async (values) => {
            await adminApi.updateDepartment(button.dataset.editDept, {
              name: values.name || undefined,
              status: values.status,
            });
            close();
            toast('部门已更新');
            await render();
          });
        },
      });
    });
  });
}

/* ------------------------------------------------------------------ 负责关系 */

async function renderEmployees(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const filters = {
    keyword: ctx.query.q || '',
    job: ctx.query.job || '',
    dept: ctx.query.dept || '',
    role: ctx.query.role || '',
    status: ctx.query.status || '',
  };
  const includeDeleted = ctx.query.deleted === '1';
  const [list, departments] = await Promise.all([
    adminApi.employeeList({
      keyword: filters.keyword,
      job_title: filters.job,
      department_id: filters.dept,
      role: filters.role,
      account_status: filters.status,
      only_deleted: includeDeleted,
    }),
    adminApi.departments().catch(() => []),
  ]);
  const rows = list || [];
  const hasFilter = Object.values(filters).some(Boolean);

  return `
  <div class="page-head">
    <div><h2>员工信息</h2><p>员工账号、岗位、部门与角色的统一查询；删除为软删除，可恢复。</p></div>
    <button class="btn btn-sm" type="button" data-new-employee>${icon('plus', 15)} 新增员工</button>
  </div>
  ${toolbar(`
    <div class="row" style="gap:8px;flex-wrap:wrap">
      ${filterField('keyword', filters.keyword, '姓名', { width: 130 })}
      ${filterField('job', filters.job, '岗位', { width: 140 })}
      ${filterSelect('dept', [['', '全部部门'], ...(departments || []).map((d) => [String(d.id), d.name])], filters.dept, 130)}
      ${filterSelect('role', [['', '全部角色'], ...ROLE_CODES.map((code) => [code, ROLE_LABEL[code]])], filters.role, 120)}
      ${filterSelect('status', [['', '全部状态'], ['ACTIVE', '正常'], ['DISABLED', '已停用']], filters.status, 110)}
      ${filterButtons()}
    </div>
  `, recordActions('employees', includeDeleted))}
  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr>${selectAllCell()}<th>姓名</th><th>登录名</th><th>岗位</th><th>部门</th><th>角色</th><th>账号</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${rows.length ? rows.map((item) => `
          <tr class="${item.is_deleted ? 'is-deleted' : ''}">
            ${selectRowCell(item.user_id)}
            <td class="primary">${esc(item.real_name)}</td>
            <td class="mono">${esc(item.username)}</td>
            <td>${esc(item.job_title || '—')}${item.employment_status === 'INACTIVE' ? ' <span class="badge badge-plain">离职</span>' : ''}</td>
            <td class="muted">${esc(item.department_name || '—')}</td>
            <td><div class="tag-list">${(item.roles || []).map((code) => `<span class="tag">${esc(ROLE_LABEL[code] || code)}</span>`).join('') || '—'}</div></td>
            <td>${badge('account', item.account_status)}</td>
            <td><div class="actions">
              ${item.is_deleted ? '' : `<button class="btn btn-ghost btn-xs" type="button" data-edit-employee='${esc(JSON.stringify(item))}'>编辑</button>`}
              ${recordRowActions('employees', item.user_id, item.is_deleted, item.real_name)}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="8">${emptyState('没有匹配的员工', hasFilter ? '试试放宽筛选条件' : '点右上角新增第一位员工')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountEmployees(root) {
  bindFilterBar(root, '/admin/employees');
  bindRecordTable(root, {
    resource: 'employees',
    path: '/admin/employees',
    remove: (ids) => adminApi.deletePeople('employees', ids),
    restore: (ids) => adminApi.restorePeople('employees', ids),
  });
  delegate(root, 'click', '[data-new-employee]', () => openEmployeeCreate());
  delegate(root, 'click', '[data-edit-employee]', (button) => openEmployeeForm(JSON.parse(button.dataset.editEmployee)));
}

async function openEmployeeCreate() {
  const departments = await adminApi.departments().catch(() => []);
  openModal({
    title: '新增员工',
    subtitle: '同时创建登录账号与员工档案',
    wide: true,
    body: `<form data-employee-form>
      <div class="form-grid">
        <div class="field">
          <label for="em-name">姓名 *</label>
          <input class="input" id="em-name" name="real_name" required maxlength="100" placeholder="真实姓名">
        </div>
        <div class="field">
          <label for="em-username">登录名 *</label>
          <input class="input" id="em-username" name="username" required minlength="3" maxlength="100" placeholder="如 advisor03">
        </div>
        <div class="field">
          <label for="em-password">初始密码 *</label>
          <input class="input" id="em-password" name="password" required minlength="12" maxlength="200" placeholder="至少 12 位">
        </div>
        <div class="field">
          <label for="em-job">岗位</label>
          <input class="input" id="em-job" name="job_title" maxlength="100" placeholder="如 留学顾问">
        </div>
        <div class="field">
          <label for="em-dept">部门</label>
          <select class="select" id="em-dept" name="department_id">
            <option value="">暂不分配</option>
            ${(departments || []).map((item) => `<option value="${item.id}">${esc(item.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>角色 *</label>
          <div class="role-picker">
            ${EMPLOYEE_ROLE_CODES.map((code) => `
              <label><input type="checkbox" name="roles" value="${code}" ${code === 'ADVISOR' ? 'checked' : ''}>${esc(ROLE_LABEL[code])}</label>`).join('')}
          </div>
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>创建员工</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-employee-form]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        const roles = Array.from(form.querySelectorAll('input[name="roles"]:checked')).map((item) => item.value);
        if (!roles.length) throw new Error('请至少选择一个角色');
        await adminApi.createUser({
          username: values.username,
          password: values.password,
          real_name: values.real_name,
          user_type: 'EMPLOYEE',
          roles,
          department_id: values.department_id ? Number(values.department_id) : null,
          job_title: values.job_title || null,
        });
        close();
        toast('员工已创建');
        await render();
      });
    },
  });
}

function openEmployeeForm(employee) {
  openModal({
    title: '编辑员工信息',
    subtitle: `${employee.real_name} · ${employee.username}`,
    body: `<form data-employee-edit>
      <div class="form-grid">
        <div class="field">
          <label for="ee-job">岗位</label>
          <input class="input" id="ee-job" name="job_title" maxlength="100" value="${esc(employee.job_title || '')}">
        </div>
        <div class="field">
          <label for="ee-status">在职状态</label>
          <select class="select" id="ee-status" name="employment_status">
            ${[['ACTIVE', '在职'], ['INACTIVE', '离职']].map(([value, label]) => `
              <option value="${value}" ${employee.employment_status === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
        <div class="field span-2">
          <label for="ee-dept">部门</label>
          <select class="select" id="ee-dept" name="department_id">
            <option value="">不归属部门</option>
          </select>
          <span class="hint">部门决定领导可见的数据范围</span>
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>保存</button>`,
    async onMount(modal, close) {
      const departments = await adminApi.departments().catch(() => []);
      const select = modal.querySelector('#ee-dept');
      select.innerHTML = `<option value="">不归属部门</option>` + (departments || [])
        .map((item) => `<option value="${item.id}" ${employee.department_id === item.id ? 'selected' : ''}>${esc(item.name)}</option>`)
        .join('');
      const form = modal.querySelector('[data-employee-edit]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        await adminApi.updateEmployee(employee.user_id, {
          job_title: values.job_title || null,
          department_id: values.department_id ? Number(values.department_id) : null,
          employment_status: values.employment_status,
        });
        close();
        toast('员工信息已更新');
        await render();
      });
    },
  });
}

async function renderStudents(ctx) {
  const filters = {
    keyword: ctx.query.q || '',
    number: ctx.query.number || '',
    teacher: ctx.query.teacher || '',
    enrollment: ctx.query.enrollment || '',
    status: ctx.query.status || '',
  };
  const includeDeleted = ctx.query.deleted === '1';
  const rows = await adminApi.studentList({
    keyword: filters.keyword,
    student_number: filters.number,
    teacher_name: filters.teacher,
    enrollment_status: filters.enrollment,
    account_status: filters.status,
    only_deleted: includeDeleted,
  });
  const list = rows || [];
  const hasFilter = Object.values(filters).some(Boolean);

  return `
  <div class="page-head">
    <div><h2>学生信息</h2><p>学生档案与班主任关系的统一入口；班主任只能看到与自己建立关系的学员。</p></div>
    <button class="btn btn-sm" type="button" data-new-student>${icon('plus', 15)} 新增学生</button>
  </div>
  ${toolbar(`
    <div class="row" style="gap:8px;flex-wrap:wrap">
      ${filterField('keyword', filters.keyword, '姓名', { width: 120 })}
      ${filterField('number', filters.number, '学号', { width: 120 })}
      ${filterField('teacher', filters.teacher, '班主任', { width: 130 })}
      ${filterSelect('enrollment', [['', '全部入学状态'], ['ACTIVE', '在读'], ['GRADUATED', '已毕业'], ['WITHDRAWN', '已退学']], filters.enrollment, 130)}
      ${filterSelect('status', [['', '全部账号'], ['ACTIVE', '正常'], ['DISABLED', '已停用']], filters.status, 110)}
      ${filterButtons()}
    </div>
  `, recordActions('students', includeDeleted))}
  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr>${selectAllCell()}<th>姓名</th><th>学号</th><th>班主任</th><th>入学状态</th><th>账号</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${list.length ? list.map((item) => `
          <tr class="${item.is_deleted ? 'is-deleted' : ''}">
            ${selectRowCell(item.student_profile_id)}
            <td class="primary">${esc(item.real_name)}</td>
            <td class="mono">${esc(item.student_number || '—')}</td>
            <td class="small">${item.class_teachers.length ? item.class_teachers.map((name) => esc(name)).join('、') : '<span class="muted">未分配</span>'}</td>
            <td>${badge('enrollment', item.enrollment_status)}</td>
            <td>${badge('account', item.account_status)}</td>
            <td><div class="actions">
              ${item.is_deleted ? '' : `
                <button class="btn btn-ghost btn-xs" type="button" data-teacher-pick='${esc(JSON.stringify({
                  id: item.student_profile_id,
                  name: item.real_name,
                  teachers: item.class_teacher_ids,
                }))}'>设置班主任</button>
                <button class="btn btn-ghost btn-xs" type="button" data-edit-student='${esc(JSON.stringify(item))}'>编辑</button>`}
              ${recordRowActions('students', item.student_profile_id, item.is_deleted, item.real_name)}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="7">${emptyState('没有匹配的学生', hasFilter ? '试试放宽筛选条件' : '点右上角新增第一位学生')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountStudents(root) {
  bindFilterBar(root, '/admin/students');
  bindRecordTable(root, {
    resource: 'students',
    path: '/admin/students',
    remove: (ids) => adminApi.deletePeople('students', ids),
    restore: (ids) => adminApi.restorePeople('students', ids),
  });
  delegate(root, 'click', '[data-new-student]', () => openStudentCreate());
  delegate(root, 'click', '[data-edit-student]', (button) => openStudentForm(JSON.parse(button.dataset.editStudent)));
  delegate(root, 'click', '[data-teacher-pick]', (button) => openTeacherPicker(JSON.parse(button.dataset.teacherPick)));
}

function openStudentCreate() {
  openModal({
    title: '新增学生',
    subtitle: '同时创建登录账号与学生档案',
    wide: true,
    body: `<form data-student-form>
      <div class="form-grid">
        <div class="field">
          <label for="st-name">姓名 *</label>
          <input class="input" id="st-name" name="real_name" required maxlength="100">
        </div>
        <div class="field">
          <label for="st-username">登录名 *</label>
          <input class="input" id="st-username" name="username" required minlength="3" maxlength="100" placeholder="如 student03">
        </div>
        <div class="field">
          <label for="st-password">初始密码 *</label>
          <input class="input" id="st-password" name="password" required minlength="12" maxlength="200" placeholder="至少 12 位">
        </div>
        <div class="field">
          <label for="st-number">学号</label>
          <input class="input" id="st-number" name="student_number" maxlength="80" placeholder="留空自动生成">
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>创建学生</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-student-form]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        await adminApi.createUser({
          username: values.username,
          password: values.password,
          real_name: values.real_name,
          user_type: 'STUDENT',
          roles: ['STUDENT'],
          student_number: values.student_number || null,
        });
        close();
        toast('学生已创建，可继续设置班主任');
        await render();
      });
    },
  });
}

function openStudentForm(student) {
  openModal({
    title: '编辑学生信息',
    subtitle: `${student.real_name} · ${student.student_number || '未分配学号'}`,
    body: `<form data-student-edit>
      <div class="form-grid">
        <div class="field">
          <label for="se-number">学号</label>
          <input class="input" id="se-number" name="student_number" maxlength="80" value="${esc(student.student_number || '')}">
        </div>
        <div class="field">
          <label for="se-enrollment">入学状态</label>
          <select class="select" id="se-enrollment" name="enrollment_status">
            ${[['ACTIVE', '在读'], ['GRADUATED', '已毕业'], ['WITHDRAWN', '已退学']].map(([value, label]) => `
              <option value="${value}" ${student.enrollment_status === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="se-phone">联系手机</label>
          <input class="input" id="se-phone" name="contact_phone" maxlength="40" value="${esc(student.contact_phone || '')}"
            placeholder="班主任跟进时可直接拨打">
        </div>
        <div class="field">
          <label for="se-email">联系邮箱</label>
          <input class="input" id="se-email" name="contact_email" type="email" maxlength="120" value="${esc(student.contact_email || '')}">
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>保存</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-student-edit]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        await adminApi.updateStudent(student.student_profile_id, {
          student_number: values.student_number || null,
          enrollment_status: values.enrollment_status,
          contact_phone: values.contact_phone || null,
          contact_email: values.contact_email || null,
        });
        close();
        toast('学生信息已更新');
        await render();
      });
    },
  });
}

/** 设置班主任：多选班主任，保存时按差异建立或结束负责关系。 */
async function openTeacherPicker(payload) {
  const [teachers, assignments] = await Promise.all([
    adminApi.employeeList({ role: 'CLASS_TEACHER' }).catch(() => []),
    adminApi.assignments({ student_id: payload.id }).catch(() => []),
  ]);
  const active = new Map(
    (assignments || [])
      .filter((row) => row.is_active && row.assignment_type === 'CLASS_TEACHER')
      .map((row) => [Number(row.employee_id), row]),
  );

  openModal({
    title: '设置班主任',
    subtitle: `${payload.name} · 可多选，保存后立即生效`,
    body: `<form data-teacher-form>
      <div class="field">
        <label>带教班主任</label>
        ${(teachers || []).length ? `
          <div class="role-picker">
            ${teachers.map((item) => `
              <label><input type="checkbox" name="teachers" value="${item.user_id}" ${active.has(Number(item.user_id)) ? 'checked' : ''}>${esc(item.real_name)}${item.department_name ? `（${esc(item.department_name)}）` : ''}</label>`).join('')}
          </div>` : '<div class="notice small">暂无具备「班主任」角色的员工，请先在员工信息里为其分配该角色。</div>'}
        <span class="hint">取消勾选并保存会结束对应关系，该学生将从班主任工作台移除</span>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>保存关系</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-teacher-form]');
      const saveBtn = modal.querySelector('[data-save]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      saveBtn.addEventListener('click', async () => {
        const picked = new Set(
          [...form.querySelectorAll('input[name="teachers"]:checked')].map((item) => Number(item.value)),
        );
        saveBtn.disabled = true;
        saveBtn.textContent = '保存中…';
        try {
          for (const employeeId of picked) {
            if (active.has(employeeId)) continue;
            await adminApi.createAssignment({
              employee_id: employeeId,
              student_id: payload.id,
              assignment_type: 'CLASS_TEACHER',
            });
          }
          for (const [employeeId, row] of active) {
            if (picked.has(employeeId)) continue;
            await adminApi.updateAssignment(row.id, false);
          }
          close();
          toast(picked.size ? '班主任关系已更新' : '已清空该学生的班主任');
          await render();
        } catch (error) {
          toast(error.message, 'err');
          saveBtn.disabled = false;
          saveBtn.textContent = '保存关系';
        }
      });
    },
  });
}

/* ------------------------------------------------------------------ 业务明细（通用分页表） */
/* ------------------------------------------------------------------ 业务明细（通用分页表） */

async function renderLeadsData(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const status = ctx.query.status || '';
  const keyword = ctx.query.q || '';
  const includeDeleted = ctx.query.deleted === '1';
  const data = await adminApi.leads({
    offset, limit: PAGE_SIZE, status, keyword, only_deleted: includeDeleted,
  });

  return `
  <div class="page-head">
    <div><h2>意向客户</h2><p>全量线索明细，可按状态与关键词筛选。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu('admin.leads')}
      <span class="badge badge-plain">共 ${data.page.total} 条</span>
    </div>
  </div>
  ${toolbar(`
    ${statusSelect([['', '全部状态'], ['NEW', '新线索'], ['FOLLOWING_UP', '跟进中'], ['SIGNED', '已签约'], ['LOST', '已流失']], status)}
    ${keywordInput(keyword, '客户姓名 / 电话')}
  `, recordActions('leads', includeDeleted))}
  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr>${selectAllCell()}<th>客户</th><th>联系电话</th><th>状态</th><th>负责人</th><th>部门</th><th>创建时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${(data.items || []).length ? data.items.map((item) => `
          <tr class="${item.is_deleted ? 'is-deleted' : ''}">
            ${selectRowCell(item.id, item.is_deleted)}
            <td class="primary">${esc(item.customer_name)}</td>
            <td class="mono">${esc(item.contact_phone || '—')}</td>
            <td>${badge('lead', item.status)}</td>
            <td>${esc(item.owner_employee_name || '未分配')}</td>
            <td class="muted">${item.department_id ? `#${item.department_id}` : '—'}</td>
            <td class="muted nowrap">${esc(fmtDate(item.created_at))}</td>
            <td><div class="actions">
              ${item.is_deleted ? '' : `<button class="btn btn-ghost btn-xs" type="button" data-edit-lead='${esc(JSON.stringify(item))}'>编辑</button>`}
              ${recordRowActions('leads', item.id, item.is_deleted, item.customer_name)}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="8">${emptyState('没有匹配的线索')}</td></tr>`}
      </tbody>
    </table>
  </div>
  ${pager(data.page)}`;
}

function mountLeadData(root) {
  bindFilters(root, '/admin/leads');
  bindPager(root, '/admin/leads');
  bindRecordTable(root, { resource: 'leads', path: '/admin/leads' });
  delegate(root, 'click', '[data-edit-lead]', (button) => openLeadEdit(JSON.parse(button.dataset.editLead)));
}

/* ------------------------------------------------------------------ 列表筛选栏（点击查询才生效） */

/** 文本 / 数字 / 日期筛选框：data-filter-key 标记字段名，统一由 bindFilterBar 读取。 */
function filterField(key, value, placeholder, { width = 150, type = 'text' } = {}) {
  const extra = type === 'number' ? 'min="0" step="0.1" inputmode="decimal"' : '';
  return `<input class="input" style="width:${width}px;height:36px" type="${type}" ${extra}
    data-filter-key="${key}" placeholder="${esc(placeholder)}" value="${esc(value || '')}">`;
}

/** 下拉筛选；选项为 [值, 文案] 数组。 */
function filterSelect(key, options, current, width = 130) {
  return `<select class="select" style="width:${width}px;height:36px" data-filter-key="${key}">
    ${options.map(([value, label]) => `<option value="${value}" ${current === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}
  </select>`;
}

/** 查询 / 重置按钮组：与输入框同高、压窄，并整体换行避免「重置」单独掉行。 */
function filterButtons() {
  return `<div class="row" style="gap:8px">
    <button class="btn" style="height:36px;padding:0 14px" type="button" data-filter-apply>${icon('search', 14)} 查询</button>
    <button class="btn btn-ghost" style="height:36px;padding:0 12px" type="button" data-filter-reset>重置</button>
  </div>`;
}

/** 读取筛选栏全部字段，返回可直接交给 goQuery 的参数对象。 */
function readFilterValues(root, offset = 0) {
  const params = { offset };
  root.querySelectorAll('[data-filter-key]').forEach((field) => {
    params[field.dataset.filterKey] = String(field.value ?? '').trim();
  });
  return params;
}

/** 绑定查询按钮、重置、回车与分页；onApply 返回 false 时中断查询（用于前端校验）。 */
function bindFilterBar(root, path, { onApply } = {}) {
  const apply = (offset = 0) => {
    const params = readFilterValues(root, offset);
    if (onApply && onApply(params) === false) return;
    goQuery(path, params);
  };
  root.querySelectorAll('[data-filter-key]').forEach((field) => {
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      apply(0);
    });
  });
  root.querySelector('[data-filter-apply]')?.addEventListener('click', () => apply(0));
  root.querySelector('[data-filter-reset]')?.addEventListener('click', () => goQuery(path, {}));
  root.querySelectorAll('[data-page]').forEach((button) => {
    button.addEventListener('click', () => apply(button.dataset.page));
  });
}

/* ------------------------------------------------------------------ 列表多选与软删除 */

/** 表头全选框；表格第一列使用。 */
function selectAllCell() {
  return '<th class="col-select"><input type="checkbox" data-select-all aria-label="全选当前页"></th>';
}

/** 行首选择框：正常列表用于批量删除，回收站用于批量恢复。 */
function selectRowCell(id) {
  return `<td class="col-select"><input type="checkbox" data-select-id="${id}" aria-label="选择该行"></td>`;
}

/**
 * 删除/恢复操作区：显示已删除开关 + 批量按钮 + 回收站恢复。
 * includeDeleted 为 true 时展示「批量恢复」，否则展示「批量删除」。
 */
function recordActions(resource, includeDeleted) {
  return `<div class="row" style="gap:10px;align-items:center">
    <label class="check-inline"><input type="checkbox" data-show-deleted ${includeDeleted ? 'checked' : ''}>显示已删除</label>
    ${includeDeleted
      ? '<button class="btn btn-sm" type="button" data-batch-restore disabled>批量恢复</button>'
      : '<button class="btn btn-danger btn-sm" type="button" data-batch-delete disabled>批量删除</button>'}
    <span class="tiny muted" data-select-count></span>
  </div>`;
}

/** 行内操作按钮：正常行给「删除」，已删除行给「恢复」。 */
function recordRowActions(resource, id, deleted, label) {
  return deleted
    ? `<button class="btn btn-ghost btn-xs" type="button" data-restore-record="${id}" data-label="${esc(label)}">恢复</button>`
    : `<button class="btn btn-ghost btn-danger btn-xs" type="button" data-delete-record="${id}" data-label="${esc(label)}">删除</button>`;
}

/**
 * 绑定勾选、批量删除/恢复、单行删除与「显示已删除」切换。
 * 删除前统一走二次确认弹窗，确认后才请求后端。
 */
function bindRecordTable(root, { resource, path, includeDeleted = false, remove, restore }) {
  const boxes = Array.from(root.querySelectorAll('[data-select-id]:not([disabled])'));
  const allBox = root.querySelector('[data-select-all]');
  const countLabel = root.querySelector('[data-select-count]');
  const batchDelete = root.querySelector('[data-batch-delete]');
  const batchRestore = root.querySelector('[data-batch-restore]');

  const selected = () => boxes.filter((box) => box.checked).map((box) => Number(box.dataset.selectId));

  const syncSelection = () => {
    const ids = selected();
    if (countLabel) countLabel.textContent = ids.length ? `已选 ${ids.length} 条` : '';
    if (batchDelete) batchDelete.disabled = ids.length === 0;
    if (batchRestore) batchRestore.disabled = ids.length === 0;
    if (allBox) {
      allBox.checked = boxes.length > 0 && ids.length === boxes.length;
      allBox.indeterminate = ids.length > 0 && ids.length < boxes.length;
    }
  };

  allBox?.addEventListener('change', () => {
    boxes.forEach((box) => { box.checked = allBox.checked; });
    syncSelection();
  });
  boxes.forEach((box) => box.addEventListener('change', syncSelection));
  syncSelection();

  const runDelete = async (ids, labelText) => {
    const ok = await confirmDialog({
      title: ids.length > 1 ? `删除 ${ids.length} 条记录` : '删除记录',
      message: `${labelText} 删除后不再显示在列表与官网，可在「显示已删除」中恢复。确定继续？`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      const result = remove ? await remove(ids) : await adminApi.deleteRecords(resource, ids);
      toast(`已删除 ${result.deleted ?? result.changed} 条记录`);
      await render();
    } catch (error) {
      toast(error.message, 'err');
    }
  };

  root.querySelectorAll('[data-delete-record]').forEach((button) => {
    button.addEventListener('click', () => runDelete([Number(button.dataset.deleteRecord)], `「${button.dataset.label}」`));
  });
  batchDelete?.addEventListener('click', () => runDelete(selected(), `已选中的 ${selected().length} 条记录，`));

  root.querySelectorAll('[data-restore-record]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        if (restore) await restore([Number(button.dataset.restoreRecord)]);
        else await adminApi.restoreRecords(resource, [Number(button.dataset.restoreRecord)]);
        toast(`已恢复「${button.dataset.label}」`);
        await render();
      } catch (error) {
        toast(error.message, 'err');
      }
    });
  });
  batchRestore?.addEventListener('click', async () => {
    const ids = selected();
    if (!ids.length) return;
    try {
      const result = restore ? await restore(ids) : await adminApi.restoreRecords(resource, ids);
      toast(`已恢复 ${result.restored ?? result.changed} 条记录`);
      await render();
    } catch (error) {
      toast(error.message, 'err');
    }
  });

  root.querySelector('[data-show-deleted]')?.addEventListener('change', (event) => {
    const base = new URLSearchParams((window.location.hash.split('?')[1] || ''));
    base.delete('offset');
    base.delete('deleted');
    if (event.target.checked) base.set('deleted', '1');
    goQuery(path, Object.fromEntries(base.entries()));
  });

  return { includeDeleted };
}

/* ------------------------------------------------------------------ 成绩记录 */

async function renderScoresData(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const filters = {
    student: ctx.query.student || '',
    course: ctx.query.course || '',
    semester: ctx.query.semester || '',
    min: ctx.query.min || '',
    max: ctx.query.max || '',
  };
  const hasFilter = Object.values(filters).some(Boolean);
  const includeDeleted = ctx?.query?.deleted === '1';
  const data = await adminApi.scores({
    offset, limit: PAGE_SIZE,
    student_name: filters.student,
    course_name: filters.course,
    semester: filters.semester,
    min_score: filters.min,
    max_score: filters.max,
    only_deleted: includeDeleted,
  });

  return `
  <div class="page-head">
    <div><h2>成绩记录</h2><p>全量成绩明细，可按学生、课程、分数区间与学期组合筛选。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu('admin.scores')}
      <span class="badge badge-plain">共 ${data.page.total} 条</span>
    </div>
  </div>
  ${toolbar(`
    <div class="row" style="gap:8px;flex-wrap:wrap">
      ${filterField('student', filters.student, '学生姓名', { width: 140 })}
      ${filterField('course', filters.course, '课程名称', { width: 160 })}
      <div class="row" style="gap:6px;align-items:center">
        ${filterField('min', filters.min, '分数下限', { width: 92, type: 'number' })}
        <span class="muted small">—</span>
        ${filterField('max', filters.max, '分数上限', { width: 92, type: 'number' })}
      </div>
      ${filterField('semester', filters.semester, '学期，如 2026秋', { width: 150 })}
      ${filterButtons()}
    </div>
  `, recordActions('scores', includeDeleted))}
  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr>${selectAllCell()}<th>学生</th><th>课程</th><th>分数</th><th>学期</th><th>录入时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${(data.items || []).length ? data.items.map((item) => `
          <tr class="${item.is_deleted ? 'is-deleted' : ''}">
            ${selectRowCell(item.id, item.is_deleted)}
            <td class="primary">${esc(item.student_name)}</td>
            <td>${esc(item.course_name)}</td>
            <td class="num"><b>${num(item.score, 1)}</b></td>
            <td>${esc(item.semester || '—')}</td>
            <td class="muted nowrap">${esc(fmtDate(item.created_at))}</td>
            <td><div class="actions">
              ${item.is_deleted ? '' : `<button class="btn btn-ghost btn-xs" type="button" data-edit-score='${esc(JSON.stringify(item))}'>编辑</button>`}
              ${recordRowActions('scores', item.id, item.is_deleted, `${item.student_name} · ${item.course_name}`)}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="7">${emptyState('没有匹配的成绩记录', hasFilter ? '试试放宽筛选条件' : '')}</td></tr>`}
      </tbody>
    </table>
  </div>
  ${pager(data.page)}`;
}

function mountScoreData(root) {
  bindFilterBar(root, '/admin/scores', {
    onApply(params) {
      if (params.min && params.max && Number(params.min) > Number(params.max)) {
        toast('分数下限不能大于上限', 'err');
        return false;
      }
      return true;
    },
  });
  bindRecordTable(root, { resource: 'scores', path: '/admin/scores' });
  delegate(root, 'click', '[data-edit-score]', (button) => openScoreEdit(JSON.parse(button.dataset.editScore)));
}

/* ------------------------------------------------------------------ 反馈工单 */

async function renderTicketsData(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const filters = {
    student: ctx.query.student || '',
    question: ctx.query.question || '',
    status: ctx.query.status || '',
    solution: ctx.query.solution || '',
    date: ctx.query.date || '',
  };
  const hasFilter = Object.values(filters).some(Boolean);
  const includeDeleted = ctx?.query?.deleted === '1';
  const data = await adminApi.tickets({
    offset, limit: PAGE_SIZE,
    student_name: filters.student,
    question: filters.question,
    status: filters.status,
    solution: filters.solution,
    submitted_date: filters.date,
    only_deleted: includeDeleted,
  });

  return `
  <div class="page-head">
    <div><h2>反馈工单</h2><p>学生反馈与处理结果。管理员可直接编辑状态与处理方案，班主任也可在工作台处理。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu('admin.tickets')}
      <span class="badge badge-plain">共 ${data.page.total} 条</span>
    </div>
  </div>
  ${toolbar(`
    <div class="row" style="gap:8px;flex-wrap:wrap">
      ${filterField('student', filters.student, '学生姓名', { width: 140 })}
      ${filterField('question', filters.question, '问题关键词', { width: 160 })}
      ${filterSelect('status', [['', '全部状态'], ['PENDING', '待处理'], ['PROCESSING', '处理中'], ['RESOLVED', '已解决']], filters.status, 120)}
      ${filterField('solution', filters.solution, '处理方案关键词', { width: 150 })}
      ${filterField('date', filters.date, '提交日期', { width: 150, type: 'date' })}
      ${filterButtons()}
    </div>
  `, recordActions('tickets', includeDeleted))}
  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr>${selectAllCell()}<th>学生</th><th>问题</th><th>状态</th><th>处理方案</th><th>提交时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${(data.items || []).length ? data.items.map((item) => `
          <tr class="${item.is_deleted ? 'is-deleted' : ''}">
            ${selectRowCell(item.id, item.is_deleted)}
            <td class="primary">${esc(item.student_name)}</td>
            <td class="clip-2" style="max-width:260px"><span>${esc(item.content)}</span></td>
            <td>${badge('ticket', item.status)}</td>
            <td class="muted clip-2" style="max-width:280px"><span>${esc(item.solution || '—')}</span></td>
            <td class="muted nowrap">${esc(fmtDateTime(item.created_at))}</td>
            <td><div class="actions">
              ${item.is_deleted ? '' : `<button class="btn btn-ghost btn-xs" type="button" data-edit-ticket='${esc(JSON.stringify(item))}'>编辑</button>`}
              ${recordRowActions('tickets', item.id, item.is_deleted, `${item.student_name} · ${item.content.slice(0, 12)}`)}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="7">${emptyState('没有匹配的工单', hasFilter ? '试试放宽筛选条件' : '')}</td></tr>`}
      </tbody>
    </table>
  </div>
  ${pager(data.page)}`;
}

function mountTicketData(root) {
  bindFilterBar(root, '/admin/tickets');
  bindRecordTable(root, { resource: 'tickets', path: '/admin/tickets' });
  delegate(root, 'click', '[data-edit-ticket]', (button) => openTicketEdit(JSON.parse(button.dataset.editTicket)));
}

async function renderRegistrations(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const filters = {
    event: ctx.query.event || '',
    customer: ctx.query.customer || '',
    phone: ctx.query.phone || '',
    status: ctx.query.status || '',
  };
  const hasFilter = Object.values(filters).some(Boolean);
  const includeDeleted = ctx?.query?.deleted === '1';
  const data = await adminApi.registrations({
    offset, limit: PAGE_SIZE,
    event_name: filters.event,
    customer_name: filters.customer,
    contact_phone: filters.phone,
    status: filters.status,
    only_deleted: includeDeleted,
  });

  return `
  <div class="page-head">
    <div><h2>活动报名</h2><p>客户在官网或 Agent 对话中提交的报名记录，可按活动名称核对到场情况。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu('admin.registrations')}
      <span class="badge badge-plain">共 ${data.page.total} 条</span>
    </div>
  </div>
  ${toolbar(`
    <div class="row" style="gap:8px;flex-wrap:wrap">
      ${filterField('event', filters.event, '活动名称', { width: 190 })}
      ${filterField('customer', filters.customer, '报名人', { width: 140 })}
      ${filterField('phone', filters.phone, '联系电话', { width: 150 })}
      ${filterSelect('status', [['', '全部状态'], ['REGISTERED', '已报名'], ['ATTENDED', '已参加'], ['CANCELLED', '已取消']], filters.status, 120)}
      ${filterButtons()}
    </div>
  `, recordActions('registrations', includeDeleted))}
  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr>${selectAllCell()}<th>活动</th><th>报名人</th><th>联系电话</th><th>状态</th><th>报名时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${(data.items || []).length ? data.items.map((item) => `
          <tr class="${item.is_deleted ? 'is-deleted' : ''}">
            ${selectRowCell(item.id, item.is_deleted)}
            <td class="primary clip-2" style="max-width:280px"><span>${esc(item.event_name)}</span></td>
            <td>${esc(item.customer_name)}</td>
            <td class="mono">${esc(item.contact_phone)}</td>
            <td>${badge('registration', item.status)}</td>
            <td class="muted nowrap">${esc(fmtDateTime(item.created_at))}</td>
            <td><div class="actions">
              ${item.is_deleted ? '' : `<button class="btn btn-ghost btn-xs" type="button" data-edit-registration='${esc(JSON.stringify(item))}'>编辑</button>`}
              ${recordRowActions('registrations', item.id, item.is_deleted, `${item.customer_name} · ${item.event_name}`)}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="7">${emptyState('还没有报名记录', hasFilter ? '试试放宽筛选条件' : '客户在官网报名后会显示在这里')}</td></tr>`}
      </tbody>
    </table>
  </div>
  ${pager(data.page)}`;
}

function mountRegistrationData(root) {
  bindFilterBar(root, '/admin/registrations');
  bindRecordTable(root, { resource: 'registrations', path: '/admin/registrations' });
  delegate(root, 'click', '[data-edit-registration]', (button) => openRegistrationEdit(JSON.parse(button.dataset.editRegistration)));
}

/* ------------------------------------------------------------------ 心理预警汇总 */

async function renderPsych(ctx) {
  const summary = await adminApi.psychSummary();
  const total = (summary.open_count || 0) + (summary.following_up_count || 0) + (summary.resolved_count || 0);

  return `
  <div class="page-head">
    <div><h2>心理预警</h2><p>管理员只能看到汇总数量，具体个案内容属于班主任与当事人之间的信息。</p></div>
    <a class="btn btn-ghost btn-sm" href="#/admin/users">查看账号</a>
  </div>

  <div class="tiles">
    <div class="tile tile--accent">
      <span class="label">预警总数</span>
      <span class="value">${total}<small>条</small></span>
      <span class="foot">累计触发记录</span>
    </div>
    <div class="tile tile--gold">
      <span class="label">待介入</span>
      <span class="value">${summary.open_count}<small>条</small></span>
      <span class="foot">尚未开始跟进</span>
    </div>
    <div class="tile">
      <span class="label">跟进中</span>
      <span class="value">${summary.following_up_count}<small>条</small></span>
      <span class="foot">已由班主任接手</span>
    </div>
    <div class="tile">
      <span class="label">高风险</span>
      <span class="value">${summary.high_risk_count}<small>条</small></span>
      <span class="foot">建议 24 小时内首次沟通</span>
    </div>
  </div>

  <div class="grid mt-24" style="grid-template-columns:1fr 1.3fr;gap:20px;align-items:start">
    <div class="card">
      <div class="card-head"><h3>处置进度</h3></div>
      ${donutChart([
        { label: '待介入', value: summary.open_count, color: '#B0382C' },
        { label: '跟进中', value: summary.following_up_count, color: '#B58A3F' },
        { label: '已解除', value: summary.resolved_count, color: '#1E7550' },
      ], { size: 132, thickness: 15 })}
    </div>
    <div class="card">
      <div class="card-head"><h3>管理边界</h3></div>
      <div class="stack" style="gap:12px">
        <div class="notice notice--info small">管理员账号不因角色本身获得心理个案内容的查看权限，这是刻意的设计。</div>
        <div class="row" style="gap:12px">
          <span class="badge badge-plain">可见</span>
          <span class="small muted">预警数量、风险等级分布、跟进状态统计</span>
        </div>
        <div class="row" style="gap:12px">
          <span class="badge badge-warn">不可见</span>
          <span class="small muted">学生的情绪原文、触发对话内容与处置细节</span>
        </div>
        <p class="small muted">若确有调查需要，应通过专门的数据授权流程，而不是扩大管理员默认权限。</p>
      </div>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ 活动管理 */

async function renderEventsAdmin(ctx) {
  const filters = {
    name: ctx?.query?.name || '',
    type: ctx?.query?.type || '',
    date: ctx?.query?.date || '',
    location: ctx?.query?.location || '',
    status: ctx?.query?.status || '',
  };
  const hasFilter = Object.values(filters).some(Boolean);
  const includeDeleted = ctx?.query?.deleted === '1';
  const events = await adminApi.events({
    event_name: filters.name,
    event_type: filters.type,
    start_date: filters.date,
    location: filters.location,
    status: filters.status,
    only_deleted: includeDeleted,
  });
  const sorted = [...(events || [])].sort((a, b) => String(b.start_time).localeCompare(String(a.start_time)));

  return `
  <div class="page-head">
    <div><h2>活动管理</h2><p>草稿状态不会出现在官网与 Agent 的可报名列表中。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu('admin.events')}
      <button class="btn btn-sm" type="button" data-new-event>${icon('plus', 15)} 新建活动</button>
    </div>
  </div>
  ${toolbar(`
    <div class="row" style="gap:8px;flex-wrap:wrap">
      ${filterField('name', filters.name, '活动名称', { width: 170 })}
      ${filterSelect('type', [['', '全部类型'], ['说明会', '说明会'], ['讲座', '讲座'], ['工作坊', '工作坊']], filters.type, 120)}
      ${filterField('date', filters.date, '开始时间', { width: 155, type: 'date' })}
      ${filterField('location', filters.location, '地点', { width: 150 })}
      ${filterSelect('status', [['', '全部状态'], ['DRAFT', '草稿'], ['PUBLISHED', '已发布'], ['CANCELLED', '已取消'], ['FINISHED', '已结束']], filters.status, 120)}
      ${filterButtons()}
    </div>
  `, recordActions('events', includeDeleted))}
  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr>${selectAllCell()}<th>活动名称</th><th>类型</th><th>开始时间</th><th>地点</th><th>报名</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${sorted.length ? sorted.map((event) => `
          <tr class="${event.is_deleted ? 'is-deleted' : ''}">
            ${selectRowCell(event.id, event.is_deleted)}
            <td class="primary clip-2" style="max-width:260px"><span>${esc(event.event_name)}</span></td>
            <td class="muted">${esc(event.event_type || '—')}</td>
            <td class="nowrap">${esc(fmtDateTime(event.start_time))}</td>
            <td class="muted clip-2" style="max-width:200px"><span>${esc(event.location || '—')}</span></td>
            <td class="num">${event.current_participants}${event.max_participants ? ` / ${event.max_participants}` : ''}</td>
            <td>${badge('event', event.status)}</td>
            <td><div class="actions">
              ${event.is_deleted ? '' : `<button class="btn btn-ghost btn-xs" type="button" data-edit-event='${esc(JSON.stringify(event))}'>编辑</button>`}
              ${recordRowActions('events', event.id, event.is_deleted, event.event_name)}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="8">${emptyState('没有匹配的活动', hasFilter ? '试试放宽筛选条件' : '点右上角新建第一场活动')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountEventsAdmin(root) {
  delegate(root, 'click', '[data-new-event]', () => openEventForm(null));
  delegate(root, 'click', '[data-edit-event]', (button) => openEventForm(JSON.parse(button.dataset.editEvent)));
  bindFilterBar(root, '/admin/events');
  bindRecordTable(root, { resource: 'events', path: '/admin/events' });
}

function openEventForm(event) {
  const isEdit = Boolean(event);
  openModal({
    title: isEdit ? '编辑活动' : '新建活动',
    wide: true,
    body: `<form data-event-form>
      <div class="form-grid">
        <div class="field span-2">
          <label for="ev-name">活动名称 *</label>
          <input class="input" id="ev-name" name="event_name" required maxlength="200" value="${esc(event?.event_name || '')}">
        </div>
        <div class="field">
          <label for="ev-type">活动类型</label>
          <select class="select" id="ev-type" name="event_type">
            <option value="">未分类</option>
            ${['说明会', '讲座', '工作坊'].map((type) => `
              <option value="${type}" ${event?.event_type === type ? 'selected' : ''}>${type}</option>`).join('')}
          </select>
          <span class="hint">统一三类；线上/线下属于地点，不影响类型</span>
        </div>
        <div class="field">
          <label for="ev-start">开始时间 *</label>
          <input class="input" id="ev-start" name="start_time" type="datetime-local" required
            value="${event ? toDateTimeLocal(new Date(String(event.start_time))) : toDateTimeLocal(new Date(Date.now() + 86400000))}">
        </div>
        <div class="field span-2">
          <label for="ev-location">地点</label>
          <input class="input" id="ev-location" name="location" maxlength="500" value="${esc(event?.location || '')}">
        </div>
        <div class="field">
          <label for="ev-max">名额上限</label>
          <input class="input" id="ev-max" name="max_participants" type="number" min="1" value="${event?.max_participants ?? ''}">
        </div>
        <div class="field">
          <label for="ev-status">状态</label>
          <select class="select" id="ev-status" name="status">
            ${[['DRAFT', '草稿'], ['PUBLISHED', '已发布'], ['CANCELLED', '已取消'], ['FINISHED', '已结束']].map(([value, label]) => `
              <option value="${value}" ${(event?.status || 'PUBLISHED') === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
        <div class="field span-2">
          <label for="ev-desc">活动简介</label>
          <textarea class="textarea" id="ev-desc" name="description" maxlength="5000">${esc(event?.description || '')}</textarea>
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>${isEdit ? '保存修改' : '创建活动'}</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-event-form]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        const payload = {
          event_name: values.event_name,
          event_type: values.event_type || null,
          description: values.description || null,
          start_time: values.start_time,
          location: values.location || null,
          max_participants: values.max_participants ? Number(values.max_participants) : null,
          status: values.status,
        };
        if (isEdit) await adminApi.updateEvent(event.id, payload);
        else await adminApi.createEvent(payload);
        close();
        toast(isEdit ? '活动已更新' : '活动已创建');
        await render();
      });
    },
  });
}

/* ------------------------------------------------------------------ 课程项目 */

async function renderCourses(ctx) {
  const includeDeleted = ctx?.query?.deleted === '1';
  const courses = await adminApi.courses({ only_deleted: includeDeleted });
  const list = courses || [];

  return `
  <div class="page-head">
    <div><h2>课程项目</h2><p>发布状态决定官网与推荐接口是否可见，修改后立即生效。</p></div>
    <div class="row" style="gap:8px">
      ${exportMenu('admin.courses')}
      <button class="btn btn-sm" type="button" data-new-course>${icon('plus', 15)} 新建项目</button>
    </div>
  </div>
  ${toolbar('', recordActions('courses', includeDeleted))}

  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr>${selectAllCell()}<th>项目名称</th><th>类别</th><th>学制</th><th>费用口径</th><th>发布</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${list.length ? list.map((course) => `
          <tr class="${course.is_deleted ? 'is-deleted' : ''}">
            ${selectRowCell(course.id, course.is_deleted)}
            <td class="primary clip-2" style="max-width:280px"><span>${esc(course.project_name)}</span></td>
            <td class="muted">${esc(course.category || '—')}</td>
            <td class="muted">${esc(course.duration_text || '—')}</td>
            <td class="muted clip-2" style="max-width:200px"><span>${esc(course.tuition_text || '—')}</span></td>
            <td>${course.is_published ? '<span class="badge badge-ok badge-dot">已发布</span>' : '<span class="badge badge-plain badge-dot">未发布</span>'}</td>
            <td><div class="actions">
              ${course.is_deleted ? '' : `<button class="btn btn-ghost btn-xs" type="button" data-toggle-course="${course.id}" data-pub="${course.is_published ? '1' : '0'}">${course.is_published ? '下架' : '发布'}</button>
              <button class="btn btn-ghost btn-xs" type="button" data-edit-course='${esc(JSON.stringify(course))}'>编辑</button>`}
              ${recordRowActions('courses', course.id, course.is_deleted, course.project_name)}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="7">${emptyState('还没有课程项目')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountCourses(root) {
  bindRecordTable(root, { resource: 'courses', path: '/admin/courses' });
  delegate(root, 'click', '[data-new-course]', () => openCourseForm(null));
  delegate(root, 'click', '[data-edit-course]', (button) => openCourseForm(JSON.parse(button.dataset.editCourse)));
  delegate(root, 'click', '[data-toggle-course]', async (button) => {
    const publish = button.dataset.pub !== '1';
    try {
      await adminApi.updateCourse(button.dataset.toggleCourse, { is_published: publish });
      toast(publish ? '项目已发布' : '项目已下架');
      await render();
    } catch (error) {
      toast(error.message, 'err');
    }
  });
}

function openCourseForm(course) {
  const isEdit = Boolean(course);
  openModal({
    title: isEdit ? '编辑课程项目' : '新建课程项目',
    wide: true,
    body: `<form data-course-form>
      <div class="form-grid">
        <div class="field span-2">
          <label for="co-name">项目名称 *</label>
          <input class="input" id="co-name" name="project_name" required maxlength="200" value="${esc(course?.project_name || '')}">
        </div>
        <div class="field">
          <label for="co-cat">类别</label>
          <input class="input" id="co-cat" name="category" maxlength="100" placeholder="新加坡升学 / 德国双元制" value="${esc(course?.category || '')}">
        </div>
        <div class="field">
          <label for="co-duration">学制说明</label>
          <input class="input" id="co-duration" name="duration_text" maxlength="200" value="${esc(course?.duration_text || '')}">
        </div>
        <div class="field span-2">
          <label for="co-audience">适合人群</label>
          <input class="input" id="co-audience" name="target_audience" maxlength="2000" value="${esc(course?.target_audience || '')}">
        </div>
        <div class="field span-2">
          <label for="co-tuition">费用口径</label>
          <input class="input" id="co-tuition" name="tuition_text" maxlength="500" value="${esc(course?.tuition_text || '')}">
        </div>
        <div class="field span-2">
          <label for="co-desc">项目介绍</label>
          <textarea class="textarea" id="co-desc" name="description" maxlength="5000">${esc(course?.description || '')}</textarea>
        </div>
        <div class="span-2">
          <label class="check"><input type="checkbox" name="is_published" ${course?.is_published ? 'checked' : ''}> 立即发布到官网</label>
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>${isEdit ? '保存修改' : '创建项目'}</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-course-form]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        const payload = {
          project_name: values.project_name,
          category: values.category || null,
          description: values.description || null,
          target_audience: values.target_audience || null,
          tuition_text: values.tuition_text || null,
          duration_text: values.duration_text || null,
          is_published: Boolean(values.is_published),
        };
        if (isEdit) await adminApi.updateCourse(course.id, payload);
        else await adminApi.createCourse(payload);
        close();
        toast(isEdit ? '项目已更新' : '项目已创建');
        await render();
      });
    },
  });
}

/* ------------------------------------------------------------------ 业务数据编辑 */

/** 通用编辑弹层：保存成功后关窗并刷新当前列表。 */
function recordEditModal({ title, subtitle, formMarkup, onSave }) {
  openModal({
    title,
    subtitle,
    wide: true,
    body: `<form data-record-edit>${formMarkup}</form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>保存修改</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-record-edit]');
      const save = modal.querySelector('[data-save]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      save.addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        await onSave(values);
        close();
        toast('已保存修改');
        await render();
      }, { submitButton: save });
    },
  });
}

const LEAD_STATUS_OPTIONS = [['NEW', '新线索'], ['FOLLOWING_UP', '跟进中'], ['SIGNED', '已签约'], ['LOST', '已流失']];
const TICKET_STATUS_OPTIONS = [['PENDING', '待处理'], ['PROCESSING', '处理中'], ['RESOLVED', '已解决']];
const REGISTRATION_STATUS_OPTIONS = [['REGISTERED', '已报名'], ['ATTENDED', '已参加'], ['CANCELLED', '已取消']];

/** 编辑客户线索：资料、状态与负责人（部门随负责人同步）。 */
async function openLeadEdit(lead) {
  const employees = await adminApi.employeeList({ account_status: 'ACTIVE' }).catch(() => []);
  // 负责人只列顾问；若当前负责人不是顾问，仍保留在选项里避免被静默替换
  const candidates = (employees || []).filter((item) => (item.roles || []).includes('ADVISOR')
    || item.user_id === lead.owner_employee_id);
  recordEditModal({
    title: '编辑客户线索',
    subtitle: `${lead.customer_name} · ${lead.contact_phone || '无联系电话'}`,
    formMarkup: `<div class="form-grid">
      <div class="field span-2">
        <label for="ld-name">客户姓名 *</label>
        <input class="input" id="ld-name" name="customer_name" required maxlength="150" value="${esc(lead.customer_name)}">
      </div>
      <div class="field">
        <label for="ld-phone">联系电话</label>
        <input class="input" id="ld-phone" name="contact_phone" maxlength="25" value="${esc(lead.contact_phone || '')}">
      </div>
      <div class="field">
        <label for="ld-status">状态</label>
        <select class="select" id="ld-status" name="status">
          ${LEAD_STATUS_OPTIONS.map(([value, label]) => `<option value="${value}" ${lead.status === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>
      <div class="field span-2">
        <label for="ld-owner">负责人</label>
        <select class="select" id="ld-owner" name="owner_employee_id">
          <option value="">未分配</option>
          ${candidates.map((item) => `<option value="${item.user_id}" ${lead.owner_employee_id === item.user_id ? 'selected' : ''}>${esc(item.real_name)}${item.department_name ? ` · ${esc(item.department_name)}` : ''}</option>`).join('')}
        </select>
        <span class="hint">更换负责人时，部门会同步为该员工所在部门</span>
      </div>
      <div class="field span-2">
        <label for="ld-bg">背景 / 备注</label>
        <textarea class="textarea" id="ld-bg" name="background_info" maxlength="5000" rows="3">${esc(lead.background_info || '')}</textarea>
      </div>
    </div>`,
    onSave: (values) => adminApi.updateLeadRecord(lead.id, {
      customer_name: values.customer_name,
      contact_phone: values.contact_phone || null,
      status: values.status,
      owner_employee_id: values.owner_employee_id ? Number(values.owner_employee_id) : null,
      background_info: values.background_info || null,
    }),
  });
}

/** 编辑成绩：可改学生、课程、分数与学期。 */
async function openScoreEdit(score) {
  const students = await adminApi.studentList({}).catch(() => []);
  recordEditModal({
    title: '编辑成绩记录',
    subtitle: `${score.student_name} · ${score.course_name}`,
    formMarkup: `<div class="form-grid">
      <div class="field span-2">
        <label for="sc-student">学生 *</label>
        <select class="select" id="sc-student" name="student_id" required>
          ${(students || []).map((item) => `<option value="${item.student_profile_id}" ${score.student_id === item.student_profile_id ? 'selected' : ''}>${esc(item.real_name)}${item.student_number ? ` · ${esc(item.student_number)}` : ''}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="sc-course">课程名称 *</label>
        <input class="input" id="sc-course" name="course_name" required maxlength="200" value="${esc(score.course_name)}">
      </div>
      <div class="field">
        <label for="sc-score">分数 *</label>
        <input class="input" id="sc-score" name="score" type="number" min="0" max="150" step="0.1" required value="${num(score.score, 1)}">
      </div>
      <div class="field span-2">
        <label for="sc-semester">学期</label>
        <input class="input" id="sc-semester" name="semester" maxlength="50" placeholder="如 2026秋" value="${esc(score.semester || '')}">
      </div>
    </div>`,
    onSave: (values) => adminApi.updateScoreRecord(score.id, {
      student_id: Number(values.student_id),
      course_name: values.course_name,
      score: Number(values.score),
      semester: values.semester || null,
    }),
  });
}

/** 编辑反馈工单：状态与处理方案（标记已解决时必须填方案）。 */
function openTicketEdit(ticket) {
  recordEditModal({
    title: '编辑反馈工单',
    subtitle: `${ticket.student_name} · ${ticket.status === 'RESOLVED' ? '已解决' : ticket.status === 'PROCESSING' ? '处理中' : '待处理'}`,
    formMarkup: `<div class="form-grid">
      <div class="field span-2">
        <label for="tk-content">问题描述 *</label>
        <textarea class="textarea" id="tk-content" name="content" rows="3" maxlength="5000" required>${esc(ticket.content)}</textarea>
      </div>
      <div class="field span-2">
        <label for="tk-status">状态</label>
        <select class="select" id="tk-status" name="status">
          ${TICKET_STATUS_OPTIONS.map(([value, label]) => `<option value="${value}" ${ticket.status === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>
      <div class="field span-2">
        <label for="tk-solution">处理方案</label>
        <textarea class="textarea" id="tk-solution" name="solution" rows="3" maxlength="5000" placeholder="标记为已解决前必须填写">${esc(ticket.solution || '')}</textarea>
        <span class="hint">标记为「已解决」时系统会自动记录已通知学生</span>
      </div>
    </div>`,
    onSave: (values) => {
      // 与后端一致的前置校验，避免为了拿一条提示而多打一次 400 请求
      if (values.status === 'RESOLVED' && !(values.solution || '').trim()) {
        throw new Error('标记为已解决前请填写处理方案');
      }
      return adminApi.updateTicketRecord(ticket.id, {
        content: values.content,
        status: values.status,
        solution: values.solution || '',
      });
    },
  });
}

/** 编辑活动报名：报名人、联系电话与状态（取消会释放名额）。 */
function openRegistrationEdit(registration) {
  recordEditModal({
    title: '编辑活动报名',
    subtitle: `${registration.event_name}`,
    formMarkup: `<div class="form-grid">
      <div class="field">
        <label for="rg-name">报名人 *</label>
        <input class="input" id="rg-name" name="customer_name" required maxlength="150" value="${esc(registration.customer_name)}">
      </div>
      <div class="field">
        <label for="rg-phone">联系电话 *</label>
        <input class="input" id="rg-phone" name="contact_phone" required maxlength="25" value="${esc(registration.contact_phone)}">
      </div>
      <div class="field span-2">
        <label for="rg-status">报名状态</label>
        <select class="select" id="rg-status" name="status">
          ${REGISTRATION_STATUS_OPTIONS.map(([value, label]) => `<option value="${value}" ${registration.status === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        <span class="hint">改为「已取消」会释放一个名额，改回会重新占用</span>
      </div>
    </div>`,
    onSave: (values) => adminApi.updateRegistrationRecord(registration.id, {
      customer_name: values.customer_name,
      contact_phone: values.contact_phone,
      status: values.status,
    }),
  });
}

/* ------------------------------------------------------------------ 导出路由 */

const layout = 'app';

export const adminRoutes = [
  { path: '/admin', title: '平台概览', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderAdminHome },
  { path: '/admin/users', title: '账号管理', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderUsers, mounted: mountUsers },
  { path: '/admin/departments', title: '组织架构', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderDepartments, mounted: mountDepartments },
  { path: '/admin/employees', title: '员工信息', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderEmployees, mounted: mountEmployees },
  { path: '/admin/students', title: '学生信息', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderStudents, mounted: mountStudents },
  { path: '/admin/assignments', title: '学生信息', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderStudents, mounted: mountStudents },
  { path: '/admin/leads', title: '意向客户', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderLeadsData, mounted: mountLeadData },
  { path: '/admin/scores', title: '成绩记录', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderScoresData, mounted: mountScoreData },
  { path: '/admin/tickets', title: '反馈工单', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderTicketsData, mounted: mountTicketData },
  { path: '/admin/registrations', title: '活动报名', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderRegistrations, mounted: mountRegistrationData },
  { path: '/admin/psych', title: '心理预警', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderPsych },
  { path: '/admin/events', title: '活动管理', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderEventsAdmin, mounted: mountEventsAdmin },
  { path: '/admin/courses', title: '课程项目', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderCourses, mounted: mountCourses },
];
