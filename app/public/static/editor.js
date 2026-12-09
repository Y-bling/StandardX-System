/**
 * 后台内容编辑器（公众号式发布）：
 * 1) 富文本工具栏 —— 纯原生 execCommand，不引第三方编辑器（ADR-021 / ADR-036）
 * 2) 封面图与正文图片上传 —— 读文件转 base64，POST /api/v1/admin/media
 * 3) 摘要自动提取、正文预览、字数统计
 *
 * 没有编辑器元素的页面直接退出，不影响其它后台页面。
 */
(function () {
  "use strict";

  var form = document.querySelector(".editor-form");
  if (!form) return;

  var body = document.getElementById("editorBody");
  var source = document.getElementById("contentField");
  if (!body || !source) return;

  var csrf = form.getAttribute("data-csrf") || "";
  var toolbar = form.querySelector(".editor-toolbar");
  var previewBox = document.getElementById("editorPreview");
  var previewBody = document.getElementById("previewBody");
  var previewTitle = document.getElementById("previewTitle");
  var countEl = document.getElementById("editorCount");
  var titleInput = form.querySelector(".editor-title");
  var coverInput = document.getElementById("coverInput");
  var coverBtn = document.getElementById("coverBtn");
  var coverImg = document.getElementById("coverImg");
  var coverField = document.getElementById("coverMediaId");
  var digestField = document.getElementById("digestField");
  var digestBtn = document.getElementById("digestBtn");
  var previewBtn = document.getElementById("previewBtn");
  var imageInput = document.createElement("input");
  imageInput.type = "file";
  imageInput.accept = "image/png,image/jpeg,image/webp,image/gif";
  imageInput.hidden = true;
  document.body.appendChild(imageInput);

  var MAX_BYTES = 2 * 1024 * 1024;
  var savedRange = null;

  function plainText(value) {
    return String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  }

  function sync() {
    source.value = body.innerHTML;
    if (countEl) countEl.textContent = plainText(body.innerText).length + " 字";
  }

  function saveSelection() {
    var sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    var range = sel.getRangeAt(0);
    if (body.contains(range.commonAncestorContainer)) {
      savedRange = range.cloneRange();
    }
  }

  function restoreSelection() {
    body.focus();
    if (!savedRange) return;
    var sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }

  function exec(cmd, value) {
    restoreSelection();
    try {
      document.execCommand(cmd, false, value === undefined ? null : value);
    } catch (err) {
      /* 浏览器不支持该命令时忽略 */
    }
    sync();
  }

  function insertHtml(html) {
    restoreSelection();
    try {
      document.execCommand("insertHTML", false, html);
    } catch (err) {
      /* 忽略 */
    }
    sync();
  }

  function uploadImage(file, onDone) {
    if (!file) return;
    if (file.size > MAX_BYTES) {
      window.alert("图片超过 2MB 上限，请压缩后再上传。");
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || "");
      var comma = dataUrl.indexOf(",");
      var base64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
      window
        .fetch("/api/v1/admin/media", {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrf },
          body: JSON.stringify({
            filename: file.name,
            mimeType: file.type,
            dataBase64: base64,
          }),
        })
        .then(function (res) {
          return res.json();
        })
        .then(function (json) {
          if (json && json.code === 0 && json.data) {
            onDone(json.data);
          } else {
            window.alert((json && json.message) || "图片上传失败");
          }
        })
        .catch(function () {
          window.alert("图片上传失败，请重试");
        });
    };
    reader.readAsDataURL(file);
  }

  // 工具栏
  if (toolbar) {
    toolbar.addEventListener("mousedown", function (event) {
      if (event.target && event.target.tagName === "BUTTON") {
        event.preventDefault();
      }
      saveSelection();
    });
    toolbar.addEventListener("click", function (event) {
      var button = event.target.closest ? event.target.closest("button") : null;
      if (!button) return;
      var cmd = button.getAttribute("data-cmd");
      var action = button.getAttribute("data-action");
      if (cmd) {
        var value = button.getAttribute("data-value");
        if (cmd === "formatBlock") {
          exec(cmd, "<" + (value || "p") + ">");
        } else {
          exec(cmd);
        }
        return;
      }
      if (action === "link") {
        var url = window.prompt("请输入链接地址（以 http:// 或 https:// 开头）", "https://");
        if (!url) return;
        var safe = /^(https?:\/\/|\/|#)/i.test(url) ? url : "https://" + url;
        exec("createLink", safe);
        return;
      }
      if (action === "image") {
        imageInput.value = "";
        imageInput.click();
        return;
      }
    });
  }

  imageInput.addEventListener("change", function () {
    var file = imageInput.files && imageInput.files[0];
    if (!file) return;
    uploadImage(file, function (data) {
      insertHtml('<img src="' + data.url + '" alt="">');
    });
  });

  // 封面图
  if (coverBtn && coverInput) {
    coverBtn.addEventListener("click", function () {
      coverInput.value = "";
      coverInput.click();
    });
    coverInput.addEventListener("change", function () {
      var file = coverInput.files && coverInput.files[0];
      if (!file) return;
      uploadImage(file, function (data) {
        if (coverField) coverField.value = String(data.id);
        if (coverImg) {
          coverImg.src = data.url;
          coverImg.hidden = false;
        }
      });
    });
  }

  // 摘要自动提取
  if (digestBtn && digestField) {
    digestBtn.addEventListener("click", function () {
      var text = plainText(body.innerText);
      if (text === "") {
        window.alert("正文还是空的，先写点内容再提取摘要。");
        return;
      }
      digestField.value = text.slice(0, 120);
      digestField.focus();
    });
  }

  // 预览
  if (previewBtn && previewBox && previewBody) {
    previewBtn.addEventListener("click", function () {
      if (!previewBox.hidden) {
        previewBox.hidden = true;
        previewBtn.textContent = "预览";
        return;
      }
      previewTitle.textContent = titleInput && titleInput.value ? titleInput.value : "（未命名）";
      previewBody.innerHTML = body.innerHTML;
      previewBox.hidden = false;
      previewBtn.textContent = "收起预览";
      previewBox.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  // 初始化：用服务端给出的正文填充编辑器
  body.innerHTML = source.value || "";
  sync();

  source.addEventListener("input", function () {
    body.innerHTML = source.value;
    sync();
  });

  body.addEventListener("input", sync);
  body.addEventListener("blur", saveSelection);
  form.addEventListener("submit", sync);
})();
