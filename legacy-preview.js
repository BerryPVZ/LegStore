(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.LegacyPreview = factory(root);
}(typeof window !== 'undefined' ? window : this, function (root) {
  'use strict';
  var base = 'https://legacystore.app/api/v1/apps/', requests = {}, serial = 0;
  function safeURL(value) {
    var s = String(value || '');
    return /^https?:\/\/[^\s\/@?#]+(?::\d+)?(?:[/?#][^\s]*)?$/i.test(s) && !/[\\\x00-\x20\x7f]/.test(s) ? s : '';
  }
  function normalize(value) { return String(value || '').replace(/^\s+|\s+$/g, '').toLowerCase(); }
  function identity(app) { return String(app.bundle || app.bundle_id || ''); }
  function matches(app, candidate) {
    var bundle = identity(app), id = app.app_store_id || app.appStoreId;
    if (bundle) return normalize(bundle) === normalize(candidate.bundle_id);
    return !!id && String(id) === String(candidate.app_store_id);
  }
  function transport(url, done) {
    var xhr = new root.XMLHttpRequest();
    xhr.open('GET', url, true); xhr.timeout = 20000;
    xhr.onload = function () {
      if (xhr.status === 404) return done(null, null);
      if (xhr.status < 200 || xhr.status >= 300) return done(new Error('Archive request failed'));
      try { done(null, JSON.parse(xhr.responseText)); } catch (e) { done(e); }
    };
    xhr.onerror = xhr.ontimeout = function () { done(new Error('Archive request failed')); };
    xhr.send();
  }
  function request(url, done) {
    var entry = requests[url];
    if (entry) { if (entry.ready) done(null, entry.value); else entry.wait.push(done); return; }
    entry = requests[url] = { wait: [done] };
    transport(url, function (error, value) {
      var callbacks = entry.wait; entry.wait = [];
      if (error) delete requests[url];
      else { entry.ready = true; entry.value = value; }
      callbacks.forEach(function (callback) { callback(error, value); });
    });
  }
  function load(app, done) {
    var key = identity(app) || app.app_store_id || app.appStoreId;
    if (!key) { done(null, null); return; }
    request(base + encodeURIComponent(key), function (error, data) {
      if (error || !data || !matches(app, data)) { done(error, null); return; }
      var canonical = data.app_store_id || key;
      request(base + encodeURIComponent(canonical) + '/screenshots', function (shotError, shots) {
        done(null, { app: data, sets: screenshotSets(shots), screenshotError: !!shotError });
      });
    });
  }
  function screenshotSets(payload) {
    return (payload && Array.isArray(payload.data) ? payload.data : []).map(function (set) {
      return { version: String(set.version || ''), captured_at: String(set.captured_at || ''), shots: (Array.isArray(set.shots) ? set.shots : []).filter(function (shot) { return safeURL(shot.url); }) };
    }).filter(function (set) { return set.shots.length; }).sort(function (a, b) { return b.captured_at.localeCompare(a.captured_at); });
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function element(doc, tag, className, text) {
    var el = doc.createElement(tag); el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function plainDescription(doc, value) {
    // Parse only in a detached inert template. Never insert API markup into the page.
    var template = doc.createElement('template');
    if (!('content' in template)) return String(value || '');
    template.innerHTML = String(value || '').replace(/<(br|\/p|\/div)\s*\/?\s*>/gi, '\n');
    var content = template.content || template;
    Array.prototype.forEach.call(content.querySelectorAll('script,style,iframe,object'), function (node) { node.parentNode.removeChild(node); });
    function text(node) {
      if (node.nodeType === 3) return node.nodeValue;
      var out = '', child = node.firstChild;
      while (child) { out += text(child); child = child.nextSibling; }
      return out;
    }
    return text(content);
  }
  function render(container, app) {
    var doc = container.ownerDocument, token = ++serial, cancelled = false;
    container._legacyPreviewToken = token;
    function active() { return !cancelled && container._legacyPreviewToken === token; }
    function status(text, kind) {
      clear(container); container.appendChild(element(doc, 'p', 'legacy-preview-status legacy-preview-' + kind, text));
    }
    container.setAttribute('aria-live', 'polite');
    status('Loading archived app preview…', 'loading');
    load(app || {}, function (error, result) {
      if (!active()) return;
      if (error) { status('The LegacyStore preview could not be loaded. Try opening this preview again.', 'error'); return; }
      if (!result) { status('No exact app match is available in LegacyStore.', 'empty'); return; }
      clear(container);
      var data = result.app, versions = Array.isArray(data.versions) ? data.versions : [], selected = 0;
      var section = element(doc, 'section', 'legacy-preview'), details = element(doc, 'dl', 'legacy-preview-facts');
      section.appendChild(element(doc, 'h3', 'legacy-preview-title', data.name || app.title || 'Archived app'));
      function fact(label, value) { if (!value) return; details.appendChild(element(doc, 'dt', '', label)); details.appendChild(element(doc, 'dd', '', String(value))); }
      fact('Developer', data.developer); fact('Category', data.genre); fact('Released', String(data.original_release_date || '').slice(0, 10));
      var preferred = versions.filter(function (v) { return String(v.version) === String(app.version); })[0] || versions[0];
      if (preferred) { fact('Archived version', preferred.version); fact('Requires iOS', preferred.minimum_os_version); fact('Version released', String(preferred.release_date || preferred.estimated_release_date || '').slice(0, 10)); }
      section.appendChild(details);
      section.appendChild(element(doc, 'p', 'legacy-preview-description', plainDescription(doc, data.description || data.description_html) || 'An archived description is not available.'));
      var gallery = element(doc, 'div', 'legacy-preview-gallery');
      function showSet() {
        clear(gallery);
        if (!result.sets.length) { gallery.appendChild(element(doc, 'p', 'legacy-preview-status', result.screenshotError ? 'Archived screenshots could not be loaded.' : 'No archived screenshots are available.')); return; }
        var set = result.sets[selected], controls = element(doc, 'div', 'legacy-preview-controls');
        var label = 'Version ' + (set.version || 'unknown') + (set.captured_at ? ' · Captured ' + set.captured_at.slice(0, 10) : '');
        if (result.sets.length > 1) {
          var previous = element(doc, 'button', 'legacy-preview-prev', 'Previous capture'), next = element(doc, 'button', 'legacy-preview-next', 'Next capture');
          previous.type = next.type = 'button'; previous.disabled = selected === 0; next.disabled = selected === result.sets.length - 1;
          previous.onclick = function () { if (active() && selected > 0) { selected--; showSet(); } };
          next.onclick = function () { if (active() && selected < result.sets.length - 1) { selected++; showSet(); } };
          controls.appendChild(previous); controls.appendChild(element(doc, 'span', 'legacy-preview-capture', label)); controls.appendChild(next);
        } else controls.appendChild(element(doc, 'p', 'legacy-preview-capture', label));
        gallery.appendChild(controls);
        var images = element(doc, 'div', 'legacy-preview-screenshots');
        set.shots.forEach(function (shot, index) {
          var image = element(doc, 'img', 'legacy-preview-screenshot');
          image.setAttribute('loading', 'lazy'); image.setAttribute('decoding', 'async'); image.setAttribute('referrerpolicy', 'no-referrer');
          image.alt = (data.name || 'App') + ' screenshot ' + (index + 1) + ', version ' + (set.version || 'unknown');
          image.src = safeURL(shot.url); image.onerror = function () { if (image.parentNode) image.parentNode.replaceChild(element(doc, 'span', 'legacy-preview-image-error', 'Screenshot unavailable'), image); };
          images.appendChild(image);
        });
        gallery.appendChild(images);
      }
      if (app.version) result.sets.some(function (set, index) { if (set.version === String(app.version)) { selected = index; return true; } return false; });
      showSet(); section.appendChild(gallery);
      var attribution = element(doc, 'a', 'legacy-preview-attribution', 'Preview data and screenshots from LegacyStore');
      attribution.href = 'https://legacystore.app/app/' + encodeURIComponent(data.app_store_id || identity(app));
      attribution.target = '_blank'; attribution.rel = 'noopener noreferrer'; section.appendChild(attribution); container.appendChild(section);
    });
    return { cancel: function () { cancelled = true; } };
  }
  return { render: render, load: load, safeURL: safeURL, normalize: normalize, matches: matches, screenshotSets: screenshotSets };
}));
