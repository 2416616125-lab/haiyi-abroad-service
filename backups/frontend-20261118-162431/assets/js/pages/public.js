/**
 * 公开站点页面：首页、课程项目、活动讲座、免费评估、关于我们、登录。
 * 这里的内容面向访客，不读取任何需要身份的业务数据。
 */

import { customerApi, authApi, setSession } from '../core/api.js';
import {
  bindSubmit, emptyState, esc, fmtDateTime, icon, openModal, toast, weekdayLabel,
} from '../core/ui.js';
import { go } from '../core/router.js';

/* ------------------------------------------------------------------ 公共片段 */

const PROJECT_TABS = ['全部', '新加坡升学', '学历提升', '德国双元制'];

function sectionHead({ eyebrow, title, desc, action = '' }) {
  return `<div class="section-head section-head--row">
    <div>
      <span class="eyebrow">${esc(eyebrow)}</span>
      <h2>${title}</h2>
      ${desc ? `<p>${desc}</p>` : ''}
    </div>
    ${action}
  </div>`;
}

/* 首页主视觉轮播：只有前两张能确认是新加坡实拍，其余用不指认具体院校的泛化描述，
   避免把别处的照片说成某个城市的实景。 */
const HERO_SLIDES = [
  { img: 'hero-singapore.jpg', alt: '新加坡滨海湾城市天际线', pin: '新加坡 · 滨海湾', cap: '国际教育与金融资源最集中的城市之一' },
  { img: 'gallery-singapore.jpg', alt: '新加坡城市与滨海步道', pin: '新加坡 · 城市步道', cap: '本科与硕士阶段的学习与生活环境' },
  { img: 'city-europe.jpg', alt: '欧洲老城的桥梁与河流', pin: '欧洲 · 老城', cap: '双元制培训所在城镇的日常节奏' },
  { img: 'campus-red.jpg', alt: '红砖校舍与开放草坪', pin: '合作院校 · 校园', cap: '课堂之外，校园生活也是学习的一部分' },
  { img: 'grad-view.jpg', alt: '年轻人一起眺望城市', pin: '出发与抵达', cap: '从评估、申请到落地的一整段路' },
];

/* 每个方向准备多张配图，按列表顺序轮换，避免一屏里出现两张一模一样的照片。
   图片只表达城市与校园氛围，不指认具体院校，alt 也不写具体地名。 */
const CATEGORY_IMAGES = {
  新加坡升学: ['gallery-singapore.jpg', 'hero-singapore.jpg', 'city-modern.jpg', 'city-river.jpg'],
  德国双元制: ['gallery-germany.jpg', 'city-europe.jpg', 'campus-red.jpg'],
  学历提升: ['gallery-graduate.jpg', 'grad-view.jpg', 'library-shelf.jpg'],
};
const FALLBACK_IMAGES = ['gallery-library.jpg', 'campus-red.jpg', 'lecture-hall.jpg', 'class-collab.jpg'];

/** 项目配图：按方向取图池，用列表序号轮换；没有对应方向时用通用校园图。 */
function projectImage(project, index = 0) {
  const pool = CATEGORY_IMAGES[project?.category] || FALLBACK_IMAGES;
  return pool[index % pool.length];
}

function projectCard(project, index = 0) {
  return `<a class="project-card reveal" href="#/projects/${project.id}">
    <div class="media">
      <img src="assets/img/${projectImage(project, index)}" alt="${esc(project.category || '升学项目')}方向配图" loading="lazy" decoding="async">
      <span class="cat">${esc(project.category || '升学项目')}</span>
    </div>
    <div class="body">
      <h3>${esc(project.project_name)}</h3>
      <p class="clip-3">${esc(project.description || '项目详情请咨询顾问。')}</p>
      <div class="meta">
        ${project.duration_text ? `<span>学制 <b>${esc(project.duration_text)}</b></span>` : ''}
        ${project.tuition_text ? `<span class="clip-2">费用 <b>${esc(project.tuition_text)}</b></span>` : ''}
      </div>
      <span class="btn-link">查看项目详情 ${icon('arrow', 15)}</span>
    </div>
  </a>`;
}

function eventDateBlock(event) {
  const date = String(event.start_time).slice(0, 10);
  return `<div class="event-date">
    <b>${esc(date.slice(8, 10))}</b>
    <span>${esc(date.slice(5, 7))}月 · ${esc(weekdayLabel(date))}</span>
  </div>`;
}

function eventRow(event) {
  const max = event.max_participants || 0;
  const joined = event.current_participants || 0;
  const ratio = max ? Math.min(100, Math.round((joined / max) * 100)) : 0;
  return `<div class="event-row">
    ${eventDateBlock(event)}
    <div class="event-info">
      <h3>${esc(event.event_name)}</h3>
      <div class="line">
        <span class="row" style="gap:5px">${icon('clock', 14)}${esc(fmtDateTime(event.start_time))}</span>
        ${event.location ? `<span class="row" style="gap:5px">${icon('pin', 14)}${esc(event.location)}</span>` : ''}
        ${event.event_type ? `<span class="badge badge-plain">${esc(event.event_type)}</span>` : ''}
      </div>
      ${event.description ? `<p class="small muted mt-8 clip-2">${esc(event.description)}</p>` : ''}
    </div>
    <div class="event-actions">
      ${max ? `<div class="capacity">
        <span class="tiny muted">已报名 ${joined}/${max}</span>
        <div class="bar"><i style="width:${ratio}%"></i></div>
      </div>` : ''}
      <button class="btn btn-sm" type="button" data-register="${event.id}" data-name="${esc(event.event_name)}">预约报名</button>
    </div>
  </div>`;
}

