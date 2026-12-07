/*
 * VacuumTube Mod Userscript: Friendly Stats for Nerds Rows
 * Repository: atrugiel69/vacuumtubemod-extras
 * File: userscripts/friendly-stats.js
 *
 * Injects human-readable "Video" (e.g. AV1 · 4K 60 fps · HDR10 10 bit) and
 * "Audio" (e.g. E-AC-3 · 5.1 · 384 kbps) summary rows into YouTube TV's
 * native Stats for Nerds panel, and formats the verbose GMT Date row into
 * compact local time (YYYY-MM-DD HH:MM:SS).
 *
 * Event-driven via MutationObserver (zero polling while Stats is closed) and
 * locale-independent (reads YouTube player metadata + value patterns).
 */

(function () {
  'use strict';

  if (window.__vtmodFriendlyStatsLoaded) return;
  window.__vtmodFriendlyStatsLoaded = true;

  const CONFIG = {
    // Show human-readable Video summary row above Codecs.
    showVideoRow: true,

    // Show human-readable Audio summary row above Codecs.
    showAudioRow: true,

    // Replace the verbose GMT Date row with compact local time (YYYY-MM-DD HH:MM:SS).
    formatLocalDate: true,

    // Row labels for the injected summary rows.
    videoLabel: 'Video',
    audioLabel: 'Audio',

    // Log debug details to the console.
    debug: false,
  };

  const ROW_ATTR = 'data-vt-friendly-stat';
  const HIDE_ATTR = 'data-vt-friendly-hide';
  const STYLE_ID = 'vt-friendly-stats-style';

  // Known YouTube audio itags: [channels, nominalKbps | null]
  const AUDIO_ITAGS = {
    139: ['2.0', 48],
    140: ['2.0', 128],
    141: ['2.0', 256],
    249: ['2.0', null],
    250: ['2.0', null],
    251: ['2.0', null],
    256: ['5.1', 192],
    258: ['5.1', 384],
    325: ['5.1', 384],
    327: ['5.1', 256],
    328: ['5.1', 384],
    338: ['4.0', null],
    380: ['5.1', 384],
    599: ['2.0', 32],
    600: ['2.0', null],
    774: ['2.0', null],
  };

  const AUDIO_CODECS = {
    'ec-3': 'E-AC-3',
    'ac-3': 'AC-3',
    opus: 'Opus',
    dtse: 'DTS Express',
    vorbis: 'Vorbis',
    flac: 'FLAC',
  };

  const CODEC_VALUE_RE = /\b(?:av01|vp09|vp9|avc1|hev1|hvc1)\b[^/]*\(\d+\)\s*\/\s*[^\s(]+\s*\(\d+\)/i;
  const RES_VALUE_RE = /\b(\d{3,5})x(\d{3,5})(?:@(\d+(?:\.\d+)?))?\s*\/\s*\d{3,5}x\d{3,5}/;
  const COLOR_VALUE_RE = /\b(?:bt709|bt2020|smpte2084|arib-std-b67|srgb)\b/i;

  let rootObserver = null;
  let panelObserver = null;
  let observedPanel = null;
  let rafId = null;
  let isMutating = false;

  function log(...args) {
    if (CONFIG.debug) {
      console.log('[vtmod:friendly-stats]', ...args);
    }
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `.html5-video-info-panel-content > div[${HIDE_ATTR}] { display: none !important; }`;
    (document.head || document.documentElement).appendChild(st);
  }

  function findPlayer() {
    return (
      document.querySelector('.html5-video-player') ||
      document.getElementById('ytlr-player__player-container-player') ||
      document.getElementById('movie_player')
    );
  }

  function isPanelVisible(panel) {
    if (!panel || !panel.isConnected) return false;
    if (panel.style.display === 'none') return false;
    try {
      const cs = window.getComputedStyle(panel);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    } catch (_) {
      return true;
    }
  }

  function getActiveFormats(player) {
    const out = { videoFmt: null, audioFmt: null, videoItag: null, audioItag: null };
    if (!player) return out;

    try {
      const stats = typeof player.getVideoStats === 'function' ? player.getVideoStats() : null;
      if (stats) {
        if (stats.fmt) out.videoItag = parseInt(stats.fmt, 10) || null;
        if (stats.afmt) out.audioItag = parseInt(stats.afmt, 10) || null;
      }
    } catch (_) {
      // Ignore
    }

    try {
      const resp = typeof player.getPlayerResponse === 'function' ? player.getPlayerResponse() : null;
      const adaptive = resp && resp.streamingData && resp.streamingData.adaptiveFormats;
      const legacy = resp && resp.streamingData && resp.streamingData.formats;
      const all = []
        .concat(Array.isArray(adaptive) ? adaptive : [])
        .concat(Array.isArray(legacy) ? legacy : []);

      for (const fmt of all) {
        if (!fmt || !fmt.itag) continue;
        if (out.videoItag && fmt.itag === out.videoItag && !out.videoFmt) out.videoFmt = fmt;
        if (out.audioItag && fmt.itag === out.audioItag && !out.audioFmt) out.audioFmt = fmt;
      }
    } catch (_) {
      // Ignore
    }

    return out;
  }

  function extractMimeCodec(mimeType) {
    if (typeof mimeType !== 'string') return '';
    const m = mimeType.match(/codecs="([^"]+)"/i);
    return m ? m[1].split(',')[0].trim() : '';
  }

  function getNativeRows(contentEl) {
    return Array.from(contentEl.children).filter(
      (el) => el.tagName === 'DIV' && !el.hasAttribute(ROW_ATTR)
    );
  }

  function readRow(el) {
    const label = (el.firstElementChild && el.firstElementChild.textContent || '').trim();
    const span = el.querySelector(':scope > span');
    const text = (span && span.textContent || '').trim();
    return { row: el, label, text };
  }

  function findRow(rows, valueRegex, fallbackLabels) {
    for (const el of rows) {
      if (el.style.display === 'none' && !el.hasAttribute(HIDE_ATTR)) continue;
      const info = readRow(el);
      if (info.text && valueRegex && valueRegex.test(info.text)) return info;
    }
    if (Array.isArray(fallbackLabels) && fallbackLabels.length > 0) {
      for (const el of rows) {
        if (el.style.display === 'none' && !el.hasAttribute(HIDE_ATTR)) continue;
        const info = readRow(el);
        if (fallbackLabels.includes(info.label)) return info;
      }
    }
    return null;
  }

  function parseDateTimestamp(text) {
    if (!text || !/\bGMT\b|\bUTC\b|\d{4}\s+\d{2}:\d{2}:\d{2}/i.test(text)) return NaN;
    const cleaned = text.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const ts = Date.parse(cleaned);
    return Number.isFinite(ts) ? ts : NaN;
  }

  function findDateRow(rows) {
    for (const el of rows) {
      if (el.style.display === 'none' && !el.hasAttribute(HIDE_ATTR)) continue;
      const info = readRow(el);
      if (Number.isFinite(parseDateTimestamp(info.text))) return info;
    }
    return null;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatLocalDate(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function parseVideoCodec(rawCodec) {
    const m = String(rawCodec || '').trim().match(/^([a-z0-9]+)(?:\.([0-9a-z.]+))?/i);
    if (!m) return { name: '', depth: 8 };
    const base = m[1].toLowerCase();
    const rest = (m[2] || '').split('.');

    let name = base.toUpperCase();
    let depth = 8;

    if (base === 'av01') {
      name = 'AV1';
      depth = parseInt(rest[2], 10) || 8;
    } else if (base === 'vp09') {
      name = 'VP9';
      depth = parseInt(rest[2], 10) || 8;
    } else if (base === 'vp9') {
      name = 'VP9';
    } else if (base === 'avc1') {
      name = 'H.264';
      if (rest[0] && rest[0].toLowerCase().startsWith('6e')) depth = 10;
    } else if (base === 'hev1' || base === 'hvc1') {
      name = 'HEVC';
      if (rest[0] === '2') depth = 10;
    }

    return { name, depth };
  }

  function buildVideoSummary(codecsText, resText, colorText, videoFmt) {
    const domCodec = (codecsText.split(' / ')[0] || '').trim();
    const rawCodec = domCodec || extractMimeCodec(videoFmt && videoFmt.mimeType);
    const { name, depth } = parseVideoCodec(rawCodec);
    if (!name) return '';

    let height = 0;
    let fps = '';
    const rm = (resText || '').match(/(\d{3,5})x(\d{3,5})(?:@(\d+(?:\.\d+)?))?/);
    if (rm) {
      height = parseInt(rm[2], 10) || 0;
      if (rm[3]) fps = rm[3];
    } else if (videoFmt) {
      height = Number(videoFmt.height) || 0;
      if (videoFmt.fps) fps = String(videoFmt.fps);
    }

    let size = '';
    if (height > 0) {
      size = height >= 4320 ? '8K' : height >= 2160 ? '4K' : `${height}p`;
      if (fps) size += ` ${fps} fps`;
    }

    const cDom = (colorText || '').toLowerCase();
    const cTransfer = String(
      (videoFmt && videoFmt.colorInfo && videoFmt.colorInfo.transferCharacteristics) || ''
    ).toLowerCase();
    const range =
      cDom.includes('smpte2084') || cTransfer.includes('smptest2084')
        ? 'HDR10'
        : cDom.includes('arib-std-b67') || cTransfer.includes('arib_std_b67')
          ? 'HLG'
          : 'SDR';

    const effectiveDepth = depth === 8 && range !== 'SDR' ? 10 : depth;
    return [name, size, `${range} ${effectiveDepth} bit`].filter(Boolean).join(' · ');
  }

  function formatChannelLayout(channels) {
    const n = Number(channels);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n === 6) return '5.1';
    if (n === 8) return '7.1';
    if (n === 4) return '4.0';
    if (n === 2) return '2.0';
    if (n === 1) return '1.0';
    return `${n}ch`;
  }

  function buildAudioSummary(codecsText, audioFmt, fallbackItag) {
    const domAudio = (codecsText.split(' / ')[1] || '').trim();
    const m = domAudio.match(/^([^\s(]+)(?:\s*\((\d+)\))?/);

    const raw = (
      (m && m[1]) ||
      extractMimeCodec(audioFmt && audioFmt.mimeType) ||
      ''
    ).toLowerCase();
    if (!raw) return '';

    const itag = (m && parseInt(m[2], 10)) || (audioFmt && audioFmt.itag) || fallbackItag || 0;
    let name = AUDIO_CODECS[raw];
    if (!name) {
      if (raw.startsWith('mp4a')) {
        name = raw.endsWith('.5') ? 'HE-AAC' : 'AAC';
      } else {
        name = raw.toUpperCase();
      }
    }

    const known = AUDIO_ITAGS[itag] || null;
    const channels =
      (known && known[0]) ||
      formatChannelLayout(audioFmt && audioFmt.audioChannels) ||
      '';

    let kbps = known && known[1] ? known[1] : null;
    if (!kbps && audioFmt) {
      const bps = Number(audioFmt.averageBitrate || audioFmt.bitrate);
      if (Number.isFinite(bps) && bps > 0) {
        kbps = Math.round(bps / 1000);
      }
    }

    const parts = [name];
    if (channels) parts.push(channels);
    if (kbps) parts.push(`${kbps} kbps`);
    return parts.join(' · ');
  }

  function upsertSummaryRow(contentEl, kind, label, valueText, anchorRow) {
    let el = contentEl.querySelector(`:scope > div[${ROW_ATTR}="${kind}"]`);
    if (!el) {
      el = anchorRow.cloneNode(true);
      el.setAttribute(ROW_ATTR, kind);
      el.removeAttribute(HIDE_ATTR);
      el.style.display = '';
      contentEl.insertBefore(el, anchorRow);
    } else if (el.nextElementSibling !== anchorRow && kind === 'audio') {
      contentEl.insertBefore(el, anchorRow);
    }

    const lab = el.firstElementChild;
    if (lab && lab.textContent !== label) {
      lab.textContent = label;
    }
    const span = el.querySelector(':scope > span');
    if (span) {
      const formatted = ' ' + valueText;
      if (span.textContent !== formatted) {
        span.textContent = formatted;
      }
    }
  }

  function removeSummaryRow(contentEl, kind) {
    const el = contentEl.querySelector(`:scope > div[${ROW_ATTR}="${kind}"]`);
    if (el) el.remove();
  }

  function updatePanel(panel) {
    if (!isPanelVisible(panel)) return;
    const contentEl = panel.querySelector('.html5-video-info-panel-content');
    if (!contentEl) return;

    const nativeRows = getNativeRows(contentEl);
    if (nativeRows.length === 0) return;

    const codecsRow = findRow(nativeRows, CODEC_VALUE_RE, ['Codecs']);
    const resRow = findRow(nativeRows, RES_VALUE_RE, ['Current / Optimal Res']);
    const colorRow = findRow(nativeRows, COLOR_VALUE_RE, ['Color']);
    const dateRow = CONFIG.formatLocalDate ? findDateRow(nativeRows) : null;

    const player = findPlayer();
    const { videoFmt, audioFmt, audioItag } = getActiveFormats(player);

    const codecsText = codecsRow ? codecsRow.text : '';
    const videoText = CONFIG.showVideoRow
      ? buildVideoSummary(codecsText, resRow ? resRow.text : '', colorRow ? colorRow.text : '', videoFmt)
      : '';
    const audioText = CONFIG.showAudioRow
      ? buildAudioSummary(codecsText, audioFmt, audioItag)
      : '';

    isMutating = true;
    try {
      ensureStyle();

      const anchor = (codecsRow && codecsRow.row) || nativeRows[0];
      if (videoText && anchor) {
        upsertSummaryRow(contentEl, 'video', CONFIG.videoLabel, videoText, anchor);
      } else {
        removeSummaryRow(contentEl, 'video');
      }

      if (audioText && anchor) {
        upsertSummaryRow(contentEl, 'audio', CONFIG.audioLabel, audioText, anchor);
      } else {
        removeSummaryRow(contentEl, 'audio');
      }

      if (dateRow) {
        const ts = parseDateTimestamp(dateRow.text);
        if (Number.isFinite(ts)) {
          const localStr = formatLocalDate(ts);
          dateRow.row.setAttribute(HIDE_ATTR, '1');
          let el = contentEl.querySelector(`:scope > div[${ROW_ATTR}="date"]`);
          if (!el) {
            el = dateRow.row.cloneNode(true);
            el.setAttribute(ROW_ATTR, 'date');
            el.removeAttribute(HIDE_ATTR);
            el.style.display = '';
            contentEl.insertBefore(el, dateRow.row.nextSibling);
          }
          const sp = el.querySelector(':scope > span');
          if (sp) {
            const formatted = ' ' + localStr;
            if (sp.textContent !== formatted) sp.textContent = formatted;
          }
        }
      }

      log('Updated:', { videoText, audioText });
    } finally {
      isMutating = false;
    }
  }

  function scheduleUpdate(panel) {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      if (panel && isPanelVisible(panel)) {
        updatePanel(panel);
      }
    });
  }

  function detachPanelObserver() {
    if (panelObserver) {
      panelObserver.disconnect();
      panelObserver = null;
    }
    observedPanel = null;
  }

  function syncPanelObserver() {
    const panel = document.querySelector('.html5-video-info-panel');
    if (!panel || !isPanelVisible(panel)) {
      detachPanelObserver();
      return;
    }

    if (panel !== observedPanel) {
      detachPanelObserver();
      observedPanel = panel;
      panelObserver = new MutationObserver(() => {
        if (isMutating) return;
        if (!isPanelVisible(panel)) {
          detachPanelObserver();
          return;
        }
        scheduleUpdate(panel);
      });
      panelObserver.observe(panel, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['style', 'class'],
      });
    }

    scheduleUpdate(panel);
  }

  function start() {
    syncPanelObserver();
    if (rootObserver) return;
    const target = document.body || document.documentElement;
    if (!target) return;

    rootObserver = new MutationObserver((mutations) => {
      if (isMutating) return;
      for (const m of mutations) {
        if (m.type === 'attributes') {
          if (m.target && m.target.classList && m.target.classList.contains('html5-video-info-panel')) {
            syncPanelObserver();
            return;
          }
        } else if (m.type === 'childList') {
          for (const node of m.addedNodes) {
            if (
              node.nodeType === 1 &&
              (node.classList?.contains('html5-video-info-panel') ||
                node.querySelector?.('.html5-video-info-panel'))
            ) {
              syncPanelObserver();
              return;
            }
          }
        }
      }
    });

    rootObserver.observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class'],
    });
  }

  if (document.body) {
    start();
  } else {
    window.addEventListener('DOMContentLoaded', start, { once: true });
  }
})();
