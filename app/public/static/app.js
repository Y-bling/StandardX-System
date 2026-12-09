/**
 * 站点轻量脚本：只做渐进增强，页面在无 JS 时仍可用。
 * 1) 首页检索框未输入时阻止提交并提示，而不是跳到 /search?q=
 */
(function () {
  "use strict";

  function setupRequireQuery() {
    var forms = document.querySelectorAll("form[data-require-query]");
    Array.prototype.forEach.call(forms, function (form) {
      form.addEventListener("submit", function (event) {
        var input = form.querySelector("input[name='q']");
        if (!input) return;
        if (input.value.trim() !== "") return;

        event.preventDefault();
        var hint = form.parentNode.querySelector(".form-error");
        if (hint) {
          hint.hidden = false;
          hint.textContent = "请输入标准号或名称后再检索。";
        }
        input.focus();
      });
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setupRequireQuery);
  } else {
    setupRequireQuery();
  }
})();
