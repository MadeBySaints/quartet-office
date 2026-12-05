window.App.Home = (function(){
  "use strict";

  /* Shared file browser used by Docs, Sheets and Slides. */

  function mount(kind, el, opts){
    const { files, escapeHtml, relTime, ui, toast } = App;
    const info = files.KINDS[kind];

    function render(){
      el.innerHTML = "";

      const add = document.createElement("button");
      add.className = "file-card new";
      add.innerHTML = '<span class="fc-plus">+</span><span class="fc-name"></span><span class="fc-meta"></span>';
      add.querySelector(".fc-name").textContent = "New " + info.label.toLowerCase();
      add.querySelector(".fc-meta").textContent = "Start from scratch";
      add.addEventListener("click", () => opts.onNew());
      el.appendChild(add);

      const list = files.list(kind);
      if(!list.length){
        const p = document.createElement("p");
        p.className = "home-empty";
        p.textContent = "Nothing here yet — make a new " + info.label.toLowerCase() +
          " or restore a backup from the rail on the left.";
        el.appendChild(p);
        return;
      }
      list.forEach(m => el.appendChild(card(m)));
    }

    function card(m){
      const d = document.createElement("div");
      d.className = "file-card";
      d.tabIndex = 0;
      d.setAttribute("role", "button");
      d.setAttribute("aria-label", "Open " + m.name);
      d.innerHTML =
        '<span class="fc-icon" style="background:' + info.color + '">' + info.icon + '</span>' +
        '<span class="fc-name"></span>' +
        '<span class="fc-meta"></span>' +
        '<span class="fc-actions">' +
          '<button data-a="rename">Rename</button>' +
          '<button data-a="dup">Duplicate</button>' +
          '<button data-a="del">Delete</button>' +
        '</span>';
      d.querySelector(".fc-name").textContent = m.name;
      d.querySelector(".fc-meta").textContent = info.label + " · edited " + relTime(m.updatedAt);

      d.addEventListener("click", e => {
        const btn = e.target.closest("[data-a]");
        if(!btn){ opts.onOpen(m.id); return; }
        e.stopPropagation();
        const action = btn.dataset.a;

        if(action === "rename"){
          ui.ask({ title:"Rename " + info.label.toLowerCase(), label:"Name", value:m.name, ok:"Rename" })
            .then(name => { if(name){ files.rename(m.id, name); render(); } });
        } else if(action === "dup"){
          const copy = files.duplicate(m.id);
          if(copy){ toast("Duplicated as " + copy.name); render(); }
        } else if(action === "del"){
          ui.confirm({
            title: "Delete " + info.label.toLowerCase() + "?",
            body: "“" + escapeHtml(m.name) + "” will be removed from this browser. This can't be undone.",
            ok: "Delete"
          }).then(yes => {
            if(!yes) return;
            files.remove(m.id);
            toast("Deleted " + m.name);
            render();
          });
        }
      });

      d.addEventListener("keydown", e => {
        if(e.key === "Enter" || e.key === " "){ e.preventDefault(); opts.onOpen(m.id); }
      });

      return d;
    }

    render();
    return { render };
  }

  return { mount };
})();
