/**
 * Install before the inline gtag('config', …) block so automatic page_view /
 * page_location / page_referrer never carry calculator scenario query strings
 * or #s= fragments.
 *
 * gtag('config') normally omits page_location and page_referrer; GA then reads
 * document.location and document.referrer. This bootstrap always supplies
 * sanitized values on config and events, including when those fields are omitted.
 */
(function () {
  "use strict";

  function scrubAnalyticsUrl(raw) {
    try {
      var u = new URL(String(raw || ""), window.location.origin);
      u.search = "";
      if (u.hash && u.hash.indexOf("#s=") === 0) u.hash = "";
      return u.origin + u.pathname;
    } catch (_e) {
      var p = window.location.pathname || "/";
      return (window.location.origin || "") + p;
    }
  }

  function sanitizedPageLocation() {
    return scrubAnalyticsUrl(window.location.href);
  }

  function sanitizedPageReferrer() {
    return document.referrer ? scrubAnalyticsUrl(document.referrer) : "";
  }

  function applySanitizedPageFields(params, force) {
    var copy = params && typeof params === "object" ? params : {};
    if (force || copy.page_location) {
      copy.page_location = scrubAnalyticsUrl(copy.page_location || window.location.href);
    } else if (force) {
      copy.page_location = sanitizedPageLocation();
    }
    if (force || copy.page_referrer) {
      copy.page_referrer = copy.page_referrer
        ? scrubAnalyticsUrl(copy.page_referrer)
        : sanitizedPageReferrer();
    } else if (force) {
      copy.page_referrer = sanitizedPageReferrer();
    }
    if (force) {
      copy.page_location = scrubAnalyticsUrl(copy.page_location || window.location.href);
      copy.page_referrer = copy.page_referrer
        ? scrubAnalyticsUrl(copy.page_referrer)
        : sanitizedPageReferrer();
    }
    return copy;
  }

  function scrubGtagEntry(entry) {
    if (!entry || entry.length === undefined) return entry;
    var cmd = entry[0];
    if (cmd !== "config" && cmd !== "event") return entry;
    var params = entry[2];
    var copy = applySanitizedPageFields(
      params && typeof params === "object" ? params : {},
      true
    );
    var out = { length: Math.max(entry.length, 3) };
    for (var i = 0; i < entry.length; i += 1) {
      out[i] = i === 2 ? copy : entry[i];
    }
    if (entry.length < 3) out[2] = copy;
    return out;
  }

  window.dataLayer = window.dataLayer || [];
  if (!window.dataLayer.__tlmPrivacyPushWrapped) {
    var origPush = window.dataLayer.push.bind(window.dataLayer);
    window.dataLayer.push = function (entry) {
      return origPush(scrubGtagEntry(entry));
    };
    window.dataLayer.__tlmPrivacyPushWrapped = true;
  }

  window.TLM = window.TLM || {};
  window.TLM.scrubAnalyticsUrl = scrubAnalyticsUrl;
  window.TLM.sanitizedPageLocation = sanitizedPageLocation;
  window.TLM.sanitizedPageReferrer = sanitizedPageReferrer;
})();