function openRegisterModal(eventId, eventName) {
  openModal({
    title: '预约活动名额',
    subtitle: eventName,
    body: `<form data-register-form>
      <div class="form-grid">
        <div class="field">
          <label for="reg-name">姓名</label>
          <input class="input" id="reg-name" name="customer_name" required maxlength="150" placeholder="请输入你的姓名">
        </div>
        <div class="field">
          <label for="reg-phone">手机号</label>
          <input class="input" id="reg-phone" name="contact_phone" required maxlength="25" placeholder="用于接收活动提醒">
        </div>
        <div class="span-2">
          <div class="notice notice--info small">报名信息仅用于活动通知与顾问联系，不会对外公开。</div>
        </div>
      </div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-confirm>确认报名</button>`,
    onMount(root, close) {
      const form = root.querySelector('[data-register-form]');
      root.querySelector('[data-cancel]').addEventListener('click', close);
      bindSubmit(form, async (values) => {
        const receipt = await customerApi.register(eventId, {
          customer_name: values.customer_name,
          contact_phone: values.contact_phone,
        });
        close();
        toast(`报名成功，报名编号 ${receipt.registration_id}`);
        go('/events');
      });
      root.querySelector('[data-confirm]').addEventListener('click', () => {
        form.requestSubmit();
      });
      root.querySelector('#reg-name').focus();
    },
  });
}

/* ------------------------------------------------------------------ 首页 */

/** 首页「升学路径速览」的四档常见组合，各自指向对应的在招项目详情页。 */
const PATH_COMBOS = [
  { stage: '0.5+2', name: '高中起点 · 新加坡本科', desc: '预科 + 本科，高中毕业可申', badge: '2.5 年', keys: ['高中起点', '0.5/1+2'], cat: '新加坡升学' },
  { stage: '2+2+1', name: '本硕连读 · 国内 + 新加坡', desc: '缩短学制，硕士阶段衔接就业', badge: '5 年', keys: ['2+2+1'], cat: '新加坡升学' },
  { stage: '1 年', name: '专科升本科 · 学分转换', desc: '用于考编、考研与海外硕士申请', badge: '1 年', keys: ['专升本'], cat: '学历提升' },
  { stage: '1 年', name: '本科升硕士 · 授课型', desc: '全日制一年，回国学位可认证', badge: '1 年', keys: ['本升硕'], cat: '学历提升' },
];

/** 组合 → 项目详情页：#/projects/{id}；没匹配到具体项目就退回按分类筛选的列表页。 */
function pathHref(combo, projects) {
  for (const key of combo.keys) {
    const hit = (projects || []).find((item) => String(item.project_name || '').includes(key));
    if (hit) return `#/projects/${hit.id}`;
  }
  return `#/projects?cat=${encodeURIComponent(combo.cat)}`;
}

function pathItem(combo, projects, index) {
  return `<a class="path-item${index === 0 ? ' is-active' : ''}" href="${pathHref(combo, projects)}">
    <span class="stage">${esc(combo.stage)}</span>
    <span><span class="name">${esc(combo.name)}</span><span class="desc">${esc(combo.desc)}</span></span>
    <span class="tail"><span class="badge badge-plain">${esc(combo.badge)}</span>${icon('arrow', 13)}</span>
  </a>`;
}

