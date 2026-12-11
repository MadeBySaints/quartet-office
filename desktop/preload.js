"use strict";

const { contextBridge, ipcRenderer } = require("electron");

/* The page only gets these things: it can ask for another app window, be told
   to open a file, learn that it's running on the desktop, keep automatic
   backups on disk (the renderer's own storage is too small for them), and save
   photo projects — which hold image data — as files beside those backups. No
   Node access reaches the UI. */

contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  platform: process.platform,
  openApp(appName, fileId){
    ipcRenderer.send("quartet:open-app", { app: String(appName || ""), fileId: fileId || null });
  },
  /* The shell tells the one window which program tab to show (menu, a second
     launch, a hand-off from another feature). */
  onOpenApp(callback){
    ipcRenderer.on("quartet:go-app", (event, payload) => callback(payload || {}));
  },
  /* A document link never navigates the app window. Only http(s) targets reach
     the system browser; the shell validates the scheme again. */
  openExternal(url){ return ipcRenderer.invoke("quartet:open-external", String(url || "")); },
  onOpenFile(callback){
    ipcRenderer.on("quartet:open-file", (event, fileId) => callback(fileId));
  },
  /* A document passed on the command line (an associated file double-click). */
  onOpenAssociated(callback){
    ipcRenderer.on("quartet:open-associated", (event, payload) => callback(payload || {}));
  },
  backups: {
    save(payload){ return ipcRenderer.invoke("quartet:backup-save", payload); },
    list(){ return ipcRenderer.invoke("quartet:backup-list"); },
    read(name){ return ipcRenderer.invoke("quartet:backup-read", String(name || "")); }
  },
  photos: {
    save(id, project){ return ipcRenderer.invoke("quartet:photo-save", { id: String(id || ""), project }); },
    list(){ return ipcRenderer.invoke("quartet:photo-list"); },
    read(id){ return ipcRenderer.invoke("quartet:photo-read", String(id || "")); },
    remove(id){ return ipcRenderer.invoke("quartet:photo-remove", String(id || "")); },
    prune(ids){ return ipcRenderer.invoke("quartet:photo-prune", Array.isArray(ids) ? ids.map(String) : []); },
    pin(id, pinned){ return ipcRenderer.invoke("quartet:photo-pin", String(id || ""), pinned === true); }
  },
  /* BYOC connectors. The renderer never sees the credential: main holds it and
     performs the request, so no token can reach a document or a console log. */
  connectors: {
    read(){ return ipcRenderer.invoke("quartet:connector-read"); },
    save(payload){ return ipcRenderer.invoke("quartet:connector-save", payload || {}); },
    clear(){ return ipcRenderer.invoke("quartet:connector-clear"); },
    verify(){ return ipcRenderer.invoke("quartet:discord-verify"); },
    guilds(){ return ipcRenderer.invoke("quartet:discord-guilds"); },
    channels(guildId){ return ipcRenderer.invoke("quartet:discord-channels", String(guildId || "")); },
    send(payload){ return ipcRenderer.invoke("quartet:discord-send", payload || {}); }
  },
  /* Slack-compatible / generic JSON webhooks. Same model as Discord: the URL
     stays in the main process and the renderer only names the action. */
  hooks: {
    read(){ return ipcRenderer.invoke("quartet:webhook-read"); },
    save(payload){ return ipcRenderer.invoke("quartet:webhook-save", payload || {}); },
    clear(){ return ipcRenderer.invoke("quartet:webhook-clear"); },
    verify(){ return ipcRenderer.invoke("quartet:webhook-verify"); },
    send(payload){ return ipcRenderer.invoke("quartet:webhook-send", payload || {}); }
  },
  /* Email over the user's own SMTP server. Like the other connectors, the
     password stays in the main process and the renderer only names the action. */
  mail: {
    read(){ return ipcRenderer.invoke("quartet:mail-read"); },
    save(payload){ return ipcRenderer.invoke("quartet:mail-save", payload || {}); },
    clear(){ return ipcRenderer.invoke("quartet:mail-clear"); },
    verify(){ return ipcRenderer.invoke("quartet:mail-verify"); },
    send(payload){ return ipcRenderer.invoke("quartet:mail-send", payload || {}); }
  },
  /* The audience window opens a second, read-only presenter window. */
  presenter: {
    open(){ return ipcRenderer.invoke("quartet:presenter-open"); },
    close(){ return ipcRenderer.invoke("quartet:presenter-close"); }
  },
  /* Real PDF export: the renderer builds the print page, the shell prints it. */
  pdf: {
    save(payload){ return ipcRenderer.invoke("quartet:pdf-save", payload || {}); },
    importPages(){ return ipcRenderer.invoke("quartet:pdf-import"); }
  },
  /* Excel import: the shell expands the .xlsx container and returns its XML. */
  xlsx: {
    pick(){ return ipcRenderer.invoke("quartet:xlsx-pick"); }
  },
  /* PowerPoint import: same container trick, plus media as data URLs. */
  pptx: {
    pick(){ return ipcRenderer.invoke("quartet:pptx-pick"); }
  },
  /* Word import: body XML, relationships and media expanded by the shell. */
  docx: {
    pick(){ return ipcRenderer.invoke("quartet:docx-pick"); }
  },
  /* Every other format goes through one picker: the shell returns the file's
     bytes, or a ZIP container's named entries, and js/importers.js picks the
     reader. No path or file handle crosses the bridge. */
  formats: {
    pick(options){ return ipcRenderer.invoke("quartet:format-pick", options || {}); }
  },
  /* Per-file snapshots on disk, newest ten. */
  versions: {
    save(id, data){ return ipcRenderer.invoke("quartet:version-save", { id: String(id || ""), data }); },
    list(id){ return ipcRenderer.invoke("quartet:version-list", String(id || "")); },
    read(id, name){ return ipcRenderer.invoke("quartet:version-read", { id: String(id || ""), name: String(name || "") }); }
  }
});
