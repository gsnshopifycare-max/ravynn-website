/* Holiday theme. Everything here switches itself off by date:
   snowfall and Santa cap end after 26 December, the sale ends after 31 December (IST). */
(function () {
  var now = Date.now();
  var DECOR_END = Date.parse('2026-12-27T00:00:00+05:30');
  var SALE_END = Date.parse('2027-01-01T00:00:00+05:30');
  if (now >= SALE_END) return;

  var decor = now < DECOR_END;
  var saleName = decor ? 'Holiday Sale' : 'New Year Sale';

  var css = document.createElement('style');
  css.textContent =
    '.holiday-panel{flex:1 1 100%!important;background:radial-gradient(ellipse at 50% 35%,#2a2113 0%,#0d0b08 55%,#000 100%)}' +
    '.holiday-panel::before,.holiday-panel::after{display:none!important}' +
    '.holiday-content{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 24px;color:#fff}' +
    '.holiday-content .hero-eyebrow{color:#c9a84c;opacity:1;letter-spacing:5px}' +
    '.holiday-content .hero-title{color:#e3c97a;font-size:clamp(40px,7vw,84px);margin:6px 0 16px}' +
    '.holiday-line{font-size:14px;margin:0 0 24px;opacity:.85}' +
    '.holiday-line strong{color:#e3c97a;letter-spacing:1px}' +
    '.holiday-frame{position:absolute;inset:18px;border:1px solid rgba(201,168,76,.35);z-index:1;pointer-events:none}' +
    '.holiday-logo{position:relative;display:inline-block;line-height:0}' +
    '.holiday-logo img{display:block}' +
    // sits like a hat on the "R" of the wordmark; percentages keep it there at any logo size
    '.holiday-cap{position:absolute;left:0;top:43%;width:22%;height:auto;transform:rotate(-10deg);transform-origin:55% 85%;pointer-events:none}' +
    '.holiday-snow{position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:90}';
  document.head.appendChild(css);

  // Announcement bar
  var bar = document.querySelector('.announcement-bar');
  if (bar) {
    var barText = bar.querySelector('.announcement-content span') || bar;
    barText.innerHTML = saleName.toUpperCase() + ': USE CODE <strong>XMAS10</strong> FOR 10% OFF | FREE SHIPPING ON EVERY ORDER';
  }

  // Sale banner as the first hero slide (runs before the carousel starts)
  var hero = document.querySelector('.hero-carousel');
  var dots = hero && hero.querySelector('.hero-dots');
  if (hero && dots) {
    var slide = document.createElement('div');
    slide.className = 'hero-slide active';
    slide.innerHTML =
      '<div class="hero-panel holiday-panel"><span class="holiday-frame"></span>' +
      '<div class="holiday-content">' +
      '<p class="hero-eyebrow">' + saleName + '</p>' +
      '<h2 class="hero-title">' + (decor ? 'The Holiday<br>Drop' : 'New Year<br>New Fits') + '</h2>' +
      '<p class="holiday-line">' + (decor ? 'Gifts worth wearing. ' : '') + '10% off with code <strong>XMAS10</strong>. Ends 31 December.</p>' +
      '<a href="collection.html" class="hero-cta">Shop Now</a>' +
      '</div></div>';
    var first = hero.querySelector('.hero-slide');
    hero.querySelectorAll('.hero-slide.active').forEach(function (s) { s.classList.remove('active'); });
    hero.insertBefore(slide, first);
    var dot = document.createElement('button');
    dot.className = 'hero-dot';
    dot.setAttribute('role', 'tab');
    dots.appendChild(dot);
    dots.querySelectorAll('.hero-dot').forEach(function (d, i) { d.classList.toggle('active', i === 0); });
  }

  if (!decor) return;

  // Santa cap on the logo
  var logo = document.querySelector('.site-header .site-logo');
  if (logo && logo.firstElementChild) {
    var wrap = document.createElement('span');
    wrap.className = 'holiday-logo';
    logo.insertBefore(wrap, logo.firstElementChild);
    wrap.appendChild(wrap.nextElementSibling);
    wrap.insertAdjacentHTML('beforeend',
      '<svg class="holiday-cap" viewBox="0 0 48 38" aria-hidden="true">' +
      '<path d="M41 29C40 15 33 4 22 4 12 4 5 11 5 23h5c1-5 3-8 7-9-2 5-3 10-4 15z" fill="#c8102e"/>' +
      '<path d="M11 27q16-5 32 0v7q-16-5-32 0z" fill="#fff" stroke="#b9bec6" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<circle cx="7.5" cy="24" r="5" fill="#fff" stroke="#b9bec6" stroke-width="1.6"/></svg>');
  }

  // Light snowfall, home page only, skipped for visitors who turn animations off
  if (document.body.getAttribute('data-template') !== 'index') return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var canvas = document.createElement('canvas');
  canvas.className = 'holiday-snow';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  var ctx = canvas.getContext('2d');
  var w, h;
  function size() { w = canvas.width = window.innerWidth; h = canvas.height = window.innerHeight; }
  size();
  window.addEventListener('resize', size);

  var flakes = [];
  var count = window.innerWidth < 768 ? 30 : 70;
  for (var i = 0; i < count; i++) {
    flakes.push({ x: Math.random() * w, y: Math.random() * h, r: 1 + Math.random() * 2.2, v: 0.35 + Math.random() * 0.7, p: Math.random() * 6.28 });
  }
  (function fall() {
    ctx.clearRect(0, 0, w, h);
    // blue-grey so the snow shows on both the white and the black parts of the page
    ctx.fillStyle = 'rgba(165,190,215,.75)';
    flakes.forEach(function (f) {
      f.y += f.v;
      f.p += 0.012;
      f.x += Math.sin(f.p) * 0.35;
      if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, 6.2832);
      ctx.fill();
    });
    requestAnimationFrame(fall);
  })();
})();
