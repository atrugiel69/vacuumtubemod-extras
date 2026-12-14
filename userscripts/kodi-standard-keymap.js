// ==UserScript==
// @name         Kodi Standard Keymap
// @version      1.1.0
// @description  Kodi default keyboard.xml playback shortcuts, chapter navigation, and track pickers for YouTube TV
// @author       atrugiel69
// ==/UserScript==

(() => {
    'use strict';
    if (window.__VTMOD_KODI_STANDARD_KEYMAP__) return;
    window.__VTMOD_KODI_STANDARD_KEYMAP__ = true;

    const CONFIG = {
        seekStepSec: 10,
        smallStepBackSec: 7,
        bigStepSec: 60,
        volumeStep: 5,
        enableVolumeKeys: true,
        enableMediaSessionChapters: true,
        toastDurationMs: 3000
    };

    // -------------------------------------------------------------------------
    // User-Editable Keymap
    // -------------------------------------------------------------------------
    // Format:
    //   - Single keys: 'x', 'space', 'pageup', 'f8', '[', '+', '#'
    //   - Modifiers:   'ctrl+a', 'alt+right' (or 'alt+arrowright'), 'shift+t'
    //   - Multiple keys per action are supported; set an action to [] to disable it.
    //   - Avoid binding bare 'up'/'down'/'left'/'right'/'enter'/'escape'/'backspace'
    //     in playback, as YouTube TV uses them to navigate its on-screen controls.
    const KEYMAP = {
        global: {
            vtSettings: ['alt+s']
        },
        home: {
            vtSettings: ['m']
        },
        playback: {
            stop: ['x', 'mediastop'],
            play: ['p'],
            playPause: ['space', 'mediaplaypause'],
            stepForward: ['f', 'mediafastforward', '.'],
            stepBack: ['r', 'mediarewind', ','],
            smallStepBack: ["'"],
            bigStepForward: ['['],
            bigStepBack: [']'],
            nextChapter: ['pageup', 'mediatracknext'],
            prevChapter: ['pagedown', 'mediatrackprevious'],
            toggleSubtitles: ['t'],
            subtitlePicker: ['l'],
            audioPicker: ['ctrl+a'],
            speedUp: ['alt+arrowright'],
            speedDown: ['alt+arrowleft'],
            statsForNerds: ['o'],
            playerSettings: ['m'],
            volumeUp: ['+', '='],
            volumeDown: ['-'],
            mute: ['f8']
        }
    };

    let toastTimer = null;
    const cachedChaptersByVideoId = new Map();
    const MAX_CHAPTER_CACHE_ENTRIES = 200;
    let lastChapterJumpAt = 0;
    const lastMediaTrackHandledAt = {
        mediatracknext: -Infinity,
        mediatrackprevious: -Infinity
    };
    let pickerState = null;
    let settingsPollRaf = null;

    // -------------------------------------------------------------------------
    // Keymap Normalization & Compilation
    // -------------------------------------------------------------------------

    const KEY_ALIASES = {
        ' ': 'space',
        spacebar: 'space',
        esc: 'escape',
        return: 'enter',
        up: 'arrowup',
        down: 'arrowdown',
        left: 'arrowleft',
        right: 'arrowright',
        pgup: 'pageup',
        pgdn: 'pagedown',
        pgdown: 'pagedown',
        del: 'delete',
        ins: 'insert',
        plus: '+',
        minus: '-',
        equals: '=',
        period: '.',
        comma: ',',
        quote: "'",
        apostrophe: "'",
        opensquarebracket: '[',
        closesquarebracket: ']',
        playpause: 'mediaplaypause',
        fastforward: 'mediafastforward',
        rewind: 'mediarewind',
        nexttrack: 'mediatracknext',
        prevtrack: 'mediatrackprevious',
        previoustrack: 'mediatrackprevious',
        volumeup: 'audiovolumeup',
        volumedown: 'audiovolumedown',
        volumemute: 'audiovolumemute'
    };

    const MOD_NAMES = new Set(['ctrl', 'control', 'alt', 'option', 'shift', 'meta', 'super', 'cmd', 'win']);
    const MOD_ORDER = ['ctrl', 'alt', 'shift', 'meta'];
    const VOLUME_ACTIONS = new Set(['volumeUp', 'volumeDown', 'mute']);

    function normalizeKeyToken(token) {
        if (token === ' ') return 'space';
        const lower = String(token ?? '').trim().toLowerCase();
        if (!lower) return '';
        return KEY_ALIASES[lower] || lower;
    }

    function normalizeComboSpec(spec) {
        if (spec === ' ') return 'space';
        let rest = String(spec ?? '').trim().toLowerCase();
        if (!rest) return '';

        const mods = new Set();
        while (true) {
            const m = rest.match(/^(ctrl|control|alt|option|shift|meta|super|cmd|win)\s*\+\s*([\s\S]+)$/);
            if (!m) break;
            const mod = m[1];
            if (mod === 'ctrl' || mod === 'control') mods.add('ctrl');
            else if (mod === 'alt' || mod === 'option') mods.add('alt');
            else if (mod === 'shift') mods.add('shift');
            else mods.add('meta');
            rest = m[2] === ' ' ? 'space' : m[2].trim();
        }

        const key = normalizeKeyToken(rest);
        if (!key || MOD_NAMES.has(key)) return '';
        if (key.length > 1 && /[\s+]/.test(key)) return '';

        const orderedMods = MOD_ORDER.filter((m) => mods.has(m));
        return [...orderedMods, key].join('+');
    }

    function isNonAlphaSymbol(key) {
        return key.length === 1 && key.toLowerCase() === key.toUpperCase();
    }

    function eventToCandidateCombos(event) {
        const rawKey = String(event.key || '');
        const key = normalizeKeyToken(rawKey === ' ' ? 'space' : rawKey);
        if (!key) return [];

        const mods = [];
        if (event.ctrlKey) mods.push('ctrl');
        if (event.altKey) mods.push('alt');
        if (event.shiftKey) mods.push('shift');
        if (event.metaKey) mods.push('meta');

        const candidates = [[...mods, key].join('+')];
        const pushUnique = (combo) => {
            if (!candidates.includes(combo)) candidates.push(combo);
        };

        if (isNonAlphaSymbol(key)) {
            if (event.shiftKey) {
                pushUnique([...mods.filter((m) => m !== 'shift'), key].join('+'));
            }
            const isAltGraph = typeof event.getModifierState === 'function' && event.getModifierState('AltGraph');
            if (isAltGraph && (event.ctrlKey || event.altKey)) {
                const withoutAltGr = mods.filter((m) => m !== 'ctrl' && m !== 'alt');
                pushUnique([...withoutAltGr, key].join('+'));
                if (event.shiftKey) {
                    pushUnique([...withoutAltGr.filter((m) => m !== 'shift'), key].join('+'));
                }
            }
        }

        return candidates;
    }

    function resolveAction(compiledMap, event) {
        for (const combo of eventToCandidateCombos(event)) {
            const action = compiledMap.get(combo);
            if (action) return action;
        }
        return null;
    }

    // -------------------------------------------------------------------------
    // UI Helpers & Guards
    // -------------------------------------------------------------------------

    function showToast(text) {
        let el = document.getElementById('vtmod-kodi-keymap-toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'vtmod-kodi-keymap-toast';
            el.style.cssText = [
                'position:fixed',
                'top:24px',
                'right:24px',
                'z-index:2147483647',
                'padding:8px 14px',
                'background:rgba(15,15,15,0.88)',
                'color:#fff',
                'font:600 18px/1.3 Roboto,Arial,sans-serif',
                'border-radius:8px',
                'border:1px solid rgba(255,255,255,0.18)',
                'pointer-events:none',
                'transition:opacity 0.15s ease'
            ].join(';');
            (document.body || document.documentElement).appendChild(el);
        }
        el.textContent = text;
        el.style.opacity = '1';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            el.style.opacity = '0';
        }, CONFIG.toastDurationMs);
    }

    function isSettingsOverlayOpen() {
        const root = document.getElementById('vt-settings-overlay-root');
        return !!root && !root.classList.contains('vt-settings-hidden');
    }

    function isTypingTarget(target) {
        const el = target || document.activeElement;
        if (!el) return false;
        const tag = el.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
    }

    function isActuallyVisible(el) {
        if (!el || !el.getBoundingClientRect) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
            return false;
        }
        let node = el;
        for (let depth = 0; depth < 8 && node && node !== document.documentElement; depth++) {
            const st = getComputedStyle(node);
            if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) {
                return false;
            }
            node = node.parentElement;
        }
        return true;
    }

    function isSearchOrKeyboardActive() {
        if (document.body?.classList?.contains('WEB_PAGE_TYPE_SEARCH')) return true;
        try {
            const hash = location.hash.substring(1);
            if (hash.startsWith('/search')) return true;
        } catch {}
        const nodes = document.querySelectorAll('ytlr-keyboard, ytlr-search-keyboard');
        for (const el of nodes) {
            if (el.closest('[aria-hidden="true"], [hidden]')) continue;
            if (!isActuallyVisible(el)) continue;
            const rect = el.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            if (hit && (hit === el || el.contains(hit))) return true;
        }
        return false;
    }

    function isPlaybackActive() {
        if (document.body?.classList?.contains('WEB_PAGE_TYPE_WATCH')) return true;
        if (document.body?.classList?.contains('WEB_PAGE_TYPE_SHORTS')) return true;
        try {
            const hash = location.hash.substring(1);
            if (hash.startsWith('/watch') || hash.startsWith('/shorts')) return true;
        } catch {}
        return false;
    }

    function getPlayer() {
        return document.querySelector('.html5-video-player') || document.getElementById('movie_player');
    }

    function getVideo(player) {
        return player?.querySelector('video') || document.querySelector('video');
    }

    function sendEscape() {
        const target = document.activeElement || document.body || window;
        for (const type of ['keydown', 'keyup']) {
            target.dispatchEvent(new KeyboardEvent(type, {
                key: 'Escape',
                code: 'Escape',
                keyCode: 27,
                which: 27,
                bubbles: true,
                cancelable: true
            }));
        }
    }

    // -------------------------------------------------------------------------
    // Playback, Seeking, Volume & Speed
    // -------------------------------------------------------------------------

    function seekBy(player, video, deltaSec) {
        if (player && typeof player.getCurrentTime === 'function' && typeof player.seekTo === 'function') {
            const cur = Number(player.getCurrentTime()) || 0;
            const dur = Number(player.getDuration?.()) || Infinity;
            const next = Math.max(0, Math.min(dur, cur + deltaSec));
            player.seekTo(next, true);
            return true;
        }
        if (video && Number.isFinite(video.currentTime)) {
            const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
            video.currentTime = Math.max(0, Math.min(dur, video.currentTime + deltaSec));
            return true;
        }
        return false;
    }

    function seekToSec(player, video, targetSec) {
        if (player && typeof player.seekTo === 'function') {
            const dur = Number(player.getDuration?.()) || Infinity;
            const next = Math.max(0, Math.min(dur, targetSec));
            player.seekTo(next, true);
            return true;
        }
        if (video && Number.isFinite(video.currentTime)) {
            const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
            video.currentTime = Math.max(0, Math.min(dur, targetSec));
            return true;
        }
        return false;
    }

    function adjustVolume(player, video, delta) {
        if (player && typeof player.getVolume === 'function' && typeof player.setVolume === 'function') {
            const cur = Number(player.getVolume()) || 0;
            const next = Math.max(0, Math.min(100, Math.round(cur + delta)));
            if (typeof player.isMuted === 'function' && player.isMuted() && next > 0 && typeof player.unMute === 'function') {
                player.unMute();
            }
            player.setVolume(next);
            showToast(`Volume: ${next}%`);
            return;
        }
        if (video && Number.isFinite(video.volume)) {
            const next = Math.max(0, Math.min(1, video.volume + delta / 100));
            if (video.muted && next > 0) video.muted = false;
            video.volume = next;
            showToast(`Volume: ${Math.round(next * 100)}%`);
        }
    }

    function toggleMute(player, video) {
        if (player && typeof player.isMuted === 'function' && typeof player.mute === 'function' && typeof player.unMute === 'function') {
            if (player.isMuted()) {
                player.unMute();
                const vol = typeof player.getVolume === 'function' ? Math.round(Number(player.getVolume()) || 0) : null;
                showToast(vol !== null ? `Unmuted (${vol}%)` : 'Unmuted');
            } else {
                player.mute();
                showToast('Muted');
            }
            return;
        }
        if (video) {
            video.muted = !video.muted;
            showToast(video.muted ? 'Muted' : `Unmuted (${Math.round((video.volume || 0) * 100)}%)`);
        }
    }

    function stepPlaybackRate(player, video, direction) {
        const defaultRates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        const available = (typeof player?.getAvailablePlaybackRates === 'function' && player.getAvailablePlaybackRates()) || defaultRates;
        const rates = Array.isArray(available) && available.length > 0 ? available : defaultRates;
        const current = Number(player?.getPlaybackRate?.() ?? video?.playbackRate) || 1;

        let idx = rates.findIndex((r) => Math.abs(r - current) < 0.01);
        if (idx === -1) {
            idx = rates.reduce((best, r, i) => (Math.abs(r - current) < Math.abs(rates[best] - current) ? i : best), 0);
        }
        const targetIdx = Math.max(0, Math.min(rates.length - 1, idx + direction));
        const nextRate = rates[targetIdx];

        if (player && typeof player.setPlaybackRate === 'function') {
            player.setPlaybackRate(nextRate);
        } else if (video) {
            video.playbackRate = nextRate;
        } else {
            return;
        }
        showToast(`Speed: ${nextRate}x`);
    }

    // -------------------------------------------------------------------------
    // Chapters (WatchNextResponse -> PlayerResponse -> Description -> DOM)
    // -------------------------------------------------------------------------

    function parseTimestampToSec(str) {
        const m = String(str || '').trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/);
        if (!m) return null;
        const hrs = m[1] ? Number(m[1]) : 0;
        const mins = Number(m[2]);
        const secs = Number(m[3]);
        if (mins >= 60 || secs >= 60) return null;
        return hrs * 3600 + mins * 60 + secs;
    }

    function extractTextFromObj(obj) {
        if (!obj) return '';
        if (typeof obj === 'string') return obj;
        if (typeof obj.simpleText === 'string') return obj.simpleText;
        if (typeof obj.content === 'string') return obj.content;
        if (Array.isArray(obj.runs)) return obj.runs.map((r) => r?.text || '').join('');
        return '';
    }

    function parseChapterEntry(entry) {
        if (!entry || typeof entry !== 'object') return null;
        const cr =
            entry.chapterRenderer ||
            entry.macroMarkersListItemRenderer ||
            entry.macroMarkersItemRenderer ||
            entry;

        let startSec = null;
        const msCandidates = [
            cr.timeRangeStartMillis,
            cr.startMillis,
            cr.onTap?.seekToVideoTimeCommand?.timeMillis,
            cr.onSelectCommand?.seekToVideoTimeCommand?.timeMillis
        ];
        for (const rawMs of msCandidates) {
            if (rawMs !== undefined && rawMs !== null && rawMs !== '') {
                const ms = Number(rawMs);
                if (Number.isFinite(ms) && ms >= 0) {
                    startSec = ms / 1000;
                    break;
                }
            }
        }
        if (startSec === null) {
            const secCandidates = [
                cr.onTap?.watchEndpoint?.startTimeSeconds,
                cr.onSelectCommand?.watchEndpoint?.startTimeSeconds,
                cr.navigationEndpoint?.watchEndpoint?.startTimeSeconds,
                cr.startTimeSeconds
            ];
            for (const rawSec of secCandidates) {
                if (rawSec !== undefined && rawSec !== null && rawSec !== '') {
                    const sec = Number(rawSec);
                    if (Number.isFinite(sec) && sec >= 0) {
                        startSec = sec;
                        break;
                    }
                }
            }
        }
        if (startSec === null) {
            startSec = parseTimestampToSec(extractTextFromObj(cr.timeDescription));
        }
        if (startSec === null || startSec < 0) return null;

        const title = extractTextFromObj(cr.title || cr.titleText || cr.headline).trim();
        return { startSec, title };
    }

    function extractChaptersFromPayload(data) {
        if (!data || typeof data !== 'object') return [];
        const found = [];
        const seen = new WeakSet();

        function walk(node, depth) {
            if (!node || typeof node !== 'object' || seen.has(node) || depth > 24 || found.length > 0) return;
            seen.add(node);

            if (Array.isArray(node.markersMap)) {
                const preferred =
                    node.markersMap.find((m) => m?.key === 'DESCRIPTION_CHAPTERS' && Array.isArray(m?.value?.chapters)) ||
                    node.markersMap.find((m) => m?.key === 'AUTO_GENERATED_CHAPTERS' && Array.isArray(m?.value?.chapters)) ||
                    node.markersMap.find((m) => Array.isArray(m?.value?.chapters) && m.value.chapters.length > 0);
                if (preferred) {
                    const parsed = preferred.value.chapters.map(parseChapterEntry).filter(Boolean);
                    if (parsed.length > 0) {
                        found.push(...parsed);
                        return;
                    }
                }
            }

            if (Array.isArray(node.markers) && node.markers.length >= 2) {
                const markerType = String(node.markerType || '');
                if (!markerType || /CHAPTER/i.test(markerType)) {
                    const parsed = node.markers.map(parseChapterEntry).filter(Boolean);
                    if (parsed.length >= 2) {
                        found.push(...parsed);
                        return;
                    }
                }
            }

            if (Array.isArray(node.chapters) && node.chapters.length >= 2) {
                const parsed = node.chapters.map(parseChapterEntry).filter(Boolean);
                if (parsed.length >= 2) {
                    found.push(...parsed);
                    return;
                }
            }

            if (Array.isArray(node.contents)) {
                const macroItems = node.contents.filter(
                    (item) => item && (item.macroMarkersListItemRenderer || item.macroMarkersItemRenderer || item.chapterRenderer)
                );
                if (macroItems.length >= 2) {
                    const parsed = macroItems.map(parseChapterEntry).filter(Boolean);
                    if (parsed.length >= 2) {
                        found.push(...parsed);
                        return;
                    }
                }
            }

            if (Array.isArray(node)) {
                for (let i = 0; i < node.length; i++) {
                    walk(node[i], depth + 1);
                    if (found.length > 0) return;
                }
            } else {
                for (const key of Object.keys(node)) {
                    if (key === 'responseContext' || key === 'trackingParams' || key === 'clickTrackingParams') continue;
                    walk(node[key], depth + 1);
                    if (found.length > 0) return;
                }
            }
        }

        walk(data, 0);
        if (!found.length) return [];
        found.sort((a, b) => a.startSec - b.startSec);
        return found.filter((ch, idx) => idx === 0 || ch.startSec > found[idx - 1].startSec);
    }

    function getCurrentWatchVideoId(player) {
        const fromResp = player?.getPlayerResponse?.()?.videoDetails?.videoId;
        if (fromResp) return String(fromResp);
        const fromData = player?.getVideoData?.()?.video_id;
        if (fromData) return String(fromData);
        try {
            const url = new URL(location.hash.substring(1), location.href);
            const v = url.searchParams.get('v');
            if (v) return v;
        } catch {}
        return '';
    }

    function cacheChapters(vid, chapters) {
        if (!vid) return;
        if (!cachedChaptersByVideoId.has(vid) && cachedChaptersByVideoId.size >= MAX_CHAPTER_CACHE_ENTRIES) {
            const oldestKey = cachedChaptersByVideoId.keys().next().value;
            if (oldestKey !== undefined) cachedChaptersByVideoId.delete(oldestKey);
        }
        cachedChaptersByVideoId.set(vid, chapters);
    }

    function getVideoChapters(player) {
        const vid = getCurrentWatchVideoId(player);
        if (vid && cachedChaptersByVideoId.has(vid)) {
            return cachedChaptersByVideoId.get(vid);
        }

        const watchNext = typeof player?.getWatchNextResponse === 'function'
            ? player.getWatchNextResponse()
            : null;
        const fromWatchNext = extractChaptersFromPayload(watchNext);
        if (fromWatchNext.length > 0) {
            cacheChapters(vid, fromWatchNext);
            return fromWatchNext;
        }

        const resp = player?.getPlayerResponse?.();
        const fromResp = extractChaptersFromPayload(resp);
        if (fromResp.length > 0) {
            cacheChapters(vid, fromResp);
            return fromResp;
        }

        const desc = String(resp?.videoDetails?.shortDescription || '');
        if (desc) {
            const chapters = [];
            for (const line of desc.split(/\r?\n/)) {
                const m = line.match(/(?:^|\s|[\[\(])(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[\]\)]|\s*[-–—:|]?\s*(.+))?$/);
                if (!m) continue;
                const hrs = m[1] ? Number(m[1]) : 0;
                const mins = Number(m[2]);
                const secs = Number(m[3]);
                if (mins >= 60 || secs >= 60) continue;
                const startSec = hrs * 3600 + mins * 60 + secs;
                const title = String(m[4] || '').replace(/^[\]\)-–—:|\s]+/, '').trim();
                chapters.push({ startSec, title });
            }
            if (chapters.length >= 2) {
                chapters.sort((a, b) => a.startSec - b.startSec);
                const deduped = chapters.filter((ch, idx) => idx === 0 || ch.startSec > chapters[idx - 1].startSec);
                if (deduped.length >= 2) {
                    cacheChapters(vid, deduped);
                    return deduped;
                }
            }
        }

        const domNodes = document.querySelectorAll(
            'ytlr-macro-markers-list-item-renderer, ytlr-chapter-marker-renderer, [data-start-time-ms], [data-time-range-start-millis]'
        );
        if (domNodes.length >= 2) {
            const domChapters = [];
            for (const el of domNodes) {
                const d = el.data || el.__data || el.__dataHost?.data;
                const ms = Number(
                    el.getAttribute('data-start-time-ms') ??
                    el.getAttribute('data-time-range-start-millis') ??
                    d?.timeRangeStartMillis
                );
                if (Number.isFinite(ms) && ms >= 0) {
                    domChapters.push({
                        startSec: ms / 1000,
                        title: extractTextFromObj(d?.title).trim() || (el.textContent || '').trim()
                    });
                }
            }
            if (domChapters.length >= 2) {
                domChapters.sort((a, b) => a.startSec - b.startSec);
                return domChapters.filter((ch, idx) => idx === 0 || ch.startSec > domChapters[idx - 1].startSec);
            }
        }

        return [];
    }

    function jumpChapter(player, video, direction) {
        const now = performance.now();
        if (now - lastChapterJumpAt < 180) return;
        lastChapterJumpAt = now;

        const chapters = getVideoChapters(player);
        if (!chapters.length) {
            showToast('No chapters');
            return;
        }
        const cur = Number(player?.getCurrentTime?.() ?? video?.currentTime) || 0;
        let curIdx = 0;
        for (let i = 0; i < chapters.length; i++) {
            if (cur + 0.25 >= chapters[i].startSec) {
                curIdx = i;
            } else {
                break;
            }
        }

        let targetIdx = curIdx;
        if (direction > 0) {
            if (curIdx + 1 >= chapters.length) {
                showToast('Last chapter');
                return;
            }
            targetIdx = curIdx + 1;
        } else {
            const elapsedInChapter = cur - chapters[curIdx].startSec;
            if (elapsedInChapter > 3.0) {
                targetIdx = curIdx;
            } else if (curIdx > 0) {
                targetIdx = curIdx - 1;
            } else {
                targetIdx = 0;
            }
        }

        const target = chapters[targetIdx];
        if (seekToSec(player, video, target.startSec)) {
            const label = target.title
                ? `${targetIdx + 1}/${chapters.length}: ${target.title}`
                : `Chapter ${targetIdx + 1}/${chapters.length}`;
            showToast(label);
        }
    }

    // -------------------------------------------------------------------------
    // Stats for Nerds & Subtitles Toggle
    // -------------------------------------------------------------------------

    function toggleStatsForNerds(player) {
        if (!player) {
            showToast('Stats: no player');
            return;
        }
        const panel = document.querySelector('.html5-video-info-panel');
        const visibleByDom = !!(panel && getComputedStyle(panel).display !== 'none');
        const visible = typeof player.isVideoInfoVisible === 'function'
            ? !!player.isVideoInfoVisible()
            : visibleByDom;

        if (visible && typeof player.hideVideoInfo === 'function') {
            player.hideVideoInfo();
            showToast('Stats for Nerds: OFF');
            return;
        }
        if (!visible && typeof player.showVideoInfo === 'function') {
            player.showVideoInfo();
            showToast('Stats for Nerds: ON');
            return;
        }
        showToast('Stats API unavailable');
    }

    function getSubtitleTrackLabel(track, index) {
        if (!track) return `Track ${index + 1}`;
        return (
            track.displayName ||
            track.languageName ||
            extractTextFromObj(track.name) ||
            track.languageCode ||
            `Track ${index + 1}`
        );
    }

    function toggleSubtitles(player) {
        if (!player) {
            showToast('Subtitles: no player');
            return;
        }

        if (typeof player.getOption === 'function' && typeof player.setOption === 'function') {
            try {
                const current = player.getOption('captions', 'track');
                const isOn = !!(current && (current.languageCode || current.vss_id || current.name));
                if (isOn) {
                    player.setOption('captions', 'track', {});
                    showToast('Subtitles: OFF');
                    return;
                }

                if (typeof player.loadModule === 'function') {
                    player.loadModule('captions');
                }
                const list = player.getOption('captions', 'tracklist');
                if (Array.isArray(list) && list.length > 0) {
                    const track = list[0];
                    player.setOption('captions', 'track', track);
                    showToast(`Subtitles: ${getSubtitleTrackLabel(track, 0)}`);
                    return;
                }
            } catch (err) {
                console.warn('[KodiStandardKeymap] Captions getOption/setOption failed:', err);
            }
        }

        if (typeof player.toggleSubtitles === 'function') {
            player.toggleSubtitles();
            showToast('Subtitles toggled');
            return;
        }
        if (typeof player.toggleSubtitlesOn === 'function') {
            player.toggleSubtitlesOn();
            showToast('Subtitles toggled');
            return;
        }

        showToast('Subtitles: none available');
    }

    // -------------------------------------------------------------------------
    // Shared Track Picker Overlay (Audio & Subtitles)
    // -------------------------------------------------------------------------

    function isPickerOpen() {
        return !!pickerState;
    }

    function closePicker() {
        if (!pickerState) return;
        try {
            pickerState.backdrop.remove();
        } catch {}
        pickerState = null;
    }

    function renderPickerFocus() {
        if (!pickerState) return;
        const { rows, focusIdx, activeIdx } = pickerState;
        rows.forEach((row, i) => {
            const focused = i === focusIdx;
            const active = i === activeIdx;
            row.style.background = focused ? '#f1f1f1' : 'transparent';
            row.style.color = focused ? '#0f0f0f' : '#f1f1f1';
            row.style.fontWeight = (focused || active) ? '700' : '500';
            const badge = row.querySelector('[data-active-badge]');
            if (badge) {
                badge.style.color = focused ? '#0f0f0f' : '#3ea6ff';
            }
        });
        rows[focusIdx]?.scrollIntoView?.({ block: 'nearest' });
    }

    function openTrackPicker({ kind, title, labels, activeIdx, onSelect }) {
        if (!Array.isArray(labels) || labels.length === 0) return;

        if (isPickerOpen()) {
            const sameKind = pickerState.kind === kind;
            closePicker();
            if (sameKind) return;
        }

        const focusIdx = activeIdx >= 0 && activeIdx < labels.length ? activeIdx : 0;

        const backdrop = document.createElement('div');
        backdrop.id = 'vtmod-track-picker';
        backdrop.style.cssText = [
            'position:fixed',
            'inset:0',
            'z-index:2147483646',
            'display:flex',
            'align-items:center',
            'justify-content:flex-end',
            'padding:48px',
            'background:rgba(0,0,0,0.45)',
            'box-sizing:border-box'
        ].join(';');

        const panel = document.createElement('div');
        panel.style.cssText = [
            'min-width:340px',
            'max-width:520px',
            'max-height:75vh',
            'display:flex',
            'flex-direction:column',
            'background:rgba(24,24,24,0.96)',
            'color:#f1f1f1',
            'border:1px solid rgba(255,255,255,0.16)',
            'border-radius:14px',
            'box-shadow:0 16px 48px rgba(0,0,0,0.65)',
            'padding:20px 16px',
            'font-family:Roboto,Arial,sans-serif',
            'box-sizing:border-box'
        ].join(';');

        const header = document.createElement('div');
        header.textContent = title;
        header.style.cssText = [
            'font-size:22px',
            'font-weight:700',
            'padding:4px 12px 14px',
            'border-bottom:1px solid rgba(255,255,255,0.12)',
            'margin-bottom:10px'
        ].join(';');

        const list = document.createElement('div');
        list.style.cssText = [
            'overflow-y:auto',
            'display:flex',
            'flex-direction:column',
            'gap:6px'
        ].join(';');

        const rows = labels.map((label, idx) => {
            const row = document.createElement('div');
            row.style.cssText = [
                'display:flex',
                'align-items:center',
                'justify-content:space-between',
                'gap:16px',
                'padding:12px 14px',
                'border-radius:10px',
                'font-size:19px',
                'line-height:1.3',
                'cursor:pointer',
                'transition:background 0.08s ease, color 0.08s ease'
            ].join(';');

            const labelSpan = document.createElement('span');
            labelSpan.textContent = label;
            row.appendChild(labelSpan);

            if (idx === activeIdx) {
                const badge = document.createElement('span');
                badge.setAttribute('data-active-badge', '1');
                badge.textContent = '●';
                badge.style.cssText = 'font-size:14px;flex-shrink:0;';
                row.appendChild(badge);
            }

            row.addEventListener('click', (ev) => {
                ev.stopPropagation();
                closePicker();
                onSelect(idx);
            });
            list.appendChild(row);
            return row;
        });

        backdrop.addEventListener('click', (ev) => {
            if (ev.target === backdrop) closePicker();
        });

        panel.appendChild(header);
        panel.appendChild(list);
        backdrop.appendChild(panel);
        (document.body || document.documentElement).appendChild(backdrop);

        pickerState = { kind, rows, focusIdx, activeIdx, backdrop, onSelect };
        renderPickerFocus();
    }

    window.addEventListener('hashchange', closePicker);

    function getAudioTrackLabel(track, index) {
        if (!track) return `Track ${index + 1}`;
        for (const key of Object.keys(track)) {
            const val = track[key];
            if (val && typeof val === 'object' && typeof val.name === 'string' && val.name) {
                return val.name;
            }
        }
        if (typeof track.name === 'string' && track.name) return track.name;
        if (typeof track.languageName === 'string' && track.languageName) return track.languageName;
        if (typeof track.id === 'string' && track.id) return track.id;
        return `Track ${index + 1}`;
    }

    function openAudioPicker(player) {
        if (!player || typeof player.getAvailableAudioTracks !== 'function' || typeof player.setAudioTrack !== 'function') {
            showToast('Audio API unavailable');
            return;
        }
        try {
            const tracks = player.getAvailableAudioTracks() || [];
            if (tracks.length === 0) {
                showToast('Audio: no tracks reported');
                return;
            }
            if (tracks.length === 1) {
                showToast(`Audio: ${getAudioTrackLabel(tracks[0], 0)} (only track)`);
                return;
            }

            const current = player.getAudioTrack?.();
            const currentLabel = current ? getAudioTrackLabel(current, -1) : null;
            let activeIdx = tracks.findIndex((t) => t === current || (t.id && current?.id && t.id === current.id));
            if (activeIdx === -1 && currentLabel) {
                activeIdx = tracks.findIndex((t, i) => getAudioTrackLabel(t, i) === currentLabel);
            }

            openTrackPicker({
                kind: 'audio',
                title: 'Audio track',
                labels: tracks.map((t, i) => getAudioTrackLabel(t, i)),
                activeIdx,
                onSelect: (idx) => {
                    const track = tracks[idx];
                    if (!track) return;
                    try {
                        player.setAudioTrack(track);
                        showToast(`Audio: ${getAudioTrackLabel(track, idx)}`);
                    } catch (err) {
                        console.warn('[KodiStandardKeymap] Audio track select failed:', err);
                        showToast('Audio switch failed');
                    }
                }
            });
        } catch (err) {
            console.warn('[KodiStandardKeymap] Audio picker open failed:', err);
            showToast('Audio switch failed');
        }
    }

    function openSubtitlePicker(player) {
        if (!player || typeof player.getOption !== 'function' || typeof player.setOption !== 'function') {
            showToast('Subtitles API unavailable');
            return;
        }
        try {
            if (typeof player.loadModule === 'function') {
                player.loadModule('captions');
            }
            const tracks = player.getOption('captions', 'tracklist') || [];
            if (!Array.isArray(tracks) || tracks.length === 0) {
                showToast('Subtitles: none available');
                return;
            }

            const current = player.getOption('captions', 'track');
            const isOn = !!(current && (current.languageCode || current.vss_id || current.name));
            let activeIdx = 0; // 0 = Off
            if (isOn) {
                const matchIdx = tracks.findIndex((t) =>
                    (t.vss_id && current.vss_id && t.vss_id === current.vss_id) ||
                    (t.languageCode && current.languageCode && t.languageCode === current.languageCode && t.kind === current.kind)
                );
                if (matchIdx >= 0) activeIdx = matchIdx + 1;
            }

            const labels = ['Off', ...tracks.map((t, i) => getSubtitleTrackLabel(t, i))];
            openTrackPicker({
                kind: 'subtitle',
                title: 'Subtitles',
                labels,
                activeIdx,
                onSelect: (idx) => {
                    try {
                        if (idx === 0) {
                            player.setOption('captions', 'track', {});
                            showToast('Subtitles: OFF');
                            return;
                        }
                        const track = tracks[idx - 1];
                        if (!track) return;
                        player.setOption('captions', 'track', track);
                        showToast(`Subtitles: ${getSubtitleTrackLabel(track, idx - 1)}`);
                    } catch (err) {
                        console.warn('[KodiStandardKeymap] Subtitle select failed:', err);
                        showToast('Subtitle switch failed');
                    }
                }
            });
        } catch (err) {
            console.warn('[KodiStandardKeymap] Subtitle picker open failed:', err);
            showToast('Subtitle switch failed');
        }
    }

    // -------------------------------------------------------------------------
    // YouTube TV Player Settings Menu (OSD)
    // -------------------------------------------------------------------------

    function getButtonLabel(el) {
        return (
            el.getAttribute('aria-label') ||
            el.getAttribute('title') ||
            el.querySelector?.('[aria-label]')?.getAttribute('aria-label') ||
            el.textContent ||
            ''
        ).replace(/\s+/g, ' ').trim();
    }

    function findPlayerSettingsButton() {
        const nodes = document.querySelectorAll(
            'ytlr-button, ytlr-button-renderer, ytlr-toggle-button-renderer, ytlr-icon-button, [role="button"], button, [aria-label]'
        );
        const seen = new Set();
        const visibleButtons = [];

        for (const el of nodes) {
            if (seen.has(el)) continue;
            if (el.closest('ytlr-guide-response, ytlr-guide-entry-renderer, #vt-settings-overlay-root, #vtmod-kodi-keymap-toast, #vtmod-track-picker')) continue;
            if (!isActuallyVisible(el)) continue;
            seen.add(el);
            visibleButtons.push(el);
        }

        const labelRegex = /\b(settings|more|more options|options|impostazioni|altro|opzioni)\b/i;
        const rawMatch = visibleButtons.find((el) => labelRegex.test(getButtonLabel(el)));
        const match = rawMatch
            ? (rawMatch.closest('ytlr-button, ytlr-button-renderer, ytlr-toggle-button-renderer, [role="button"], button') || rawMatch)
            : null;

        return { match, buttons: visibleButtons };
    }

    function dispatchPointerClick(el) {
        const rect = el.getBoundingClientRect();
        const clientX = rect.left + rect.width / 2;
        const clientY = rect.top + rect.height / 2;
        const hitEl = document.elementFromPoint(clientX, clientY);
        const target = (hitEl && el.contains(hitEl)) ? hitEl : el;
        const opts = {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
            clientX,
            clientY,
            button: 0,
            buttons: 1
        };
        try {
            target.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
        } catch {}
        try {
            target.dispatchEvent(new MouseEvent('mousedown', opts));
        } catch {}
        try {
            target.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
        } catch {}
        try {
            target.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
        } catch {}
        try {
            target.dispatchEvent(new MouseEvent('click', { ...opts, buttons: 0 }));
        } catch {}
        try {
            el.click();
        } catch {}
    }

    function wakePlayerControls() {
        const target = document.activeElement || document.body || window;
        for (const type of ['keydown', 'keyup']) {
            target.dispatchEvent(new KeyboardEvent(type, {
                key: 'ArrowDown',
                code: 'ArrowDown',
                keyCode: 40,
                which: 40,
                bubbles: true,
                cancelable: true
            }));
        }
    }

    function openPlayerSettings() {
        if (settingsPollRaf) {
            cancelAnimationFrame(settingsPollRaf);
            settingsPollRaf = null;
        }

        const startTime = performance.now();
        const immediate = findPlayerSettingsButton();
        if (immediate.match) {
            dispatchPointerClick(immediate.match);
            return;
        }

        wakePlayerControls();
        const deadline = startTime + 600;

        const poll = () => {
            const { match } = findPlayerSettingsButton();
            if (match) {
                const rect = match.getBoundingClientRect();
                const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
                if (hit && (match === hit || match.contains(hit))) {
                    settingsPollRaf = null;
                    dispatchPointerClick(match);
                    return;
                }
            }
            if (performance.now() < deadline) {
                settingsPollRaf = requestAnimationFrame(poll);
                return;
            }
            settingsPollRaf = null;
            showToast('Settings menu unavailable');
        };

        settingsPollRaf = requestAnimationFrame(poll);
    }

    // -------------------------------------------------------------------------
    // Action Registry, Compiled Maps & MediaSession Hook
    // -------------------------------------------------------------------------

    const ACTIONS = {
        vtSettings: {
            repeatable: false,
            canRun: () => typeof window.vtOpenSettingsOverlay === 'function',
            run: () => window.vtOpenSettingsOverlay()
        },
        stop: {
            repeatable: false,
            run: () => sendEscape()
        },
        play: {
            repeatable: false,
            run: (_player, video) => {
                if (video && video.paused) {
                    const p = video.play();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                }
            }
        },
        playPause: {
            repeatable: false,
            run: (_player, video) => {
                if (!video) return;
                if (video.paused) {
                    const p = video.play();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } else {
                    video.pause();
                }
            }
        },
        stepForward: {
            repeatable: true,
            run: (player, video) => seekBy(player, video, CONFIG.seekStepSec)
        },
        stepBack: {
            repeatable: true,
            run: (player, video) => seekBy(player, video, -CONFIG.seekStepSec)
        },
        smallStepBack: {
            repeatable: false,
            run: (player, video) => seekBy(player, video, -CONFIG.smallStepBackSec)
        },
        bigStepForward: {
            repeatable: true,
            run: (player, video) => seekBy(player, video, CONFIG.bigStepSec)
        },
        bigStepBack: {
            repeatable: true,
            run: (player, video) => seekBy(player, video, -CONFIG.bigStepSec)
        },
        nextChapter: {
            repeatable: false,
            run: (player, video) => jumpChapter(player, video, 1)
        },
        prevChapter: {
            repeatable: false,
            run: (player, video) => jumpChapter(player, video, -1)
        },
        toggleSubtitles: {
            repeatable: false,
            run: (player) => toggleSubtitles(player)
        },
        subtitlePicker: {
            repeatable: false,
            run: (player) => openSubtitlePicker(player)
        },
        audioPicker: {
            repeatable: false,
            run: (player) => openAudioPicker(player)
        },
        speedUp: {
            repeatable: false,
            run: (player, video) => stepPlaybackRate(player, video, 1)
        },
        speedDown: {
            repeatable: false,
            run: (player, video) => stepPlaybackRate(player, video, -1)
        },
        statsForNerds: {
            repeatable: false,
            run: (player) => toggleStatsForNerds(player)
        },
        playerSettings: {
            repeatable: false,
            run: () => openPlayerSettings()
        },
        volumeUp: {
            repeatable: true,
            run: (player, video) => adjustVolume(player, video, CONFIG.volumeStep)
        },
        volumeDown: {
            repeatable: true,
            run: (player, video) => adjustVolume(player, video, -CONFIG.volumeStep)
        },
        mute: {
            repeatable: false,
            run: (player, video) => toggleMute(player, video)
        }
    };

    function compileSection(sectionObj, sectionName) {
        const map = new Map();
        if (!sectionObj || typeof sectionObj !== 'object') return map;

        for (const [actionName, rawSpecs] of Object.entries(sectionObj)) {
            if (!Object.prototype.hasOwnProperty.call(ACTIONS, actionName)) {
                console.warn(`[KodiStandardKeymap] Unknown action "${actionName}" in KEYMAP.${sectionName}`);
                continue;
            }
            if (!CONFIG.enableVolumeKeys && VOLUME_ACTIONS.has(actionName)) continue;

            const specs = Array.isArray(rawSpecs) ? rawSpecs : [rawSpecs];
            for (const spec of specs) {
                if (spec === null || spec === undefined || spec === '') continue;
                const combo = normalizeComboSpec(spec);
                if (!combo) {
                    console.warn(`[KodiStandardKeymap] Invalid key spec "${spec}" for KEYMAP.${sectionName}.${actionName}`);
                    continue;
                }
                if (map.has(combo) && map.get(combo) !== actionName) {
                    console.warn(
                        `[KodiStandardKeymap] Duplicate key "${combo}" in KEYMAP.${sectionName}: "${actionName}" overrides "${map.get(combo)}"`
                    );
                }
                map.set(combo, actionName);
            }
        }
        return map;
    }

    const GLOBAL_MAP = compileSection(KEYMAP.global, 'global');
    const HOME_MAP = compileSection(KEYMAP.home, 'home');
    const PLAYBACK_MAP = compileSection(KEYMAP.playback, 'playback');

    function claimMediaTrackDedupeSlot(mediaKey) {
        const now = performance.now();
        if (now - lastMediaTrackHandledAt[mediaKey] < 180) return false;
        lastMediaTrackHandledAt[mediaKey] = now;
        return true;
    }

    function installMediaSessionOverride() {
        if (!CONFIG.enableMediaSessionChapters) return;
        const hasNext = PLAYBACK_MAP.has('mediatracknext');
        const hasPrev = PLAYBACK_MAP.has('mediatrackprevious');
        if (!hasNext && !hasPrev) return;

        const ms = navigator.mediaSession;
        if (!ms || typeof ms.setActionHandler !== 'function' || ms.setActionHandler.__vtStdChaptersHooked) return;

        const origSetActionHandler = ms.setActionHandler.bind(ms);
        const makeTrackHandler = (mediaKey) => () => {
            if (!isPlaybackActive() || isSettingsOverlayOpen()) return;
            const actionName = PLAYBACK_MAP.get(mediaKey);
            const def = actionName ? ACTIONS[actionName] : null;
            if (!def) return;
            if (typeof def.canRun === 'function' && !def.canRun()) return;
            if (!claimMediaTrackDedupeSlot(mediaKey)) return;
            const player = getPlayer();
            const video = getVideo(player);
            def.run(player, video);
        };

        ms.setActionHandler = function (action, handler) {
            if (action === 'nexttrack' && hasNext) {
                return origSetActionHandler('nexttrack', handler ? makeTrackHandler('mediatracknext') : null);
            }
            if (action === 'previoustrack' && hasPrev) {
                return origSetActionHandler('previoustrack', handler ? makeTrackHandler('mediatrackprevious') : null);
            }
            return origSetActionHandler(action, handler);
        };
        ms.setActionHandler.__vtStdChaptersHooked = true;

        try {
            if (hasNext) origSetActionHandler('nexttrack', makeTrackHandler('mediatracknext'));
            if (hasPrev) origSetActionHandler('previoustrack', makeTrackHandler('mediatrackprevious'));
        } catch {}
    }

    installMediaSessionOverride();

    function handlePickerKeydown(event) {
        if (!isPickerOpen()) return false;

        const key = event.key;
        const lower = key === ' ' ? 'space' : String(key || '').toLowerCase();

        if (key === 'ArrowUp') {
            event.preventDefault();
            event.stopImmediatePropagation();
            const len = pickerState.rows.length;
            pickerState.focusIdx = (pickerState.focusIdx - 1 + len) % len;
            renderPickerFocus();
            return true;
        }
        if (key === 'ArrowDown') {
            event.preventDefault();
            event.stopImmediatePropagation();
            const len = pickerState.rows.length;
            pickerState.focusIdx = (pickerState.focusIdx + 1) % len;
            renderPickerFocus();
            return true;
        }
        if (key === 'Enter' || lower === 'space') {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!event.repeat) {
                const { focusIdx, onSelect } = pickerState;
                closePicker();
                onSelect(focusIdx);
            }
            return true;
        }

        const playbackAction = resolveAction(PLAYBACK_MAP, event);
        const isToggleClose =
            (pickerState.kind === 'subtitle' && playbackAction === 'subtitlePicker') ||
            (pickerState.kind === 'audio' && playbackAction === 'audioPicker');
        const isStopClose = playbackAction === 'stop';

        if (key === 'Escape' || key === 'Backspace' || isStopClose || isToggleClose) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!event.repeat) {
                closePicker();
            }
            return true;
        }
        if (key === 'ArrowLeft' || key === 'ArrowRight') {
            event.preventDefault();
            event.stopImmediatePropagation();
            return true;
        }
        return false;
    }

    function dispatchMappedAction(actionName, event, getMediaTargets, isPlaybackScope) {
        const def = ACTIONS[actionName];
        if (!def) return false;
        if (typeof def.canRun === 'function' && !def.canRun()) return false;

        event.preventDefault();
        event.stopImmediatePropagation();

        if (event.repeat && !def.repeatable) return true;

        if (isPlaybackScope && !event.repeat && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
            const rawLower = normalizeKeyToken(String(event.key || ''));
            if (rawLower === 'mediatracknext' || rawLower === 'mediatrackprevious') {
                if (!claimMediaTrackDedupeSlot(rawLower)) return true;
            }
        }

        const { player, video } = getMediaTargets();
        def.run(player, video);
        return true;
    }

    // -------------------------------------------------------------------------
    // Main Keyboard Listeners
    // -------------------------------------------------------------------------

    document.addEventListener('keydown', (event) => {
        if (isPickerOpen()) {
            if (isSettingsOverlayOpen() || !isPlaybackActive()) {
                closePicker();
            } else if (handlePickerKeydown(event)) {
                return;
            }
        }
        if (isSettingsOverlayOpen() || isTypingTarget(event.target)) return;

        let cachedTargets = null;
        const getMediaTargets = () => {
            if (!cachedTargets) {
                const player = getPlayer();
                cachedTargets = { player, video: getVideo(player) };
            }
            return cachedTargets;
        };

        if (!isSearchOrKeyboardActive()) {
            const globalAction = resolveAction(GLOBAL_MAP, event);
            if (globalAction && dispatchMappedAction(globalAction, event, getMediaTargets, false)) {
                return;
            }
        }

        if (!isPlaybackActive()) {
            if (!isSearchOrKeyboardActive()) {
                const homeAction = resolveAction(HOME_MAP, event);
                if (homeAction) {
                    dispatchMappedAction(homeAction, event, getMediaTargets, false);
                }
            }
            return;
        }

        const playbackAction = resolveAction(PLAYBACK_MAP, event);
        if (playbackAction) {
            dispatchMappedAction(playbackAction, event, getMediaTargets, true);
        }
    }, true);

    document.addEventListener('keyup', (event) => {
        if (!isPlaybackActive() || isSettingsOverlayOpen() || isTypingTarget(event.target)) return;
        const key = normalizeKeyToken(String(event.key || ''));
        if ((key === 'mediatracknext' || key === 'mediatrackprevious') && resolveAction(PLAYBACK_MAP, event)) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    }, true);
})();
