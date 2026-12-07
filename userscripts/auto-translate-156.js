/*
 * VacuumTube Mod Userscript: 156 WEB Auto-Translate Languages
 * Repository: atrugiel69/vacuumtubemod-extras
 * File: userscripts/auto-translate-156.js
 *
 * Expands YouTube TV's native Auto-translate caption menu from its small
 * default subset to all 156 YouTube WEB auto-translation target languages.
 *
 * Runs at document-start and merges the static 156-language catalog into
 * playerCaptionsTracklistRenderer.translationLanguages without any extra
 * network requests, HTML scraping, or polling.
 */

(function () {
  'use strict';

  if (window.__vtmodAutoTranslate156Loaded) return;
  window.__vtmodAutoTranslate156Loaded = true;

  const CONFIG = {
    // Sort the merged Auto-translate language list alphabetically by name.
    // Set to false to keep YouTube TV's original subset first and append the rest.
    sortAlphabetically: true,

    // Log merged language counts to the console for troubleshooting.
    debug: false,
  };

  // Static catalog of 156 YouTube WEB auto-translation target languages [code, name].
  const WEB_LANGUAGES = [
    ["ab", "Abkhazian"],
    ["aa", "Afar"],
    ["af", "Afrikaans"],
    ["ak", "Akan"],
    ["sq", "Albanian"],
    ["am", "Amharic"],
    ["ar", "Arabic"],
    ["hy", "Armenian"],
    ["as", "Assamese"],
    ["ay", "Aymara"],
    ["az", "Azerbaijani"],
    ["bn", "Bangla"],
    ["ba", "Bashkir"],
    ["eu", "Basque"],
    ["be", "Belarusian"],
    ["bho", "Bhojpuri"],
    ["bs", "Bosnian"],
    ["br", "Breton"],
    ["bg", "Bulgarian"],
    ["my", "Burmese"],
    ["ca", "Catalan"],
    ["ceb", "Cebuano"],
    ["zh-Hans", "Chinese (Simplified)"],
    ["zh-Hant", "Chinese (Traditional)"],
    ["co", "Corsican"],
    ["hr", "Croatian"],
    ["cs", "Czech"],
    ["da", "Danish"],
    ["dv", "Divehi"],
    ["nl", "Dutch"],
    ["dz", "Dzongkha"],
    ["en", "English"],
    ["eo", "Esperanto"],
    ["et", "Estonian"],
    ["ee", "Ewe"],
    ["fo", "Faroese"],
    ["fj", "Fijian"],
    ["fil", "Filipino"],
    ["fi", "Finnish"],
    ["fr", "French"],
    ["gaa", "Ga"],
    ["gl", "Galician"],
    ["lg", "Ganda"],
    ["ka", "Georgian"],
    ["de", "German"],
    ["el", "Greek"],
    ["gn", "Guarani"],
    ["gu", "Gujarati"],
    ["ht", "Haitian Creole"],
    ["ha", "Hausa"],
    ["haw", "Hawaiian"],
    ["iw", "Hebrew"],
    ["hi", "Hindi"],
    ["hmn", "Hmong"],
    ["hu", "Hungarian"],
    ["is", "Icelandic"],
    ["ig", "Igbo"],
    ["id", "Indonesian"],
    ["iu", "Inuktitut"],
    ["ga", "Irish"],
    ["it", "Italian"],
    ["ja", "Japanese"],
    ["jv", "Javanese"],
    ["kl", "Kalaallisut"],
    ["kn", "Kannada"],
    ["kk", "Kazakh"],
    ["kha", "Khasi"],
    ["km", "Khmer"],
    ["rw", "Kinyarwanda"],
    ["ko", "Korean"],
    ["kri", "Krio"],
    ["ku", "Kurdish"],
    ["ky", "Kyrgyz"],
    ["lo", "Lao"],
    ["la", "Latin"],
    ["lv", "Latvian"],
    ["ln", "Lingala"],
    ["lt", "Lithuanian"],
    ["lua", "Luba-Lulua"],
    ["luo", "Luo"],
    ["lb", "Luxembourgish"],
    ["mk", "Macedonian"],
    ["mg", "Malagasy"],
    ["ms", "Malay"],
    ["ml", "Malayalam"],
    ["mt", "Maltese"],
    ["gv", "Manx"],
    ["mi", "Māori"],
    ["mr", "Marathi"],
    ["mn", "Mongolian"],
    ["mfe", "Morisyen"],
    ["ne", "Nepali"],
    ["new", "Newari"],
    ["nso", "Northern Sotho"],
    ["no", "Norwegian"],
    ["ny", "Nyanja"],
    ["oc", "Occitan"],
    ["or", "Odia"],
    ["om", "Oromo"],
    ["os", "Ossetic"],
    ["pam", "Pampanga"],
    ["ps", "Pashto"],
    ["fa", "Persian"],
    ["pl", "Polish"],
    ["pt", "Portuguese"],
    ["pt-PT", "Portuguese (Portugal)"],
    ["pa", "Punjabi"],
    ["qu", "Quechua"],
    ["ro", "Romanian"],
    ["rn", "Rundi"],
    ["ru", "Russian"],
    ["sm", "Samoan"],
    ["sg", "Sango"],
    ["sa", "Sanskrit"],
    ["gd", "Scottish Gaelic"],
    ["sr", "Serbian"],
    ["crs", "Seselwa Creole French"],
    ["sn", "Shona"],
    ["sd", "Sindhi"],
    ["si", "Sinhala"],
    ["sk", "Slovak"],
    ["sl", "Slovenian"],
    ["so", "Somali"],
    ["st", "Southern Sotho"],
    ["es", "Spanish"],
    ["su", "Sundanese"],
    ["sw", "Swahili"],
    ["ss", "Swati"],
    ["sv", "Swedish"],
    ["tg", "Tajik"],
    ["ta", "Tamil"],
    ["tt", "Tatar"],
    ["te", "Telugu"],
    ["th", "Thai"],
    ["bo", "Tibetan"],
    ["ti", "Tigrinya"],
    ["to", "Tongan"],
    ["ts", "Tsonga"],
    ["tn", "Tswana"],
    ["tum", "Tumbuka"],
    ["tr", "Turkish"],
    ["tk", "Turkmen"],
    ["uk", "Ukrainian"],
    ["ur", "Urdu"],
    ["ug", "Uyghur"],
    ["uz", "Uzbek"],
    ["ve", "Venda"],
    ["vi", "Vietnamese"],
    ["war", "Waray"],
    ["cy", "Welsh"],
    ["fy", "Western Frisian"],
    ["wo", "Wolof"],
    ["xh", "Xhosa"],
    ["yi", "Yiddish"],
    ["yo", "Yoruba"],
    ["zu", "Zulu"],
  ];

  const LANG_CODE_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/;

  function log(...args) {
    if (CONFIG.debug) {
      console.log('[vtmod:auto-translate-156]', ...args);
    }
  }

  function extractLanguageName(item) {
    if (!item || typeof item !== 'object') return '';
    const ln = item.languageName;
    if (typeof ln === 'string') return ln;
    if (ln && typeof ln.simpleText === 'string') return ln.simpleText;
    if (ln && Array.isArray(ln.runs)) {
      return ln.runs.map((r) => (r && typeof r.text === 'string' ? r.text : '')).join('');
    }
    return item.languageCode || '';
  }

  function mergeTranslationLanguages(renderer) {
    if (
      !renderer ||
      typeof renderer !== 'object' ||
      !Array.isArray(renderer.captionTracks) ||
      renderer.captionTracks.length === 0
    ) {
      return 0;
    }

    const original = Array.isArray(renderer.translationLanguages)
      ? renderer.translationLanguages
      : [];
    const existing = new Map();

    for (const item of original) {
      if (item && typeof item === 'object' && typeof item.languageCode === 'string') {
        existing.set(item.languageCode, item);
      }
    }

    let added = 0;
    for (const [code, name] of WEB_LANGUAGES) {
      if (!LANG_CODE_RE.test(code) || !name || existing.has(code)) continue;
      existing.set(code, {
        languageCode: code,
        languageName: { simpleText: name },
      });
      added++;
    }

    if (added === 0 && original.length > 0) return 0;

    const merged = Array.from(existing.values());
    if (CONFIG.sortAlphabetically) {
      merged.sort((a, b) =>
        extractLanguageName(a).localeCompare(extractLanguageName(b), undefined, {
          sensitivity: 'base',
        })
      );
    }

    renderer.translationLanguages = merged;
    return added;
  }

  function patchPlayerPayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;

    let totalAdded = 0;
    const sources = [];
    if (payload.captions) sources.push(payload);
    if (payload.playerResponse && payload.playerResponse.captions) {
      sources.push(payload.playerResponse);
    }

    for (const source of sources) {
      const renderer = source.captions && source.captions.playerCaptionsTracklistRenderer;
      if (renderer) {
        totalAdded += mergeTranslationLanguages(renderer);
      }
    }

    if (totalAdded > 0) {
      const vid =
        (payload.videoDetails && payload.videoDetails.videoId) ||
        (payload.playerResponse &&
          payload.playerResponse.videoDetails &&
          payload.playerResponse.videoDetails.videoId) ||
        '';
      log(`Merged ${totalAdded} translation languages${vid ? ' for ' + vid : ''}`);
    }
  }

  // 1. Hook JSON.parse (used by YouTube TV XHR /youtubei/v1/player responses)
  const origJsonParse = JSON.parse;
  if (typeof origJsonParse === 'function' && !origJsonParse.__vtmodAutoTranslate156Hooked) {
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
    wrappedParse.__vtmodAutoTranslate156Hooked = true;
    // Preserve VacuumTube's internal raw parser reference if present
    if (origJsonParse.__vtRawParse) {
      Object.defineProperty(wrappedParse, '__vtRawParse', {
        value: origJsonParse.__vtRawParse,
      });
    }
    JSON.parse = wrappedParse;
  }

  // 2. Hook Response.prototype.json (covers fetch()-based /youtubei/v1/player responses)
  if (
    typeof window.Response === 'function' &&
    window.Response.prototype &&
    typeof window.Response.prototype.json === 'function' &&
    !window.Response.prototype.json.__vtmodAutoTranslate156Hooked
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
    wrappedResponseJson.__vtmodAutoTranslate156Hooked = true;
    window.Response.prototype.json = wrappedResponseJson;
  }

  // 3. Patch already-present ytInitialPlayerResponse if any
  try {
    if (window.ytInitialPlayerResponse) {
      patchPlayerPayload(window.ytInitialPlayerResponse);
    }
  } catch (_) {
    // Ignore
  }
})();
