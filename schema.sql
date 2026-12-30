-- 海驿跨境留学智服系统首版数据库结构（SQLite）
-- 适用：客户免登录咨询；学生、员工及管理员登录；岗位和数据范围授权。
-- 本文件是新数据库的初始化结构，不是已存在数据库的迁移脚本。
-- SQLite 连接后必须执行 PRAGMA foreign_keys = ON。

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------
-- 组织、账号与角色
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS department (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT NOT NULL UNIQUE,
    parent_id       INTEGER,
    status          TEXT NOT NULL DEFAULT 'ACTIVE'
                    CHECK (status IN ('ACTIVE', 'INACTIVE')),
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (parent_id) REFERENCES department(id) ON DELETE SET NULL --父子关系断裂时，子parent_id 置空
);

CREATE TABLE IF NOT EXISTS sys_user (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    username        TEXT NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    real_name       TEXT NOT NULL,
    user_type       TEXT NOT NULL CHECK (user_type IN ('STUDENT', 'EMPLOYEE')),
    contact_phone   TEXT,
    contact_email   TEXT,
    status          TEXT NOT NULL DEFAULT 'ACTIVE'
                    CHECK (status IN ('ACTIVE', 'DISABLED')),
    last_login_at   TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sys_role (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    role_code       TEXT NOT NULL UNIQUE,
    role_name       TEXT NOT NULL,
    description     TEXT,
    is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

-- 一个员工可以兼任顾问、班主任或领导；管理员是独立授权角色。
CREATE TABLE IF NOT EXISTS sys_user_role (
    user_id         INTEGER NOT NULL,
    role_id         INTEGER NOT NULL,
    granted_by      INTEGER,
    granted_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, role_id),
    FOREIGN KEY (user_id) REFERENCES sys_user(id) ON DELETE CASCADE,
    FOREIGN KEY (role_id) REFERENCES sys_role(id) ON DELETE RESTRICT,
    FOREIGN KEY (granted_by) REFERENCES sys_user(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS student_profile (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL UNIQUE,
    student_number  TEXT UNIQUE,
    department_id   INTEGER,
    enrollment_status TEXT NOT NULL DEFAULT 'ACTIVE'
                    CHECK (enrollment_status IN ('ACTIVE', 'GRADUATED', 'WITHDRAWN')),
    is_deleted      INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
    deleted_at      TEXT,
    -- 学员上次查看请假/反馈的时间，用于统计「有新进度的申请」数量
    leaves_viewed_at   TEXT,
    feedback_viewed_at TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES sys_user(id) ON DELETE RESTRICT,
    FOREIGN KEY (department_id) REFERENCES department(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS employee_profile (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL UNIQUE,
    department_id   INTEGER,
    job_title       TEXT,
    employment_status TEXT NOT NULL DEFAULT 'ACTIVE'
                    CHECK (employment_status IN ('ACTIVE', 'INACTIVE')),
    is_deleted      INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
    deleted_at      TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES sys_user(id) ON DELETE RESTRICT,
    FOREIGN KEY (department_id) REFERENCES department(id) ON DELETE SET NULL
);

-- 班主任与学生的负责关系；只有有效关系的学生可由该员工访问。
CREATE TABLE IF NOT EXISTS employee_student_assignment (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id     INTEGER NOT NULL,
    student_id      INTEGER NOT NULL,
    assignment_type TEXT NOT NULL DEFAULT 'CLASS_TEACHER'
                    CHECK (assignment_type IN ('CLASS_TEACHER', 'SUPPORT')),
    is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    assigned_by     INTEGER,
    assigned_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at        TEXT,
    UNIQUE (employee_id, student_id, assignment_type),
    FOREIGN KEY (employee_id) REFERENCES sys_user(id) ON DELETE RESTRICT,
    FOREIGN KEY (student_id) REFERENCES student_profile(id) ON DELETE RESTRICT,
    FOREIGN KEY (assigned_by) REFERENCES sys_user(id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------
-- 学生服务、心理关怀与成绩
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS student_admin_service (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id      INTEGER NOT NULL,
    service_type    TEXT NOT NULL CHECK (service_type IN ('LEAVE', 'OTHER')),
    start_time      TEXT,
    end_time        TEXT,
    reason          TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    approver_id     INTEGER,
    approval_note   TEXT,
    approved_at     TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (start_time IS NULL OR end_time IS NULL OR start_time <= end_time),
    FOREIGN KEY (student_id) REFERENCES student_profile(id) ON DELETE RESTRICT,
    FOREIGN KEY (approver_id) REFERENCES sys_user(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS student_psych_profile (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id          INTEGER NOT NULL UNIQUE,
    latest_emotion_tag  TEXT,
    emotion_score       INTEGER CHECK (emotion_score IS NULL OR emotion_score BETWEEN 0 AND 100),
    last_interaction_at TEXT,
    emotion_history     TEXT NOT NULL DEFAULT '[]',
    updated_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES student_profile(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS student_psych_alert (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id      INTEGER NOT NULL,
    trigger_reason  TEXT NOT NULL,
    risk_score      INTEGER NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
    risk_level      TEXT NOT NULL CHECK (risk_level IN ('HIGH', 'MEDIUM', 'LOW')),
    status          TEXT NOT NULL DEFAULT 'OPEN'
                    CHECK (status IN ('OPEN', 'FOLLOWING_UP', 'RESOLVED')),
    assigned_teacher_id INTEGER,
    resolution_note TEXT,
    resolved_at     TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES student_profile(id) ON DELETE RESTRICT,
    FOREIGN KEY (assigned_teacher_id) REFERENCES sys_user(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS student_feedback_ticket (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id      INTEGER NOT NULL,
    content         TEXT NOT NULL,
    detail          TEXT,
    status          TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'PROCESSING', 'RESOLVED')),
    assigned_employee_id INTEGER,
    solution        TEXT,
    is_notified     INTEGER NOT NULL DEFAULT 0 CHECK (is_notified IN (0, 1)),
    is_deleted      INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
    deleted_at      TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES student_profile(id) ON DELETE RESTRICT,
    FOREIGN KEY (assigned_employee_id) REFERENCES sys_user(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS student_score (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id      INTEGER NOT NULL,
    course_name     TEXT NOT NULL,
    score           REAL NOT NULL CHECK (score >= 0 AND score <= 100),
    semester        TEXT,
    exam_date       TEXT,
    remark          TEXT,
    entered_by      INTEGER,
    is_deleted      INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
    deleted_at      TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES student_profile(id) ON DELETE RESTRICT,
    FOREIGN KEY (entered_by) REFERENCES sys_user(id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------
-- 员工业务与 CRM
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS crm_lead (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name       TEXT NOT NULL,
    contact_phone       TEXT,
    contact_email       TEXT,
    background_info     TEXT,
    status              TEXT NOT NULL DEFAULT 'NEW'
                        CHECK (status IN ('NEW', 'FOLLOWING_UP', 'SIGNED', 'LOST')),
    owner_employee_id   INTEGER,
    department_id       INTEGER,
    created_by          INTEGER,
    is_deleted      INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
    deleted_at      TEXT,
    created_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (owner_employee_id) REFERENCES sys_user(id) ON DELETE SET NULL,
    FOREIGN KEY (department_id) REFERENCES department(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by) REFERENCES sys_user(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS crm_follow_up (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id         INTEGER NOT NULL,
    employee_id     INTEGER NOT NULL,
    content         TEXT NOT NULL,
    follow_up_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    next_action_at  TEXT,
    FOREIGN KEY (lead_id) REFERENCES crm_lead(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES sys_user(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS employee_daily_report (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id     INTEGER NOT NULL,
    report_date     TEXT NOT NULL,
    content         TEXT NOT NULL,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (employee_id, report_date),
    FOREIGN KEY (employee_id) REFERENCES sys_user(id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------
-- 客户公开咨询、课程项目与活动
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS course_project (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    project_name    TEXT NOT NULL,
    category        TEXT,
    description     TEXT,
    target_audience TEXT,
    tuition_text    TEXT,
    duration_text   TEXT,
    is_published    INTEGER NOT NULL DEFAULT 1 CHECK (is_published IN (0, 1)),
    is_deleted      INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
    deleted_at      TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS event_lecture (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    event_name          TEXT NOT NULL,
    event_type          TEXT,
    description         TEXT,
    start_time          TEXT NOT NULL,
    location            TEXT,
    max_participants    INTEGER CHECK (max_participants IS NULL OR max_participants >= 0),
    current_participants INTEGER NOT NULL DEFAULT 0 CHECK (current_participants >= 0),
    status              TEXT NOT NULL DEFAULT 'PUBLISHED'
                        CHECK (status IN ('DRAFT', 'PUBLISHED', 'CANCELLED', 'FINISHED')),
    is_deleted      INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
    deleted_at      TEXT,
    created_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 客户免登录报名：保存报名时提交的联系方式快照；CRM 线索可选关联。
CREATE TABLE IF NOT EXISTS event_registration (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id            INTEGER NOT NULL,
    lead_id             INTEGER,
    customer_name       TEXT NOT NULL,
    contact_phone       TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'REGISTERED'
                        CHECK (status IN ('REGISTERED', 'CANCELLED', 'ATTENDED')),
    is_deleted      INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
    deleted_at      TEXT,
    created_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (event_id, contact_phone),
    FOREIGN KEY (event_id) REFERENCES event_lecture(id) ON DELETE RESTRICT,
    FOREIGN KEY (lead_id) REFERENCES crm_lead(id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------
-- 助手对话和业务审计
-- ---------------------------------------------------------------------

-- 客户会话 user_id 为空，使用 session_id 区分匿名会话；登录用户关联 user_id。
CREATE TABLE IF NOT EXISTS conversation_log (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER,
    session_id      TEXT,
    agent_type      TEXT NOT NULL CHECK (agent_type IN ('CUSTOMER', 'STUDENT', 'EMPLOYEE')),
    user_input      TEXT NOT NULL,
    ai_output       TEXT,
    emotion_tag     TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES sys_user(id) ON DELETE SET NULL,
    CHECK (user_id IS NOT NULL OR session_id IS NOT NULL)
);

-- 保存关键业务变更的操作轨迹；不要在此写入密码、Token 或密钥。
CREATE TABLE IF NOT EXISTS audit_log (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id   INTEGER,
    action          TEXT NOT NULL,
    resource_type   TEXT NOT NULL,
    resource_id     TEXT,
    reason          TEXT,
    details_json    TEXT,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (actor_user_id) REFERENCES sys_user(id) ON DELETE SET NULL
);

-- 首版角色种子数据。管理员账号需通过后端安全流程创建，不在 SQL 中写默认密码。
INSERT OR IGNORE INTO sys_role (role_code, role_name, description) VALUES
    ('STUDENT', '学生', '学生本人业务权限'),
    ('ADVISOR', '顾问', '客户线索和咨询服务权限'),
    ('CLASS_TEACHER', '班主任', '负责学生服务、审批和预警跟进'),
    ('LEADER', '领导', '部门或业务范围内的管理权限'),
    ('ADMIN', '管理员', '业务后台及账号配置权限');

-- ---------------------------------------------------------------------
-- 常用索引
-- ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_user_status ON sys_user(status);
CREATE INDEX IF NOT EXISTS idx_user_role_role ON sys_user_role(role_id, user_id);
CREATE INDEX IF NOT EXISTS idx_student_assignment_employee ON employee_student_assignment(employee_id, is_active);
CREATE INDEX IF NOT EXISTS idx_student_assignment_student ON employee_student_assignment(student_id, is_active);
CREATE INDEX IF NOT EXISTS idx_leave_student_status ON student_admin_service(student_id, status);
CREATE INDEX IF NOT EXISTS idx_alert_teacher_status ON student_psych_alert(assigned_teacher_id, status);
CREATE INDEX IF NOT EXISTS idx_ticket_assignee_status ON student_feedback_ticket(assigned_employee_id, status);
CREATE INDEX IF NOT EXISTS idx_crm_owner_status ON crm_lead(owner_employee_id, status);
CREATE INDEX IF NOT EXISTS idx_crm_department_status ON crm_lead(department_id, status);
CREATE INDEX IF NOT EXISTS idx_follow_up_lead_time ON crm_follow_up(lead_id, follow_up_at);
CREATE INDEX IF NOT EXISTS idx_score_student_course ON student_score(student_id, course_name);
CREATE INDEX IF NOT EXISTS idx_event_status_start ON event_lecture(status, start_time);
CREATE INDEX IF NOT EXISTS idx_registration_event_status ON event_registration(event_id, status);
CREATE INDEX IF NOT EXISTS idx_conversation_user_time ON conversation_log(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_conversation_session_time ON conversation_log(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_resource_time ON audit_log(resource_type, resource_id, created_at);

-- 登录会话：只保存随机令牌的 SHA-256 摘要，不保存可直接使用的令牌。
CREATE TABLE IF NOT EXISTS user_session (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,
    token_hash  TEXT NOT NULL UNIQUE,
    expires_at  TEXT NOT NULL,
    revoked_at  TEXT,
    created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES sys_user(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_session_user_expiry ON user_session(user_id, expires_at);
