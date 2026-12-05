export const PT_THEME_KEY = "paytrol.theme";

/**
 * Inline script for <head>: applies the saved look before first paint.
 * Saved as {mode:"light"|"dark"|"system"}; older saves were {dark:boolean}.
 */
export const THEME_BOOT = `(function(){try{var t=JSON.parse(localStorage.getItem('${PT_THEME_KEY}')||'{}');var m=t.mode||(t.dark===true?'dark':'light');var d=m==='dark'||(m==='system'&&window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.ptDark=d?'1':'0';document.documentElement.dataset.ptMode=m;}catch(_){}})();`;
