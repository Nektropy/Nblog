/* 毛边 · 夜间/日间 切换 + 代码复制。
   不引入任何依赖；页面主体的内容不依赖 JS 才能显示。 */
(function () {
  "use strict";

  var root = document.documentElement;
  var KEY = "mb-theme";
  var media = window.matchMedia("(prefers-color-scheme: light)");

  function stored() {
    try {
      var v = localStorage.getItem(KEY);
      return v === "light" || v === "dark" ? v : null;
    } catch (e) {
      return null;
    }
  }

  function current() {
    return root.getAttribute("data-theme") === "light" ? "light" : "dark";
  }

  function sync() {
    var now = current();
    var buttons = document.querySelectorAll("[data-set-theme]");
    for (var i = 0; i < buttons.length; i++) {
      var on = buttons[i].getAttribute("data-set-theme") === now;
      buttons[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  function apply(theme, remember) {
    root.setAttribute("data-theme", theme);
    if (remember) {
      try {
        localStorage.setItem(KEY, theme);
      } catch (e) {}
    }
    sync();
  }

  window.addEventListener("DOMContentLoaded", function () {
    sync();

    document.addEventListener("click", function (ev) {
      var btn = ev.target.closest ? ev.target.closest("[data-set-theme]") : null;
      if (btn) {
        apply(btn.getAttribute("data-set-theme"), true);
        return;
      }

      var copy = ev.target.closest ? ev.target.closest(".copy") : null;
      if (copy) {
        var block = copy.closest(".code");
        var code = block && block.querySelector("pre code");
        if (!code) return;
        var text = code.innerText;
        var done = function () {
          var old = copy.textContent;
          copy.textContent = "已复制";
          copy.setAttribute("data-done", "1");
          setTimeout(function () {
            copy.textContent = old;
            copy.removeAttribute("data-done");
          }, 1400);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done, function () {});
        } else {
          var ta = document.createElement("textarea");
          ta.value = text;
          ta.setAttribute("readonly", "");
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          try {
            document.execCommand("copy");
            done();
          } catch (e) {}
          document.body.removeChild(ta);
        }
      }
    });

    /* 快捷键 D：不打断输入框 */
    document.addEventListener("keydown", function (ev) {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key.toLowerCase() !== "d") return;
      var el = document.activeElement;
      var tag = el && el.tagName ? el.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea" || tag === "select" || (el && el.isContentEditable)) return;
      apply(current() === "light" ? "dark" : "light", true);
    });

    /* 目录跳转：平滑滚过去，正文像翻开一页那样轻轻掀一下 */
    var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // 落点翻一下：只动目标标题，代价很小
    var landHeading = function (target) {
      if (reduceMotion || !/^H[23]$/.test(target.tagName)) return;
      target.classList.remove("is-landing");
      void target.offsetWidth; // 连续点同一个也能重播
      target.classList.add("is-landing");
      target.addEventListener("animationend", function handler(ev) {
        if (ev.target !== target) return;
        target.classList.remove("is-landing");
        target.removeEventListener("animationend", handler);
      });
    };

    var scrollToTarget = function (target, hash) {
      var header = document.querySelector(".site-head");
      var offset = (header ? header.offsetHeight : 60) + 28;
      var top = Math.max(0, target.getBoundingClientRect().top + window.pageYOffset - offset);

      if (reduceMotion) {
        window.scrollTo(0, top);
        history.replaceState(null, "", hash);
        return;
      }

      var start = window.pageYOffset;
      var distance = top - start;
      var duration = Math.min(900, 380 + Math.abs(distance) * 0.22);
      var started = null;

      var step = function (now) {
        if (started === null) started = now;
        var p = Math.min(1, (now - started) / duration);
        var eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        window.scrollTo(0, start + distance * eased);
        if (p < 1) {
          requestAnimationFrame(step);
        } else {
          history.replaceState(null, "", hash);
          landHeading(target);
        }
      };
      requestAnimationFrame(step);
    };

    document.addEventListener("click", function (ev) {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
      var link = ev.target.closest ? ev.target.closest('a[href^="#"]') : null;
      if (!link) return;
      var hash = link.getAttribute("href");
      if (!hash || hash === "#") return;
      var target = document.querySelector(hash);
      if (!target) return;
      ev.preventDefault();
      scrollToTarget(target, hash);
    });

    /* 右侧目录：高亮当前读到的小节 */
    var railLinks = Array.prototype.slice.call(document.querySelectorAll(".rail-list a"));
    if (railLinks.length && "IntersectionObserver" in window) {
      var pairs = [];
      railLinks.forEach(function (a) {
        var el = document.querySelector(a.getAttribute("href"));
        if (el) pairs.push({ el: el, link: a });
      });
      var setActive = function (link) {
        railLinks.forEach(function (l) {
          l.classList.toggle("is-active", l === link);
        });
      };
      var observer = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) return;
            for (var i = 0; i < pairs.length; i++) {
              if (pairs[i].el === entry.target) {
                setActive(pairs[i].link);
                break;
              }
            }
          });
        },
        { rootMargin: "-88px 0px -68% 0px", threshold: 0 }
      );
      pairs.forEach(function (p) {
        observer.observe(p.el);
      });
    }

    /* 系统主题变了，且用户还没手动选过：跟随 */
    var onSystem = function () {
      if (!stored()) apply(media.matches ? "light" : "dark", false);
    };
    if (media.addEventListener) media.addEventListener("change", onSystem);
    else if (media.addListener) media.addListener(onSystem);
  });
})();


