/**
 * 接口访问层：统一处理令牌、JSON 编解码与错误信息。
 * 页面只调用这里导出的函数，不直接写 fetch，避免各页面重复处理 401/422。
 */

const TOKEN_KEY = 'yj_token';
const USER_KEY = 'yj_user';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function getCachedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * 清掉「高风险提醒已弹过」的会话标记。
 *
 * 这个标记原来是按浏览器会话记的，同一个人在同一标签页里退出再登录不会重置，
 * 于是第二次登录就再也看不到提醒。登录成功后清一次，保证每次登录都能看到。
 */
function resetRiskNoticeFlags() {
  try {
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith('yj_high_risk_notice_'))
      .forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // 隐私模式下 sessionStorage 可能不可用，忽略即可，不影响登录。
  }
}

export function setSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  resetRiskNoticeFlags();
}

export function setCachedUser(user) {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  resetRiskNoticeFlags();
}

/** 字段名对照：FastAPI 报的是后端变量名，弹给用户时换成界面上的说法。 */
const FIELD_LABELS = {
  reason: '事由',
  content: '内容',
  detail: '补充说明',
  approved: '审批结论',
  approval_note: '审批意见',
  contact_phone: '联系电话',
  customer_name: '姓名',
  course_name: '课程',
  score: '分数',
  semester: '学期',
  student_id: '学生',
  message: '消息',
  password: '密码',
  username: '账号',
  start_time: '开始时间',
  end_time: '结束时间',
  report_date: '日报日期',
  limit: '每页条数',
  offset: '起始位置',
  status: '状态',
  fmt: '导出格式',
  mood: '心情',
  text: '内容',
};

/** 校验消息的常见英文句式，按顺序匹配，第一条命中即用。 */
const VALIDATION_HINTS = [
  [/^Field required$/i, () => '必填'],
  [/^String should have at least (\d+) characters?$/i, (m) => `至少 ${m[1]} 个字`],
  [/^String should have at most (\d+) characters?$/i, (m) => `最多 ${m[1]} 个字`],
  [/^Input should be a valid integer/i, () => '请填写整数'],
  [/^Input should be a valid datetime/i, () => '日期格式不正确，请按 2026-11-20 格式填写'],
  [/^Input should be a valid (date|number|string)/i, () => '格式不正确'],
  [/^Input should be greater than or equal to (-?\d+)$/i, (m) => `不能小于 ${m[1]}`],
  [/^Input should be less than or equal to (-?\d+)$/i, (m) => `不能大于 ${m[1]}`],
  [/^String should match pattern/i, () => '取值不在允许范围内'],
  [/^Input should be '([^']+)'(?: or '([^']+)')?/i, (m) => `只能是 ${m[1]}${m[2] ? ` 或 ${m[2]}` : ''}`],
  [/^Value error, (.+)$/i, (m) => m[1]],
  [/^Input should be (.+)$/i, () => '取值不合法'],
];

/** 把一条英文校验消息译成中文；没法识别的原样返回，不要吞掉。 */
function translateValidation(message) {
  const text = String(message || '').trim();
  for (const [pattern, render] of VALIDATION_HINTS) {
    const hit = text.match(pattern);
    if (hit) return render(hit);
  }
  return text;
}

/** 把 FastAPI 的错误体翻译成可直接展示的中文提示。 */
function toMessage(payload, status) {
  const detail = payload && payload.detail;
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail)) {
    const parts = detail.map((item) => {
      const path = Array.isArray(item.loc) ? item.loc.slice(1) : [];
      const field = path.length ? FIELD_LABELS[path[path.length - 1]] || path.join('.') : '';
      const text = translateValidation(item.msg);
      return field ? `${field}：${text}` : text;
    });
    return parts.join('；') || '提交的内容不符合要求';
  }
  if (status === 401) return '登录已失效，请重新登录';
  if (status === 403) return '当前账号没有该操作权限';
  if (status === 404) return '没有找到对应的数据';
  return `请求失败（HTTP ${status}）`;
}

export async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    const error = new Error('无法连接后端服务，请确认服务已启动');
    error.status = 0;
    throw error;
  }

  if (response.status === 204) return null;

  const text = await response.text();
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = text; }
  }

  if (!response.ok) {
    if (response.status === 401 && auth) {
      clearSession();
      window.dispatchEvent(new CustomEvent('auth:expired'));
    }
    const error = new Error(toMessage(payload, response.status));
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

const get = (path) => api(path);
const post = (path, body) => api(path, { method: 'POST', body });
const patch = (path, body) => api(path, { method: 'PATCH', body });
const del = (path) => api(path, { method: 'DELETE' });

/* ----------------------------------------------------------------- 导出 */

/** 从 Content-Disposition 里取文件名（后端用 RFC 5987 编码中文）。 */
function filenameFrom(header, fallback) {
  if (!header) return fallback;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encoded) {
    try { return decodeURIComponent(encoded[1]); } catch { return fallback; }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1] : fallback;
}

