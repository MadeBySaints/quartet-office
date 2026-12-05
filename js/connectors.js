(function(){
  "use strict";
  const { $, toast } = App;

  /* Connectors are the only part of Quartet that talks to the network, and only
     to a service you configured with a credential you supplied (BYOC). The
     credential never reaches this file: desktop/preload.js exposes a few named
     verbs and desktop/main.js holds the secret and makes the request. */

  function api(){
    return window.desktop && window.desktop.connectors ? window.desktop.connectors : null;
  }

  const nodes = {
    state: $("#connect-state"),
    modeBot: $("#connect-mode-bot"),
    modeHook: $("#connect-mode-hook"),
    tokenRow: $("#connect-token-row"),
    token: $("#connect-token"),
    hookRow: $("#connect-hook-row"),
    hook: $("#connect-hook"),
    label: $("#connect-label"),
    save: $("#connect-save"),
    verify: $("#connect-verify"),
    forget: $("#connect-forget"),
    status: $("#connect-status"),
    guildRow: $("#connect-guild-row"),
    guild: $("#connect-guild"),
    channelRow: $("#connect-channel-row"),
    channel: $("#connect-channel"),
    message: $("#connect-message"),
    send: $("#connect-send"),
    refresh: $("#connect-refresh"),
    sendStatus: $("#connect-send-status")
  };

  let mode = "bot";
  let saved = { configured: false };
  let guilds = [];
  let channels = [];
  let busy = false;
  let view = "discord";

  const hook = {
    url: $("#hook-url"), label: $("#hook-label"), kind: $("#hook-kind"), save: $("#hook-save"),
    verify: $("#hook-verify"), forget: $("#hook-forget"), status: $("#hook-status"),
    message: $("#hook-message"), send: $("#hook-send"), sendStatus: $("#hook-send-status")
  };
  let hookSaved = { configured: false };
  let hookBusy = false;

  /* Email is the third connector: SMTP directly from this machine. The
     password lives beside the other credentials in the profile's connector
     file and is never returned to this file. */
  const mail = {
    host: $("#mail-host"), port: $("#mail-port"), security: $("#mail-security"),
    user: $("#mail-user"), pass: $("#mail-pass"), from: $("#mail-from"),
    save: $("#mail-save"), verify: $("#mail-verify"), forget: $("#mail-forget"),
    status: $("#mail-status"),
    sendTo: $("#mail-send-to"), subject: $("#mail-subject"), body: $("#mail-body"),
    send: $("#mail-send"), sendStatus: $("#mail-send-status")
  };
  let mailSaved = { configured: false };
  let mailBusy = false;

  function say(node, text, kind){
    if(!node) return;
    node.textContent = text;
    node.dataset.kind = kind || "";
  }

  function paint(){
    const has = !!(saved && saved.configured);
    if(nodes.state){
      nodes.state.textContent = has
        ? (saved.label || (saved.mode === "webhook" ? "Webhook" : "Bot")) + " · saved"
        : "Not configured";
      nodes.state.classList.toggle("on", has);
    }
    if(nodes.modeBot) nodes.modeBot.classList.toggle("on", mode === "bot");
    if(nodes.modeHook) nodes.modeHook.classList.toggle("on", mode === "webhook");
    if(nodes.tokenRow) nodes.tokenRow.hidden = mode !== "bot";
    if(nodes.hookRow) nodes.hookRow.hidden = mode !== "webhook";
    if(nodes.guildRow) nodes.guildRow.hidden = mode !== "bot";
    if(nodes.channelRow) nodes.channelRow.hidden = mode !== "bot";
    if(nodes.verify) nodes.verify.disabled = !has;
    if(nodes.forget) nodes.forget.disabled = !has;
    if(nodes.send) nodes.send.disabled = !has || busy;
    if(nodes.message) nodes.message.disabled = !has;
    if(nodes.label && document.activeElement !== nodes.label) nodes.label.value = saved.label || "";
    if(view === "slack") paintHooks();
    if(view === "mail") paintMail();
  }

  function paintSelect(select, items, placeholder, selected){
    if(!select) return;
    select.innerHTML = "";
    const first = document.createElement("option");
    first.value = "";
    first.textContent = placeholder;
    select.appendChild(first);
    items.forEach(item => {
      const opt = document.createElement("option");
      opt.value = item.id;
      opt.textContent = item.name;
      select.appendChild(opt);
    });
    select.value = items.some(i => i.id === selected) ? selected : "";
  }

  function adopt(cfg){
    saved = cfg && cfg.configured ? cfg : { configured: false };
    if(saved.mode) mode = saved.mode;
    paint();
    if(!saved.configured){
      say(nodes.status, "Nothing saved yet.", "");
      say(nodes.sendStatus, "Save a credential first.", "");
      return;
    }
    say(nodes.status, (saved.mode === "webhook" ? "Webhook" : "Bot") + " credential saved" +
      (saved.savedAt ? " " + App.relTime(saved.savedAt) : "") + ".", "ok");
    say(nodes.sendStatus, saved.mode === "bot"
      ? "Pick a server and channel, then send."
      : "Send posts to the webhook's own channel.", "");
  }

  function refresh(){
    const d = api();
    const result = refreshHooks();
    refreshMail();
    if(!d){
      if(nodes.state) nodes.state.textContent = "Desktop only";
      say(nodes.status, "Connectors need the Quartet desktop app — this window has no shell bridge.", "warn");
      return result;
    }
    return d.read().then(cfg => {
      adopt(cfg);
      if(saved.configured && saved.mode === "bot") return loadGuilds();
      return null;
    }).catch(() => say(nodes.status, "Could not read the connector settings.", "err"));
  }

  /* ------------------------------------------- Slack / generic webhook */

  function hookApi(){
    return window.desktop && window.desktop.hooks ? window.desktop.hooks : null;
  }

  function paintHooks(){
    const has = !!(hookSaved && hookSaved.configured);
    if(hook.verify) hook.verify.disabled = !has;
    if(hook.forget) hook.forget.disabled = !has;
    if(hook.send) hook.send.disabled = !has || hookBusy;
    if(hook.message) hook.message.disabled = !has;
    if(hook.label && document.activeElement !== hook.label) hook.label.value = hookSaved.label || "";
    if(hook.kind) hook.kind.value = hookSaved.kind || "slack";
    if(view === "slack" && nodes.state){
      nodes.state.textContent = has
        ? (hookSaved.label || hookSaved.host || "Webhook") + " · saved"
        : "Not configured";
      nodes.state.classList.toggle("on", has);
    }
  }

  function hookAdopt(cfg){
    hookSaved = cfg && cfg.configured ? cfg : { configured: false };
    paintHooks();
    if(!hookSaved.configured){
      say(hook.status, "Nothing saved yet.", "");
      say(hook.sendStatus, "Save a webhook first.", "");
      return;
    }
    say(hook.status, (hookSaved.kind === "teams" ? "Teams workflow" : hookSaved.kind === "generic" ? "Webhook" : "Slack webhook") +
      (hookSaved.host ? " saved for " + hookSaved.host : " saved") + ".", "ok");
    say(hook.sendStatus, hookSaved.kind === "teams"
      ? "Send posts an Adaptive Card to that Teams workflow."
      : "Send posts a { text } message to that endpoint.", "");
  }

  function refreshHooks(){
    const d = hookApi();
    if(!d){
      say(hook.status, "Connectors need the Quartet desktop app.", "warn");
      return Promise.resolve();
    }
    return d.read().then(hookAdopt)
      .catch(() => say(hook.status, "Could not read the webhook settings.", "err"));
  }

  function hookSave(){
    const d = hookApi();
    if(!d) return say(hook.status, "Connectors need the Quartet desktop app.", "warn");
    d.save({
      url: hook.url ? hook.url.value : "",
      label: hook.label ? hook.label.value.trim() : "",
      kind: hook.kind ? hook.kind.value : "slack"
    }).then(res => {
      if(!res || res.ok === false){
        say(hook.status, (res && res.error) || "That webhook could not be saved.", "err");
        return;
      }
      if(hook.url) hook.url.value = "";
      hookAdopt(res);
      toast("Webhook saved");
    }).catch(() => say(hook.status, "That webhook could not be saved.", "err"));
  }

  function hookVerify(){
    const d = hookApi();
    if(!d || !hookSaved.configured) return;
    say(hook.status, "Posting a test message…", "");
    d.verify().then(res => {
      if(res && res.ok){
        say(hook.status, "The endpoint accepted a test message.", "ok");
        toast("Webhook connected");
      } else {
        say(hook.status, (res && res.error) || "The endpoint refused the test message.", "err");
      }
    }).catch(() => say(hook.status, "Could not reach that webhook.", "err"));
  }

  function hookForget(){
    const d = hookApi();
    if(!d || !hookSaved.configured) return;
    d.clear().then(() => {
      hookAdopt({ configured: false });
      if(hook.message) hook.message.value = "";
      toast("Webhook removed");
    }).catch(() => say(hook.status, "Could not clear the webhook.", "err"));
  }

  function hookSend(){
    const d = hookApi();
    if(!d || !hookSaved.configured) return;
    const content = hook.message ? hook.message.value.trim() : "";
    if(!content){
      say(hook.sendStatus, "Type a message first.", "warn");
      if(hook.message) hook.message.focus();
      return;
    }
    hookBusy = true;
    paintHooks();
    say(hook.sendStatus, "Sending…", "");
    d.send({ content: content }).then(res => {
      hookBusy = false;
      paintHooks();
      if(res && res.ok){
        if(hook.message) hook.message.value = "";
        say(hook.sendStatus, "Sent.", "ok");
        toast("Message sent");
      } else {
        say(hook.sendStatus, (res && res.error) || "The webhook refused the message.", "err");
      }
    }).catch(() => {
      hookBusy = false;
      paintHooks();
      say(hook.sendStatus, "Could not reach that webhook.", "err");
    });
  }

  /* ------------------------------------------------------------- email */

  function mailApi(){
    return window.desktop && window.desktop.mail ? window.desktop.mail : null;
  }

  function paintMail(){
    const has = !!(mailSaved && mailSaved.configured);
    if(mail.verify) mail.verify.disabled = !has;
    if(mail.forget) mail.forget.disabled = !has;
    if(mail.send) mail.send.disabled = !has || mailBusy;
    if(view === "mail" && nodes.state){
      nodes.state.textContent = has ? (mailSaved.from || mailSaved.host) + " · saved" : "Not configured";
      nodes.state.classList.toggle("on", has);
    }
  }

  function mailAdopt(cfg){
    mailSaved = cfg && cfg.configured ? cfg : { configured: false };
    const fill = (el, value) => { if(el && document.activeElement !== el) el.value = value == null ? "" : String(value); };
    if(mailSaved.configured){
      fill(mail.host, mailSaved.host);
      fill(mail.port, mailSaved.port);
      fill(mail.security, mailSaved.security);
      fill(mail.user, mailSaved.user);
      fill(mail.from, mailSaved.from);
    }
    paintMail();
    if(!mailSaved.configured){
      say(mail.status, "Nothing saved yet.", "");
      say(mail.sendStatus, "Save an account first.", "");
      return;
    }
    say(mail.status, "Account saved for " + mailSaved.from +
      (mailSaved.savedAt ? " " + App.relTime(mailSaved.savedAt) : "") + ".", "ok");
    say(mail.sendStatus, "Sends straight from this machine to " + mailSaved.host + ".", "");
  }

  function refreshMail(){
    const d = mailApi();
    if(!d){
      say(mail.status, "Connectors need the Quartet desktop app.", "warn");
      return Promise.resolve();
    }
    return d.read().then(mailAdopt)
      .catch(() => say(mail.status, "Could not read the mail settings.", "err"));
  }

  function mailSave(){
    const d = mailApi();
    if(!d) return say(mail.status, "Connectors need the Quartet desktop app.", "warn");
    d.save({
      host: mail.host ? mail.host.value.trim() : "",
      port: mail.port ? mail.port.value.trim() : "",
      security: mail.security ? mail.security.value : "starttls",
      user: mail.user ? mail.user.value.trim() : "",
      pass: mail.pass ? mail.pass.value : "",
      from: mail.from ? mail.from.value.trim() : ""
    }).then(res => {
      if(!res || res.ok === false){
        say(mail.status, (res && res.error) || "That account could not be saved.", "err");
        return;
      }
      if(mail.pass) mail.pass.value = "";
      mailAdopt(res);
      toast("Mail account saved");
    }).catch(() => say(mail.status, "That account could not be saved.", "err"));
  }

  function mailVerify(){
    const d = mailApi();
    if(!d || !mailSaved.configured) return;
    say(mail.status, "Signing in to " + mailSaved.host + "…", "");
    d.verify().then(res => {
      if(res && res.ok){
        say(mail.status, "The server accepted the sign-in.", "ok");
        toast("Mail server connected");
      } else {
        say(mail.status, (res && res.error) || "The mail server refused the sign-in.", "err");
      }
    }).catch(() => say(mail.status, "Could not reach that mail server.", "err"));
  }

  function mailForget(){
    const d = mailApi();
    if(!d || !mailSaved.configured) return;
    d.clear().then(() => {
      mailAdopt({ configured: false });
      if(mail.body) mail.body.value = "";
      toast("Mail account removed");
    }).catch(() => say(mail.status, "Could not clear the mail settings.", "err"));
  }

  function mailSend(){
    const d = mailApi();
    if(!d || !mailSaved.configured) return;
    const to = mail.sendTo ? mail.sendTo.value.trim() : "";
    const subject = mail.subject ? mail.subject.value.trim() : "";
    const body = mail.body ? mail.body.value.trim() : "";
    if(!to){
      say(mail.sendStatus, "Enter a recipient.", "warn");
      if(mail.sendTo) mail.sendTo.focus();
      return;
    }
    if(!body){
      say(mail.sendStatus, "Type a message first.", "warn");
      if(mail.body) mail.body.focus();
      return;
    }
    mailBusy = true;
    paintMail();
    say(mail.sendStatus, "Sending…", "");
    d.send({ to: to, subject: subject, body: body }).then(res => {
      mailBusy = false;
      paintMail();
      if(res && res.ok){
        if(mail.body) mail.body.value = "";
        say(mail.sendStatus, "Sent.", "ok");
        toast("Email sent");
      } else {
        say(mail.sendStatus, (res && res.error) || "The mail server refused the message.", "err");
      }
    }).catch(() => {
      mailBusy = false;
      paintMail();
      say(mail.sendStatus, "Could not reach that mail server.", "err");
    });
  }

  function selectView(which){
    view = which === "slack" ? "slack" : which === "mail" ? "mail" : "discord";
    const discordPane = $("#connect-pane-discord");
    const slackPane = $("#connect-pane-slack");
    const mailPane = $("#connect-pane-mail");
    if(discordPane) discordPane.hidden = view !== "discord";
    if(slackPane) slackPane.hidden = view !== "slack";
    if(mailPane) mailPane.hidden = view !== "mail";
    const discordBtn = $("#connect-discord");
    const slackBtn = $("#connect-slack");
    const mailBtn = $("#connect-mail");
    if(discordBtn) discordBtn.classList.toggle("on", view === "discord");
    if(slackBtn) slackBtn.classList.toggle("on", view === "slack");
    if(mailBtn) mailBtn.classList.toggle("on", view === "mail");
    if(view === "slack") paintHooks(); else if(view === "mail") paintMail(); else paint();
  }

  function loadGuilds(){
    const d = api();
    if(!d || !saved.configured || saved.mode !== "bot") return Promise.resolve();
    return d.guilds().then(res => {
      if(!res || !res.ok){
        say(nodes.sendStatus, (res && res.error) || "Could not list servers.", "err");
        return;
      }
      guilds = res.guilds || [];
      paintSelect(nodes.guild, guilds, guilds.length ? "Choose a server" : "No servers for this bot", saved.guildId);
      if(saved.guildId) return loadChannels(saved.guildId);
      return null;
    }).catch(() => say(nodes.sendStatus, "Could not reach Discord.", "err"));
  }

  function loadChannels(guildId){
    const d = api();
    if(!d || !guildId) return Promise.resolve();
    return d.channels(guildId).then(res => {
      if(!res || !res.ok){
        say(nodes.sendStatus, (res && res.error) || "Could not list channels.", "err");
        return;
      }
      channels = res.channels || [];
      paintSelect(nodes.channel, channels,
        channels.length ? "Choose a channel" : "No text channels there", saved.channelId);
    }).catch(() => say(nodes.sendStatus, "Could not reach Discord.", "err"));
  }

  function remember(extra){
    const d = api();
    if(!d || !saved.configured) return Promise.resolve(null);
    return d.save(Object.assign({ mode: saved.mode, label: saved.label }, extra)).catch(() => null);
  }

  function chooseMode(next){
    mode = next === "webhook" ? "webhook" : "bot";
    paint();
    say(nodes.status, mode === "bot"
      ? "Paste the token from your own Discord application's Bot page."
      : "Paste the webhook URL from the channel's Integrations settings.", "");
  }

  function saveCredential(){
    const d = api();
    if(!d){
      say(nodes.status, "Connectors need the Quartet desktop app.", "warn");
      return;
    }
    const payload = { mode, label: nodes.label ? nodes.label.value.trim() : "" };
    if(mode === "bot") payload.token = nodes.token ? nodes.token.value : "";
    else payload.webhook = nodes.hook ? nodes.hook.value : "";
    if(mode === "bot" && saved.configured && saved.guildId) payload.guildId = saved.guildId;

    d.save(payload).then(res => {
      if(!res || res.ok === false){
        say(nodes.status, (res && res.error) || "That credential could not be saved.", "err");
        return;
      }
      if(nodes.token) nodes.token.value = "";
      if(nodes.hook) nodes.hook.value = "";
      adopt(res);
      say(nodes.status, "Saved to this profile on disk. Test it, then pick a channel.", "ok");
      if(res.mode === "bot") loadGuilds();
    }).catch(() => say(nodes.status, "That credential could not be saved.", "err"));
  }

  function verify(){
    const d = api();
    if(!d || !saved.configured) return;
    say(nodes.status, "Talking to Discord…", "");
    d.verify().then(res => {
      if(res && res.ok){
        say(nodes.status, "Connected as " + (res.name || "the credential") + ".", "ok");
        toast("Discord connected");
      } else {
        say(nodes.status, (res && res.error) || "Discord did not accept that credential.", "err");
      }
    }).catch(() => say(nodes.status, "Could not reach Discord.", "err"));
  }

  function forget(){
    const d = api();
    if(!d || !saved.configured) return;
    d.clear().then(() => {
      guilds = [];
      channels = [];
      paintSelect(nodes.guild, [], "Choose a server", "");
      paintSelect(nodes.channel, [], "Choose a channel", "");
      if(nodes.message) nodes.message.value = "";
      adopt({ configured: false });
      say(nodes.status, "Credential removed from this machine.", "");
      toast("Discord credential removed");
    }).catch(() => say(nodes.status, "Could not clear the connector settings.", "err"));
  }

  function send(){
    const d = api();
    if(!d || !saved.configured) return;
    const content = nodes.message ? nodes.message.value.trim() : "";
    if(!content){
      say(nodes.sendStatus, "Type a message first.", "warn");
      if(nodes.message) nodes.message.focus();
      return;
    }
    const channelId = saved.mode === "bot" && nodes.channel ? nodes.channel.value : "";
    if(saved.mode === "bot" && !channelId){
      say(nodes.sendStatus, "Pick a channel first.", "warn");
      return;
    }
    const selected = nodes.channel && nodes.channel.selectedIndex > 0
      ? nodes.channel.options[nodes.channel.selectedIndex].textContent
      : "";

    busy = true;
    paint();
    say(nodes.sendStatus, "Sending…", "");
    d.send({ content, channelId, channelName: selected }).then(res => {
      busy = false;
      paint();
      if(res && res.ok){
        if(nodes.message) nodes.message.value = "";
        say(nodes.sendStatus, "Sent to Discord.", "ok");
        toast("Sent to Discord");
      } else {
        say(nodes.sendStatus, (res && res.error) || "Discord refused the message.", "err");
      }
    }).catch(() => {
      busy = false;
      paint();
      say(nodes.sendStatus, "Could not reach Discord.", "err");
    });
  }

  if(nodes.modeBot) nodes.modeBot.addEventListener("click", () => chooseMode("bot"));
  $("#connect-discord").addEventListener("click", () => selectView("discord"));
  $("#connect-slack").addEventListener("click", () => selectView("slack"));
  $("#connect-mail").addEventListener("click", () => selectView("mail"));
  if(mail.save) mail.save.addEventListener("click", mailSave);
  if(mail.verify) mail.verify.addEventListener("click", mailVerify);
  if(mail.forget) mail.forget.addEventListener("click", mailForget);
  if(mail.send) mail.send.addEventListener("click", mailSend);
  if(mail.body) mail.body.addEventListener("keydown", e => {
    if(e.key === "Enter" && (e.ctrlKey || e.metaKey)){ e.preventDefault(); mailSend(); }
  });
  if(hook.save) hook.save.addEventListener("click", hookSave);
  if(hook.verify) hook.verify.addEventListener("click", hookVerify);
  if(hook.forget) hook.forget.addEventListener("click", hookForget);
  if(hook.send) hook.send.addEventListener("click", hookSend);
  if(hook.message) hook.message.addEventListener("keydown", e => {
    if(e.key === "Enter" && (e.ctrlKey || e.metaKey)){ e.preventDefault(); hookSend(); }
  });
  if(nodes.modeHook) nodes.modeHook.addEventListener("click", () => chooseMode("webhook"));
  if(nodes.save) nodes.save.addEventListener("click", saveCredential);
  if(nodes.verify) nodes.verify.addEventListener("click", verify);
  if(nodes.forget) nodes.forget.addEventListener("click", forget);
  if(nodes.send) nodes.send.addEventListener("click", send);
  if(nodes.refresh) nodes.refresh.addEventListener("click", () => {
    refresh().then(() => loadGuilds());
  });
  if(nodes.guild) nodes.guild.addEventListener("change", () => {
    const guildId = nodes.guild.value;
    paintSelect(nodes.channel, [], "Choose a channel", "");
    if(!guildId) return;
    remember({ guildId }).then(cfg => { if(cfg && cfg.configured) saved = cfg; });
    loadChannels(guildId);
  });
  if(nodes.channel) nodes.channel.addEventListener("change", () => {
    const channelId = nodes.channel.value;
    const name = nodes.channel.selectedIndex > 0
      ? nodes.channel.options[nodes.channel.selectedIndex].textContent
      : "";
    remember({ channelId, channelName: name, guildId: saved.guildId });
  });
  if(nodes.message) nodes.message.addEventListener("keydown", e => {
    if(e.key === "Enter" && (e.ctrlKey || e.metaKey)){
      e.preventDefault();
      send();
    }
  });

  if(!App.singleApp && App.palette && App.palette.add){
    App.palette.add({ label: "Open Connectors", hint: "App", run: () => App.goTo("connect") });
    App.palette.add({
      label: "Send a message to Discord", hint: "Connectors",
      run: () => {
        App.goTo("connect");
        setTimeout(() => { if(nodes.message) nodes.message.focus(); }, 60);
      }
    });
  }

  App.Connectors = { show: refresh, refresh };

  /* A hub window whose last view was Connectors starts on it, but shared.js
     boots before this file loads, so ask once the bridge is available. */
  const connectView = $("#view-connect");
  if(connectView && connectView.classList.contains("active")) setTimeout(refresh, 60);
})();
