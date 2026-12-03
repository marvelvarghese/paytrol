export const PT_THEME_KEY = "paytrol.theme";

/** Inline script for <head>: applies the saved light/dark look before first paint. */
export const THEME_BOOT = `(function(){try{var t=JSON.parse(localStorage.getItem('${PT_THEME_KEY}')||'{}');document.documentElement.dataset.ptDark=t.dark===true?'1':'0';}catch(_){}})();`;
