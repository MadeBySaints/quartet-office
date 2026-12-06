/* Paint the right theme before the first frame. Stored value is JSON.

   This is a separate file, not an inline script, so index.html can carry a
   Content-Security-Policy with no inline script. It must load before the
   stylesheet: the first paint then already has the right token values. */
(function(){
  "use strict";
  try {
    var pref = JSON.parse(localStorage.getItem("quartet.theme") || '"system"');
    var dark = pref === "dark" || (pref !== "light" &&
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.dataset.themePref = pref;
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
  } catch(e){
    document.documentElement.dataset.theme = "light";
    document.documentElement.dataset.themePref = "system";
  }

  /* A CSP refusal is a bug in this page, not a cosmetic warning. This runs
     before every other script so the list covers the whole session; the smoke
     run expects it to be empty. Capped so a broken page cannot grow it. */
  window.addEventListener("securitypolicyviolation", function(event){
    var list = window.__cspViolations = window.__cspViolations || [];
    if(list.length < 20){
      list.push(event.violatedDirective + " " + (event.blockedURI || "inline"));
    }
  });
})();
