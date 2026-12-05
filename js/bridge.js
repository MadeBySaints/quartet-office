window.App.Bridge = (function(){
  "use strict";

  /* Everything that crosses between apps lives here: picking a range out of
     a workbook, flattening a chart for a document or slide, and opening a
     shared file from another app.                                                */

  const { files, ui, toast, escapeHtml } = App;

  /* In a single-app desktop window the other app isn't on this page, so the
     hand-off becomes: write the file here, then open it in its own window. */
  function detached(){
    return !!(App.singleApp && window.desktop && window.desktop.openApp);
  }

  function books(){ return files.list("sheet"); }

  function chooseBook(title){
    const list = books();
    if(!list.length){
      toast("No workbooks yet — create one in Sheets.");
      return Promise.resolve(null);
    }
    if(list.length === 1) return Promise.resolve(files.get(list[0].id));
    return ui.pick({
      title,
      label: "Workbook",
      ok: "Next",
      options: list.map(m => ({ value: m.id, label: m.name }))
    }).then(id => (id ? files.get(id) : null));
  }

  function rangeDialog(book){
    const field = document.createElement("div");
    field.className = "modal-fields";

    const tabField = document.createElement("div");
    tabField.className = "field";
    const tabLabel = document.createElement("label");
    tabLabel.textContent = "Sheet";
    const tabSel = document.createElement("select");
    book.tabs.forEach((t, i) => {
      const o = document.createElement("option");
      o.value = i;
      o.textContent = t.name;
      tabSel.appendChild(o);
    });
    tabField.append(tabLabel, tabSel);

    const rangeField = document.createElement("div");
    rangeField.className = "field";
    const rangeLabel = document.createElement("label");
    rangeLabel.textContent = "Range";
    const rangeInput = document.createElement("input");
    rangeInput.value = "A1:D10";
    rangeInput.placeholder = "A1:D10";
    rangeField.append(rangeLabel, rangeInput);

    const hint = document.createElement("p");
    hint.style.fontSize = "12px";
    hint.style.color = "#8b93a3";
    hint.style.margin = "0";
    hint.textContent = "Column letters then row numbers, like A1:C8. The table is copied as values.";

    field.append(tabField, rangeField, hint);

    return ui.modal({
      title: "Table from " + book.name,
      body: field,
      actions: [
        { label: "Cancel" },
        { label: "Insert", primary: true, getValue: () => ({ tabIndex: +tabSel.value, range: rangeInput.value.trim() }) }
      ]
    });
  }

  function pickTable(){
    return chooseBook("Insert a sheet table").then(book => {
      if(!book) return null;
      return rangeDialog(book).then(choice => {
        if(!choice) return null;
        const res = App.apps.sheets.rangeTable(book, choice.tabIndex, choice.range);
        if(!res){
          toast("That range doesn't look right — try something like A1:D10.");
          return null;
        }
        res.bookName = book.name;
        return res;
      });
    });
  }

  function chartsIn(book){
    return book && App.apps.sheets ? App.apps.sheets.listCharts(book) : [];
  }

  function pickChart(){
    const candidates = books()
      .map(m => ({ meta: m, data: files.get(m.id) }))
      .filter(x => x.data && chartsIn(x.data).length);

    if(!candidates.length){
      toast("No charts yet — select cells in Sheets and press + Chart.");
      return Promise.resolve(null);
    }

    const pickBook = candidates.length === 1
      ? Promise.resolve(candidates[0].data)
      : ui.pick({
          title: "Insert a chart",
          label: "Workbook",
          ok: "Next",
          options: candidates.map(c => ({ value: c.meta.id, label: c.meta.name }))
        }).then(id => {
          const hit = candidates.filter(c => c.meta.id === id)[0];
          return hit ? hit.data : null;
        });

    return pickBook.then(book => {
      if(!book) return null;
      const charts = chartsIn(book);
      if(charts.length === 1) return resolveChart(book, charts[0]);
      return ui.pick({
        title: "Which chart?",
        label: "Chart",
        ok: "Insert",
        options: charts.map(c => ({ value: c.value, label: c.label }))
      }).then(value => {
        const hit = charts.filter(c => c.value === value)[0];
        return hit ? resolveChart(book, hit) : null;
      });
    });
  }

  function resolveChart(book, info){
    const res = App.apps.sheets.chartSvg(book, info.tabIndex, info.id);
    if(!res) return null;
    return {
      svg: res.svg,
      dataUrl: App.Charts.dataUrl(res.svg),
      title: res.title || "Chart",
      label: res.label || ""
    };
  }

  function figure(chart){
    return '<figure><img src="' + chart.dataUrl + '" alt="' + escapeHtml(chart.title) +
      '" style="max-width:100%"><figcaption>' + escapeHtml(chart.title) + '</figcaption></figure><p><br></p>';
  }

  function tableToDoc(html, label){
    if(detached()){
      const meta = files.create("doc", label || "Table", { html });
      window.desktop.openApp("docs", meta.id);
      toast("Opened in Docs");
      return;
    }
    const docs = App.apps.docs;
    if(!docs) return;
    if(docs.active()){
      docs.insert(html);
      App.goTo("docs");
      toast("Table added to the document");
    } else {
      docs.createWith(html, label || "Table");
      App.goTo("docs");
      toast("New document: " + (label || "Table"));
    }
  }

  function chartToDoc(chart){
    if(detached()){
      const meta = files.create("doc", chart.title, { html: figure(chart) });
      window.desktop.openApp("docs", meta.id);
      toast("Opened in Docs");
      return;
    }
    const docs = App.apps.docs;
    if(!docs) return;
    if(docs.active()){
      docs.insert(figure(chart));
      toast("Chart added to the document");
    } else {
      docs.createWith(figure(chart), chart.title);
      toast("New document: " + chart.title);
    }
    App.goTo("docs");
  }

  function chartToSlide(chart){
    if(detached()){
      const meta = files.create("deck", chart.title, {
        accent: "#c43e1c",
        index: 0,
        slides: [{ title: chart.title, body: "", notes: "", img: App.Charts.dataUrl(chart.svg) }]
      });
      window.desktop.openApp("slides", meta.id);
      toast("Opened in Slides");
      return;
    }
    const slides = App.apps.slides;
    if(!slides) return;
    const img = App.Charts.dataUrl(chart.svg);
    if(slides.active()){
      slides.addSlide({ title: chart.title, body: "", img });
      App.goTo("slides");
      toast("Chart added as a slide");
    } else {
      slides.createWith({ title: chart.title, body: "", img });
      App.goTo("slides");
      toast("New deck: " + chart.title);
    }
  }

  /* Photos sends a flattened PNG. Docs takes it as a figure, Slides as the
     image of a new slide — the same two shapes charts already use. */
  function photoFigure(photo){
    return '<figure><img src="' + photo.dataUrl + '" alt="' + escapeHtml(photo.title) +
      '" style="max-width:100%"><figcaption>' + escapeHtml(photo.title) + '</figcaption></figure><p><br></p>';
  }

  function photoToDoc(photo){
    if(!photo || !photo.dataUrl) return;
    const title = photo.title || "Photo";
    if(detached()){
      const meta = files.create("doc", title, { html: photoFigure(photo) });
      window.desktop.openApp("docs", meta.id);
      toast("Opened in Docs");
      return;
    }
    const docs = App.apps.docs;
    if(!docs) return;
    if(docs.active()){
      docs.insert(photoFigure(photo));
      toast("Photo added to the document");
    } else {
      docs.createWith(photoFigure(photo), title);
      toast("New document: " + title);
    }
    App.goTo("docs");
  }

  function photoToSlide(photo){
    if(!photo || !photo.dataUrl) return;
    const title = photo.title || "Photo";
    if(detached()){
      const meta = files.create("deck", title, {
        accent: "#c43e1c",
        index: 0,
        slides: [{ title, body: "", notes: "", img: photo.dataUrl }]
      });
      window.desktop.openApp("slides", meta.id);
      toast("Opened in Slides");
      return;
    }
    const slides = App.apps.slides;
    if(!slides) return;
    if(slides.active()){
      slides.addSlide({ title, body: "", img: photo.dataUrl });
      toast("Photo added as a slide");
    } else {
      slides.createWith({ title, body: "", img: photo.dataUrl });
      toast("New deck: " + title);
    }
    App.goTo("slides");
  }

  function pickAnyFile(){
    const all = files.all().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if(!all.length){
      toast("No files yet — make something in Docs, Sheets or Slides.");
      return Promise.resolve(null);
    }
    return ui.pick({
      title: "Share a file",
      label: "File",
      ok: "Share",
      options: all.map(m => ({ value: m.id, label: files.KINDS[m.kind].label + " · " + m.name }))
    }).then(id => (id ? files.meta(id) : null));
  }

  function openFile(id){
    const meta = files.meta(id);
    if(!meta){ toast("That file is gone."); return; }
    const app = files.KINDS[meta.kind].app;
    if(detached() && App.singleApp !== app){
      window.desktop.openApp(app, id);
      return;
    }
    App.goTo(app);
    const api = App.apps[app];
    if(api) api.open(id);
  }

  return { pickTable, pickChart, chartToDoc, chartToSlide, tableToDoc, photoToDoc, photoToSlide,
    pickAnyFile, openFile, figure };
})();
