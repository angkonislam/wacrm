/* [CUSTOM — Angkon's fork] Phase 2 #3: Website live chat widget.
 * One-line install on any site:
 *   <script src="https://crm.miyardokan.com/chat-widget.js"
 *           data-site-key="wsk_..." async></script>
 * Vanilla JS, no dependencies, scoped styles (wacrm-chat-*).
 * Visitor id + name/phone state live in localStorage; messages
 * poll the CRM widget API. Page URL is sent as context so staff
 * see which product the visitor is asking about.
 * [CUSTOM EDIT] Ad Attribution: first-touch UTM/click ids from
 * the landing URL are kept in first-party localStorage on THIS
 * site only (no cross-site tracking) and sent with the chat
 * session so staff can see which campaign brought the customer. */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script) return;
  var siteKey = script.getAttribute("data-site-key");
  if (!siteKey) return;
  var apiBase = new URL(script.src).origin + "/api/website/widget/" + siteKey;

  var LS_VISITOR = "wacrm_chat_visitor";
  var LS_CONTACT = "wacrm_chat_contact_done";
  // [CUSTOM EDIT] 2026-12-29 greeting-only fix: name+phone are
  // held locally until the first real message; opening the
  // chat / submitting the form creates NO CRM thread.
  var LS_PENDING = "wacrm_chat_pending_contact";
  function pendingContact() {
    try { return JSON.parse(localStorage.getItem(LS_PENDING) || "null"); }
    catch (e) { return null; }
  }
  var visitorId = localStorage.getItem(LS_VISITOR);
  if (!visitorId) {
    visitorId =
      window.crypto && crypto.randomUUID
        ? crypto.randomUUID()
        : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
            var r = (Math.random() * 16) | 0;
            return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
          });
    localStorage.setItem(LS_VISITOR, visitorId);
  }

  // [CUSTOM EDIT] Ad Attribution first-touch capture.
  var LS_ATTRIBUTION = "wacrm_attribution_first_touch";
  function captureAttribution() {
    try {
      var stored = localStorage.getItem(LS_ATTRIBUTION);
      if (stored) return JSON.parse(stored);
      var params = new URLSearchParams(location.search);
      var keys = ["utm_source","utm_medium","utm_campaign","utm_content","utm_term","fbclid","gclid","ttclid"];
      var a = {};
      keys.forEach(function (k) {
        var v = params.get(k);
        if (v) a[k] = v.slice(0, 200);
      });
      if (!Object.keys(a).length) return null;
      a.landing_page = (location.origin + location.pathname).slice(0, 1000);
      if (document.referrer) a.referrer = document.referrer.slice(0, 1000);
      a.captured_via = "website";
      a.captured_at = new Date().toISOString();
      localStorage.setItem(LS_ATTRIBUTION, JSON.stringify(a));
      return a;
    } catch (e) { return null; }
  }
  var attribution = captureAttribution();

  var cfg = { title: "Chat", greeting: "", color: "#14532d", requireContact: true, countryCode: "60" };

  // [CUSTOM EDIT] Phone country code (2026-12-29): visitor types
  // only the local number; selector (Malaysia/Bangladesh first)
  // or the server-detected country supplies the dial code.
  var COUNTRIES = [["60","MY"],["880","BD"],["1","US"],["7","RU"],["20","EG"],["27","ZA"],["30","GR"],["31","NL"],["32","BE"],["33","FR"],["34","ES"],["36","HU"],["39","IT"],["40","RO"],["41","CH"],["43","AT"],["44","GB"],["45","DK"],["46","SE"],["47","NO"],["48","PL"],["49","DE"],["51","PE"],["52","MX"],["54","AR"],["55","BR"],["56","CL"],["57","CO"],["58","VE"],["61","AU"],["62","ID"],["63","PH"],["64","NZ"],["65","SG"],["66","TH"],["81","JP"],["82","KR"],["84","VN"],["86","CN"],["90","TR"],["91","IN"],["92","PK"],["94","LK"],["212","MA"],["213","DZ"],["233","GH"],["234","NG"],["254","KE"],["255","TZ"],["256","UG"],["351","PT"],["353","IE"],["358","FI"],["359","BG"],["370","LT"],["371","LV"],["372","EE"],["380","UA"],["381","RS"],["385","HR"],["386","SI"],["420","CZ"],["421","SK"],["852","HK"],["886","TW"],["962","JO"],["965","KW"],["966","SA"],["971","AE"],["972","IL"],["974","QA"],["977","NP"]];
  // Google-style selector: flag image + country name + code,
  // searchable (flag emoji show as letters on Windows).
  function countryName(pair, names) {
    return names ? names.of(pair[1]) : pair[1];
  }
  function flagImg(region) {
    return '<img src="https://flagcdn.com/w40/' + region.toLowerCase() + '.png" srcset="https://flagcdn.com/w80/' + region.toLowerCase() + '.png 2x" alt="" width="20" height="15" loading="lazy" style="display:block;border-radius:2px;object-fit:cover;flex:none;align-self:center">';
  }
  function countryPicker(selected) {
    var names = null;
    try { names = new Intl.DisplayNames([navigator.language || "en"], { type: "region" }); } catch (e) {}
    var sel = COUNTRIES.filter(function (p) { return p[0] === selected; })[0] || COUNTRIES[0];
    var items = COUNTRIES.map(function (pair) {
      var name = countryName(pair, names);
      return '<button type="button" class="wacrm-country-item" data-code="' + pair[0] + '" data-search="' + (name + " " + pair[1] + " +" + pair[0]).toLowerCase() + '">' +
        flagImg(pair[1]) + '<span style="flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + name + '</span>' +
        '<span style="color:#6b7280">+' + pair[0] + '</span></button>';
    }).join("");
    return '<div class="wacrm-country" data-code="' + sel[0] + '">' +
      '<button type="button" class="wacrm-country-btn" aria-label="Country code" aria-haspopup="listbox">' +
      flagImg(sel[1]) + '<span>+' + sel[0] + '</span><span style="color:#6b7280;font-size:11px">▾</span></button>' +
      '<div class="wacrm-country-panel" hidden>' +
      '<input class="wacrm-country-search" placeholder="Search country" autocomplete="off">' +
      '<div class="wacrm-country-list">' + items + '</div></div></div>';
  }
  function wireCountryPicker(formEl) {
    var wrap = formEl.querySelector(".wacrm-country");
    if (!wrap) return;
    var btn = wrap.querySelector(".wacrm-country-btn");
    var panel = wrap.querySelector(".wacrm-country-panel");
    var search = wrap.querySelector(".wacrm-country-search");
    btn.addEventListener("click", function () {
      panel.hidden = !panel.hidden;
      if (!panel.hidden) { search.value = ""; filter(""); search.focus(); }
    });
    function filter(q) {
      q = q.trim().toLowerCase().replace(/^\+/, "");
      wrap.querySelectorAll(".wacrm-country-item").forEach(function (item) {
        item.style.display = !q || item.dataset.search.indexOf(q) !== -1 ? "flex" : "none";
      });
    }
    search.addEventListener("input", function () { filter(search.value); });
    search.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        var first = wrap.querySelector('.wacrm-country-item:not([style*="none"])');
        if (first) first.click();
      }
    });
    wrap.querySelectorAll(".wacrm-country-item").forEach(function (item) {
      item.addEventListener("click", function () {
        var pair = COUNTRIES.filter(function (p) { return p[0] === item.dataset.code; })[0];
        wrap.dataset.code = pair[0];
        btn.innerHTML = flagImg(pair[1]) + '<span>+' + pair[0] + '</span><span style="color:#6b7280;font-size:11px">▾</span>';
        panel.hidden = true;
      });
    });
    document.addEventListener("click", function (e) {
      if (!wrap.contains(e.target)) panel.hidden = true;
    });
  }
  function normalizePhone(raw, code) {
    var compact = String(raw || "").trim().replace(/[\s().-]/g, "");
    if (!compact) return "";
    var digits;
    if (compact.indexOf("+") === 0 || compact.indexOf("00") === 0) {
      digits = compact.replace(/^\+/, "").replace(/^00/, "");
    } else if (compact.indexOf(code) === 0 && compact.length >= code.length + 7) {
      digits = compact;
    } else {
      digits = code + compact.replace(/^0+/, "");
    }
    // Drop trunk 0 right after the dial code (+880017…).
    if (digits.indexOf(code) === 0 && digits.charAt(code.length) === "0") {
      digits = code + digits.slice(code.length + 1);
    }
    return /^\d+$/.test(digits) ? "+" + digits : compact;
  }
  var hasContact = localStorage.getItem(LS_CONTACT) === "1" || !!pendingContact();
  var open = false;
  var pollTimer = null;
  var lastCount = 0;
  var stagedAttachments = []; // [CUSTOM EDIT] Attachments

  var style = document.createElement("style");
  style.textContent = [
    ".wacrm-chat-btn{position:fixed;right:18px;bottom:18px;z-index:999999;width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;color:#fff;font-size:24px;box-shadow:0 4px 16px rgba(0,0,0,.25)}",
    ".wacrm-chat-panel{position:fixed;right:18px;bottom:86px;z-index:999999;width:min(360px,calc(100vw - 36px));height:min(520px,calc(100vh - 120px));background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.28);display:none;flex-direction:column;overflow:hidden;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}",
    ".wacrm-chat-panel.wacrm-open{display:flex}",
    ".wacrm-chat-head{color:#fff;padding:14px 16px;font-weight:700;font-size:16px}",
    ".wacrm-chat-msgs{flex:1;overflow-y:auto;padding:14px;background:#f6f7f6;display:flex;flex-direction:column;gap:8px}",
    ".wacrm-msg{max-width:82%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.45;white-space:pre-wrap;word-break:break-word}",
    ".wacrm-msg-in{align-self:flex-start;background:#fff;border:1px solid #e3e6e3;border-bottom-left-radius:4px}",
    ".wacrm-msg-out{align-self:flex-end;color:#fff;border-bottom-right-radius:4px}",
    ".wacrm-chat-form{padding:12px;border-top:1px solid #e6e8e6;display:flex;flex-direction:column;gap:8px}",
    ".wacrm-chat-form input,.wacrm-chat-form textarea{width:100%;box-sizing:border-box;border:1px solid #cfd4cf;border-radius:10px;padding:10px;font-size:14px;font-family:inherit}",
    ".wacrm-chat-phone{display:flex;gap:8px}.wacrm-chat-phone>input{flex:1;min-width:0}",
    ".wacrm-country{position:relative;flex-shrink:0}.wacrm-country-btn{display:flex;align-items:center;gap:6px;border:1px solid #cfd4cf;border-radius:10px;padding:10px 8px;font-size:14px;font-family:inherit;background:#fff;cursor:pointer;height:100%}",
    ".wacrm-country-panel{position:absolute;left:0;bottom:calc(100% + 6px);width:250px;background:#fff;border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.22);overflow:hidden;z-index:10}",
    ".wacrm-country-search{width:100%;box-sizing:border-box;border:0;border-bottom:1px solid #e6e8e6;border-radius:0;padding:10px 12px;font-size:14px;font-family:inherit;outline:none}",
    ".wacrm-country-list{max-height:220px;overflow-y:auto;padding:4px 0}.wacrm-country-item{display:flex;align-items:center;gap:10px;width:100%;box-sizing:border-box;border:0;background:none;padding:8px 12px;font-size:14px;font-family:inherit;cursor:pointer}.wacrm-country-item:hover{background:#f3f4f3}",
    ".wacrm-chat-send{border:0;border-radius:10px;padding:11px;color:#fff;font-weight:700;cursor:pointer;font-size:14px}",
    ".wacrm-chat-row{display:flex;gap:8px}.wacrm-chat-row textarea{flex:1;resize:none}",
    ".wacrm-chat-hp{position:absolute;left:-9999px;opacity:0;height:0}",
    ".wacrm-chat-err{color:#b91c1c;font-size:12px;min-height:14px}",
    ".wacrm-msg img{max-width:100%;max-height:200px;border-radius:8px;display:block;margin-top:4px}",
    ".wacrm-msg a{color:inherit;text-decoration:underline;word-break:break-all}",
    ".wacrm-chat-attach{border:1px solid #cfd4cf;border-radius:10px;background:#fff;cursor:pointer;font-size:16px;padding:0 10px}",
    ".wacrm-chat-staged{font-size:12px;color:#555}",
    ".wacrm-look{position:fixed;inset:0;z-index:1000000;background:rgba(0,0,0,.92);display:flex;flex-direction:column}",
    ".wacrm-look-bar{display:flex;align-items:center;gap:8px;padding:10px;color:#fff;font-size:13px;font-family:system-ui,sans-serif}",
    ".wacrm-look-bar span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".wacrm-look-bar a,.wacrm-look-bar button{color:#fff;background:rgba(255,255,255,.12);border:0;border-radius:50%;width:38px;height:38px;display:flex;align-items:center;justify-content:center;cursor:pointer;text-decoration:none;font-size:17px;flex:none}",
    ".wacrm-look-body{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:10px;overflow:auto}",
    ".wacrm-look-body img,.wacrm-look-body video{max-width:100%;max-height:100%;border-radius:8px}",
    ".wacrm-msg video{max-width:100%;max-height:200px;border-radius:8px;display:block;margin-top:4px}",
    ".wacrm-msg audio{max-width:100%;display:block;margin-top:4px}",
  ].join("");
  document.head.appendChild(style);

  var btn = document.createElement("button");
  btn.className = "wacrm-chat-btn";
  btn.setAttribute("aria-label", "Chat");
  btn.textContent = "💬";
  btn.style.background = cfg.color;

  var panel = document.createElement("div");
  panel.className = "wacrm-chat-panel";
  panel.innerHTML =
    '<div class="wacrm-chat-head"></div>' +
    '<div class="wacrm-chat-msgs"></div>' +
    '<form class="wacrm-chat-form"></form>';
  document.body.appendChild(btn);
  document.body.appendChild(panel);

  var head = panel.querySelector(".wacrm-chat-head");
  var msgsEl = panel.querySelector(".wacrm-chat-msgs");
  var form = panel.querySelector(".wacrm-chat-form");

  function api(path, options) {
    return fetch(apiBase + path, options).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        return { ok: r.ok, status: r.status, data: data };
      });
    });
  }

  // [CUSTOM EDIT] Quick Look overlay for the visitor.
  function openLook(att) {
    var look = document.createElement("div");
    look.className = "wacrm-look";
    var bar = document.createElement("div");
    bar.className = "wacrm-look-bar";
    var name = document.createElement("span");
    name.textContent = att.name || "image";
    var dl = document.createElement("a");
    dl.href = att.url; dl.download = att.name || ""; dl.textContent = "⬇";
    dl.setAttribute("aria-label", "Download");
    var close = document.createElement("button");
    close.type = "button"; close.textContent = "✕";
    close.setAttribute("aria-label", "Close");
    bar.appendChild(name); bar.appendChild(dl); bar.appendChild(close);
    var body = document.createElement("div");
    body.className = "wacrm-look-body";
    var media = document.createElement(att.kind === "video" ? "video" : "img");
    media.src = att.url;
    if (att.kind === "video") { media.controls = true; media.autoplay = true; }
    else media.alt = att.name || "image";
    body.appendChild(media);
    look.appendChild(bar); look.appendChild(body);
    function shut() {
      look.remove();
      document.removeEventListener("keydown", onKey);
    }
    function onKey(e) { if (e.key === "Escape") shut(); }
    close.addEventListener("click", shut);
    look.addEventListener("click", function (e) { if (e.target === look || e.target === body) shut(); });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(look);
  }

  function renderMessages(messages) {
    msgsEl.innerHTML = "";
    // Greeting is a local bubble until a real thread exists
    // (stored greeting message carries source website_greeting).
    var hasGreeting = (messages || []).some(function (m) {
      return m.source === "website_greeting";
    });
    if (cfg.greeting && !hasGreeting) {
      var greet = document.createElement("div");
      greet.className = "wacrm-msg wacrm-msg-in";
      greet.textContent = cfg.greeting;
      msgsEl.appendChild(greet);
    }
    (messages || []).forEach(function (m) {
      var div = document.createElement("div");
      var mine = m.direction === "inbound";
      div.className = "wacrm-msg " + (mine ? "wacrm-msg-out" : "wacrm-msg-in");
      if (mine) div.style.background = cfg.color;
      div.textContent = m.content_text || "";
      // [CUSTOM EDIT] Attachments: image/file rendering.
      // Quick Look (2026-12-29): image/video click opens an
      // in-page overlay preview, not a new tab; video/audio
      // play inline in the bubble.
      (m.attachments || []).forEach(function (att) {
        if (!att.url) return;
        if (att.kind === "image") {
          var img = document.createElement("img");
          img.src = att.url; img.alt = att.name || "image";
          img.style.cursor = "zoom-in";
          img.addEventListener("click", function () { openLook(att); });
          div.appendChild(img);
        } else if (att.kind === "video") {
          var vid = document.createElement("video");
          vid.src = att.url; vid.controls = true; vid.preload = "metadata";
          div.appendChild(vid);
        } else if (att.kind === "audio") {
          var aud = document.createElement("audio");
          aud.src = att.url; aud.controls = true; aud.preload = "metadata";
          div.appendChild(aud);
        } else {
          var link = document.createElement("a");
          link.href = att.url; link.target = "_blank"; link.rel = "noreferrer";
          link.textContent = "📎 " + (att.name || "file");
          div.appendChild(document.createElement("br"));
          div.appendChild(link);
        }
      });
      msgsEl.appendChild(div);
    });
    msgsEl.scrollTop = msgsEl.scrollHeight;
    lastCount = (messages || []).length;
  }

  function refresh() {
    return api("?visitorId=" + encodeURIComponent(visitorId)).then(function (res) {
      if (!res.ok) return;
      cfg.title = res.data.title || cfg.title;
      cfg.greeting = res.data.greeting || cfg.greeting;
      cfg.color = res.data.color || cfg.color;
      cfg.requireContact = res.data.requireContact !== false;
      if (res.data.countryCode) cfg.countryCode = String(res.data.countryCode);
      if (res.data.hasContact) {
        hasContact = true;
        localStorage.setItem(LS_CONTACT, "1");
        localStorage.removeItem(LS_PENDING);
      } else if (res.data.requireContact && !pendingContact()) {
        hasContact = false;
        localStorage.removeItem(LS_CONTACT);
      } else if (pendingContact()) {
        hasContact = true;
      }
      head.textContent = cfg.title;
      head.style.background = cfg.color;
      btn.style.background = cfg.color;
      if ((res.data.messages || []).length !== lastCount || open) {
        renderMessages(res.data.messages);
      }
      renderForm();
    }).catch(function () {});
  }

  function renderForm() {
    var mode = hasContact || !cfg.requireContact ? "chat" : "contact:" + cfg.countryCode;
    if (form.dataset.mode === mode) return;
    if (hasContact || !cfg.requireContact) {
      form.dataset.mode = "chat";
      form.innerHTML =
        '<input class="wacrm-chat-hp" name="hp" tabindex="-1" autocomplete="off">' +
        '<div class="wacrm-chat-staged"></div>' +
        '<div class="wacrm-chat-row"><button class="wacrm-chat-attach" type="button" aria-label="Attach">📎</button>' +
        '<input type="file" class="wacrm-chat-file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.zip" style="display:none">' +
        '<textarea name="text" rows="1" placeholder="Message…"></textarea>' +
        '<button class="wacrm-chat-send" type="submit">➤</button></div>' +
        '<div class="wacrm-chat-err"></div>';
      form.querySelector(".wacrm-chat-send").style.background = cfg.color;
      // [CUSTOM EDIT] Attachments: visitor upload (max 10 MB).
      var fileInput = form.querySelector(".wacrm-chat-file");
      form.querySelector(".wacrm-chat-attach").addEventListener("click", function () { fileInput.click(); });
      fileInput.addEventListener("change", function () {
        var stagedEl = form.querySelector(".wacrm-chat-staged");
        Array.prototype.slice.call(fileInput.files || [], 0, 5).forEach(function (file) {
          if (file.size > 10 * 1024 * 1024) { stagedEl.textContent = "File too large (max 10 MB)"; return; }
          var fd = new FormData();
          fd.append("visitorId", visitorId);
          var pend = pendingContact();
          if (pend) {
            fd.append("name", pend.name || "");
            fd.append("phone", pend.phone || "");
            fd.append("countryCode", pend.countryCode || "");
          }
          fd.append("file", file);
          stagedEl.textContent = "Uploading " + file.name + "…";
          api("", { method: "POST", body: fd }).then(function (res) {
            if (res.ok && res.data.attachment) {
              stagedAttachments.push(res.data.attachment);
              stagedEl.textContent = stagedAttachments.map(function (a) { return "📎 " + a.name; }).join("  ");
            } else {
              stagedEl.textContent = "Upload failed, try again";
            }
          }).catch(function () { stagedEl.textContent = "Upload failed, try again"; });
        });
        fileInput.value = "";
      });
    } else {
      form.dataset.mode = mode;
      form.innerHTML =
        '<input class="wacrm-chat-hp" name="hp" tabindex="-1" autocomplete="off">' +
        '<input name="name" placeholder="আপনার নাম" autocomplete="name">' +
        '<div class="wacrm-chat-phone">' + countryPicker(cfg.countryCode) +
        '<input name="phone" placeholder="012-345 6789" autocomplete="tel-national" inputmode="tel"></div>' +
        '<button class="wacrm-chat-send" type="submit">Chat শুরু করুন</button>' +
        '<div class="wacrm-chat-err"></div>';
      form.querySelector(".wacrm-chat-send").style.background = cfg.color;
      wireCountryPicker(form);
    }
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var err = form.querySelector(".wacrm-chat-err");
    err.textContent = "";
    var hp = form.querySelector('[name="hp"]').value;
    if (form.dataset.mode.indexOf("contact") === 0) {
      var name = form.querySelector('[name="name"]').value.trim();
      var codeEl = form.querySelector(".wacrm-country");
      var countryCode = codeEl ? codeEl.dataset.code : cfg.countryCode;
      var phone = normalizePhone(form.querySelector('[name="phone"]').value, countryCode);
      api("", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "session", visitorId: visitorId, name: name,
          phone: phone, countryCode: countryCode, pageUrl: location.href, hp: hp,
          attribution: attribution,
        }),
      }).then(function (res) {
        if (!res.ok || res.data.hasContact === false) {
          // [CUSTOM EDIT] 2026-12-29: only enter chat mode when
          // the server confirms the contact was saved.
          err.textContent = res.data.error === "bad_phone"
            ? "সঠিক phone number দিন"
            : "আবার চেষ্টা করুন";
          return;
        }
        hasContact = true;
        localStorage.setItem(LS_PENDING, JSON.stringify({
          name: name, phone: phone, countryCode: countryCode,
        }));
        form.dataset.mode = "";
        refresh();
      }).catch(function () { err.textContent = "আবার চেষ্টা করুন"; });
      return;
    }
    var ta = form.querySelector('[name="text"]');
    var text = ta.value.trim();
    if (!text && !stagedAttachments.length) return;
    ta.value = "";
    var sendingAttachments = stagedAttachments;
    stagedAttachments = [];
    var stagedEl2 = form.querySelector(".wacrm-chat-staged");
    if (stagedEl2) stagedEl2.textContent = "";
    var pend2 = pendingContact() || {};
    api("", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "message", visitorId: visitorId, text: text,
        name: pend2.name || "", phone: pend2.phone || "",
        countryCode: pend2.countryCode || "",
        attachments: sendingAttachments,
        pageUrl: location.href, hp: hp, attribution: attribution,
      }),
    }).then(function (res) {
      if (res.ok) {
        localStorage.removeItem(LS_PENDING);
        localStorage.setItem(LS_CONTACT, "1");
      } else if (res.data.error === "contact_required") {
        hasContact = false;
        localStorage.removeItem(LS_CONTACT);
        localStorage.removeItem(LS_PENDING);
        form.dataset.mode = "";
      }
      refresh();
    }).catch(function () { err.textContent = "Message যায়নি, আবার চেষ্টা করুন"; });
  });

  btn.addEventListener("click", function () {
    open = !open;
    panel.classList.toggle("wacrm-open", open);
    btn.textContent = open ? "✕" : "💬";
    if (open) {
      refresh();
      pollTimer = setInterval(refresh, 4000);
    } else if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  });

  refresh();
})();
