// Page motion. Everything is visible without this file; it only adds movement.
(function () {
  if (!window.gsap || !window.ScrollTrigger || !window.SplitText) return;
  gsap.registerPlugin(ScrollTrigger, SplitText);
  gsap.defaults({ ease: "expo.out", duration: 0.9 });
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var all = function (s, r) { return gsap.utils.toArray(s, r); };
  var mm = gsap.matchMedia();
  var nav = $(".nav");
  ScrollTrigger.create({ start: 80, end: "max", onUpdate: function (t) { nav.classList.toggle("solid", t.scroll() > 80); }, onRefresh: function (t) { nav.classList.toggle("solid", t.scroll() > 80); } });

  // Smooth wheel scrolling, driven by GSAP's clock so pinned parts never jitter. Not on touch.
  mm.add("(prefers-reduced-motion: no-preference) and (pointer: fine)", function () {
    if (!window.Lenis) return;
    var lenis = new Lenis({ lerp: 0.11, anchors: true });
    var tick = function (t) { lenis.raf(t * 1000); };
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    window.pageScroll = lenis;
    return function () { gsap.ticker.remove(tick); lenis.destroy(); window.pageScroll = null; };
  });

  document.fonts.ready.then(function () {
    mm.add("(prefers-reduced-motion: no-preference)", function () {
      // Headlines rise line by line from behind an edge
      var lines = function (el, from) {
        SplitText.create(el, {
          type: "lines", mask: "lines", linesClass: "line", autoSplit: true,
          onSplit: function (s) { return gsap.from(s.lines, Object.assign({ yPercent: 115, duration: 1.1, stagger: 0.09 }, from)); },
        });
      };
      // If the page took long to load, the hero is already showing: leave it alone
      var intro = performance.now() < 1300;
      document.documentElement.classList.remove("wait");
      if (intro) lines("h1", { delay: 0.1 });
      if (intro) gsap.timeline({ delay: 0.35 })
        .from(".hero-side > *", { y: 26, autoAlpha: 0, stagger: 0.07 })
        .from(".stage .screen", { yPercent: 28, duration: 1.2 }, 0)
        .from(".n1", { y: 260, rotation: 14, duration: 1.2 }, 0.2)
        .from(".n2", { y: 320, rotation: -18, duration: 1.2 }, 0.32);
      all(".head h2, .index h2, .faq-wrap h2, .closing h2").forEach(function (h) {
        lines(h, { scrollTrigger: { trigger: h, start: "top 86%", once: true } });
      });

      // Leaving the hero: the notes drift ahead of the screen behind them
      var leave = { trigger: ".hero", start: "top top", end: "bottom top", scrub: 1 };
      gsap.to(".n1 img", { yPercent: -10, ease: "none", scrollTrigger: leave });
      gsap.to(".n2 img", { yPercent: -20, ease: "none", scrollTrigger: leave });

      // Tiles come up in turn; each picture then slides a little slower than its tile
      ScrollTrigger.batch(".tile", { start: "top 90%", once: true, onEnter: function (b) { gsap.from(b, { y: 90, autoAlpha: 0, stagger: 0.09, clearProps: "transform,opacity,visibility" }); } });
      all(".pics").forEach(function (p) {
        gsap.fromTo(p, { y: 26 }, { y: 0, ease: "none", scrollTrigger: { trigger: p.parentNode, start: "top bottom", end: "bottom 60%", scrub: 1 } });
      });
      all(".row").forEach(function (r) {
        gsap.from(r.querySelector("a.shot img"), { yPercent: 25, scrollTrigger: { trigger: r, start: "top 82%", once: true } });
      });
      gsap.from(".closing .peek", { yPercent: 70, rotation: 20, ease: "none", scrollTrigger: { trigger: ".closing", start: "top 80%", end: "top 10%", scrub: 1 } });
    });

    // The desk: windows change under the note while it stays put, then the pin comes off
    mm.add("(prefers-reduced-motion: no-preference) and (min-width: 1000px) and (min-height: 660px)", function () {
      var desk = $(".desk");
      desk.classList.add("pinned");
      var part = function (n, s) { return $(".s" + n + " " + s); };
      gsap.set([part(2, "h2"), part(3, "h2")], { autoAlpha: 0, y: 70 });
      gsap.set([part(2, ".note"), part(3, ".note"), part(3, ".screen")], { autoAlpha: 0 });
      gsap.set(part(2, ".screen"), { y: function () { return innerHeight; } });
      gsap.set(".s1 .note, .s2 .note", { rotation: 3 });
      gsap.set(".s3 .note", { rotation: 3 });
      var swap = function (tl, a, b, at) {
        tl.to(part(a, "h2"), { autoAlpha: 0, y: -70, duration: 0.35, ease: "power2.in" }, at)
          .to(part(b, "h2"), { autoAlpha: 1, y: 0, duration: 0.5, ease: "power3.out" }, at + 0.4);
      };
      var tl = gsap.timeline({ defaults: { ease: "none" }, scrollTrigger: { trigger: ".desk-track", start: "top 14px", end: "bottom bottom-=14px", scrub: 0.8, invalidateOnRefresh: true } });
      swap(tl, 1, 2, 0.5);
      tl.to(part(2, ".screen"), { y: 0, duration: 0.9, ease: "power2.out" }, 0.5)
        .to(desk, { backgroundColor: "#D9C8FF", duration: 0.6 }, 0.6)
        // stays above the new window: its paper simply changes
        .to(part(2, ".note"), { autoAlpha: 1, duration: 0.25 }, 0.85)
        .set(part(1, ".note"), { autoAlpha: 0 }, 1.12);
      swap(tl, 2, 3, 1.9);
      tl.to(desk, { backgroundColor: "#FFB8D2", duration: 0.6 }, 1.95)
        .set(part(3, ".screen"), { autoAlpha: 1 }, 2.1)
        .set(part(3, ".note"), { autoAlpha: 1 }, 2.1)
        .set(part(2, ".note"), { autoAlpha: 0 }, 2.1)
        .to(part(3, ".note"), { x: function () { return innerWidth * 0.05; }, duration: 0.5, ease: "power2.out" }, 2.12)
        .to({}, { duration: 0.5 });
      return function () { desk.classList.remove("pinned"); };
    });
    ScrollTrigger.sort();
    ScrollTrigger.refresh();
    stayOnTop();
  });
  addEventListener("load", function () { ScrollTrigger.refresh(); });

  // The page's own sticky note: always on top, ticks off sections, can be dragged and hidden.
  function stayOnTop() {
    var note = $(".keeper"), pic = $("img", note), hide = $("button", note), back = $(".keeper-back");
    var calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    var done = 0, got = false, hidden = false, here = false, end = false, moved = false;
    if (getComputedStyle(note).display !== "none") for (var i = 1; i < 5; i++) new Image().src = "assets/img/guide-" + i + ".webp";
    var show = function (n) {
      n = got ? 4 : n;
      if (n === done) return;
      done = n;
      pic.src = "assets/img/guide-" + n + ".webp";
      if (!calm) gsap.fromTo(pic, { scale: 1.07 }, { scale: 1, duration: 0.5, clearProps: "transform" });
    };
    var place = function () {
      var on = here && !hidden;
      // At the end of the page it lifts clear of the footer and grows, unless you moved it yourself
      var to = { autoAlpha: on ? 1 : 0, scale: !on ? 0.8 : end && !moved ? 1.65 : 1, duration: calm ? 0 : on ? 0.9 : 0.25, overwrite: "auto" };
      if (!moved) { to.x = end ? -50 : 0; to.y = end ? -140 : 0; }
      gsap.to(note, to);
      back.style.display = here && hidden ? "flex" : "none";
    };
    ScrollTrigger.create({ trigger: "#new", start: "top 70%", endTrigger: "html", end: "max", onToggle: function (t) { here = t.isActive || t.progress === 1; place(); }, onRefresh: function (t) { here = t.progress > 0; place(); } });
    ["#new", "#features", "#faq"].forEach(function (id, n) {
      ScrollTrigger.create({ trigger: id, start: "bottom 65%", onEnter: function () { show(n + 1); }, onLeaveBack: function () { show(n); } });
    });
    ScrollTrigger.create({ trigger: ".closing", start: "top 40%", onEnter: function () { end = true; place(); }, onLeaveBack: function () { end = false; place(); } });
    document.querySelectorAll("[data-dl]").forEach(function (a) { a.addEventListener("click", function () { got = true; show(4); }); });
    hide.addEventListener("click", function () { hidden = true; place(); back.focus({ preventScroll: true }); });
    back.addEventListener("click", function () { hidden = false; moved = false; place(); hide.focus({ preventScroll: true }); });

    var from = null;
    pic.addEventListener("pointerdown", function (e) {
      from = { x: e.clientX - gsap.getProperty(note, "x"), y: e.clientY - gsap.getProperty(note, "y") };
      pic.setPointerCapture(e.pointerId);
      gsap.killTweensOf(note, "x,y");
      note.classList.add("held");
    });
    pic.addEventListener("pointermove", function (e) {
      if (!from) return;
      moved = true;
      gsap.set(note, {
        x: gsap.utils.clamp(note.offsetWidth + 40 - innerWidth, 10, e.clientX - from.x),
        y: gsap.utils.clamp(note.offsetHeight + 40 - innerHeight, 10, e.clientY - from.y),
      });
    });
    ["pointerup", "pointercancel"].forEach(function (t) { pic.addEventListener(t, function () { from = null; note.classList.remove("held"); }); });
    addEventListener("resize", function () { moved = false; place(); });
  }
})();
