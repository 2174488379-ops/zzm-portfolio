/* ---------- 新项目入口：读取 projects.js 并渲染成卡片（无新项目时显示占位文案） ---------- */
(function renderMoreProjects() {
  var list = Array.isArray(window.ZZM_MORE_PROJECTS) ? window.ZZM_MORE_PROJECTS : [];
  var host = document.getElementById('moreProjects');
  var empty = document.getElementById('moreEmpty');
  if (!host) return;
  if (empty) empty.hidden = list.length > 0;
  if (!list.length) return;

  function make(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  list.forEach(function (p, i) {
    if (!p || !p.title) return;
    var card = make('article', 'more-card reveal' + (p.accent ? ' accent-' + p.accent : ''));
    if (p.id) card.id = p.id;

    var top = make('div', 'more-top');
    top.appendChild(make('span', 'more-no', p.no || ('0' + (i + 4))));
    if (p.type) top.appendChild(make('span', '', p.type));
    if (p.year) top.appendChild(make('span', '', p.year));
    card.appendChild(top);

    card.appendChild(make('h3', '', p.title));
    if (p.kicker) card.appendChild(make('p', 'more-kicker', p.kicker));
    if (p.summary) card.appendChild(make('p', 'more-summary', p.summary));

    if (Array.isArray(p.metrics) && p.metrics.length) {
      var metrics = make('div', 'more-metrics');
      p.metrics.forEach(function (m) {
        if (!m) return;
        var cell = make('div', 'more-metric');
        cell.appendChild(make('strong', '', m.value || ''));
        if (m.label) cell.appendChild(make('span', '', m.label));
        metrics.appendChild(cell);
      });
      card.appendChild(metrics);
    }

    if (Array.isArray(p.steps) && p.steps.length) {
      var steps = make('ol', 'more-steps');
      p.steps.forEach(function (s, si) {
        if (!s) return;
        var li = make('li');
        li.appendChild(make('span', '', ('0' + (si + 1)).slice(-2)));
        var body = make('div');
        body.appendChild(make('strong', '', s.title || ''));
        body.appendChild(make('p', '', s.text || ''));
        li.appendChild(body);
        steps.appendChild(li);
      });
      card.appendChild(steps);
    }

    if (Array.isArray(p.images) && p.images.length) {
      var images = make('div', 'more-images');
      p.images.forEach(function (im) {
        if (!im || !im.src) return;
        var fig = make('figure');
        var img = document.createElement('img');
        img.src = im.src;
        img.alt = im.alt || p.title;
        img.loading = 'lazy';
        img.decoding = 'async';
        fig.appendChild(img);
        if (im.caption) fig.appendChild(make('figcaption', '', im.caption));
        images.appendChild(fig);
      });
      if (images.children.length) card.appendChild(images);
    }

    if (p.link && p.link.url) {
      var a = make('a', 'more-link', (p.link.label || '查看项目') + ' ↗');
      a.href = p.link.url;
      if (/^https?:/i.test(p.link.url)) { a.target = '_blank'; a.rel = 'noopener'; }
      card.appendChild(a);
    }
    host.appendChild(card);
  });
})();

/* 赵祖名 · 作品展示 v1 — 只做三件小事：进度条、导航状态、滚动进场 */
(function () {
  var doc = document.documentElement;
  var bar = document.getElementById('progressBar');
  var topbar = document.querySelector('.topbar');
  var reveals = Array.prototype.slice.call(document.querySelectorAll('.reveal'));

  function updateScroll() {
    var y = window.scrollY || doc.scrollTop || 0;
    var max = doc.scrollHeight - window.innerHeight;
    if (bar) {
      bar.style.width = (max > 0 ? Math.min(1, y / max) * 100 : 0) + '%';
    }
    if (topbar) {
      topbar.classList.toggle('is-scrolled', y > 12);
    }
  }

  window.addEventListener('scroll', updateScroll, { passive: true });
  window.addEventListener('resize', updateScroll);
  updateScroll();

  function showAll() {
    reveals.forEach(function (el) { el.classList.add('is-in'); });
    doc.classList.remove('js');
  }

  try {
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if ('IntersectionObserver' in window && !reduce) {
      doc.classList.add('js');
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-in');
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.06, rootMargin: '0px 0px -6% 0px' });

      reveals.forEach(function (el) { io.observe(el); });

      // Just in case an observer callback is throttled or missed.
      window.setTimeout(function () {
        reveals.forEach(function (el) {
          if (!el.classList.contains('is-in') && el.getBoundingClientRect().top < window.innerHeight * 1.02) {
            el.classList.add('is-in');
          }
        });
      }, 900);
      window.setTimeout(showAll, 10000);
    } else {
      reveals.forEach(function (el) { el.classList.add('is-in'); });
    }
  } catch (err) {
    showAll();
  }
})();