async function renderHome() {
  const [projects, events] = await Promise.all([
    customerApi.projects().catch(() => []),
    customerApi.events().catch(() => []),
  ]);

  const publishedProjects = (projects || []).slice(0, 6);
  const upcoming = (events || [])
    .filter((event) => new Date(String(event.start_time).replace(' ', 'T')) >= new Date())
    .slice(0, 3);

  return `
  <section class="hero">
    <div class="wrap inner">
      <div class="reveal">
        <h1 class="sr-only">让每一条升学路径，都走得清楚</h1>
        <span class="eyebrow">1981 年创办 · 省属国有教育服务品牌</span>

        <figure class="hero-figure" data-hero-carousel>
          ${HERO_SLIDES.map((slide, index) => `
            <div class="hero-slide${index === 0 ? ' is-active' : ''}">
              <img src="assets/img/${slide.img}" alt="${esc(slide.alt)}"
                loading="${index === 0 ? 'eager' : 'lazy'}" decoding="async">
              <figcaption>
                <span class="pin">${icon('pin', 13)} ${esc(slide.pin)}</span>
                <span class="cap">${esc(slide.cap)}</span>
              </figcaption>
            </div>`).join('')}
          <div class="hero-dots" data-hero-dots>
            ${HERO_SLIDES.map((slide, index) => `
              <button type="button" class="${index === 0 ? 'is-active' : ''}" data-dot="${index}"
                aria-label="第 ${index + 1} 张：${esc(slide.pin)}"></button>`).join('')}
          </div>
        </figure>

        <div class="hero-cta">
          <a class="btn" href="#/assessment">免费评估我的路径 ${icon('arrow', 16)}</a>
          <a class="btn btn-ghost" href="#/projects">查看课程项目</a>
        </div>
        <p class="hero-note">广州市越秀区东风东路 723 号高教大厦二楼 · 咨询 020-37628058</p>
        <div class="hero-stats">
          <div><strong>44<span style="font-size:14px"> 年</span></strong><span>教育服务经验</span></div>
          <div><strong>4</strong><span>大业务板块</span></div>
          <div><strong>98<span style="font-size:14px">%+</span></strong><span>签证通过率</span></div>
          <div><strong>数百<span style="font-size:14px"> 所</span></strong><span>合作院校</span></div>
        </div>
      </div>

      <div class="reveal reveal-2">
        <div class="path-panel">
          <div class="path-panel-head">
            <div>
              <div class="tiny muted">升学路径速览</div>
              <div style="font-family:var(--font-display);font-size:18px;color:var(--navy-deep)">四种常见组合</div>
            </div>
            <span class="badge badge-gold">按学历匹配</span>
          </div>
          <div class="path-list">
            ${PATH_COMBOS.map((combo, index) => pathItem(combo, projects, index)).join('')}
          </div>
          <div class="path-foot">
            <span>不确定自己落在哪一档？</span>
            <a class="btn-link" href="#/assessment">30 秒评估 ${icon('arrow', 14)}</a>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section class="metrics">
    <div class="wrap inner">
      <div class="item"><strong>1981<small> 年</small></strong><span>创办于广东省教育服务有限公司</span></div>
      <div class="item"><strong>4<small> 大板块</small></strong><span>国际教育 · 智慧教育 · 素质教育 · 实体教育</span></div>
      <div class="item"><strong>98<small>%+</small></strong><span>连续保持的签证通过率</span></div>
      <div class="item"><strong>10<small> 万+</small></strong><span>年服务学生人次（课后服务口径）</span></div>
    </div>
  </section>

  <section class="section">
    <div class="wrap">
      ${sectionHead({
        eyebrow: 'Business',
        title: '四个业务板块，一套服务标准',
        desc: '国际教育是我们的主航道，其余板块为学生的语言、素质与升学准备提供支撑。',
      })}
      <div class="grid grid-4">
        ${[
          ['01', '国际教育', '双元制、学历提升、国际留学与国际研学，覆盖新加坡、德国等主流方向。'],
          ['02', '智慧教育', '智慧校园、AI 助教、类脑计算与人工智能实验室的产教融合共建。'],
          ['03', '素质教育', '课后服务、素质课程矩阵与科技赛事承办，服务 K12 学段。'],
          ['04', '实体教育', '校区、实训基地与研学营地，让课程落到真实场景。'],
        ].map(([idx, title, desc]) => `
          <article class="biz-card">
            <span class="idx">${idx}</span>
            <span class="arrow">${icon('arrow', 16)}</span>
            <h3>${title}</h3>
            <p>${desc}</p>
          </article>`).join('')}
      </div>
    </div>
  </section>

  <section class="section">
    <div class="wrap">
      ${sectionHead({
        eyebrow: 'Cities & Campus',
        title: '城市、校园与课堂，先看真实的模样',
        desc: '这些是合作院校与培训企业坐落的城市。城市节奏、语言环境与生活成本，会在评估时一并说明。',
      })}
      <div class="city-grid">
        ${[
          ['gallery-singapore.jpg', '新加坡 · 滨海湾', '本科与硕士阶段的城市环境', '新加坡'],
          ['gallery-germany.jpg', '德国 · 罗滕堡', '双元制培训所在城镇的日常', '德国'],
          ['campus-red.jpg', '合作院校校园', '红砖校舍与开放草坪', '校园'],
          ['lecture-hall.jpg', '阶梯教室', '语言与专业课程的授课场景', '课堂'],
          ['library-shelf.jpg', '图书馆与资料室', '语言过渡阶段的自习节奏', '学习'],
          ['grad-view.jpg', '毕业与出发', '完成学业后的认证与回国手续', '学业节点'],
        ].map(([img, title, desc, place]) => `
          <figure class="city-card">
            <img src="assets/img/${img}" alt="${esc(title)}" loading="lazy" decoding="async">
            <figcaption>
              <span class="place">${icon('pin', 12)}${esc(place)}</span>
              <b>${esc(title)}</b>
              <span class="desc">${esc(desc)}</span>
            </figcaption>
          </figure>`).join('')}
      </div>
    </div>
  </section>

  <section class="section section--paper">
    <div class="wrap">
      ${sectionHead({
        eyebrow: 'Programs',
        title: '在招项目',
        desc: '项目条款以院校当年招生简章为准，下面展示的是当前可咨询的目录。',
        action: `<a class="btn btn-ghost btn-sm" href="#/projects">全部项目 ${icon('arrow', 15)}</a>`,
      })}
      <div class="grid grid-3" data-project-grid>
        ${publishedProjects.length
          ? publishedProjects.map(projectCard).join('')
          : `<div class="card">${emptyState('暂无已发布项目', '管理员在数据管理平台发布后会显示在这里')}</div>`}
      </div>
    </div>
  </section>

  <section class="section">
    <div class="wrap">
      ${sectionHead({
        eyebrow: 'How it works',
        title: '从第一次咨询到落地，分四步',
        desc: '每一步都有明确的交付物，你能清楚知道当下处在哪一环。',
      })}
      <div class="steps">
        <div class="step"><span class="no">STEP 01</span><h4>初步评估</h4><p>学历、语言、预算与意向国家四项信息，先判断可行区间。</p></div>
        <div class="step"><span class="no">STEP 02</span><h4>路径方案</h4><p>给出 2–3 条备选路径，标清学制、费用与录取门槛差异。</p></div>
        <div class="step"><span class="no">STEP 03</span><h4>材料与申请</h4><p>文书、成绩单、公证与院校投递，由顾问逐项跟进节点。</p></div>
        <div class="step"><span class="no">STEP 04</span><h4>签证与行前</h4><p>签证策略、住宿与落地支持，入学后仍有班主任跟进。</p></div>
      </div>
    </div>
  </section>

  <section class="section section--paper">
    <div class="wrap">
      ${sectionHead({
        eyebrow: 'Events',
        title: '近期活动与讲座',
        desc: '线下说明会与线上直播都会在这里更新，报名后顾问会发送参会提醒。',
        action: `<a class="btn btn-ghost btn-sm" href="#/events">全部活动 ${icon('arrow', 15)}</a>`,
      })}
      <div class="card" style="padding:6px 24px">
        ${upcoming.length
          ? upcoming.map(eventRow).join('')
          : emptyState('近期暂无已发布活动', '可以先做一次免费评估，顾问会邀请你参加下一场说明会')}
      </div>
    </div>
  </section>

  <section class="section section--tight">
    <div class="wrap">
      <div class="cta-band">
        <div>
          <h2>不确定自己适合哪条路径？</h2>
          <p>填写学历与意向，我们会先给出一个初步判断和待确认的条件，再由顾问逐条核实，不做没有依据的承诺。</p>
        </div>
        <div class="actions">
          <a class="btn btn-white" href="#/assessment">开始免费评估</a>
          <a class="btn btn-gold" href="#/events">预约说明会</a>
        </div>
      </div>
    </div>
  </section>`;
}

function mountHome(root) {
  mountHeroCarousel(root);
  root.addEventListener('click', (event) => {
    const registerButton = event.target.closest('[data-register]');
    if (registerButton) {
      openRegisterModal(registerButton.dataset.register, registerButton.dataset.name);
    }
  });
}

