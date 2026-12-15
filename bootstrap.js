/*
 * CITY DRIVE boot controller — Alpha 1.2.2 (3D-only)
 * Chooses one complete Three.js source, installs one import map, and starts
 * the Three.js module entry point. Failures are reported instead of switching
 * to a separate 2D game mode.
 */
(function () {
  'use strict';

  const VERSION = '1.2.2-handbrake-drift-v1';
  const PROVIDERS = [
    { name: 'jsDelivr', base: 'https://cdn.jsdelivr.net/npm/three@0.169.0' },
    { name: 'unpkg', base: 'https://unpkg.com/three@0.169.0' },
    { name: 'GitHub Raw', base: 'https://raw.githubusercontent.com/mrdoob/three.js/r169' }
  ];
  const REQUIRED_MODULES = [
    '/build/three.module.js',
    '/examples/jsm/loaders/GLTFLoader.js',
    '/examples/jsm/loaders/RGBELoader.js',
    '/examples/jsm/utils/BufferGeometryUtils.js'
  ];
  const byId = (id) => document.getElementById(id);

  function updateLoading(message) {
    const target = byId('loading-copy');
    if (target) target.textContent = message;
  }

  function showFatalError(message) {
    byId('loading')?.classList.add('done');
    byId('error-message')?.classList.remove('hidden');
    const details = byId('error-details');
    if (details) details.textContent = String(message || 'بازی سه‌بعدی اجرا نشد.');
  }

  // The Three.js game uses this handler for graphics/runtime failures as well.
  window.CITY_DRIVE_SHOW_ERROR = showFatalError;

  async function checkUrl(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    try {
      let response = await fetch(url, {
        method: 'HEAD',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal
      });

      // Some mirrors/proxies reject HEAD. Try a tiny ranged GET before failing.
      if (!response.ok) {
        const headStatus = response.status;
        response = await fetch(url, {
          method: 'GET',
          headers: { Range: 'bytes=0-1023' },
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal
        });
        if (!response.ok) throw new Error(`HEAD ${headStatus}; GET HTTP ${response.status}`);
        try { await response.body?.cancel(); } catch (_) { /* no-op */ }
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async function chooseProvider() {
    const failures = [];
    for (const provider of PROVIDERS) {
      try {
        updateLoading(`در حال بررسی ${provider.name} و فایل‌های موتور سه‌بعدی...`);
        await Promise.all(REQUIRED_MODULES.map((path) => checkUrl(provider.base + path)));
        return provider;
      } catch (error) {
        failures.push(`${provider.name}: ${error?.message || error}`);
      }
    }
    throw new Error('هیچ‌یک از سه منبع Three.js در دسترس نبودند. ' + failures.join(' | '));
  }

  async function start() {
    try {
      if (!HTMLScriptElement.supports || !HTMLScriptElement.supports('importmap')) {
        throw new Error('مرورگر از Import Maps پشتیبانی نمی‌کند. برای اجرای نسخهٔ سه‌بعدی از Chrome، Edge یا Firefox جدید استفاده کن.');
      }

      const provider = await chooseProvider();
      const importMap = document.createElement('script');
      importMap.type = 'importmap';
      importMap.textContent = JSON.stringify({
        imports: {
          three: `${provider.base}/build/three.module.js`,
          'three/addons/': `${provider.base}/examples/jsm/`
        }
      });
      document.head.appendChild(importMap);

      window.CITY_DRIVE_THREE_BASE = provider.base;
      window.CITY_DRIVE_THREE_PROVIDER = provider.name;
      updateLoading(`موتور سه‌بعدی از ${provider.name} آماده شد؛ در حال بارگذاری شهر...`);

      const gameScript = document.createElement('script');
      gameScript.type = 'module';
      gameScript.src = `game.js?v=${VERSION}`;
      gameScript.onerror = () => showFatalError(
        `ماژول‌های Three.js از ${provider.name} اجرا نشدند. اتصال اینترنت و دسترسی مرورگر به CDN را بررسی کن و دوباره تلاش کن.`
      );
      document.body.appendChild(gameScript);
    } catch (error) {
      console.error('CITY DRIVE 3D startup unavailable:', error);
      showFatalError(error?.message || String(error));
    }
  }

  start();
})();
