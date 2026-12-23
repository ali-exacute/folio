/* Applies the saved appearance before first paint. This file contains no secrets. */
(function () {
  try {
    var saved = JSON.parse(localStorage.getItem('folio.ui.v1') || '{}');
    var pref = saved.theme || 'system';
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-theme', pref === 'system' ? (dark ? 'dark' : 'light') : pref);
    document.documentElement.setAttribute('data-text-size', saved.textSize || 'comfortable');
  } catch (e) {}
})();
