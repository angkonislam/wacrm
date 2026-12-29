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

  var cfg = { title: "Chat", greeting: "", color: "#14532d", requireContact: true };
  var hasContact = localStorage.getItem(LS_CONTACT) === "1";
  var open = false;
  var pollTimer = null;
  var lastCount = 0;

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
    ".wacrm-chat-send{border:0;border-radius:10px;padding:11px;color:#fff;font-weight:700;cursor:pointer;font-size:14px}",
    ".wacrm-chat-row{display:flex;gap:8px}.wacrm-chat-row textarea{flex:1;resize:none}",
    ".wacrm-chat-hp{position:absolute;left:-9999px;opacity:0;height:0}",
    ".wacrm-chat-err{color:#b91c1c;font-size:12px;min-height:14px}",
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

  function renderMessages(messages) {
    msgsEl.innerHTML = "";
    (messages || []).forEach(function (m) {
      var div = document.createElement("div");
      var mine = m.direction === "inbound";
      div.className = "wacrm-msg " + (mine ? "wacrm-msg-out" : "wacrm-msg-in");
      if (mine) div.style.background = cfg.color;
      div.textContent = m.content_text || "";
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
      if (res.data.hasContact) {
        hasContact = true;
        localStorage.setItem(LS_CONTACT, "1");
      } else if (res.data.requireContact) {
        hasContact = false;
        localStorage.removeItem(LS_CONTACT);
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
    if (form.dataset.mode === (hasContact || !cfg.requireContact ? "chat" : "contact")) return;
    if (hasContact || !cfg.requireContact) {
      form.dataset.mode = "chat";
      form.innerHTML =
        '<input class="wacrm-chat-hp" name="hp" tabindex="-1" autocomplete="off">' +
        '<div class="wacrm-chat-row"><textarea name="text" rows="1" placeholder="Message…"></textarea>' +
        '<button class="wacrm-chat-send" type="submit">➤</button></div>' +
        '<div class="wacrm-chat-err"></div>';
      form.querySelector(".wacrm-chat-send").style.background = cfg.color;
    } else {
      form.dataset.mode = "contact";
      form.innerHTML =
        '<input class="wacrm-chat-hp" name="hp" tabindex="-1" autocomplete="off">' +
        '<input name="name" placeholder="আপনার নাম" autocomplete="name">' +
        '<input name="phone" placeholder="WhatsApp / phone number" autocomplete="tel" inputmode="tel">' +
        '<button class="wacrm-chat-send" type="submit">Chat শুরু করুন</button>' +
        '<div class="wacrm-chat-err"></div>';
      form.querySelector(".wacrm-chat-send").style.background = cfg.color;
    }
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var err = form.querySelector(".wacrm-chat-err");
    err.textContent = "";
    var hp = form.querySelector('[name="hp"]').value;
    if (form.dataset.mode === "contact") {
      var name = form.querySelector('[name="name"]').value.trim();
      var phone = form.querySelector('[name="phone"]').value.trim();
      api("", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "session", visitorId: visitorId, name: name,
          phone: phone, pageUrl: location.href, hp: hp,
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
        localStorage.setItem(LS_CONTACT, "1");
        form.dataset.mode = "";
        refresh();
      }).catch(function () { err.textContent = "আবার চেষ্টা করুন"; });
      return;
    }
    var ta = form.querySelector('[name="text"]');
    var text = ta.value.trim();
    if (!text) return;
    ta.value = "";
    api("", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "message", visitorId: visitorId, text: text,
        pageUrl: location.href, hp: hp, attribution: attribution,
      }),
    }).then(function (res) {
      if (!res.ok && res.data.error === "contact_required") {
        hasContact = false;
        localStorage.removeItem(LS_CONTACT);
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
