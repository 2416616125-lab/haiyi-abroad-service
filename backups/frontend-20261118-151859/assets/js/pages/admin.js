/**
 * 数据管理平台（管理员）。
 *
 * 覆盖账号与权限、组织架构、学生负责关系、业务数据明细与内容发布。
 * 所有写操作都调用既有后台接口；前端只负责收集参数与展示结果。
 */

import { adminApi } from '../core/api.js';
import {
  badge, bindSubmit, delegate, donutChart, emptyState, esc, fmtDate, fmtDateTime, icon, num,
  openModal, pager, ROLE_LABEL, toast, toDateTimeLocal,
} from '../core/ui.js';
import { render } from '../core/router.js';

const isAdmin = (user) => (user?.roles || []).includes('ADMIN');
const PAGE_SIZE = 12;
const ROLE_CODES = ['STUDENT', 'ADVISOR', 'CLASS_TEACHER', 'LEADER', 'ADMIN'];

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

  <div class="tiles">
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
              <td class="clip-2" style="max-width:380px">${esc(item.content)}</td>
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
          <a class="btn btn-ghost btn-xs" href="#/admin/users">查看成员</a>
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

async function renderAssignments() {
  const [assignments, employees, students] = await Promise.all([
    adminApi.assignments(),
    adminApi.employees().catch(() => []),
    adminApi.students().catch(() => []),
  ]);
  const teachers = (employees || []).filter((item) => (item.roles || []).includes('CLASS_TEACHER'));

  return `
  <div class="page-head">
    <div>
      <h2>学生负责关系</h2>
      <p>班主任只能访问有效负责关系中的学生。结束关系后，该学生立即从班主任工作台消失。</p>
    </div>
    <button class="btn btn-sm" type="button" data-new-assign>${icon('plus', 15)} 新增负责关系</button>
  </div>

  <div class="table-wrap">
    <table class="data">
      <thead><tr><th>班主任</th><th>学生</th><th>关系类型</th><th>状态</th><th>建立时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${(assignments || []).length ? assignments.map((item) => `
          <tr>
            <td class="primary">${esc(item.employee_name)}</td>
            <td>${esc(item.student_name)}</td>
            <td>${badge('assignment', item.assignment_type)}</td>
            <td>${item.is_active ? '<span class="badge badge-ok badge-dot">生效中</span>' : '<span class="badge badge-plain badge-dot">已结束</span>'}</td>
            <td class="muted nowrap">${esc(fmtDate(item.assigned_at))}</td>
            <td><div class="actions">
              ${item.is_active
                ? `<button class="btn btn-ghost btn-xs" type="button" data-end-assign="${item.id}" data-name="${esc(item.employee_name)} / ${esc(item.student_name)}">结束关系</button>`
                : `<button class="btn btn-ghost btn-xs" type="button" data-resume-assign="${item.id}">恢复</button>`}
            </div></td>
          </tr>`).join('') : `<tr><td colspan="6">${emptyState('还没有配置负责关系', '配置后班主任才能看到学生数据')}</td></tr>`}
      </tbody>
    </table>
  </div>

  <div class="notice notice--info small mt-16">
    新增关系时只会列出已分配「班主任」角色的员工；如列表为空，请先在账号管理中为员工添加该角色。
  </div>`;
}

