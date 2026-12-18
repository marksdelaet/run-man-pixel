/*
 * RUNMAN PIXEL — мост между Rust/wasm и браузером.
 *
 * miniquad_add_plugin добавляет в importObject.env функции, которые Rust
 * импортирует через extern "C":
 *   mobile_vibrate, mobile_haptics_available, mobile_is_touch,
 *   mobile_settings_load, mobile_settings_save, mobile_boot_done.
 *
 * Здесь же регистрируется service worker и настраивается iOS-обвязка.
 */
(function () {
  "use strict";

  var STORAGE_KEY = "runmanpixel.settings.v1";
  var LAYOUT_KEY = "runmanpixel.layout.v1";
  var ua = navigator.userAgent || "";
  var touchCapable =
    (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
    (navigator.maxTouchPoints || 0) > 0 ||
    /iPhone|iPad|iPod|Android/i.test(ua);

  // WebKit (Safari/iOS) не реализует Vibration API. Firefox для Android
  // убрал его в 129-й версии, а на десктопе мотора обычно нет — поэтому
  // реально рассчитываем только на Chromium/Android и проверяем функцию.
  var isAndroid = /Android/i.test(ua);
  var canVibrate = isAndroid && typeof navigator.vibrate === "function";
  var lastVibration = 0;
  var patterns = [
    8,            // Tap
    12,           // Jump
    18,           // Land
    28,           // HeavyLand
    15,           // Dash
    10,           // Slide
    [40, 50, 90]  // Death
  ];

  function vibrate(kind) {
    if (!canVibrate) return;
    var now = performance.now();
    // Не дёргаем мотор каждый кадр, если событие повторилось.
    if (now - lastVibration < 30) return;
    lastVibration = now;
    try {
      navigator.vibrate(patterns[kind] || 10);
    } catch (_) {
      // Некоторые браузеры бросают исключение без user activation.
    }
  }

  function loadSettings() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw === null) return -1;
      var value = parseInt(raw, 10);
      return isFinite(value) ? value | 0 : -1;
    } catch (_) {
      return -1;
    }
  }

  function saveSettings(bits) {
    try {
      localStorage.setItem(STORAGE_KEY, String(bits >>> 0));
    } catch (_) {
      // Приватный режим Safari может запрещать localStorage.
    }
  }

  // Раскладка кнопок: шесть u32-слов (x, y, радиус*2 на контрол).
  // Храним компактно, чтобы не тащить JSON-парсер в wasm.
  var layoutWords = (function () {
    try {
      var raw = localStorage.getItem(LAYOUT_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  })();

  function layoutLoad(index) {
    var value = layoutWords[index];
    return typeof value === "number" ? value | 0 : -1;
  }

  function layoutSave(index, value) {
    layoutWords[index] = value >>> 0;
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layoutWords));
    } catch (_) {
      // Приватный режим Safari может запрещать localStorage.
    }
  }

  function bootDone() {
    var el = document.getElementById("boot");
    if (!el) return;
    el.classList.add("is-done");
    window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 420);
  }

  miniquad_add_plugin({
    name: "runman_mobile",
    version: 2,
    register_plugin: function (importObject) {
      importObject.env.mobile_vibrate = vibrate;
      importObject.env.mobile_haptics_available = function () {
        return canVibrate ? 1 : 0;
      };
      importObject.env.mobile_is_touch = function () {
        return touchCapable ? 1 : 0;
      };
      importObject.env.mobile_settings_load = loadSettings;
      importObject.env.mobile_settings_save = saveSettings;
      importObject.env.mobile_layout_load = layoutLoad;
      importObject.env.mobile_layout_save = layoutSave;
      importObject.env.mobile_boot_done = bootDone;
    }
  });

  // Просим браузер не вытеснять офлайн-кеш и localStorage при нехватке места.
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(function () {});
  }

  // PWA: service worker работает только на secure origin.
  // localhost считается secure, а http://192.168.x.x — нет.
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      var secure =
        location.protocol === "https:" ||
        location.hostname === "localhost" ||
        location.hostname === "127.0.0.1";
      if (secure) {
        navigator.serviceWorker.register("./sw.js").catch(function () {
          // Офлайн-режим просто не включится, игра продолжит работать.
        });
      }
    });
  }

  // Портретная подсказка: её можно закрыть, чтобы играть как есть.
  var rotatePlay = document.getElementById("rotate-play");
  if (rotatePlay) {
    rotatePlay.addEventListener("click", function () {
      document.body.classList.add("rotate-ok");
    });
  }

  // iOS Safari: убираем жесты страницы, которые конфликтуют с canvas.
  document.addEventListener("gesturestart", function (e) {
    e.preventDefault();
  }, { passive: false });
  document.addEventListener("contextmenu", function (e) {
    e.preventDefault();
  });
  document.addEventListener("dblclick", function (e) {
    e.preventDefault();
  }, { passive: false });

  // В standalone-режиме canvas иногда теряет фокус после сворачивания.
  function focusCanvas() {
    var canvas = document.getElementById("glcanvas");
    if (!canvas || document.activeElement === canvas) return;
    try {
      canvas.focus({ preventScroll: true });
    } catch (_) {
      canvas.focus();
    }
  }

  window.addEventListener("pageshow", focusCanvas);
  window.setTimeout(focusCanvas, 300);
})();
