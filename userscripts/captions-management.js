/*
 * VacuumTube Mod Userscript: Captions Management (On/Off & Language Rules)
 * Repository: atrugiel69/vacuumtubemod-extras
 * File: userscripts/captions-management.js
 *
 * Remembers your captions ON/OFF preference across videos and app restarts,
 * and automatically selects caption tracks based on the video's spoken language
 * using configurable rules (with optional auto-translate fallback).
 */

(function () {
  'use strict';

  if (window.__vtmodCaptionsManagementLoaded) return;
  window.__vtmodCaptionsManagementLoaded = true;

  const CONFIG = {
    // Remember whether captions were turned ON or OFF across videos and restarts.
    // Set to false to always enable captions whenever a matching rule exists.
    rememberOnOff: true,

    // Default captions state on first run (before any preference is saved).
    defaultEnabled: false,

    // Caption language rules keyed by spoken/audio language (ISO 639-1: 'en', 'de', 'fr', 'es', 'it', etc.).
    // Value: ordered list of preferred caption languages (first match wins), or ['off'] to disable.
    // Use '*' as the fallback rule for all other spoken languages.
    // Example: uncomment line 32 (de: ['de']) to show German subtitles for German-audio videos
    // (instead of falling back to '*' -> English).
    languageRules: {
      en: ['en'],
//    de: ['de'],
//    fr: ['fr'],
//    es: ['es'],
//    it: ['it'],
      '*': ['en'],
    },

    // Prefer manually created captions over auto-generated (ASR) captions
    // when both exist for the same preferred language.
    preferManualOverAuto: true,

    // If no native caption track matches your preferred language for a video,
    // fall back to YouTube's auto-translate into your first preferred language
    // whenever a translatable source track exists.
    allowAutoTranslateFallback: true,

    // Do not overwrite manual caption changes you make during the current video.
    respectManualOverridePerVideo: true,

    // Log decisions to the console for troubleshooting.
    debug: false,
  };

  const STORAGE_KEY = 'vtmod_captions_enabled';
  const VERIFY_DELAYS_MS = [300, 900, 2000, 3500];
  const TRACKLIST_RETRY_DELAYS_MS = [300, 800, 1600];
  const INVALID_LANG_CODES = new Set([
    'und',
    'zxx',
    'mul',
    'mis',
    'art',
    'auto',
    'off',
    'none',
    'default',
    'unknown',
  ]);
  const LANG_CODE_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;
  const STARTUP_STABILIZE_MS = 2000;
  const SEEK_STABILIZE_MS = 800;
  const TOGGLE_ON_STABILIZE_MS = 3600;
  const TEARDOWN_GUARD_MS = 200;
  const SYNC_UI_EVENT_RE =
    /^(keydown|keyup|keypress|click|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend)$/;

  let attachedPlayer = null;
  let attachedVideo = null;
  let isApplying = false;

  let currentVideoId = null;
  let initialApplyDoneForVideoId = null;
  let manualOverrideVideoId = null;
  let stabilizeUntil = 0;
  let lastKnownSig = null;

  let verifyTimers = [];
  let retryTimer = null;
  let retryAttempt = 0;
  let postSeekTimer = null;
  let pendingOffSaveTimer = null;

  function log(...args) {
    if (CONFIG.debug) {
      console.log('[vtmod:captions-management]', ...args);
    }
  }

  function normLang(code) {
    return typeof code === 'string' ? code.trim().toLowerCase().replace(/_/g, '-') : '';
  }

  function baseLang(code) {
    const n = normLang(code);
    return n ? n.split('-')[0] : '';
  }

  function isValidLangCode(code) {
    const n = normLang(code);
    if (!n || INVALID_LANG_CODES.has(n)) return false;
    const base = n.split('-')[0];
    if (INVALID_LANG_CODES.has(base)) return false;
    return LANG_CODE_RE.test(n);
  }

  function extractLangFromAudioTrackId(id) {
    if (typeof id !== 'string' || !id) return '';
    // Typical YouTube audioTrack.id format: "en.4", "it.4", "pt-BR.4"
    const head = normLang(id.split('.')[0]);
    return isValidLangCode(head) ? head : '';
  }

  function loadSavedEnabled() {
    if (!CONFIG.rememberOnOff) return CONFIG.defaultEnabled;
    try {
      const val = window.localStorage.getItem(STORAGE_KEY);
      if (val === '1') return true;
      if (val === '0') return false;
    } catch (_) {
      // Ignore storage errors
    }
    return CONFIG.defaultEnabled;
  }

  function saveEnabled(enabled) {
    if (!CONFIG.rememberOnOff) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
    } catch (_) {
      // Ignore storage errors
    }
  }

  function hasActiveTrack(track) {
    return !!(track && typeof track === 'object' && isValidLangCode(track.languageCode));
  }

  function getTrackSig(track) {
    if (!hasActiveTrack(track)) return 'OFF';
    const lang = normLang(track.languageCode);
    const vss = track.vssId || track.vss_id || '';
    const tlang =
      track.translationLanguage && track.translationLanguage.languageCode
        ? normLang(track.translationLanguage.languageCode)
        : '';
    return `${lang}|${vss}|${tlang}`;
  }

  function isAsrTrack(track) {
    if (!track || typeof track !== 'object') return false;
    if (track.kind === 'asr') return true;
    if (typeof track.vssId === 'string' && track.vssId.startsWith('a.')) return true;
    if (typeof track.vss_id === 'string' && track.vss_id.startsWith('a.')) return true;
    return false;
  }

  function isWatchRoute() {
    const hash = String(window.location.hash || '');
    if (hash.startsWith('#/watch')) return true;
    if (window.location.pathname === '/watch') return true;
    return false;
  }

  function getUrlVideoId() {
    const hash = String(window.location.hash || '');
    const qIdx = hash.indexOf('?');
    if (qIdx !== -1) {
      try {
        const params = new URLSearchParams(hash.slice(qIdx + 1));
        const v = params.get('v');
        if (v) return v;
      } catch (_) {
        // Ignore
      }
    }
    if (window.location.search) {
      try {
        const params = new URLSearchParams(window.location.search);
        const v = params.get('v');
        if (v) return v;
      } catch (_) {
        // Ignore
      }
    }
    return null;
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

  function getActiveWatchVideoId(player) {
    if (!player || !isWatchRoute()) return null;
    const urlVid = getUrlVideoId();
    let playerVid = null;
    try {
      if (typeof player.getVideoData === 'function') {
        const data = player.getVideoData();
        if (data && data.video_id) playerVid = data.video_id;
      }
    } catch (_) {
      // Ignore
    }
    // Wait if YouTube TV's SPA URL and player instance disagree during a transition
    if (urlVid && playerVid && urlVid !== playerVid) return null;
    return playerVid || urlVid || null;
  }

  function getValidatedPlayerResponse(player, videoId) {
    try {
      if (typeof player.getPlayerResponse === 'function') {
        const resp = player.getPlayerResponse();
        const respVid = resp && resp.videoDetails && resp.videoDetails.videoId;
        if (resp && (!respVid || respVid === videoId)) {
          return resp;
        }
      }
    } catch (_) {
      // Ignore
    }
    return null;
  }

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

  function isPlaybackReady(player, video) {
    if (!player || !video || !isWatchRoute() || isAdPlaying(player)) return false;
    try {
      if (typeof player.getPlayerState === 'function' && player.getPlayerState() !== 1) {
        return false;
      }
    } catch (_) {
      // Ignore
    }
    // Wait until actual video frames are advancing (avoids flashing subtitles at 0:00
    // during YouTube TV's startup / resume-position delay).
    return !video.paused && !video.seeking && video.readyState >= 3 && video.currentTime > 0.2;
  }

  function isReadyForVerify(player, video, videoId) {
    if (isPlaybackReady(player, video)) return true;
    if (!player || !video || !isWatchRoute() || isAdPlaying(player)) return false;
    if (initialApplyDoneForVideoId !== videoId) return false;
    if (video.seeking || video.ended) return false;
    try {
      if (typeof player.getPlayerState === 'function') {
        const st = player.getPlayerState();
        return st === 1 || st === 2;
      }
    } catch (_) {
      // Ignore
    }
    return false;
  }

  function getModuleTracklist(player) {
    try {
      if (typeof player.getOption === 'function') {
        const list = player.getOption('captions', 'tracklist');
        if (Array.isArray(list) && list.length > 0) return list;
      }
    } catch (_) {
      // Ignore
    }
    return [];
  }

  function getTracklist(player, videoId) {
    const modList = getModuleTracklist(player);
    if (modList.length > 0) return modList;

    try {
      if (typeof player.getAudioTrack === 'function') {
        const at = player.getAudioTrack();
        if (at && Array.isArray(at.captionTracks) && at.captionTracks.length > 0) {
          return at.captionTracks;
        }
      }
    } catch (_) {
      // Ignore
    }

    const resp = getValidatedPlayerResponse(player, videoId);
    const respTracks =
      resp &&
      resp.captions &&
      resp.captions.playerCaptionsTracklistRenderer &&
      resp.captions.playerCaptionsTracklistRenderer.captionTracks;
    if (Array.isArray(respTracks) && respTracks.length > 0) {
      return respTracks;
    }

    return [];
  }

  function getCurrentTrack(player) {
    try {
      if (typeof player.getOption === 'function') {
        return player.getOption('captions', 'track');
      }
    } catch (_) {
      // Ignore
    }
    return null;
  }

  function getTranslationLanguages(player, videoId) {
    try {
      if (typeof player.getOption === 'function') {
        const list = player.getOption('captions', 'translationLanguages');
        if (Array.isArray(list) && list.length > 0) return list;
      }
    } catch (_) {
      // Ignore
    }

    const resp = getValidatedPlayerResponse(player, videoId);
    const langs =
      resp &&
      resp.captions &&
      resp.captions.playerCaptionsTracklistRenderer &&
      resp.captions.playerCaptionsTracklistRenderer.translationLanguages;
    if (Array.isArray(langs) && langs.length > 0) {
      return langs
        .filter((item) => item && item.languageCode)
        .map((item) => ({
          languageCode: item.languageCode,
          languageName:
            (item.languageName &&
              (item.languageName.simpleText ||
                (Array.isArray(item.languageName.runs) &&
                  item.languageName.runs[0] &&
                  item.languageName.runs[0].text))) ||
            item.languageCode,
        }));
    }

    return [];
  }

  function findTranslationLanguage(player, videoId, targetCode) {
    const targetNorm = normLang(targetCode);
    const targetBase = baseLang(targetCode);
    const list = getTranslationLanguages(player, videoId);

    const exact = list.find((l) => l && normLang(l.languageCode) === targetNorm);
    if (exact) return exact;

    const byBase = list.find((l) => l && baseLang(l.languageCode) === targetBase);
    if (byBase) return byBase;

    return { languageCode: targetCode, languageName: targetCode };
  }

  function detectAudioLanguage(player, videoId, tracklist) {
    // 1. Currently active audio track object on the player (including nested descriptors like at.xb)
    try {
      if (typeof player.getAudioTrack === 'function') {
        const at = player.getAudioTrack();
        if (at && typeof at === 'object') {
          if (isValidLangCode(at.languageCode)) return normLang(at.languageCode);
          const directFromId = extractLangFromAudioTrackId(at.id);
          if (directFromId) return directFromId;

          for (const key of Object.keys(at)) {
            if (key === 'captionTracks') continue;
            const sub = at[key];
            if (sub && typeof sub === 'object' && !Array.isArray(sub)) {
              if (isValidLangCode(sub.languageCode)) return normLang(sub.languageCode);
              const subFromId = extractLangFromAudioTrackId(sub.id);
              if (subFromId) return subFromId;
            }
          }
        }
      }
    } catch (_) {
      // Ignore
    }

    // 2. Validated playerResponse for the current videoId
    const resp = getValidatedPlayerResponse(player, videoId);
    if (resp) {
      const formats = resp.streamingData && resp.streamingData.adaptiveFormats;
      if (Array.isArray(formats)) {
        // 2a. Match active audio itag (afmt) when available
        let activeAfmt = null;
        try {
          if (typeof player.getVideoStats === 'function') {
            const stats = player.getVideoStats();
            if (stats && stats.afmt) activeAfmt = String(stats.afmt);
          }
        } catch (_) {
          // Ignore
        }

        if (activeAfmt) {
          for (const fmt of formats) {
            if (fmt && fmt.audioTrack && String(fmt.itag) === activeAfmt) {
              const lang = extractLangFromAudioTrackId(fmt.audioTrack.id);
              if (lang) return lang;
            }
          }
        }

        // 2b. Original (non-auto-dubbed) audio track in adaptiveFormats
        //     Never blindly pick audioIsDefault/firstLang because hl=en marks auto-dubs as default.
        for (const fmt of formats) {
          if (!fmt || !fmt.audioTrack) continue;
          const atMeta = fmt.audioTrack;
          const isOrig =
            atMeta.isAutoDubbed === false ||
            (typeof atMeta.displayName === 'string' &&
              /original|originale/i.test(atMeta.displayName));
          if (isOrig) {
            const lang = extractLangFromAudioTrackId(atMeta.id);
            if (lang) return lang;
          }
        }
      }

      // 2c. Canonical video defaultAudioLanguage metadata
      const microLang =
        resp.microformat &&
        resp.microformat.playerMicroformatRenderer &&
        resp.microformat.playerMicroformatRenderer.defaultAudioLanguage;
      if (isValidLangCode(microLang)) return normLang(microLang);

      const detailsLang = resp.videoDetails && resp.videoDetails.defaultAudioLanguage;
      if (isValidLangCode(detailsLang)) return normLang(detailsLang);

      // 2d. Auto-generated (ASR) caption track in playerResponse (always matches spoken audio)
      const respTracks =
        resp.captions &&
        resp.captions.playerCaptionsTracklistRenderer &&
        resp.captions.playerCaptionsTracklistRenderer.captionTracks;
      if (Array.isArray(respTracks)) {
        const asr = respTracks.find(isAsrTrack);
        if (asr && isValidLangCode(asr.languageCode)) return normLang(asr.languageCode);
      }
    }

    // 3. Fallback: ASR track, default track, or sole track in tracklist
    if (Array.isArray(tracklist) && tracklist.length > 0) {
      const asr = tracklist.find(isAsrTrack);
      if (asr && isValidLangCode(asr.languageCode)) return normLang(asr.languageCode);

      const defTrack = tracklist.find((t) => t && t.isDefault && isValidLangCode(t.languageCode));
      if (defTrack) return normLang(defTrack.languageCode);

      if (tracklist.length === 1 && isValidLangCode(tracklist[0].languageCode)) {
        return normLang(tracklist[0].languageCode);
      }
    }

    return '';
  }

  function resolvePreferredLanguages(audioLang) {
    const rules = CONFIG.languageRules || {};
    const normAudio = normLang(audioLang);
    const baseAudio = baseLang(audioLang);

    for (const key of Object.keys(rules)) {
      if (normAudio && normLang(key) === normAudio) {
        return Array.isArray(rules[key]) ? rules[key] : [rules[key]];
      }
    }
    for (const key of Object.keys(rules)) {
      if (baseAudio && normLang(key) === baseAudio) {
        return Array.isArray(rules[key]) ? rules[key] : [rules[key]];
      }
    }
    if (rules['*']) {
      return Array.isArray(rules['*']) ? rules['*'] : [rules['*']];
    }
    return [];
  }

  function findNativeTrack(tracklist, targetCode) {
    const targetNorm = normLang(targetCode);
    const targetBase = baseLang(targetCode);
    if (!targetNorm) return null;

    const exact = tracklist.filter((t) => t && normLang(t.languageCode) === targetNorm);
    const candidates =
      exact.length > 0
        ? exact
        : tracklist.filter((t) => t && baseLang(t.languageCode) === targetBase);

    if (candidates.length === 0) return null;
    if (CONFIG.preferManualOverAuto) {
      const manual = candidates.find((t) => !isAsrTrack(t));
      if (manual) return manual;
    }
    return candidates[0];
  }

  function findTranslatableSource(tracklist, audioLang) {
    const translatable = tracklist.filter(
      (t) =>
        t &&
        isValidLangCode(t.languageCode) &&
        t.is_translateable !== false &&
        t.isTranslatable !== false
    );
    if (translatable.length === 0) return null;

    const audioBase = baseLang(audioLang);
    if (audioBase) {
      const sameLang = translatable.filter((t) => baseLang(t.languageCode) === audioBase);
      if (sameLang.length > 0) {
        const manual = sameLang.find((t) => !isAsrTrack(t));
        return manual || sameLang[0];
      }
    }

    const manual = translatable.find((t) => !isAsrTrack(t));
    return manual || translatable[0];
  }

  function buildTrackPayload(source, translationLanguage) {
    const out = {
      languageCode: source.languageCode,
      // Explicitly pass null when untranslated so sticky auto-translate from a
      // previous video never bleeds into native tracks (e.g. Spanish->EN into Italian).
      translationLanguage: translationLanguage
        ? {
            languageCode: translationLanguage.languageCode,
            languageName:
              translationLanguage.languageName || translationLanguage.languageCode,
          }
        : null,
    };
    const vss = source.vssId || source.vss_id;
    if (vss) {
      out.vssId = vss;
      out.vss_id = vss;
    }
    if (source.kind !== undefined) out.kind = source.kind;
    if (typeof source.name === 'string') out.name = source.name;
    if (typeof source.languageName === 'string') out.languageName = source.languageName;
    if (typeof source.displayName === 'string') out.displayName = source.displayName;
    if (source.id !== undefined) out.id = source.id;
    if (source.xtags !== undefined) out.xtags = source.xtags;
    if (source.captionId !== undefined) out.captionId = source.captionId;
    return out;
  }

  function trackMatchesDecision(current, decision) {
    if (!hasActiveTrack(current) || !decision || !decision.sourceLang) return false;
    if (baseLang(current.languageCode) !== baseLang(decision.sourceLang)) return false;
    const currTrans =
      current.translationLanguage && current.translationLanguage.languageCode
        ? current.translationLanguage.languageCode
        : '';
    if (decision.translatedTo) {
      return baseLang(currTrans) === baseLang(decision.translatedTo);
    }
    return !currTrans;
  }

  function pickTrackDecision(player, videoId, tracklist, audioLang) {
    const preferred = resolvePreferredLanguages(audioLang);
    if (preferred.length === 0) return { action: 'none' };

    for (const pref of preferred) {
      const code = normLang(pref);
      if (!code) continue;
      if (code === 'off') return { action: 'off' };

      const native = findNativeTrack(tracklist, code);
      if (native) {
        return {
          action: 'track',
          source: native,
          sourceLang: native.languageCode,
          translationLanguage: null,
          translatedTo: null,
        };
      }
    }

    if (CONFIG.allowAutoTranslateFallback) {
      const target = preferred.map(normLang).find((c) => c && c !== 'off');
      if (target) {
        const source = findTranslatableSource(tracklist, audioLang);
        if (source) {
          const translationLanguage = findTranslationLanguage(player, videoId, target);
          return {
            action: 'track',
            source,
            sourceLang: source.languageCode,
            translationLanguage,
            translatedTo: translationLanguage.languageCode || target,
          };
        }
      }
    }

    return { action: 'none' };
  }

  function clearVerifyTimers() {
    for (const t of verifyTimers) window.clearTimeout(t);
    verifyTimers = [];
  }

  function clearPendingOffSave() {
    if (pendingOffSaveTimer !== null) {
      window.clearTimeout(pendingOffSaveTimer);
      pendingOffSaveTimer = null;
    }
  }

  function clearAllTimers() {
    clearVerifyTimers();
    clearPendingOffSave();
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (postSeekTimer !== null) {
      window.clearTimeout(postSeekTimer);
      postSeekTimer = null;
    }
  }

  function resetVideoState() {
    currentVideoId = null;
    initialApplyDoneForVideoId = null;
    manualOverrideVideoId = null;
    stabilizeUntil = 0;
    lastKnownSig = null;
    retryAttempt = 0;
    clearAllTimers();
  }

  function applyDisableCaptions(player) {
    const curr = getCurrentTrack(player);
    if (!hasActiveTrack(curr)) {
      lastKnownSig = 'OFF';
      return;
    }
    isApplying = true;
    try {
      if (typeof player.setOption === 'function') {
        player.setOption('captions', 'track', {});
      }
      if (hasActiveTrack(getCurrentTrack(player)) && typeof player.toggleSubtitlesOff === 'function') {
        player.toggleSubtitlesOff();
      }
    } catch (err) {
      log('Failed disabling captions:', err);
    } finally {
      isApplying = false;
    }
    lastKnownSig = getTrackSig(getCurrentTrack(player));
  }

  function applyTrackDecision(player, videoId, decision) {
    const currBefore = getCurrentTrack(player);
    if (trackMatchesDecision(currBefore, decision)) {
      lastKnownSig = getTrackSig(currBefore);
      return true;
    }

    isApplying = true;
    try {
      if (typeof player.loadModule === 'function') {
        player.loadModule('captions');
      }

      const wasActive = hasActiveTrack(currBefore);
      const hadStickyTranslation =
        wasActive &&
        currBefore.translationLanguage &&
        currBefore.translationLanguage.languageCode;

      // Only call toggleSubtitlesOn() when captions are currently OFF in YouTube TV
      // (calling it when already ON triggers YouTube TV to reset to the raw default track).
      if (!wasActive && typeof player.toggleSubtitlesOn === 'function') {
        player.toggleSubtitlesOn();
      } else if (!decision.translatedTo && hadStickyTranslation) {
        // Clear sticky translation carried over from a previous foreign-language video
        player.setOption('captions', 'track', {});
        if (typeof player.toggleSubtitlesOn === 'function') {
          player.toggleSubtitlesOn();
        }
      }

      // Re-resolve the matching source track from the live module tracklist if now populated
      const liveList = getModuleTracklist(player);
      let bestSource = decision.source;
      if (liveList.length > 0) {
        const refreshed = findNativeTrack(liveList, decision.sourceLang);
        if (refreshed) bestSource = refreshed;
      }

      const transObj = decision.translatedTo
        ? findTranslationLanguage(player, videoId, decision.translatedTo)
        : null;
      const payload = buildTrackPayload(bestSource, transObj);

      player.setOption('captions', 'track', payload);
    } catch (err) {
      log('applyTrackDecision failed:', err);
    } finally {
      isApplying = false;
    }

    const currAfter = getCurrentTrack(player);
    lastKnownSig = getTrackSig(currAfter);
    return trackMatchesDecision(currAfter, decision);
  }

  function scheduleVerificationPasses(player, videoId) {
    clearVerifyTimers();
    for (const delay of VERIFY_DELAYS_MS) {
      const id = window.setTimeout(() => {
        if (getActiveWatchVideoId(player) !== videoId) return;
        if (CONFIG.respectManualOverridePerVideo && manualOverrideVideoId === videoId) return;
        enforceForCurrentVideo(player, 'verify');
      }, delay);
      verifyTimers.push(id);
    }
  }

  function enforceForCurrentVideo(player, reason) {
    if (!player) return;
    const videoId = getActiveWatchVideoId(player);
    if (!videoId) return;

    const video = findVideo(player);
    const ready =
      reason === 'verify' || reason === 'post-seek'
        ? isReadyForVerify(player, video, videoId)
        : isPlaybackReady(player, video);
    if (!ready) return;

    if (videoId !== currentVideoId) {
      currentVideoId = videoId;
      initialApplyDoneForVideoId = null;
      manualOverrideVideoId = null;
      stabilizeUntil = Date.now() + STARTUP_STABILIZE_MS;
      lastKnownSig = null;
      retryAttempt = 0;
      clearAllTimers();
    }

    if (CONFIG.respectManualOverridePerVideo && manualOverrideVideoId === videoId) return;

    const enabled = loadSavedEnabled();
    if (!enabled) {
      applyDisableCaptions(player);
      if (initialApplyDoneForVideoId !== videoId) {
        initialApplyDoneForVideoId = videoId;
        stabilizeUntil = Math.max(stabilizeUntil, Date.now() + STARTUP_STABILIZE_MS);
        scheduleVerificationPasses(player, videoId);
      }
      return;
    }

    const tracklist = getTracklist(player, videoId);
    if (tracklist.length === 0) {
      if (retryAttempt === 0 && typeof player.loadModule === 'function') {
        try {
          player.loadModule('captions');
        } catch (_) {
          // Ignore
        }
      }
      if (retryAttempt < TRACKLIST_RETRY_DELAYS_MS.length) {
        const delay = TRACKLIST_RETRY_DELAYS_MS[retryAttempt++];
        if (retryTimer !== null) window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          enforceForCurrentVideo(player, 'tracklist-retry');
        }, delay);
      } else {
        log('No captions available for', videoId);
        initialApplyDoneForVideoId = videoId;
        lastKnownSig = getTrackSig(getCurrentTrack(player));
      }
      return;
    }

    const audioLang = detectAudioLanguage(player, videoId, tracklist);
    const decision = pickTrackDecision(player, videoId, tracklist, audioLang);
    log(
      `[${reason}] video=${videoId} audio=${audioLang || '(unknown)'} action=${decision.action}`,
      decision.translatedTo ? `${decision.sourceLang}->${decision.translatedTo}` : decision.sourceLang || ''
    );

    if (decision.action === 'off') {
      applyDisableCaptions(player);
      if (initialApplyDoneForVideoId !== videoId) {
        initialApplyDoneForVideoId = videoId;
        stabilizeUntil = Math.max(stabilizeUntil, Date.now() + STARTUP_STABILIZE_MS);
        scheduleVerificationPasses(player, videoId);
      }
      return;
    }

    if (decision.action === 'track') {
      applyTrackDecision(player, videoId, decision);
      if (initialApplyDoneForVideoId !== videoId) {
        initialApplyDoneForVideoId = videoId;
        stabilizeUntil = Math.max(stabilizeUntil, Date.now() + STARTUP_STABILIZE_MS);
        scheduleVerificationPasses(player, videoId);
      }
      return;
    }

    // No rule matched: leave YouTube's default as-is
    initialApplyDoneForVideoId = videoId;
    lastKnownSig = getTrackSig(getCurrentTrack(player));
  }

  function isSyncUiEventActive() {
    try {
      const ev = window.event;
      return !!(ev && typeof ev.type === 'string' && SYNC_UI_EVENT_RE.test(ev.type));
    } catch (_) {
      return false;
    }
  }

  function canAcceptPlayerStateAsUserAction(player) {
    if (!player || isApplying || !isWatchRoute() || isAdPlaying(player)) return false;
    const videoId = getActiveWatchVideoId(player);
    if (!videoId || videoId !== currentVideoId || initialApplyDoneForVideoId !== videoId) {
      return false;
    }
    const video = findVideo(player);
    if (!video || video.seeking || video.ended) return false;
    try {
      if (typeof player.getPlayerState === 'function') {
        const st = player.getPlayerState();
        // Only accept changes while actively playing (1) or paused (2), never during teardown/cued
        if (st !== 1 && st !== 2) return false;
      }
    } catch (_) {
      // Ignore
    }
    return getTracklist(player, videoId).length > 0;
  }

  function schedulePendingOffSave(player, targetVideoId) {
    clearPendingOffSave();
    // Guard against YouTube TV resetting captions to {} milliseconds before exiting #/watch
    pendingOffSaveTimer = window.setTimeout(() => {
      pendingOffSaveTimer = null;
      if (!isWatchRoute() || isAdPlaying(player)) return;
      if (getActiveWatchVideoId(player) !== targetVideoId) return;
      try {
        if (typeof player.getPlayerState === 'function') {
          const st = player.getPlayerState();
          if (st !== 1 && st !== 2) return;
        }
      } catch (_) {
        // Ignore
      }
      if (!hasActiveTrack(getCurrentTrack(player))) {
        saveEnabled(false);
      }
    }, TEARDOWN_GUARD_MS);
  }

  function isRawDefaultTrack(player, videoId, track) {
    if (!hasActiveTrack(track)) return false;
    if (track.translationLanguage && track.translationLanguage.languageCode) return false;
    const list = getTracklist(player, videoId);
    if (list.length === 0) return true;
    const sig = getTrackSig(track);
    const first = list[0];
    const def = list.find((t) => t && t.isDefault);
    return !!(
      (first && sig === getTrackSig(first)) ||
      (def && sig === getTrackSig(def))
    );
  }

  function applyPreferredRuleOnToggleOn(player, videoId) {
    if (!videoId) return;
    manualOverrideVideoId = null;
    const tracklist = getTracklist(player, videoId);
    if (tracklist.length > 0) {
      const audioLang = detectAudioLanguage(player, videoId, tracklist);
      const decision = pickTrackDecision(player, videoId, tracklist, audioLang);
      if (decision.action === 'track') {
        applyTrackDecision(player, videoId, decision);
        stabilizeUntil = Date.now() + TOGGLE_ON_STABILIZE_MS;
        scheduleVerificationPasses(player, videoId);
        return;
      }
    }
    // If rule resolved to 'off' or 'none', honor the user's explicit toggle-ON for this video
    lastKnownSig = getTrackSig(getCurrentTrack(player));
    manualOverrideVideoId = videoId;
  }

  function ensureVideoInitializedForToggle(player) {
    const vid = getActiveWatchVideoId(player);
    if (!vid) return null;
    if (currentVideoId !== vid) {
      resetVideoState();
      currentVideoId = vid;
    }
    if (initialApplyDoneForVideoId !== vid) {
      initialApplyDoneForVideoId = vid;
      lastKnownSig = getTrackSig(getCurrentTrack(player));
    }
    return vid;
  }

  function handleExplicitToggleMethod(player, origFn, self, args, forceMode) {
    if (isApplying || !isWatchRoute() || isAdPlaying(player)) {
      return origFn.apply(self, args);
    }

    const vid = ensureVideoInitializedForToggle(player);
    const wasActive = hasActiveTrack(getCurrentTrack(player));
    const wantOn =
      forceMode === 'on' ? true : forceMode === 'off' ? false : !wasActive;

    clearVerifyTimers();
    clearPendingOffSave();

    if (!wantOn) {
      saveEnabled(false);
      if (vid) manualOverrideVideoId = vid;
      let res;
      isApplying = true;
      try {
        res = origFn.apply(self, args);
        if (hasActiveTrack(getCurrentTrack(player)) && typeof player.setOption === 'function') {
          player.setOption('captions', 'track', {});
        }
      } finally {
        isApplying = false;
      }
      lastKnownSig = getTrackSig(getCurrentTrack(player));
      log('Explicit subtitle toggle -> OFF');
      return res;
    }

    saveEnabled(true);
    let res;
    isApplying = true;
    try {
      res = origFn.apply(self, args);
    } finally {
      isApplying = false;
    }
    log('Explicit subtitle toggle -> ON');
    if (vid) {
      applyPreferredRuleOnToggleOn(player, vid);
    }
    return res;
  }

  function handleExternalTrackMutation(player, newTrack, sourceTag) {
    const sig = getTrackSig(newTrack);
    if (lastKnownSig !== null && sig === lastKnownSig) return;

    const wasOff = lastKnownSig === 'OFF';
    const active = hasActiveTrack(newTrack);

    log(`External caption change (${sourceTag}): ${lastKnownSig} -> ${sig}`);
    clearVerifyTimers();
    clearPendingOffSave();

    if (!active) {
      lastKnownSig = 'OFF';
      manualOverrideVideoId = currentVideoId;
      schedulePendingOffSave(player, currentVideoId);
      return;
    }

    saveEnabled(true);
    if (wasOff && currentVideoId && isRawDefaultTrack(player, currentVideoId, newTrack)) {
      applyPreferredRuleOnToggleOn(player, currentVideoId);
      return;
    }

    lastKnownSig = sig;
    manualOverrideVideoId = currentVideoId;
  }

  function schedulePostSeekCheck(player) {
    if (postSeekTimer !== null) window.clearTimeout(postSeekTimer);
    postSeekTimer = window.setTimeout(() => {
      postSeekTimer = null;
      enforceForCurrentVideo(player, 'post-seek');
    }, 250);
  }

  function wrapPlayerMethods(player) {
    if (!player || player.__vtmodCaptionsWrapped) return;

    if (typeof player.toggleSubtitles === 'function') {
      const origToggle = player.toggleSubtitles;
      player.toggleSubtitles = function () {
        return handleExplicitToggleMethod(player, origToggle, this, arguments, 'toggle');
      };
    }

    if (typeof player.toggleSubtitlesOn === 'function') {
      const origToggleOn = player.toggleSubtitlesOn;
      player.toggleSubtitlesOn = function () {
        return handleExplicitToggleMethod(player, origToggleOn, this, arguments, 'on');
      };
    }

    if (typeof player.toggleSubtitlesOff === 'function') {
      const origToggleOff = player.toggleSubtitlesOff;
      player.toggleSubtitlesOff = function () {
        return handleExplicitToggleMethod(player, origToggleOff, this, arguments, 'off');
      };
    }

    if (typeof player.setOption === 'function') {
      const origSetOption = player.setOption;
      player.setOption = function (module, option, value) {
        const result = origSetOption.apply(this, arguments);
        if (module === 'captions' && option === 'track' && !isApplying) {
          if (canAcceptPlayerStateAsUserAction(player)) {
            if (Date.now() < stabilizeUntil && !isSyncUiEventActive()) {
              schedulePostSeekCheck(player);
            } else {
              handleExternalTrackMutation(player, getCurrentTrack(player) || value, 'setOption');
            }
          }
        }
        return result;
      };
    }

    if (typeof player.setAudioTrack === 'function') {
      const origSetAudioTrack = player.setAudioTrack;
      player.setAudioTrack = function () {
        const result = origSetAudioTrack.apply(this, arguments);
        if (!isApplying && currentVideoId) {
          stabilizeUntil = Math.max(stabilizeUntil, Date.now() + STARTUP_STABILIZE_MS);
          if (!CONFIG.respectManualOverridePerVideo || manualOverrideVideoId !== currentVideoId) {
            scheduleVerificationPasses(player, currentVideoId);
          }
        }
        return result;
      };
    }

    player.__vtmodCaptionsWrapped = true;
  }

  function bindVideoElement(video) {
    if (!video || video === attachedVideo) return;
    attachedVideo = video;

    video.addEventListener('timeupdate', () => {
      if (!isWatchRoute()) {
        if (currentVideoId !== null) resetVideoState();
        return;
      }
      const player = attachedPlayer || findPlayer();
      if (!player) return;
      if (player !== attachedPlayer) attachToPlayer(player);

      if (isAdPlaying(player)) {
        stabilizeUntil = Math.max(stabilizeUntil, Date.now() + 1000);
        return;
      }

      const vid = getActiveWatchVideoId(player);
      if (!vid) return;
      if (vid !== currentVideoId || initialApplyDoneForVideoId !== vid) {
        enforceForCurrentVideo(player, 'timeupdate-ready');
      }
    });

    video.addEventListener('seeking', () => {
      stabilizeUntil = Math.max(stabilizeUntil, Date.now() + SEEK_STABILIZE_MS);
    });

    video.addEventListener('seeked', () => {
      stabilizeUntil = Math.max(stabilizeUntil, Date.now() + SEEK_STABILIZE_MS);
      const player = attachedPlayer || findPlayer();
      if (player) schedulePostSeekCheck(player);
    });
  }

  function attachToPlayer(player) {
    if (!player || player === attachedPlayer) return;
    if (typeof player.getOption !== 'function' || typeof player.setOption !== 'function') return;

    attachedPlayer = player;
    log('Attached to player:', player.id || player.className);

    wrapPlayerMethods(player);

    const video = findVideo(player);
    if (video) bindVideoElement(video);

    if (typeof player.addEventListener === 'function') {
      player.addEventListener('onStateChange', (state) => {
        if (state === -1 || state === 0) {
          resetVideoState();
          return;
        }
        if (state === 1) {
          enforceForCurrentVideo(player, 'state-playing');
        }
      });

      player.addEventListener('onApiChange', () => {
        if (isApplying) return;
        if (Date.now() < stabilizeUntil) {
          schedulePostSeekCheck(player);
        } else if (canAcceptPlayerStateAsUserAction(player)) {
          handleExternalTrackMutation(player, getCurrentTrack(player), 'onApiChange');
        }
      });
    }

    enforceForCurrentVideo(player, 'attach');
  }

  function checkForPlayerAndVideo() {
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
    if (!isWatchRoute()) {
      resetVideoState();
    } else {
      const player = attachedPlayer || findPlayer();
      if (player) {
        const vid = getActiveWatchVideoId(player);
        if (vid && vid !== currentVideoId) {
          resetVideoState();
        }
      }
    }
  });

  const domObserver = new MutationObserver(() => {
    checkForPlayerAndVideo();
  });

  function startObserver() {
    checkForPlayerAndVideo();
    const target = document.documentElement || document.body;
    if (target) {
      domObserver.observe(target, { childList: true, subtree: true });
    }
  }

  if (document.documentElement) {
    startObserver();
  } else {
    window.addEventListener('DOMContentLoaded', startObserver, { once: true });
  }
})();