function mountAssignments(root) {
  delegate(root, 'click', '[data-new-assign]', () => openAssignmentCreate());
  delegate(root, 'click', '[data-end-assign]', async (button) => {
    const ok = await new Promise((resolve) => {
      openModal({
        title: '结束负责关系',
        body: `<p class="small muted">确认结束「${esc(button.dataset.name)}」的负责关系？结束后该班主任将无法再查看该学生的请假、反馈与成绩。</p>`,
        footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
                 <button class="btn btn-sm" type="button" data-ok>确认结束</button>`,
        onMount(modal, close) {
          modal.querySelector('[data-cancel]').addEventListener('click', () => { close(); resolve(false); });
          modal.querySelector('[data-ok]').addEventListener('click', () => { close(); resolve(true); });
        },
      });
    });
    if (!ok) return;
    try {
      await adminApi.updateAssignment(button.dataset.endAssign, false);
      toast('负责关系已结束');
      await render();
    } catch (error) {
      toast(error.message, 'err');
    }
  });
  delegate(root, 'click', '[data-resume-assign]', async (button) => {
    try {
      await adminApi.updateAssignment(button.dataset.resumeAssign, true);
      toast('负责关系已恢复');
      await render();
    } catch (error) {
      toast(error.message, 'err');
    }
  });
}


async function openAssignmentCreate() {
  const [employees, students] = await Promise.all([
    adminApi.employees().catch(() => []),
    adminApi.students().catch(() => []),
  ]);
  const teachers = (employees || []).filter((item) => (item.roles || []).includes('CLASS_TEACHER'));

  openModal({
    title: '新增负责关系',
    subtitle: '一个学生可以有多个班主任，但每个关系都需单独登记',
    body: `<form data-assign-form>
      <div class="stack" style="gap:14px">
        <div class="field">
          <label for="as-employee">班主任 *</label>
          <select class="select" id="as-employee" name="employee_id" required>
            <option value="">请选择员工</option>
            ${teachers.map((item) => `<option value="${item.user_id}">${esc(item.real_name)}${item.department_name ? `（${esc(item.department_name)}）` : ''}</option>`).join('')}
          </select>
          ${teachers.length ? '' : '<span class="hint" style="color:var(--danger)">暂无具备班主任角色的员工</span>'}
        </div>
        <div class="field">
          <label for="as-student">学生 *</label>
          <select class="select" id="as-student" name="student_id" required>
            <option value="">请选择学生</option>
            ${(students || []).map((item) => `<option value="${item.student_profile_id}">${esc(item.real_name)}${item.student_number ? `（${esc(item.student_number)}）` : ''}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="as-type">关系类型</label>
          <select class="select" id="as-type" name="assignment_type">
            <option value="CLASS_TEACHER">班主任</option>
            <option value="SUPPORT">协助</option>
          </select>
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-save>建立关系</button>`,
    onMount(modal, close) {
      const form = modal.querySelector('[data-assign-form]');
      modal.querySelector('[data-cancel]').addEventListener('click', close);
      modal.querySelector('[data-save]').addEventListener('click', () => form.requestSubmit());
      bindSubmit(form, async (values) => {
        await adminApi.createAssignment({
          employee_id: Number(values.employee_id),
          student_id: Number(values.student_id),
          assignment_type: values.assignment_type,
        });
        close();
        toast('负责关系已建立');
        await render();
      });
    },
  });
}

/* ------------------------------------------------------------------ 业务明细（通用分页表） */

async function renderLeadsData(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const status = ctx.query.status || '';
  const keyword = ctx.query.q || '';
  const data = await adminApi.leads({ offset, limit: PAGE_SIZE, status, keyword });

  return `
  <div class="page-head">
    <div><h2>意向客户</h2><p>全量线索明细，可按状态与关键词筛选。</p></div>
    <span class="badge badge-plain">共 ${data.page.total} 条</span>
  </div>
  ${toolbar(`
    ${statusSelect([['', '全部状态'], ['NEW', '新线索'], ['FOLLOWING_UP', '跟进中'], ['SIGNED', '已签约'], ['LOST', '已流失']], status)}
    ${keywordInput(keyword, '客户姓名 / 电话')}
  `)}
  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr><th>客户</th><th>联系电话</th><th>状态</th><th>负责人</th><th>部门</th><th>创建时间</th></tr></thead>
      <tbody>
        ${(data.items || []).length ? data.items.map((item) => `
          <tr>
            <td class="primary">${esc(item.customer_name)}</td>
            <td class="mono">${esc(item.contact_phone || '—')}</td>
            <td>${badge('lead', item.status)}</td>
            <td>${esc(item.owner_employee_name || '未分配')}</td>
            <td class="muted">${item.department_id ? `#${item.department_id}` : '—'}</td>
            <td class="muted nowrap">${esc(fmtDate(item.created_at))}</td>
          </tr>`).join('') : `<tr><td colspan="6">${emptyState('没有匹配的线索')}</td></tr>`}
      </tbody>
    </table>
  </div>
  ${pager(data.page)}`;
}

function mountLeadData(root) {
  bindFilters(root, '/admin/leads');
  bindPager(root, '/admin/leads');
}

async function renderScoresData(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const keyword = ctx.query.q || '';
  const data = await adminApi.scores({ offset, limit: PAGE_SIZE, course_name: keyword });

  return `
  <div class="page-head">
    <div><h2>成绩记录</h2><p>全量成绩明细，支持按课程名检索。</p></div>
    <span class="badge badge-plain">共 ${data.page.total} 条</span>
  </div>
  ${toolbar(keywordInput(keyword, '课程名称关键词'))}
  <div class="table-wrap mt-16">
    <table class="data">
      <thead><tr><th>学生</th><th>课程</th><th>分数</th><th>学期</th><th>录入时间</th></tr></thead>
      <tbody>
        ${(data.items || []).length ? data.items.map((item) => `
          <tr>
            <td class="primary">${esc(item.student_name)}</td>
            <td>${esc(item.course_name)}</td>
            <td class="num"><b>${num(item.score, 1)}</b></td>
            <td>${esc(item.semester || '—')}</td>
            <td class="muted nowrap">${esc(fmtDate(item.created_at))}</td>
          </tr>`).join('') : `<tr><td colspan="5">${emptyState('没有匹配的成绩记录')}</td></tr>`}
      </tbody>
    </table>
  </div>
  ${pager(data.page)}`;
}

function mountScoreData(root) {
  bindFilters(root, '/admin/scores');
  bindPager(root, '/admin/scores');
}

async function renderTicketsData(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const data = await adminApi.tickets({ offset, limit: PAGE_SIZE });

  return `
  <div class="page-head">
    <div><h2>反馈工单</h2><p>学生反馈与处理结果。此页只读，处理动作在班主任工作台完成。</p></div>
    <span class="badge badge-plain">共 ${data.page.total} 条</span>
  </div>
  <div class="table-wrap">
    <table class="data">
      <thead><tr><th>学生</th><th>问题</th><th>状态</th><th>处理方案</th><th>提交时间</th></tr></thead>
      <tbody>
        ${(data.items || []).length ? data.items.map((item) => `
          <tr>
            <td class="primary">${esc(item.student_name)}</td>
            <td class="clip-2" style="max-width:260px">${esc(item.content)}</td>
            <td>${badge('ticket', item.status)}</td>
            <td class="muted clip-2" style="max-width:280px">${esc(item.solution || '—')}</td>
            <td class="muted nowrap">${esc(fmtDateTime(item.created_at))}</td>
          </tr>`).join('') : `<tr><td colspan="5">${emptyState('暂无工单')}</td></tr>`}
      </tbody>
    </table>
  </div>
  ${pager(data.page)}`;
}

function mountTicketData(root) {
  bindPager(root, '/admin/tickets');
}

async function renderRegistrations(ctx) {
  const offset = Number(ctx.query.offset || 0);
  const data = await adminApi.registrations({ offset, limit: PAGE_SIZE });

  return `
  <div class="page-head">
    <div><h2>活动报名</h2><p>客户在官网或 Agent 对话中提交的报名记录，可按活动名称核对到场情况。</p></div>
    <span class="badge badge-plain">共 ${data.page.total} 条</span>
  </div>
  <div class="table-wrap">
    <table class="data">
      <thead><tr><th>活动</th><th>报名人</th><th>联系电话</th><th>状态</th><th>报名时间</th></tr></thead>
      <tbody>
        ${(data.items || []).length ? data.items.map((item) => `
          <tr>
            <td class="primary clip-2" style="max-width:280px">${esc(item.event_name)}</td>
            <td>${esc(item.customer_name)}</td>
            <td class="mono">${esc(item.contact_phone)}</td>
            <td>${badge('registration', item.status)}</td>
            <td class="muted nowrap">${esc(fmtDateTime(item.created_at))}</td>
          </tr>`).join('') : `<tr><td colspan="5">${emptyState('还没有报名记录', '客户在官网报名后会显示在这里')}</td></tr>`}
      </tbody>
    </table>
  </div>
  ${pager(data.page)}`;
}

function mountRegistrationData(root) {
  bindPager(root, '/admin/registrations');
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

async function renderEventsAdmin() {
  const events = await adminApi.events();
  const sorted = [...(events || [])].sort((a, b) => String(b.start_time).localeCompare(String(a.start_time)));

  return `
  <div class="page-head">
    <div><h2>活动管理</h2><p>草稿状态不会出现在官网与 Agent 的可报名列表中。</p></div>
    <button class="btn btn-sm" type="button" data-new-event>${icon('plus', 15)} 新建活动</button>
  </div>

  <div class="table-wrap">
    <table class="data">
      <thead><tr><th>活动名称</th><th>类型</th><th>开始时间</th><th>地点</th><th>报名</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${sorted.length ? sorted.map((event) => `
          <tr>
            <td class="primary clip-2" style="max-width:260px">${esc(event.event_name)}</td>
            <td class="muted">${esc(event.event_type || '—')}</td>
            <td class="nowrap">${esc(fmtDateTime(event.start_time))}</td>
            <td class="muted clip-2" style="max-width:200px">${esc(event.location || '—')}</td>
            <td class="num">${event.current_participants}${event.max_participants ? ` / ${event.max_participants}` : ''}</td>
            <td>${badge('event', event.status)}</td>
            <td><div class="actions">
              <button class="btn btn-ghost btn-xs" type="button" data-edit-event='${esc(JSON.stringify(event))}'>编辑</button>
            </div></td>
          </tr>`).join('') : `<tr><td colspan="7">${emptyState('还没有活动')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountEventsAdmin(root) {
  delegate(root, 'click', '[data-new-event]', () => openEventForm(null));
  delegate(root, 'click', '[data-edit-event]', (button) => openEventForm(JSON.parse(button.dataset.editEvent)));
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
          <input class="input" id="ev-type" name="event_type" maxlength="80" placeholder="线下讲座 / 线上直播" value="${esc(event?.event_type || '')}">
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

async function renderCourses() {
  const courses = await adminApi.courses();
  const list = courses || [];

  return `
  <div class="page-head">
    <div><h2>课程项目</h2><p>发布状态决定官网与推荐接口是否可见，修改后立即生效。</p></div>
    <button class="btn btn-sm" type="button" data-new-course>${icon('plus', 15)} 新建项目</button>
  </div>

  <div class="table-wrap">
    <table class="data">
      <thead><tr><th>项目名称</th><th>类别</th><th>学制</th><th>费用口径</th><th>发布</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>
        ${list.length ? list.map((course) => `
          <tr>
            <td class="primary clip-2" style="max-width:280px">${esc(course.project_name)}</td>
            <td class="muted">${esc(course.category || '—')}</td>
            <td class="muted">${esc(course.duration_text || '—')}</td>
            <td class="muted clip-2" style="max-width:200px">${esc(course.tuition_text || '—')}</td>
            <td>${course.is_published ? '<span class="badge badge-ok badge-dot">已发布</span>' : '<span class="badge badge-plain badge-dot">未发布</span>'}</td>
            <td><div class="actions">
              <button class="btn btn-ghost btn-xs" type="button" data-toggle-course="${course.id}" data-pub="${course.is_published ? '1' : '0'}">${course.is_published ? '下架' : '发布'}</button>
              <button class="btn btn-ghost btn-xs" type="button" data-edit-course='${esc(JSON.stringify(course))}'>编辑</button>
            </div></td>
          </tr>`).join('') : `<tr><td colspan="6">${emptyState('还没有课程项目')}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}

function mountCourses(root) {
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

/* ------------------------------------------------------------------ 导出路由 */

const layout = 'app';

export const adminRoutes = [
  { path: '/admin', title: '平台概览', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderAdminHome },
  { path: '/admin/users', title: '账号管理', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderUsers, mounted: mountUsers },
  { path: '/admin/departments', title: '组织架构', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderDepartments, mounted: mountDepartments },
  { path: '/admin/assignments', title: '学生负责关系', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderAssignments, mounted: mountAssignments },
  { path: '/admin/leads', title: '意向客户', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderLeadsData, mounted: mountLeadData },
  { path: '/admin/scores', title: '成绩记录', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderScoresData, mounted: mountScoreData },
  { path: '/admin/tickets', title: '反馈工单', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderTicketsData, mounted: mountTicketData },
  { path: '/admin/registrations', title: '活动报名', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderRegistrations, mounted: mountRegistrationData },
  { path: '/admin/psych', title: '心理预警', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderPsych },
  { path: '/admin/events', title: '活动管理', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderEventsAdmin, mounted: mountEventsAdmin },
  { path: '/admin/courses', title: '课程项目', layout, requiresAuth: true, allow: isAdmin, denyTo: '/employee', render: renderCourses, mounted: mountCourses },
];
