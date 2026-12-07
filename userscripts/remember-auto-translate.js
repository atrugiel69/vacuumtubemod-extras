/*
 * VacuumTube Mod Userscript: Remember Auto-Translate Language
 * Repository: atrugiel69/vacuumtubemod-extras
 * File: userscripts/remember-auto-translate.js
 *
 * Remembers the auto-translation caption language (tlang) you last selected
 * in YouTube TV's native Captions menu (persisted in localStorage across
 * videos and restarts), and automatically offers/selects it on subsequent
 * videos.
 *
 * Runs at document-start with zero polling. Pairs well with
 * auto-translate-156.js. (If you already use captions-management.js with
 * explicit languageRules, avoid enabling both scripts at the same time.)
 */

(function () {
  'use strict';

  if (window.__vtmodRememberAutoTranslateLoaded) return;
  window.__vtmodRememberAutoTranslateLoaded = true;

  const CONFIG = {
    // Reinforce the remembered language via the player caption API whenever
    // captions are active on a video (covers cases where YouTube TV ignores
    // defaultCaptionTrackIndex in the player response).
    applyViaPlayerApi: true,

    // Prefer a native subtitle track in your remembered language (when the
    // video already has one) instead of auto-translating into the same language.
    preferNativeMatch: true,

    // Do not overwrite a manual caption track change you make on the current video.
    respectManualOverridePerVideo: true,

    // Log decisions to the console for troubleshooting.
    debug: false,
  };

  const STORAGE_KEY_LANG = 'vtmod_remember_auto_translate_lang';
  const STORAGE_KEY_NAME = 'vtmod_remember_auto_translate_name';
  const LANG_CODE_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/;
  const VERIFY_DELAYS_MS = [350, 1000, 2200];

  let attachedPlayer = null;
  let attachedVideo = null;
  let isApplying = false;

  let currentVideoId = null;
  let manualOverrideVideoId = null;
  let verifyTimers = [];

  function log(...args) {
    if (CONFIG.debug) {
      console.log('[vtmod:remember-auto-translate]', ...args);
    }
  }

  function normLang(code) {
    return typeof code === 'string' ? code.trim().replace(/_/g, '-') : '';
  }

  function baseLang(code) {
    const n = normLang(code).toLowerCase();
    return n ? n.split('-')[0] : '';
  }

  function isValidLangCode(code) {
    const n = normLang(code);
    return !!n && LANG_CODE_RE.test(n);
  }

  function loadSavedLang() {
    try {
      const code = normLang(window.localStorage.getItem(STORAGE_KEY_LANG) || '');
      return isValidLangCode(code) ? code : '';
    } catch (_) {
      return '';
    }
  }

  function loadSavedName() {
    try {
      return String(window.localStorage.getItem(STORAGE_KEY_NAME) || '').trim();
    } catch (_) {
      return '';
    }
  }

  function saveLang(code, displayName) {
    const clean = normLang(code);
    if (!isValidLangCode(clean)) return false;
    const prev = loadSavedLang();
    try {
      window.localStorage.setItem(STORAGE_KEY_LANG, clean);
      if (displayName && typeof displayName === 'string') {
        window.localStorage.setItem(STORAGE_KEY_NAME, displayName.trim());
      } else if (prev.toLowerCase() !== clean.toLowerCase()) {
        window.localStorage.removeItem(STORAGE_KEY_NAME);
      }
    } catch (_) {
      // Ignore storage errors
    }
    if (prev.toLowerCase() !== clean.toLowerCase()) {
      log(`Saved auto-translate language: ${clean}${displayName ? ' (' + displayName + ')' : ''}`);
      return true;
    }
    return false;
  }

  function resolveLanguageName(code, translationLanguages) {
    const targetLower = normLang(code).toLowerCase();
    const targetBase = baseLang(code);

    if (Array.isArray(translationLanguages)) {
      const exact = translationLanguages.find(
        (l) => l && typeof l.languageCode === 'string' && normLang(l.languageCode).toLowerCase() === targetLower
      );
      const match =
        exact ||
        translationLanguages.find(
          (l) => l && typeof l.languageCode === 'string' && baseLang(l.languageCode) === targetBase
        );
      if (match) {
        const ln = match.languageName;
        if (typeof ln === 'string' && ln.trim()) return ln.trim();
        if (ln && typeof ln.simpleText === 'string' && ln.simpleText.trim()) {
          return ln.simpleText.trim();
        }
        if (ln && Array.isArray(ln.runs)) {
          const joined = ln.runs.map((r) => (r && typeof r.text === 'string' ? r.text : '')).join('').trim();
          if (joined) return joined;
        }
      }
    }

    const savedCode = loadSavedLang();
    if (savedCode && savedCode.toLowerCase() === targetLower) {
      const savedName = loadSavedName();
      if (savedName) return savedName;
    }

    try {
      if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
        const dn = new Intl.DisplayNames(['en'], { type: 'language' });
        const resolved = dn.of(code);
        if (resolved && resolved.toLowerCase() !== targetLower) return resolved;
      }
    } catch (_) {
      // Ignore invalid tag errors
    }

    return code;
  }

  function isAsrTrack(track) {
    if (!track || typeof track !== 'object') return false;
    if (track.kind === 'asr') return true;
    if (typeof track.vssId === 'string' && track.vssId.startsWith('a.')) return true;
    if (typeof track.vss_id === 'string' && track.vss_id.startsWith('a.')) return true;
    return false;
  }

  function captureTlangFromUrl(rawUrl) {
    if (!rawUrl) return;
    const urlStr = typeof rawUrl === 'string' ? rawUrl : rawUrl.url || '';
    if (!urlStr || !urlStr.includes('timedtext')) return;

    try {
      const parsed = new URL(urlStr, window.location.origin);
      const tlang = normLang(parsed.searchParams.get('tlang') || '');
      if (isValidLangCode(tlang)) {
        const player = attachedPlayer || findPlayer();
        const transList = getTranslationLanguages(player);
        const name = resolveLanguageName(tlang, transList);
        saveLang(tlang, name);
      }
    } catch (_) {
      // Ignore malformed URLs
    }
  }

  // --- 1. Capture tlang from outgoing timedtext requests (XHR + fetch) ---

  if (window.XMLHttpRequest && !window.XMLHttpRequest.prototype.open.__vtmodRememberTlangHooked) {
    const origOpen = window.XMLHttpRequest.prototype.open;
    const wrappedOpen = function (method, url) {
      try {
        captureTlangFromUrl(url);
      } catch (_) {
        // Ignore
      }
      return origOpen.apply(this, arguments);
    };
    wrappedOpen.__vtmodRememberTlangHooked = true;
    window.XMLHttpRequest.prototype.open = wrappedOpen;
  }

  if (typeof window.fetch === 'function' && !window.fetch.__vtmodRememberTlangHooked) {
    const origFetch = window.fetch;
    const wrappedFetch = function (input) {
      try {
        captureTlangFromUrl(input);
      } catch (_) {
        // Ignore
      }
      return origFetch.apply(this, arguments);
    };
    wrappedFetch.__vtmodRememberTlangHooked = true;
    window.fetch = wrappedFetch;
  }

  // --- 2. Inject/select remembered translated track in playerResponses ---

  function injectRememberedTrack(renderer, lang) {
    const tracks = renderer && renderer.captionTracks;
    if (!Array.isArray(tracks) || tracks.length === 0) return false;

    const targetLower = normLang(lang).toLowerCase();
    const targetBase = baseLang(lang);

    let index = -1;

    if (CONFIG.preferNativeMatch) {
      // Prefer manual native track matching target language
      index = tracks.findIndex(
        (t) =>
          t &&
          !isAsrTrack(t) &&
          !/[?&]tlang=/.test(t.baseUrl || '') &&
          normLang(t.languageCode).toLowerCase() === targetLower
      );
      if (index < 0) {
        index = tracks.findIndex(
          (t) =>
            t &&
            !isAsrTrack(t) &&
            !/[?&]tlang=/.test(t.baseUrl || '') &&
            baseLang(t.languageCode) === targetBase
        );
      }
      // Next, ASR native track matching target language
      if (index < 0) {
        index = tracks.findIndex(
          (t) =>
            t &&
            !/[?&]tlang=/.test(t.baseUrl || '') &&
            baseLang(t.languageCode) === targetBase
        );
      }
    }

    // Check if a synthetic translated track for this language already exists
    if (index < 0) {
      index = tracks.findIndex(
        (t) =>
          t &&
          /[?&]tlang=/.test(t.baseUrl || '') &&
          normLang(t.languageCode).toLowerCase() === targetLower
      );
    }

    // Otherwise append a synthetic auto-translated track from the best translatable source
    if (index < 0) {
      const source =
        tracks.find((t) => t && !isAsrTrack(t) && t.baseUrl && t.isTranslatable !== false) ||
        tracks.find((t) => t && t.baseUrl && t.isTranslatable !== false);
      if (!source) return false;

      const cleanBaseUrl = String(source.baseUrl)
        .replace(/([?&])tlang=[^&]*&?/g, '$1')
        .replace(/[?&]$/, '');
      const sep = cleanBaseUrl.includes('?') ? '&' : '?';
      const displayName = resolveLanguageName(lang, renderer.translationLanguages);

      tracks.push({
        ...source,
        baseUrl: `${cleanBaseUrl}${sep}tlang=${encodeURIComponent(lang)}`,
        name: { simpleText: `${displayName} (auto-translated)` },
        languageCode: lang,
        vssId: `.${lang}`,
        isTranslatable: false,
      });
      index = tracks.length - 1;
    }

    if (Array.isArray(renderer.audioTracks)) {
      for (const audio of renderer.audioTracks) {
        if (!audio || typeof audio !== 'object') continue;
        if (!Array.isArray(audio.captionTrackIndices)) {
          audio.captionTrackIndices = [];
        }
        if (!audio.captionTrackIndices.includes(index)) {
          audio.captionTrackIndices.push(index);
        }
        audio.defaultCaptionTrackIndex = index;
      }
    }

    return true;
  }

  function patchPlayerPayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
    const savedLang = loadSavedLang();
    if (!savedLang) return;

    const sources = [];
    if (payload.captions) sources.push(payload);
    if (payload.playerResponse && payload.playerResponse.captions) {
      sources.push(payload.playerResponse);
    }

    let patched = false;
    for (const source of sources) {
      const renderer = source.captions && source.captions.playerCaptionsTracklistRenderer;
      if (renderer && injectRememberedTrack(renderer, savedLang)) {
        patched = true;
      }
    }

    if (patched) {
      log(`Injected/selected remembered track (${savedLang}) in playerResponse`);
    }
  }

  const origJsonParse = JSON.parse;
  if (typeof origJsonParse === 'function' && !origJsonParse.__vtmodRememberAutoTranslateHooked) {
    const wrappedParse = function () {
      const result = origJsonParse.apply(this, arguments);
      if (
        result &&
        typeof result === 'object' &&
        (result.captions || (result.playerResponse && result.playerResponse.captions))
      ) {
        try {
          patchPlayerPayload(result);
        } catch (err) {
          log('JSON.parse patch skipped:', err);
        }
      }
      return result;
    };
    wrappedParse.__vtmodRememberAutoTranslateHooked = true;
    if (origJsonParse.__vtRawParse) {
      Object.defineProperty(wrappedParse, '__vtRawParse', {
        value: origJsonParse.__vtRawParse,
      });
    }
    JSON.parse = wrappedParse;
  }

  if (
    typeof window.Response === 'function' &&
    window.Response.prototype &&
    typeof window.Response.prototype.json === 'function' &&
    !window.Response.prototype.json.__vtmodRememberAutoTranslateHooked
  ) {
    const origResponseJson = window.Response.prototype.json;
    const wrappedResponseJson = function () {
      return origResponseJson.apply(this, arguments).then((result) => {
        if (
          result &&
          typeof result === 'object' &&
          (result.captions || (result.playerResponse && result.playerResponse.captions))
        ) {
          try {
            patchPlayerPayload(result);
          } catch (err) {
            log('Response.json patch skipped:', err);
          }
        }
        return result;
      });
    };
    wrappedResponseJson.__vtmodRememberAutoTranslateHooked = true;
    window.Response.prototype.json = wrappedResponseJson;
  }

  // --- 3. Player API reinforcement (when captions are active) ---

  function findPlayer() {
    return (
      document.querySelector('.html5-video-player') ||
      document.getElementById('ytlr-player__player-container-player') ||
      document.getElementById('movie_player')
    );
  }

  function findVideo(player) {
    return (player && player.querySelector('video')) || document.querySelector('video');
  }

  function isWatchRoute() {
    const hash = String(window.location.hash || '');
    return hash.startsWith('#/watch') || window.location.pathname === '/watch';
  }

  function isAdPlaying(player) {
    try {
      if (typeof player.getAdState === 'function' && player.getAdState() === 1) return true;
      if (player.classList && player.classList.contains('ad-showing')) return true;
    } catch (_) {
      // Ignore
    }
    return false;
  }

  function getActiveVideoId(player) {
    if (!player || !isWatchRoute()) return null;
    try {
      const data = typeof player.getVideoData === 'function' ? player.getVideoData() : null;
      if (data && data.video_id) return data.video_id;
    } catch (_) {
      // Ignore
    }
    return null;
  }

  function getCurrentTrack(player) {
    try {
      if (player && typeof player.getOption === 'function') {
        return player.getOption('captions', 'track');
      }
    } catch (_) {
      // Ignore
    }
    return null;
  }

  function hasActiveTrack(track) {
    return !!(track && typeof track === 'object' && isValidLangCode(track.languageCode));
  }

  function getTranslationLanguages(player) {
    try {
      if (player && typeof player.getOption === 'function') {
        const list = player.getOption('captions', 'translationLanguages');
        if (Array.isArray(list) && list.length > 0) return list;
      }
    } catch (_) {
      // Ignore
    }
    try {
      if (player && typeof player.getPlayerResponse === 'function') {
        const resp = player.getPlayerResponse();
        const langs =
          resp &&
          resp.captions &&
          resp.captions.playerCaptionsTracklistRenderer &&
          resp.captions.playerCaptionsTracklistRenderer.translationLanguages;
        if (Array.isArray(langs) && langs.length > 0) return langs;
      }
    } catch (_) {
      // Ignore
    }
    return [];
  }

  function getTracklist(player) {
    try {
      if (player && typeof player.getOption === 'function') {
        const list = player.getOption('captions', 'tracklist');
        if (Array.isArray(list) && list.length > 0) return list;
      }
    } catch (_) {
      // Ignore
    }
    return [];
  }

  function trackMatchesSavedLang(track, savedLang) {
    if (!hasActiveTrack(track) || !savedLang) return false;
    const savedBase = baseLang(savedLang);
    const transCode =
      track.translationLanguage && track.translationLanguage.languageCode
        ? track.translationLanguage.languageCode
        : '';
    if (transCode) {
      return baseLang(transCode) === savedBase;
    }
    return baseLang(track.languageCode) === savedBase;
  }

  function clearVerifyTimers() {
    for (const id of verifyTimers) window.clearTimeout(id);
    verifyTimers = [];
  }

  function resetVideoState() {
    currentVideoId = null;
    manualOverrideVideoId = null;
    clearVerifyTimers();
  }

  function applyRememberedToActiveTrack(player, reason) {
    if (!CONFIG.applyViaPlayerApi || !player || isApplying || !isWatchRoute() || isAdPlaying(player)) {
      return;
    }

    const savedLang = loadSavedLang();
    if (!savedLang) return;

    const vid = getActiveVideoId(player);
    if (!vid) return;

    if (vid !== currentVideoId) {
      currentVideoId = vid;
      manualOverrideVideoId = null;
      clearVerifyTimers();
    }

    if (CONFIG.respectManualOverridePerVideo && manualOverrideVideoId === vid) return;

    const curr = getCurrentTrack(player);
    // Only reinforce when captions are actually ON (never force captions ON if disabled)
    if (!hasActiveTrack(curr)) return;
    if (trackMatchesSavedLang(curr, savedLang)) return;

    const tracklist = getTracklist(player);
    if (tracklist.length === 0) return;

    const savedLower = normLang(savedLang).toLowerCase();
    const savedBase = baseLang(savedLang);

    let payload = null;

    if (CONFIG.preferNativeMatch) {
      const nativeExact = tracklist.find(
        (t) => t && !isAsrTrack(t) && normLang(t.languageCode).toLowerCase() === savedLower
      );
      const nativeBase =
        nativeExact ||
        tracklist.find((t) => t && !isAsrTrack(t) && baseLang(t.languageCode) === savedBase) ||
        tracklist.find((t) => t && baseLang(t.languageCode) === savedBase);
      if (nativeBase) {
        payload = { ...nativeBase, translationLanguage: null };
      }
    }

    if (!payload) {
      const source =
        tracklist.find(
          (t) =>
            t &&
            !isAsrTrack(t) &&
            isValidLangCode(t.languageCode) &&
            t.is_translateable !== false &&
            t.isTranslatable !== false
        ) ||
        tracklist.find(
          (t) =>
            t &&
            isValidLangCode(t.languageCode) &&
            t.is_translateable !== false &&
            t.isTranslatable !== false
        );
      if (!source) return;

      const transList = getTranslationLanguages(player);
      const displayName = resolveLanguageName(savedLang, transList);
      payload = {
        ...source,
        translationLanguage: {
          languageCode: savedLang,
          languageName: displayName,
        },
      };
    }

    isApplying = true;
    try {
      player.setOption('captions', 'track', payload);
      log(`[${reason}] Applied remembered language (${savedLang}) on ${vid}`);
    } catch (err) {
      log('Failed applying remembered language:', err);
    } finally {
      isApplying = false;
    }
  }

  function scheduleVerifyPasses(player, vid) {
    clearVerifyTimers();
    for (const delay of VERIFY_DELAYS_MS) {
      const id = window.setTimeout(() => {
        if (getActiveVideoId(player) !== vid) return;
        applyRememberedToActiveTrack(player, `verify-${delay}ms`);
      }, delay);
      verifyTimers.push(id);
    }
  }

  function wrapPlayerSetOption(player) {
    if (!player || typeof player.setOption !== 'function' || player.__vtmodRememberTlangWrapped) {
      return;
    }
    const origSetOption = player.setOption;
    player.setOption = function (module, option, value) {
      const result = origSetOption.apply(this, arguments);
      if (module === 'captions' && option === 'track' && !isApplying) {
        const curr = getCurrentTrack(player) || value;
        const tCode =
          curr && curr.translationLanguage && curr.translationLanguage.languageCode
            ? normLang(curr.translationLanguage.languageCode)
            : '';
        if (isValidLangCode(tCode)) {
          const tName =
            (curr.translationLanguage && curr.translationLanguage.languageName) ||
            resolveLanguageName(tCode, getTranslationLanguages(player));
          saveLang(tCode, tName);
          manualOverrideVideoId = null;
        } else if (hasActiveTrack(curr) && currentVideoId) {
          const savedLang = loadSavedLang();
          if (savedLang && !trackMatchesSavedLang(curr, savedLang)) {
            manualOverrideVideoId = currentVideoId;
          }
        }
      }
      return result;
    };
    player.__vtmodRememberTlangWrapped = true;
  }

  function bindVideoElement(video) {
    if (!video || video === attachedVideo) return;
    attachedVideo = video;

    video.addEventListener('timeupdate', () => {
      if (!isWatchRoute()) {
        if (currentVideoId !== null) resetVideoState();
        return;
      }
      if (video.paused || video.seeking || video.readyState < 3 || video.currentTime <= 0.2) {
        return;
      }
      const player = attachedPlayer || findPlayer();
      if (!player) return;
      const vid = getActiveVideoId(player);
      if (vid && vid !== currentVideoId) {
        applyRememberedToActiveTrack(player, 'timeupdate');
        scheduleVerifyPasses(player, vid);
      }
    });
  }

  function attachToPlayer(player) {
    if (!player || player === attachedPlayer) return;
    if (typeof player.getOption !== 'function' || typeof player.setOption !== 'function') return;

    attachedPlayer = player;
    wrapPlayerSetOption(player);

    const video = findVideo(player);
    if (video) bindVideoElement(video);

    if (typeof player.addEventListener === 'function') {
      player.addEventListener('onStateChange', (state) => {
        if (state === -1 || state === 0) {
          resetVideoState();
        } else if (state === 1) {
          const vid = getActiveVideoId(player);
          if (vid) {
            applyRememberedToActiveTrack(player, 'state-playing');
            scheduleVerifyPasses(player, vid);
          }
        }
      });

      player.addEventListener('onApiChange', () => {
        if (!isApplying) {
          applyRememberedToActiveTrack(player, 'onApiChange');
        }
      });
    }
  }

  function checkForPlayer() {
    const player = findPlayer();
    if (player && player !== attachedPlayer) {
      attachToPlayer(player);
    }
    const video = findVideo(player);
    if (video && video !== attachedVideo) {
      bindVideoElement(video);
    }
  }

  window.addEventListener('hashchange', () => {
    if (!isWatchRoute()) resetVideoState();
  });

  const observer = new MutationObserver(checkForPlayer);
  function startObserver() {
    checkForPlayer();
    const target = document.documentElement || document.body;
    if (target) observer.observe(target, { childList: true, subtree: true });
  }

  if (document.documentElement) {
    startObserver();
  } else {
    window.addEventListener('DOMContentLoaded', startObserver, { once: true });
  }
})();
