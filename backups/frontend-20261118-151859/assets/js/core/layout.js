/**
 * 页面骨架：公开站点（顶栏 + 内容 + 页脚）与登录后工作台（侧边栏 + 顶栏 + 内容）。
 * 侧边栏菜单由角色推导，保证同一账号不会看到与自己无关的入口。
 */

import { esc, icon, initials, ROLE_LABEL, roleLabels } from './ui.js';

export const PUBLIC_NAV = [
  { href: '/', label: '首页' },
  { href: '/projects', label: '课程项目' },
  { href: '/events', label: '活动讲座' },
  { href: '/assessment', label: '免费评估' },
  { href: '/about', label: '关于我们' },
];

export function brandBlock({ sub = 'GUANGDONG EDUCATION SERVICE' } = {}) {
  return `<a class="brand" href="#/">
    <span class="brand-mark">粤</span>
    <span class="brand-text"><strong>小俊服务</strong><span>${esc(sub)}</span></span>
  </a>`;
}

/* ------------------------------------------------------------------ 公开站点 */

export function publicShell({ active = '/', content = '', user = null }) {
  const nav = PUBLIC_NAV.map((item) => `
    <a href="#${item.href}" class="${item.href === active ? 'is-active' : ''}">${esc(item.label)}</a>`).join('');

  const accountArea = user
    ? `<a class="btn btn-ghost" href="#${homeOf(user)}">进入${user.user_type === 'STUDENT' ? '学习中心' : '工作台'}</a>`
    : `<a class="btn btn-ghost" href="#/login">登录</a>`;

  return `
  <header class="pub-header">
    <div class="wrap inner">
      ${brandBlock()}
      <nav class="pub-nav" data-nav>${nav}</nav>
      <div class="pub-actions">
        ${accountArea}
        <button class="btn btn-icon nav-toggle" type="button" data-nav-toggle aria-label="打开菜单">${icon('menu', 20)}</button>
        <a class="btn" href="#/assessment">预约咨询</a>
      </div>
    </div>
  </header>
  <main data-slot>${content}</main>
  <footer class="pub-footer">
    <div class="wrap">
      <div class="cols">
        <div>
          ${brandBlock({ sub: '广东省教育服务有限公司' })}
          <p class="small mt-16" style="color:rgba(255,255,255,.6);max-width:300px">
            创办于 1981 年，省属国有教育服务品牌。整合全球优质教育资源，提供国际教育、智慧教育、素质教育与实体教育服务。
          </p>
        </div>
        <div>
          <h5>业务板块</h5>
          <ul>
            <li><a href="#/projects">国际教育</a></li>
            <li><a href="#/projects">学历提升</a></li>
            <li><a href="#/projects">国际研学</a></li>
            <li><a href="#/about">部门架构</a></li>
          </ul>
        </div>
        <div>
          <h5>服务入口</h5>
          <ul>
            <li><a href="#/projects">课程项目</a></li>
            <li><a href="#/events">活动讲座</a></li>
            <li><a href="#/assessment">免费评估</a></li>
            <li><a href="#/login">学员 / 员工登录</a></li>
          </ul>
        </div>
        <div>
          <h5>联系我们</h5>
          <ul class="small">
            <li>广州市越秀区东风东路 723 号高教大厦二楼</li>
            <li>电话 020-37628058</li>
            <li>邮箱 postmaster@ges1981.com</li>
            <li>公众号 gdjfgs333</li>
          </ul>
        </div>
      </div>
      <div class="bottom">
        <span>© ${new Date().getFullYear()} 广东省教育服务有限公司 · 小俊服务</span>
        <span>本页面为演示环境，数据仅用于功能展示</span>
      </div>
    </div>
  </footer>`;
}

/* ------------------------------------------------------------------ 侧边栏菜单 */

export function homeOf(user) {
  if (!user) return '/login';
  if (user.user_type === 'STUDENT') return '/student';
  const roles = user.roles || [];
  if (roles.includes('ADMIN')) return '/admin';
  return '/employee';
}

const STUDENT_NAV = [
  { label: '学习空间', items: [
    { href: '/student', label: '学习概览', icon: 'home' },
    { href: '/student/scores', label: '我的成绩', icon: 'chart' },
    { href: '/student/leaves', label: '请假申请', icon: 'calendar' },
    { href: '/student/feedback', label: '反馈工单', icon: 'chat' },
    { href: '/student/wellbeing', label: '心理关怀', icon: 'shield' },
    { href: '/student/assistant', label: '智能助手', icon: 'spark' },
  ] },
];

function employeeNav(user) {
  const roles = user.roles || [];
  const isAdmin = roles.includes('ADMIN');
  const isLeader = roles.includes('LEADER');
  const isTeacher = roles.includes('CLASS_TEACHER');
  const isAdvisor = roles.includes('ADVISOR') || isLeader || isAdmin;

  const groups = [
    { label: '我的工作', items: [
      { href: '/employee', label: '工作台', icon: 'home' },
      { href: '/employee/reports', label: '我的日报', icon: 'file' },
    ] },
  ];

  if (isLeader) {
    groups.push({ label: '团队管理', items: [
      { href: '/employee/team', label: '团队看板', icon: 'chart' },
      { href: '/employee/reports/team', label: '日报汇总', icon: 'layers' },
    ] });
  }
  if (isAdvisor) {
    groups.push({ label: '客户经营', items: [
      { href: '/employee/crm', label: '客户线索', icon: 'target' },
    ] });
  }
  if (isTeacher) {
    groups.push({ label: '学生事务', items: [
      { href: '/employee/students', label: '请假与反馈', icon: 'users' },
      { href: '/employee/alerts', label: '心理预警', icon: 'shield' },
    ] });
  }
  groups.push({ label: '智能助手', items: [
    { href: '/employee/assistant', label: '指令助手', icon: 'spark' },
  ] });
  if (isAdmin) {
    groups.push({ label: '系统', items: [
      { href: '/admin', label: '数据管理平台', icon: 'grid' },
    ] });
  }
  return groups;
}