/**
 * Hero 图片轮播：自动切换 + 指示点手动切换。
 *
 * - 系统开启「减少动态效果」时不自动播放，只保留手动切换；
 * - 页面被替换后定时器检测到容器已脱离文档会自动停止，避免切页后继续空转。
 */
function mountHeroCarousel(root) {
  const box = root.querySelector('[data-hero-carousel]');
  if (!box) return;
  const slides = [...box.querySelectorAll('.hero-slide')];
  const dots = [...box.querySelectorAll('[data-dot]')];
  if (slides.length < 2) return;

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  let index = 0;
  let timer = null;

  const show = (next) => {
    index = (next + slides.length) % slides.length;
    slides.forEach((slide, i) => slide.classList.toggle('is-active', i === index));
    dots.forEach((dot, i) => dot.classList.toggle('is-active', i === index));
  };

  const stop = () => {
    if (timer) { clearInterval(timer); timer = null; }
  };

  const start = () => {
    stop();
    if (reduceMotion) return;
    timer = setInterval(() => {
      if (!box.isConnected) { stop(); return; }
      show(index + 1);
    }, 5200);
  };

  dots.forEach((dot) => {
    dot.addEventListener('click', () => {
      show(Number(dot.dataset.dot));
      start(); // 手动切换后重新计时，避免刚点完就自动跳走
    });
  });

  // 鼠标停在图上时暂停，移开后继续。
  box.addEventListener('mouseenter', stop);
  box.addEventListener('mouseleave', start);

  show(0);
  start();
}

/* ------------------------------------------------------------------ 课程项目 */

async function renderProjects(ctx) {
  const projects = await customerApi.projects().catch(() => []);
  const categories = ['全部', ...new Set((projects || []).map((item) => item.category).filter(Boolean))];
  const initialCategory = ctx.query.cat || '全部';

  return `
  <section class="page-hero">
    <div class="wrap">
      <div class="crumbs"><a href="#/">首页</a><span>/</span><span>课程项目</span></div>
      <h1>课程与升学项目</h1>
      <p>按学历阶段与意向方向筛选。每个项目都标注了学制与费用口径，点开可看到适合人群与待核实条件。</p>
    </div>
  </section>

  <section class="section">
    <div class="wrap">
      <div class="row-between mb-24" style="align-items:flex-end;flex-wrap:wrap;gap:14px">
        <div class="row" style="flex-wrap:wrap;gap:8px" data-cat-list>
          ${categories.map((cat) => `<button class="chip ${cat === initialCategory ? 'is-active' : ''}" type="button" data-cat="${esc(cat)}">${esc(cat)}</button>`).join('')}
        </div>
        <div class="row" style="gap:8px">
          <input class="input" style="width:240px" placeholder="搜索项目关键词" data-search value="${esc(ctx.query.q || '')}">
          <button class="btn btn-sm" type="button" data-search-go>${icon('search', 15)} 搜索</button>
        </div>
      </div>
      <div class="grid grid-3" data-project-grid>
        ${(projects || []).length
          ? projects.map(projectCard).join('')
          : `<div class="card" style="grid-column:1/-1">${emptyState('暂无已发布项目')}</div>`}
      </div>
    </div>
  </section>`;
}

function mountProjects(root) {
  const cards = Array.from(root.querySelectorAll('.project-card')).map((node) => ({
    node,
    category: node.querySelector('.cat')?.textContent.trim() || '',
    name: node.querySelector('h3')?.textContent.trim() || '',
  }));

  const applyFilter = (category, keyword) => {
    cards.forEach((card) => {
      const matchCategory = !category || category === '全部' || card.category === category;
      const matchKeyword = !keyword || card.name.includes(keyword);
      card.node.classList.toggle('hidden', !(matchCategory && matchKeyword));
    });
  };

  root.querySelector('[data-cat-list]')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-cat]');
    if (!button) return;
    root.querySelectorAll('[data-cat]').forEach((item) => item.classList.toggle('is-active', item === button));
    applyFilter(button.dataset.cat, root.querySelector('[data-search]').value.trim());
  });

  const search = root.querySelector('[data-search]');
  const runSearch = () => applyFilter(
    root.querySelector('[data-cat].is-active')?.dataset.cat,
    search.value.trim(),
  );
  root.querySelector('[data-search-go]').addEventListener('click', runSearch);
  search.addEventListener('keydown', (event) => { if (event.key === 'Enter') runSearch(); });
}

/* ------------------------------------------------------------------ 课程详情 */

const DETAIL_STEPS = [
  ['初步评估', '学历、语言、预算与意向国家四项信息，先判断可行区间。'],
  ['路径方案', '给出 2–3 条备选路径，标清学制、费用与录取门槛差异。'],
  ['材料与申请', '文书、成绩单、公证与院校投递，由顾问逐项跟进节点。'],
  ['签证与行前', '签证策略、住宿与落地支持，入学后仍有班主任跟进。'],
];

