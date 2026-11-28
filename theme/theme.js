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