export const exportApi = {
  /**
   * 下载导出文件：走 fetch 而不是 <a download>，因为需要带上登录令牌；
   * 失败时把后端的 detail 抛出来，页面直接 toast 给用户。
   */
  file: async (dataset, fmt, filters = {}) => {
    const token = getToken();
    let response;
    try {
      response = await fetch(`/api/export/${dataset}${qs({ ...filters, fmt })}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    } catch {
      throw new Error('无法连接后端服务，请确认服务已启动');
    }
    if (!response.ok) {
      let detail = '';
      try { detail = toMessage(await response.json(), response.status); } catch { detail = ''; }
      throw new Error(detail || `导出失败（HTTP ${response.status}）`);
    }
    const blob = await response.blob();
    return {
      blob,
      filename: filenameFrom(response.headers.get('Content-Disposition'), `${dataset}.${fmt}`),
    };
  },
};

/* ----------------------------------------------------------------- 身份 */

export const authApi = {
  login: (username, password) => api('/api/auth/login', { method: 'POST', body: { username, password }, auth: false }),
  // 学员自助注册：成功后直接返回令牌，前端不需要再登录一次。
  register: (body) => api('/api/auth/register', { method: 'POST', body, auth: false }),
  logout: () => api('/api/auth/logout', { method: 'POST' }),
  // 注销账号：需要再次输入密码，成功后账号变为停用状态。
  deactivate: (password) => api('/api/auth/deactivate', { method: 'POST', body: { password } }),
  me: () => get('/api/auth/me'),
};

/* ----------------------------------------------------------------- 公开站点 */

export const customerApi = {
  projects: (keyword) => get(`/api/customer/projects${keyword ? `?keyword=${encodeURIComponent(keyword)}` : ''}`),
  project: (id) => get(`/api/customer/projects/${id}`),
  events: (type) => get(`/api/customer/events${type ? `?event_type=${encodeURIComponent(type)}` : ''}`),
  event: (id) => get(`/api/customer/events/${id}`),
  register: (eventId, body) => post(`/api/customer/events/${eventId}/registrations`, body),
  recommend: (body) => post('/api/customer/recommendations', body),
  inquiry: (body) => post('/api/customer/inquiries', body),
};

/* ----------------------------------------------------------------- 学员 */

export const studentApi = {
  leaves: (params = {}) => get(`/api/student/leaves${qs(params)}`),
  submitLeave: (body) => post('/api/student/leaves', body),
  cancelLeave: (leaveId) => post(`/api/student/leaves/${leaveId}/cancel`),
  feedback: (params = {}) => get(`/api/student/feedback${qs(params)}`),
  submitFeedback: (body) => post('/api/student/feedback', body),
  scores: (params = {}) => get(`/api/student/scores${qs(params)}`),
  assess: (text) => post('/api/student/wellbeing/assess', { text }),
  checkMood: (mood) => post('/api/student/wellbeing/mood', { mood }),
  psychProfile: () => get('/api/student/wellbeing/profile'),
  // 「有新进度的申请」数量与已读上报：scope 取 leaves / feedback。
  progress: () => get('/api/student/apps/progress'),
  markViewed: (scope) => post(`/api/student/apps/${scope}/viewed`),
};

/* ------------------------------------------------------------- 工作台徽标 */

export const workspaceApi = {
  badges: () => get('/api/workspace/badges'),
};

/* ----------------------------------------------------------------- 员工 */

export const employeeApi = {
  students: (params = {}) => get(`/api/employee/students${qs(params)}`),
  leaves: (params = {}) => get(`/api/employee/student-leaves${qs(params)}`),
  decideLeave: (id, approved, note) => post(`/api/employee/student-leaves/${id}/decision`, { approved, approval_note: note || null }),
  tickets: (params = {}) => get(`/api/employee/feedback-tickets${qs(params)}`),
  resolveTicket: (id, solution) => post(`/api/employee/feedback-tickets/${id}/resolve`, { solution }),
  markNotified: (id) => post(`/api/employee/feedback-tickets/${id}/mark-notified`),
  scores: (studentId) => get(`/api/employee/scores?student_id=${studentId}`),
  scoreRecords: (params = {}) => get(`/api/employee/score-records${qs(params)}`),
  createScore: (body) => post('/api/employee/scores', body),
  updateScore: (id, body) => patch(`/api/employee/scores/${id}`, body),
  deleteScore: (id) => api(`/api/employee/scores/${id}`, { method: 'DELETE' }),
  alerts: (params = {}) => get(`/api/employee/psych-alerts${qs(params)}`),
  updateAlert: (id, status, note) => patch(`/api/employee/psych-alerts/${id}/status`, { status, resolution_note: note || null }),
  dailyReports: (params = {}) => get(`/api/employee/daily-reports${qs(params)}`),
  saveReport: (body) => post('/api/employee/daily-reports', body),
  leads: (params = {}) => get(`/api/employee/crm/leads${qs(params)}`),
  createLead: (body) => post('/api/employee/crm/leads', body),
  lead: (id) => get(`/api/employee/crm/leads/${id}`),
  updateLead: (id, body) => patch(`/api/employee/crm/leads/${id}`, body),
  updateLeadStatus: (id, status, reason) => patch(`/api/employee/crm/leads/${id}/status`, { status, reason }),
  addFollowUp: (id, body) => post(`/api/employee/crm/leads/${id}/follow-ups`, body),
  deleteLead: (id) => del(`/api/employee/crm/leads/${id}`),
  command: (text) => post('/api/employee/commands', { text }),
};

/* ----------------------------------------------------------------- 领导 */

export const leaderApi = {
  overview: () => get('/api/leader/overview'),
  team: () => get('/api/leader/team'),
  teamEmployees: (params = {}) => get(`/api/leader/directory/employees${qs(params)}`),
  createTeamEmployee: (body) => post('/api/leader/directory/employees', body),
  updateTeamEmployee: (id, body) => patch(`/api/leader/directory/employees/${id}`, body),
  teamStudents: (params = {}) => get(`/api/leader/directory/students${qs(params)}`),
  teachingOverview: () => get('/api/leader/teaching-overview'),
  createTeamStudent: (body) => post('/api/leader/directory/students', body),
  updateTeamStudent: (id, body) => patch(`/api/leader/directory/students/${id}`, body),
};

/* ------------------------------------------------------------- 智能助手 */

export const assistantApi = {
  // 后端按登录身份决定用哪个 Dify 应用（访客→客户 / 学员→学生 / 员工→员工）
  status: () => get('/api/assistant/status'),
  chat: (body) => post('/api/assistant/chat', body),
};

/* ----------------------------------------------------------------- 管理员 */

export const adminApi = {
  overview: () => get('/api/admin/overview'),
  users: (params = {}) => get(`/api/admin/users${qs(params)}`),
  createUser: (body) => post('/api/admin/users', body),
  setUserStatus: (id, status, reason) => patch(`/api/admin/users/${id}/status`, { status, reason }),
  departments: () => get('/api/admin/departments'),
  createDepartment: (body) => post('/api/admin/departments', body),
  updateDepartment: (id, body) => patch(`/api/admin/departments/${id}`, body),
  setRoles: (id, roleCodes) => patch(`/api/admin/users/${id}/roles`, { role_codes: roleCodes }),
  setDepartment: (id, departmentId) => patch(`/api/admin/users/${id}/department`, { department_id: departmentId }),
  assignments: (params = {}) => get(`/api/admin/student-assignments${qs(params)}`),
  createAssignment: (body) => post('/api/admin/student-assignments', body),
  updateAssignment: (id, isActive) => patch(`/api/admin/student-assignments/${id}`, { is_active: isActive }),
  leads: (params = {}) => get(`/api/admin/data/leads${qs(params)}`),
  scores: (params = {}) => get(`/api/admin/data/scores${qs(params)}`),
  tickets: (params = {}) => get(`/api/admin/data/feedback-tickets${qs(params)}`),
  registrations: (params = {}) => get(`/api/admin/data/event-registrations${qs(params)}`),
  psychSummary: () => get('/api/admin/data/psych-alerts/summary'),
  events: (params = {}) => get(`/api/admin/events${qs(params)}`),
  createEvent: (body) => post('/api/admin/events', body),
  updateEvent: (id, body) => patch(`/api/admin/events/${id}`, body),
  courses: (params = {}) => get(`/api/admin/course-projects${qs(params)}`),
  createCourse: (body) => post('/api/admin/course-projects', body),
  updateCourse: (id, body) => patch(`/api/admin/course-projects/${id}`, body),
  students: () => get('/api/admin/directory/students'),
  employees: () => get('/api/admin/directory/employees'),
  deleteRecords: (resource, ids) => post(`/api/admin/records/${resource}/delete`, { ids }),
  restoreRecords: (resource, ids) => post(`/api/admin/records/${resource}/restore`, { ids }),
  employeeList: (params = {}) => get(`/api/admin/employees${qs(params)}`),
  studentList: (params = {}) => get(`/api/admin/students${qs(params)}`),
  updateEmployee: (userId, body) => patch(`/api/admin/employees/${userId}`, body),
  updateStudent: (profileId, body) => patch(`/api/admin/students/${profileId}`, body),
  deletePeople: (kind, ids) => post(`/api/admin/${kind}/batch-delete`, { ids }),
  restorePeople: (kind, ids) => post(`/api/admin/${kind}/batch-restore`, { ids }),
  updateLeadRecord: (id, body) => patch(`/api/admin/data/leads/${id}`, body),
  updateScoreRecord: (id, body) => patch(`/api/admin/data/scores/${id}`, body),
  updateTicketRecord: (id, body) => patch(`/api/admin/data/feedback-tickets/${id}`, body),
  updateRegistrationRecord: (id, body) => patch(`/api/admin/data/event-registrations/${id}`, body),
};

/** 把对象拼成查询串，自动跳过空值。 */
function qs(params) {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, value);
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}