async function renderProjectDetail(ctx) {
  const id = ctx.params?.id;
  let project = null;
  try {
    project = await customerApi.project(id);
  } catch {
    project = null;
  }

  if (!project) {
    return `
  <section class="page-hero">
    <div class="wrap">
      <div class="crumbs"><a href="#/">首页</a><span>/</span><a href="#/projects">课程项目</a></div>
      <h1>这个项目暂时看不到了</h1>
      <p>它可能已经下架，或链接不完整。可以回到项目列表继续浏览其他方向。</p>
    </div>
  </section>
  <section class="section">
    <div class="wrap">
      <a class="btn" href="#/projects">返回项目列表</a>
    </div>
  </section>`;
  }

  const others = (await customerApi.projects().catch(() => []))
    .filter((item) => String(item.id) !== String(project.id))
    .slice(0, 3);

  return `
  <section class="page-hero">
    <div class="wrap">
      <div class="crumbs">
        <a href="#/">首页</a><span>/</span><a href="#/projects">课程项目</a><span>/</span><span>${esc(project.project_name)}</span>
      </div>
      <span class="eyebrow mt-16" style="display:inline-flex">${esc(project.category || '升学项目')}</span>
      <h1>${esc(project.project_name)}</h1>
      <p>${esc(project.description || '项目条款以院校当年招生简章为准，建议先做一次评估再确定方向。')}</p>
    </div>
  </section>

  <section class="section">
    <div class="wrap detail-grid">
      <div class="stack" style="gap:20px">
        <figure class="detail-cover">
          <img src="assets/img/${projectImage(project, Number(project.id) || 0)}" alt="${esc(project.category || '升学项目')}方向配图" loading="eager" decoding="async">
          <figcaption>${esc(project.category || '升学项目')} · ${esc(project.duration_text || '学制以院校安排为准')}</figcaption>
        </figure>

        <div class="card">
          <div class="card-head"><h3>项目说明</h3></div>
          <p style="font-size:14.5px;line-height:1.85;color:var(--ink-soft)">
            ${esc(project.description || '暂无更详细的介绍，顾问可以在沟通时提供项目手册。')}
          </p>
          <div class="def-list mt-24">
            <dt>适合人群</dt><dd>${esc(project.target_audience || '以顾问评估结果为准')}</dd>
            <dt>学制安排</dt><dd>${esc(project.duration_text || '以院校当年安排为准')}</dd>
            <dt>费用说明</dt><dd>${esc(project.tuition_text || '以院校公布标准为准')}</dd>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>接下来会经历的四步</h3></div>
          <div class="steps steps--flat">
            ${DETAIL_STEPS.map(([title, text], index) => `
              <div class="step">
                <span class="no">STEP 0${index + 1}</span>
                <h4>${title}</h4>
                <p>${text}</p>
              </div>`).join('')}
          </div>
        </div>

        <div class="notice small">
          项目条款以院校当年招生简章为准。费用与录取条件会按年度调整，签约前请以书面材料为准。
        </div>
      </div>

      <aside class="detail-aside">
        <div class="card">
          <span class="eyebrow is-plain">Path</span>
          <h3 class="display mt-12" style="font-size:20px;color:var(--navy-deep)">先确认适不适合</h3>
          <p class="small muted mt-8">把学历、语言与预算填一次，我们会给出可能的方向和还需要确认的条件。</p>
          <a class="btn btn-block mt-16" href="#/assessment">免费评估我的条件</a>
          <a class="btn btn-ghost btn-block mt-8" href="#/events">预约一场说明会</a>
          <div class="tiny muted mt-16">或直接致电 020-37628058，工作日 9:00–18:00</div>
        </div>

        <div class="card">
          <div class="tiny muted mb-8">项目信息</div>
          <div class="def-list" style="grid-template-columns:64px 1fr">
            <dt>方向</dt><dd>${esc(project.category || '升学项目')}</dd>
            <dt>学制</dt><dd>${esc(project.duration_text || '以院校安排为准')}</dd>
            <dt>费用</dt><dd>${esc(project.tuition_text || '以院校标准为准')}</dd>
          </div>
        </div>

        ${others.length ? `<div class="card">
          <div class="tiny muted mb-8">其他方向</div>
          <div class="stack" style="gap:10px">
            ${others.map((item) => `<a class="btn-link small" href="#/projects/${item.id}">${esc(item.project_name)} ${icon('arrow', 13)}</a>`).join('')}
          </div>
        </div>` : ''}
      </aside>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ 活动 */

async function renderEvents() {
  const events = await customerApi.events().catch(() => []);
  const now = new Date();
  const parse = (value) => new Date(String(value).replace(' ', 'T'));
  const upcoming = (events || []).filter((event) => parse(event.start_time) >= now);
  const past = (events || []).filter((event) => parse(event.start_time) < now);

  return `
  <section class="page-hero">
    <div class="wrap">
      <div class="crumbs"><a href="#/">首页</a><span>/</span><span>活动讲座</span></div>
      <h1>活动与讲座</h1>
      <p>招生官见面会、政策解析会与文书工作坊。填写姓名与手机号即可锁定名额，顾问会提前发送参会提醒。</p>
    </div>
  </section>

  <section class="section">
    <div class="wrap">
      <div class="row-between mb-16">
        <h2 class="display" style="font-size:22px;color:var(--navy-deep)">即将开始</h2>
        <span class="badge badge-plain">${upcoming.length} 场</span>
      </div>
      <div class="card" style="padding:6px 24px">
        ${upcoming.length
          ? upcoming.map(eventRow).join('')
          : emptyState('暂无已发布的活动', '关注公众号 gdjfgs333 可第一时间收到通知')}
      </div>

      ${past.length ? `
      <div class="row-between mt-32 mb-16">
        <h2 class="display" style="font-size:22px;color:var(--navy-deep)">往期活动</h2>
      </div>
      <div class="card" style="padding:6px 24px;opacity:.72">
        ${past.map((event) => `
          <div class="event-row">
            ${eventDateBlock(event)}
            <div class="event-info">
              <h3>${esc(event.event_name)}</h3>
              <div class="line"><span>${esc(fmtDateTime(event.start_time))}</span>${event.location ? `<span>${esc(event.location)}</span>` : ''}</div>
            </div>
            <div class="event-actions"><span class="badge badge-plain">已结束</span></div>
          </div>`).join('')}
      </div>` : ''}
    </div>
  </section>`;
}

function mountEvents(root) {
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-register]');
    if (button) openRegisterModal(button.dataset.register, button.dataset.name);
  });
}

/* ------------------------------------------------------------------ 免费评估 */

function renderAssessment() {
  return `
  <section class="page-hero">
    <div class="wrap">
      <div class="crumbs"><a href="#/">首页</a><span>/</span><span>免费评估</span></div>
      <h1>先看清自己的条件，再一起规划路径</h1>
      <p>填写基础信息后，我们会按招生条件列出可以优先考虑的方向、推荐理由，以及还需要你补充确认的几项。信息越完整，建议越具体。</p>
    </div>
  </section>

  <section class="section">
    <div class="wrap">
      <div class="grid" style="grid-template-columns:1.15fr .85fr;gap:28px;align-items:start">
        <div class="card">
          <div class="card-head">
            <div>
              <h3>学生情况</h3>
              <p class="sub">带 * 为必填，其余可留空由顾问补充</p>
            </div>
          </div>
          <form data-assess-form>
            <div class="form-grid">
              <div class="field">
                <label for="a-name">学生姓名</label>
                <input class="input" id="a-name" name="name" maxlength="100" placeholder="选填">
              </div>
              <div class="field">
                <label for="a-age">年龄 *</label>
                <input class="input" id="a-age" name="age" type="number" min="10" max="100" required placeholder="例如 18">
              </div>
              <div class="field">
                <label for="a-education">最高学历 *</label>
                <select class="select" id="a-education" name="education" required>
                  <option value="">请选择</option>
                  <option>初中</option>
                  <option>高中</option>
                  <option>中专 / 职高</option>
                  <option>大专</option>
                  <option>本科</option>
                  <option>硕士</option>
                </select>
              </div>
              <div class="field">
                <label for="a-stage">在读阶段</label>
                <input class="input" id="a-stage" name="study_stage" maxlength="100" placeholder="如 高二 / 高中毕业 / 大专三年级">
              </div>
              <div class="field">
                <label for="a-intent">意向方向</label>
                <select class="select" id="a-intent" name="intent">
                  <option value="">不限</option>
                  <option>新加坡升学</option>
                  <option>德国双元制</option>
                  <option>学历提升</option>
                  <option>国际研学</option>
                </select>
              </div>
              <div class="field">
                <label for="a-language">语言水平</label>
                <input class="input" id="a-language" name="language_level" maxlength="200" placeholder="如 雅思 5.5 / 英语基础一般 / 德语零基础">
              </div>
              <div class="field">
                <label for="a-hands">动手能力</label>
                <select class="select" id="a-hands" name="hands_on">
                  <option value="">未评估</option>
                  <option>强</option>
                  <option>一般</option>
                  <option>弱</option>
                </select>
              </div>
              <div class="field">
                <label for="a-logic">逻辑思维</label>
                <select class="select" id="a-logic" name="logical_thinking">
                  <option value="">未评估</option>
                  <option>强</option>
                  <option>一般</option>
                  <option>弱</option>
                </select>
              </div>
              <div class="field span-2">
                <label for="a-note">补充说明</label>
                <textarea class="textarea" id="a-note" name="raw_text" maxlength="5000"
                  placeholder="例如：孩子高二在读，数学物理较好，家长希望本科阶段出国，预算 30 万以内"></textarea>
              </div>
              <div class="span-2">
                <div class="row" style="gap:22px;flex-wrap:wrap">
                  <label class="check"><input type="checkbox" name="no_criminal_record"> 可提供无犯罪记录证明</label>
                  <label class="check"><input type="checkbox" name="family_support"> 家庭支持长期海外学习</label>
                </div>
              </div>
            </div>
            <div class="form-actions mt-20">
              <button class="btn btn-ghost btn-sm" type="reset">重置</button>
              <button class="btn" type="submit">看看适合的方向</button>
            </div>
          </form>
        </div>

        <div class="stack" data-result>
          <div class="card">
            <div class="card-head"><h3>评估结果</h3></div>
            <div class="empty">
              ${icon('target', 30)}
              <div>填写左侧信息后，这里会列出可以优先考虑的方向</div>
              <div class="tiny mt-8" style="color:#A9B1B7">先给一个初步判断，最终以顾问核实为准</div>
            </div>
          </div>
          <div class="card card--quiet" style="background:#FCFAF4;border-color:#EFE2C6">
            <div class="tiny" style="color:var(--gold);font-weight:700;letter-spacing:.08em">提示</div>
            <p class="small muted mt-8">
              学历与在读阶段会显著影响可申路径。若不确定，可先致电 020-37628058 与顾问确认后再填写。
            </p>
          </div>
        </div>
      </div>
    </div>
  </section>`;
}

function renderRecommendation(result) {
  const { profile = {}, matches = [], best_match: best, summary, missing_fields: missing = [] } = result;
  const profileTags = Object.entries(profile)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .slice(0, 8)
    .map(([key, value]) => `<span class="tag">${esc(key)}：${esc(value)}</span>`)
    .join('');

  return `
    ${best ? `<div class="card" style="border-color:#D9C79A;background:linear-gradient(180deg,#FDFAF2,#fff)">
      <div class="row-between mb-12">
        <span class="badge badge-gold">最贴近的方向</span>
        <span class="small muted">契合程度 ${best.score}%</span>
      </div>
      <h3 style="font-family:var(--font-display);font-size:19px;color:var(--navy-deep)">${esc(best.project.project_name)}</h3>
      <p class="small muted mt-8">${esc(best.reason)}</p>
      <div class="progress mt-16"><i style="width:${Math.max(4, Math.min(100, best.score))}%"></i></div>
      ${best.conditions_to_confirm?.length ? `
        <div class="mt-16">
          <div class="tiny muted mb-8">仍需核实</div>
          <div class="tag-list">${best.conditions_to_confirm.map((item) => `<span class="tag">${esc(item)}</span>`).join('')}</div>
        </div>` : ''}
    </div>` : ''}

    <div class="card">
      <div class="card-head">
        <div><h3>可以考虑的方向</h3><p class="sub">按契合程度排序</p></div>
        <span class="badge badge-plain">${matches.length} 个</span>
      </div>
      <div class="stack">
        ${matches.length ? matches.map((item) => `
          <div>
            <div class="row-between" style="gap:10px">
              <span class="small" style="font-weight:600">${esc(item.project.project_name)}</span>
              <span class="small muted nowrap">${item.score}%</span>
            </div>
            <div class="progress mt-8"><i style="width:${Math.max(3, Math.min(100, item.score))}%;background:${item.score >= 70 ? 'var(--navy)' : 'var(--gold)'}"></i></div>
            <div class="tiny muted mt-8 clip-2">${esc(item.reason)}</div>
          </div>`).join('') : `<div class="empty">暂时没有特别贴近的方向，可以补充信息后再试一次</div>`}
      </div>
      ${summary ? `<div class="notice notice--info small mt-16">${esc(summary)}</div>` : ''}
      ${missing.length ? `<div class="mt-12"><div class="tiny muted mb-8">补充这些信息会更准确</div>
        <div class="tag-list">${missing.map((item) => `<span class="tag">${esc(item)}</span>`).join('')}</div></div>` : ''}
    </div>

    ${profileTags ? `<div class="card">
      <div class="tiny muted mb-8">我们已经了解的信息</div>
      <div class="tag-list">${profileTags}</div>
    </div>` : ''}

    <div class="card" style="background:var(--navy-deep);border-color:var(--navy-deep);color:#fff">
      <h3 style="font-size:15px;color:#fff">下一步</h3>
      <p class="small mt-8" style="color:rgba(255,255,255,.7)">把结果截图发给顾问，或直接预约一场说明会，当面确认录取条件与费用。</p>
      <div class="row mt-16" style="gap:8px">
        <a class="btn btn-white btn-sm" href="#/events">预约说明会</a>
        <a class="btn btn-gold btn-sm" href="#/projects">看项目详情</a>
      </div>
    </div>`;
}

function mountAssessment(root) {
  const form = root.querySelector('[data-assess-form]');
  const resultBox = root.querySelector('[data-result]');

  bindSubmit(form, async (values) => {
    const payload = {
      name: values.name || null,
      age: values.age ? Number(values.age) : null,
      education: values.education || null,
      study_stage: values.study_stage || null,
      intent: values.intent || null,
      language_level: values.language_level || null,
      hands_on: values.hands_on || null,
      logical_thinking: values.logical_thinking || null,
      raw_text: values.raw_text || null,
      no_criminal_record: values.no_criminal_record ? true : null,
      family_support: values.family_support ? true : null,
    };
    const result = await customerApi.recommend(payload);
    resultBox.innerHTML = renderRecommendation(result);
    resultBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('已经为你整理好方向');
  });
}

/* ------------------------------------------------------------------ 关于我们 */

function renderAbout() {
  return `
  <section class="hero" style="padding:66px 0 40px">
    <div class="wrap">
      <span class="eyebrow">About us</span>
      <h1 style="font-size:clamp(30px,3.6vw,44px);margin:16px 0 18px">服务广东教育事业，<br>做省属国有优质教育服务品牌</h1>
      <p class="hero-lead">
        广东省教育服务有限公司（简称“小俊服务”）创办于 1981 年，2024 年 3 月划转至广东教育国际交流服务中心有限公司（粤教国际）。
        四十余年间，我们整合各方优质教育资源，搭建专业、可靠的文化教育综合服务平台。
      </p>
    </div>
  </section>

  <section class="section section--tight" style="padding-bottom:0">
    <div class="wrap">
      <div class="about-strip">
        <figure>
          <img src="assets/img/students-group.jpg" alt="学生在校园台阶上合影" loading="lazy">
          <figcaption>一起出发的同学</figcaption>
        </figure>
        <figure>
          <img src="assets/img/class-collab.jpg" alt="三名学生围桌讨论课程内容" loading="lazy">
          <figcaption>小班课与小组作业</figcaption>
        </figure>
        <figure>
          <img src="assets/img/meetup.jpg" alt="讲座现场" loading="lazy">
          <figcaption>线下说明会</figcaption>
        </figure>
      </div>
    </div>
  </section>

  <section class="section section--tight">
    <div class="wrap">
      <div class="grid grid-2" style="gap:24px">
        <div class="card">
          <span class="eyebrow is-plain">使命</span>
          <h3 class="display mt-12" style="font-size:22px;color:var(--navy-deep)">致力让生活更美好</h3>
          <p class="muted small mt-12">
            以积极乐观的姿态向美而行：激发全体员工活力，践行初心使命，加速企业转型升级，为美好生活赋能。
          </p>
        </div>
        <div class="card">
          <span class="eyebrow is-plain">价值观</span>
          <h3 class="display mt-12" style="font-size:22px;color:var(--navy-deep)">向上向善，实干笃行</h3>
          <p class="muted small mt-12">
            “向上”是社会责任与精神状态，“向善”是内在人格。学而能用是真学，知而能行是真知。
          </p>
        </div>
      </div>
    </div>
  </section>

  <section class="section">
    <div class="wrap">
      ${sectionHead({ eyebrow: 'Structure', title: '五个事业部，各自面对一类真实需求', desc: '从职业人才培养到科技赛事，业务边界清晰，资源可以互相调用。' })}
      <div class="stack" style="gap:0">
        ${[
          ['双元制事业部', '专注德国双元制教育模式的探索与推广，构建中德人才交流与合作的桥梁。'],
          ['智能装备事业部', '联合高校与机构资源，提供大学生实习平台、智慧校园、AI 助教与实验室共建服务。'],
          ['课后服务事业部', '围绕“双减”落地，构建“教育 + 科技 + 文化”三位一体的课后服务生态。'],
          ['研学服务事业部', '整合超 200 个在地化研学资源，打造主题研学、劳动教育与职业体验产品。'],
          ['科技赛事事业部', '承办青少年机器人、人工智能创新挑战赛等官方赛事，提供备赛与成果孵化支持。'],
        ].map(([name, desc], index) => `
          <div class="row" style="gap:20px;padding:20px 0;border-bottom:1px solid var(--line)">
            <span class="mono muted" style="width:34px">0${index + 1}</span>
            <div style="flex:1">
              <h4 style="font-size:16px;margin-bottom:4px">${name}</h4>
              <p class="small muted">${desc}</p>
            </div>
          </div>`).join('')}
      </div>
    </div>
  </section>

  <section class="section section--paper">
    <div class="wrap">
      <div class="card" style="padding:34px 36px">
        <div class="grid grid-2" style="gap:30px">
          <div>
            <span class="eyebrow">Contact</span>
            <h3 class="display mt-12" style="font-size:24px;color:var(--navy-deep)">联系我们</h3>
            <div class="def-list mt-20" style="grid-template-columns:72px 1fr">
              <dt>地址</dt><dd>广东省广州市越秀区东风东路 723 号高教大厦二楼</dd>
              <dt>邮编</dt><dd>510599</dd>
              <dt>电话</dt><dd>020-37628058</dd>
              <dt>邮箱</dt><dd>postmaster@ges1981.com</dd>
              <dt>公众号</dt><dd>gdjfgs333</dd>
              <dt>网址</dt><dd>www.gdjyfw.cn</dd>
              <dt>到访</dt><dd>建议提前电话预约，工作日 9:00–18:00</dd>
            </div>
          </div>
          <div class="card card--quiet" style="background:#FCFAF4;border-color:#EFE2C6">
            <h4 style="font-size:15px;margin-bottom:10px">建议先做一次评估</h4>
            <p class="small muted">
              电话咨询时，顾问通常需要先了解学历、语言与预算。提前填写评估表，可以节省一轮来回沟通。
            </p>
            <a class="btn btn-sm mt-16" href="#/assessment">打开免费评估</a>
          </div>
        </div>
      </div>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ 登录 */

function renderLogin(ctx) {
  const next = ctx.query.next || '';
  return `
  <div class="login-page">
    <div class="login-visual">
      <div class="row" style="gap:11px;position:relative;z-index:1">
        <span class="brand-mark" style="background:rgba(255,255,255,.1);border:1px solid rgba(232,214,174,.4)">粤</span>
        <span class="brand-text"><strong>小俊服务</strong><span>GUANGDONG EDUCATION SERVICE</span></span>
      </div>
      <div class="login-quote">
        <h2>把学员的每一步，<br>都记录在同一个地方。</h2>
        <p>成绩、请假、反馈与心理关怀在学员端一目了然；线索、日报、审批与预警在员工端闭环处理。</p>
      </div>
      <div class="login-meta">
        <span>创办于 1981 年</span>
        <span>省属国有教育服务品牌</span>
        <span>广州市越秀区</span>
      </div>
    </div>

    <div class="login-panel">
      <div class="login-card">
        <a class="btn-link small mb-24" href="#/" style="display:inline-flex">${icon('arrowLeft', 14)} 返回首页</a>
        <h1>登录服务平台</h1>
        <p class="lead">学员与员工使用同一入口，登录后按身份进入对应工作台。</p>

        <div class="role-tabs" data-role-tabs>
          <button type="button" data-role="STUDENT">我是学员</button>
          <button type="button" data-role="EMPLOYEE" class="is-active">我是员工</button>
        </div>

        <form data-login-form>
          <div class="stack" style="gap:14px">
            <div class="field">
              <label for="login-username">账号</label>
              <input class="input" id="login-username" name="username" required autocomplete="username" placeholder="请输入登录账号">
            </div>
            <div class="field">
              <label for="login-password">密码</label>
              <input class="input" id="login-password" name="password" type="password" required autocomplete="current-password" placeholder="请输入密码">
            </div>
            <div class="field-error" data-login-error></div>
            <button class="btn btn-block" type="submit">登录</button>
          </div>
        </form>

        <div class="demo-box">
          <div class="title">演示账号（本地环境）</div>
          <div class="item"><span>领导 · 市场部总监</span><code>leader01</code></div>
          <div class="item"><span>领导 · 教学部主任</span><code>leader02</code></div>
          <div class="item"><span>班主任 · 教学部</span><code>teacher02</code></div>
          <div class="item"><span>顾问 · 市场部</span><code>advisor02</code></div>
          <div class="item"><span>学员</span><code>student02</code></div>
          <div class="item"><span>管理员（后台）</span><code>admin01</code></div>
          <div class="item"><span>统一密码</span><code>Yuejiao@2026</code></div>
          <div class="tiny muted mt-8">管理员登录后可在侧边栏进入「数据管理」查看全量数据。</div>
        </div>
      </div>
    </div>
  </div>`;
}

function mountLogin(root, ctx) {
  const form = root.querySelector('[data-login-form]');
  const errorBox = root.querySelector('[data-login-error]');
  const next = ctx.query.next || '';

  root.querySelectorAll('[data-role]').forEach((button) => {
    button.addEventListener('click', () => {
      root.querySelectorAll('[data-role]').forEach((item) => item.classList.toggle('is-active', item === button));
      const role = button.dataset.role;
      root.querySelector('#login-username').value = role === 'STUDENT' ? 'student02' : '';
      root.querySelector('#login-username').focus();
    });
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    errorBox.textContent = '';
    button.disabled = true;
    button.textContent = '登录中…';
    try {
      const values = new FormData(form);
      const result = await authApi.login(String(values.get('username')).trim(), String(values.get('password')));
      setSession(result.access_token, result.user);
      window.dispatchEvent(new CustomEvent('auth:changed', { detail: result.user }));
      const user = result.user;
      if (next) {
        go(next, { replace: true });
      } else if (user.user_type === 'STUDENT') {
        go('/student', { replace: true });
      } else if ((user.roles || []).includes('ADMIN')) {
        go('/admin', { replace: true });
      } else {
        go('/employee', { replace: true });
      }
      toast(`欢迎回来，${user.real_name}`);
    } catch (error) {
      errorBox.textContent = error.message;
      toast(error.message, 'err');
    } finally {
      button.disabled = false;
      button.textContent = '登录';
    }
  });
}

/* ------------------------------------------------------------------ 导出路由 */

export const publicRoutes = [
  { path: '/', title: '国际教育综合服务平台', layout: 'public', navActive: '/', render: renderHome, mounted: mountHome },
  { path: '/projects', title: '课程项目', layout: 'public', navActive: '/projects', render: renderProjects, mounted: mountProjects },
  { path: '/projects/:id', title: '课程详情', layout: 'public', navActive: '/projects', render: renderProjectDetail },
  { path: '/events', title: '活动讲座', layout: 'public', navActive: '/events', render: renderEvents, mounted: mountEvents },
  { path: '/assessment', title: '免费评估', layout: 'public', navActive: '/assessment', render: renderAssessment, mounted: mountAssessment },
  { path: '/about', title: '关于我们', layout: 'public', navActive: '/about', render: renderAbout },
  { path: '/login', title: '登录', layout: 'bare', render: renderLogin, mounted: mountLogin },
];
