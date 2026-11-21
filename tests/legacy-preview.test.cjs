const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');
const source = fs.readFileSync(require.resolve('../legacy-preview.js'), 'utf8');
function setup() {
  const { window } = parseHTML('<html><body><div id="preview"></div></body></html>');
  const pending = [];
  window.XMLHttpRequest = function () {
    this.open = (_, url) => { this.url = url; };
    this.send = () => pending.push(this);
  };
  vm.runInNewContext(source, { window });
  const respond = (value, status = 200) => {
    const xhr = pending.shift(); assert.ok(xhr);
    xhr.status = status; xhr.responseText = JSON.stringify(value); xhr.onload();
  };
  return { api: window.LegacyPreview, pending, respond, document: window.document, container: window.document.getElementById('preview') };
}
const detail = { app_store_id: '123', bundle_id: 'com.example.app', name: 'Example', developer: 'Developer', versions: [{ version: '1', minimum_os_version: '4.0' }] };
test('strict identity and URL normalization', () => {
  const { api } = setup();
  assert.equal(api.normalize(' Com.Example.App '), 'com.example.app');
  assert.ok(api.matches({ bundle: 'COM.EXAMPLE.APP' }, detail));
  assert.equal(api.matches({ title: 'Example' }, detail), false);
  assert.equal(api.matches({ bundle: 'com.other.app', app_store_id: '123' }, detail), false);
  for (const url of ['javascript:alert(1)', '//example.com/a', 'https://user@example.com/a', 'https://example.com\\evil', 'https://example.com/\n']) assert.equal(api.safeURL(url), '');
  assert.equal(api.safeURL('https://example.com/a.png?x=1'), 'https://example.com/a.png?x=1');
});
test('coalesces in-flight requests and caches successes', () => {
  const { api, pending, respond } = setup(); let calls = 0;
  function done(error, result) { assert.ifError(error); assert.equal(result.app.name, 'Example'); calls++; }
  api.load({ bundle: detail.bundle_id }, done); api.load({ bundle: detail.bundle_id }, done);
  assert.equal(pending.length, 1); respond(detail); assert.equal(pending.length, 1);
  respond({ data: [] }); assert.equal(calls, 2);
  api.load({ bundle: detail.bundle_id }, done); assert.equal(calls, 3); assert.equal(pending.length, 0);
});
test('no match and request failure have clear states; errors can retry', () => {
  const { api, pending, respond, container } = setup();
  api.render(container, { bundle: 'com.other.app' }); respond(detail);
  assert.match(container.textContent, /No exact app match/); assert.equal(pending.length, 0);
  api.render(container, { bundle: detail.bundle_id }); respond({}, 503);
  assert.match(container.textContent, /could not be loaded/);
  api.render(container, { bundle: detail.bundle_id }); assert.equal(pending.length, 1);
});
test('renders safe text, lazy screenshots, capture controls and attribution', () => {
  const { api, respond, container } = setup();
  api.render(container, { bundle: detail.bundle_id, version: '1' });
  respond({ ...detail, description_html: '<p>Hello <b>world</b></p><script>alert(1)</script><img src=x onerror=evil()>' });
  respond({ data: [
    { version: '1', captured_at: '2010-01-01', shots: [{ url: 'https://example.com/old.png' }, { url: 'javascript:evil()' }] },
    { version: '2', captured_at: '2011-01-01', shots: [{ url: 'https://example.com/new.png' }] }
  ] });
  assert.match(container.textContent, /Hello world/); assert.doesNotMatch(container.textContent, /alert\(1\)/);
  assert.equal(container.querySelectorAll('script').length, 0);
  assert.equal(container.querySelectorAll('img').length, 1);
  assert.equal(container.querySelector('img').getAttribute('loading'), 'lazy');
  assert.equal(container.querySelector('img').getAttribute('src'), 'https://example.com/old.png');
  container.querySelector('.legacy-preview-prev').onclick();
  assert.equal(container.querySelector('img').getAttribute('src'), 'https://example.com/new.png');
  assert.equal(container.querySelector('a').getAttribute('href'), 'https://legacystore.app/app/123');
});
test('cancelled and superseded renders never replace current content', () => {
  const { api, respond, container } = setup();
  const handle = api.render(container, { bundle: detail.bundle_id }); handle.cancel();
  container.textContent = 'New content'; respond(detail); respond({ data: [] });
  assert.equal(container.textContent, 'New content');
  api.render(container, { bundle: 'com.pending.app' });
  api.render(container, {}); respond({ ...detail, bundle_id: 'com.pending.app' });
  assert.match(container.textContent, /No exact app match/);
});
