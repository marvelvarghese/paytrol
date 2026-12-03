/** Accent colours offered in Profile → Look. The first is the default. */
export const PT_ACCENTS = ["#0e1116", "#315e52", "#2563eb", "#7c3aed"] as const;
export const PT_THEME_KEY = "paytrol.theme";

/** Inline script for <head>: applies the saved look before first paint. */
export const THEME_BOOT = `(function(){try{var t=JSON.parse(localStorage.getItem('${PT_THEME_KEY}')||'{}');var d=t.dark===true;var a=typeof t.accent==='string'?t.accent:'${PT_ACCENTS[0]}';var e=document.documentElement;e.dataset.ptDark=d?'1':'0';var def=a.toLowerCase()==='${PT_ACCENTS[0]}';e.style.setProperty('--pt-p',d&&def?'#eef2f7':a);e.style.setProperty('--pt-onp',d&&def?'#0e1116':'#ffffff');}catch(_){}})();`;
