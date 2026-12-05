export const PT_THEME_KEY = "paytrol.theme";

/**
 * Inline script for <head>: applies the saved look before first paint, and in
 * "system" (Auto) mode keeps following the phone on every screen.
 * Saved as {mode:"light"|"dark"|"system"}; older saves were {dark:boolean}.
 */
export const THEME_BOOT = `(function(){try{
var r=document.documentElement,q=window.matchMedia?matchMedia('(prefers-color-scheme: dark)'):null;
var t=JSON.parse(localStorage.getItem('${PT_THEME_KEY}')||'{}');
r.dataset.ptMode=t.mode||(t.dark===true?'dark':'light');
function paint(){var m=r.dataset.ptMode,d=m==='dark'||(m==='system'&&!!q&&q.matches);r.dataset.ptDark=d?'1':'0';
var meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.setAttribute('content',d?'#000000':'#c9d6df');}
paint();
if(q){var on=function(){if(r.dataset.ptMode==='system')paint();};q.addEventListener?q.addEventListener('change',on):q.addListener(on);}
document.addEventListener('DOMContentLoaded',paint);
}catch(_){}})();`;
