/**
 * 查询结果导出（Excel / Word / PDF）。
 *
 * 三个端的所有表格页共用这一个菜单：页面只声明自己对应哪个数据集
 * （如 employee.leaves），导出时把地址栏里当前的筛选条件原样带给后端，
 * 由后端用同一套接口重新取数，保证「屏幕上是多少条，文件里就是多少条」。
 */

import { exportApi } from './api.js';
import { esc, toast } from './ui.js';

/** 与分页、展开状态有关、但对导出无意义的参数。 */
const IGNORED_KEYS = new Set(['offset', 'limit', 'page']);

/**
 * 页面地址栏的筛选用的是短名（name/course/min…），后端接口用的是字段名；
 * 这里按数据集做一次映射，页面改了筛选键只要同步这张表即可。
 */
const PARAM_ALIASES = {
  'employee.students': {
    name: 'keyword', number: 'student_number', phone: 'contact_phone',
    email: 'contact_email', enrollment: 'enrollment_status',
  },
  'employee.scores': {
    name: 'student_name', course: 'course_name', min: 'min_score', max: 'max_score',
  },
  'employee.crm': { q: 'keyword', owner: 'owner_employee_id', date: 'created_date' },
  'employee.alerts': { risk: 'risk_level' },
  'employee.reports': { date: 'report_date' },
  'admin.scores': {
    student: 'student_name', course: 'course_name', min: 'min_score', max: 'max_score',
  },
  'admin.tickets': { student: 'student_name', date: 'submitted_date' },
  'admin.registrations': { event: 'event_name', customer: 'customer_name', phone: 'contact_phone' },
  'admin.events': { name: 'event_name', type: 'event_type', date: 'start_date' },
};

const FORMATS = [
  ['xlsx', 'Excel 表格（.xlsx）'],
  ['docx', 'Word 文档（.docx）'],
  ['pdf', 'PDF（适合打印）'],
];

/** 从当前地址栏取筛选条件：去掉分页参数，并把页面短名换成接口字段名。 */
export function currentFilters(dataset = '') {
  const hash = window.location.hash || '';
  const queryIndex = hash.indexOf('?');
  const filters = {};
  if (queryIndex === -1) return filters;
  const aliases = PARAM_ALIASES[dataset] || {};
  new URLSearchParams(hash.slice(queryIndex + 1)).forEach((value, key) => {
    if (value === '' || IGNORED_KEYS.has(key)) return;
    if (key === 'deleted') {
      if (value === '1') filters.only_deleted = true;
      return;
    }
    filters[aliases[key] || key] = value;
  });
  return filters;
}

/** 导出菜单按钮，onclick 由下方委托统一处理。 */
export function exportMenu(dataset, label = '导出') {
  return `<div class="export-menu" data-export-menu data-dataset="${esc(dataset)}">
    <button class="btn btn-ghost btn-sm" type="button" data-export-toggle>
      ${esc(label)}<span class="export-menu__caret">▾</span>
    </button>
    <div class="export-menu__list" data-export-list hidden>
      ${FORMATS.map(([fmt, text]) => `<button type="button" data-export-fmt="${fmt}">${esc(text)}</button>`).join('')}
    </div>
  </div>`;
}

function closeAll(except) {
  document.querySelectorAll('[data-export-list]').forEach((list) => {
    if (list !== except) list.hidden = true;
  });
}

/** 触发下载：带登录令牌请求，拿到二进制后交给浏览器保存。 */
async function download(dataset, fmt, button) {
  const original = button ? button.textContent : '';
  if (button) {
    button.disabled = true;
    button.textContent = '导出中…';
  }
  try {
    const { blob, filename } = await exportApi.file(dataset, fmt, currentFilters(dataset));
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('文件已开始下载');
  } catch (error) {
    toast(error.message || '导出失败，请稍后再试', 'error');
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = original;
    }
  }
}

/** 全局委托：菜单开关与格式选择，只需在应用启动时调用一次。 */
export function bindExportMenus() {
  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-export-toggle]');
    if (toggle) {
      const list = toggle.parentElement.querySelector('[data-export-list]');
      const willOpen = list.hidden;
      closeAll(list);
      list.hidden = !willOpen;
      return;
    }

    const option = event.target.closest('[data-export-fmt]');
    if (option) {
      const menu = option.closest('[data-export-menu]');
      const list = menu.querySelector('[data-export-list]');
      list.hidden = true;
      download(menu.dataset.dataset, option.dataset.exportFmt, option);
      return;
    }

    if (!event.target.closest('[data-export-menu]')) closeAll(null);
  });
}
