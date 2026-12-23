/* Applies the saved appearance before first paint. This file contains no secrets. */
(function () {
  try {
    if (window.top !== window.self) window.top.location.href = window.location.href;
  } catch (e) {}
  try {
    var saved = JSON.parse(localStorage.getItem('folio.ui.v1') || '{}');
    var pref = saved.theme || 'system';
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-theme', pref === 'system' ? (dark ? 'dark' : 'light') : pref);
    document.documentElement.setAttribute('data-text-size', saved.textSize || 'comfortable');
    document.documentElement.setAttribute('data-transparency', saved.reduceTransparency ? 'reduce' : 'auto');
  } catch (e) {}
})();