const ADMIN_NAV = [
  { label: '平台', items: [
    { href: '/admin', label: '平台概览', icon: 'home' },
  ] },
  { label: '组织与账号', items: [
    { href: '/admin/users', label: '账号管理', icon: 'users' },
    { href: '/admin/departments', label: '组织架构', icon: 'building' },
    { href: '/admin/assignments', label: '学生负责关系', icon: 'link' },
  ] },
  { label: '业务数据', items: [
    { href: '/admin/leads', label: '意向客户', icon: 'target' },
    { href: '/admin/scores', label: '成绩记录', icon: 'book' },
    { href: '/admin/tickets', label: '反馈工单', icon: 'chat' },
    { href: '/admin/registrations', label: '活动报名', icon: 'calendar' },
    { href: '/admin/psych', label: '心理预警', icon: 'shield' },
  ] },
  { label: '内容运营', items: [
    { href: '/admin/events', label: '活动管理', icon: 'calendar' },
    { href: '/admin/courses', label: '课程项目', icon: 'layers' },
  ] },
];

export function navFor(user) {
  if (!user) return [];
  if (user.user_type === 'STUDENT') return STUDENT_NAV;
  if (location.hash.startsWith('#/admin')) return ADMIN_NAV;
  return employeeNav(user);
}

function sidebarNav(groups, active) {
  return groups.map((group) => `
    <div class="group-label">${esc(group.label)}</div>
    ${group.items.map((item) => `
      <a href="#${item.href}" class="${item.href === active ? 'is-active' : ''}">
        ${icon(item.icon, 17)}<span>${esc(item.label)}</span>
      </a>`).join('')}
  `).join('');
}

/* ------------------------------------------------------------------ 工作台 */

export function appShell({ user, active, title, subtitle = '', content = '', crumbs = [] }) {
  const groups = navFor(user);
  const inAdmin = active.startsWith('/admin');
  const roleText = roleLabels(user.roles || []).join(' · ') || '员工';

  return `
  <div class="shell">
    <aside class="sidebar" data-sidebar>
      <div style="padding:0 8px 4px">${brandBlock({ sub: inAdmin ? 'MANAGEMENT CONSOLE' : 'STAFF WORKSPACE' })}</div>
      <nav class="sidebar-nav" data-sidebar-nav>${sidebarNav(groups, active)}</nav>
      <div class="sidebar-foot">
        <div class="user-card">
          <span class="avatar">${esc(initials(user.real_name))}</span>
          <span class="who grow">
            <b>${esc(user.real_name)}</b>
            <span>${esc(roleText)}</span>
          </span>
          <button class="btn-icon" type="button" data-logout aria-label="退出登录" title="退出登录">${icon('logout', 17)}</button>
        </div>
        <div class="row" style="gap:6px;padding:6px 8px 0">
          <a class="tiny muted" href="#/" style="display:flex;align-items:center;gap:5px">${icon('link', 13)} 返回官网</a>
          ${inAdmin ? `<a class="tiny muted" href="#/employee" style="margin-left:auto;display:flex;align-items:center;gap:5px">${icon('arrowLeft', 13)} 员工端</a>` : ''}
          ${!inAdmin && (user.roles || []).includes('ADMIN') ? `<a class="tiny muted" href="#/admin" style="margin-left:auto;display:flex;align-items:center;gap:5px">管理后台 ${icon('arrow', 13)}</a>` : ''}
        </div>
      </div>
    </aside>
    <div class="main">
      <div class="topbar">
        <button class="btn-icon menu-btn" type="button" data-menu aria-label="菜单">${icon('menu', 20)}</button>
        <div>
          <h1>${esc(title)}</h1>
          <div class="crumbline">${crumbs.length ? crumbs.map((c) => esc(c)).join(' / ') : esc(subtitle || '小俊服务')}</div>
        </div>
        <div class="topbar-actions">
          <span class="badge badge-plain">${esc(user.user_type === 'STUDENT' ? '学员账号' : roleText)}</span>
        </div>
      </div>
      <div class="content">
        <div class="content-inner" data-slot>${content}</div>
      </div>
    </div>
  </div>
  <div class="modal-mask" data-sidebar-mask style="display:none;background:rgba(12,30,45,.35)"></div>`;
}

/* ------------------------------------------------------------------ 绑定 */

export function bindShell(root, { onLogout }) {
  const navToggle = root.querySelector('[data-nav-toggle]');
  const nav = root.querySelector('[data-nav]');
  if (navToggle && nav) {
    navToggle.addEventListener('click', () => nav.classList.toggle('is-open'));
  }

  const sidebar = root.querySelector('[data-sidebar]');
  const mask = root.querySelector('[data-sidebar-mask]');
  const menuBtn = root.querySelector('[data-menu]');
  const closeSidebar = () => {
    if (!sidebar) return;
    sidebar.classList.remove('is-open');
    if (mask) mask.style.display = '';
  };
  if (menuBtn && sidebar) {
    menuBtn.addEventListener('click', () => {
      sidebar.classList.add('is-open');
      if (mask) mask.style.display = 'block';
    });
  }
  if (mask) mask.addEventListener('click', closeSidebar);
  root.querySelectorAll('[data-sidebar-nav] a').forEach((link) => link.addEventListener('click', closeSidebar));

  root.querySelectorAll('[data-logout]').forEach((button) => {
    button.addEventListener('click', () => onLogout && onLogout());
  });
}
