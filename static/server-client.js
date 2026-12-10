// Connects the app to the own server: login, data, user management, log and camera.
(() => {
  const el = (tag, props, ...kids) => { const {selected, ...rest} = props || {}; const e = Object.assign(document.createElement(tag), rest); if (selected) e.selected = true; e.append(...kids.filter(Boolean)); return e; };
  const ROLE = {admin:"Admin", buero:"Büro", werkstatt:"Werkstatt", buchhaltung:"Buchhaltung"};
  let me = null, signedIn;
  const ready = new Promise(r => signedIn = r);

  async function api(method, path, body){
    const res = await fetch(path, {method, headers: method === "GET" ? {} : {"Content-Type":"application/json","X-App":"1"}, body: body ? JSON.stringify(body) : undefined});
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && path !== "/api/login" && me) location.reload();
      throw Object.assign(new Error(data.error || "Fehler"), {status:res.status});
    }
    return data;
  }

  function dialog(title, closable, ...content){
    const d = el("dialog", {}, el("h2",{textContent:title}), ...content, closable && el("button",{type:"button",textContent:"Schliessen",onclick:() => d.close()}));
    d.addEventListener("close", () => d.remove());
    if (!closable) {
      // The key itself is stopped too: Chrome closes a dialog on a second Escape despite "cancel".
      d.addEventListener("cancel", e => e.preventDefault());
      d.addEventListener("keydown", e => { if (e.key === "Escape") e.preventDefault(); });
    }
    document.body.append(d); d.showModal();
    return d;
  }

  function form(title, closable, fields, button, submit){
    const error = el("div",{className:"late",role:"alert"});
    const inputs = fields.map(([name,label,type,auto]) => el("label",{}, label, el("input",{name,type,required:true,autocomplete:auto,autocapitalize:"off"})));
    const f = el("form",{}, ...inputs, error, el("button",{className:"primary",textContent:button}));
    f.style.cssText = "display:flex;flex-direction:column;gap:10px";
    f.onsubmit = async e => {
      e.preventDefault(); error.textContent = "";
      try { await submit(Object.fromEntries(new FormData(f))); } catch (x) { error.textContent = x.message; }
    };
    return dialog(title, closable, f);
  }

  const changePassword = forced => form(forced ? "Eigenes Passwort festlegen" : "Passwort ändern", !forced,
    [["old","Bisheriges Passwort","password","current-password"],["new","Neues Passwort (mind. 10 Zeichen)","password","new-password"],["again","Neues Passwort wiederholen","password","new-password"]],
    "Speichern", async v => {
      if (v.new !== v.again) throw new Error("Die beiden neuen Passwörter sind verschieden.");
      await api("POST","/api/password",{old:v.old,new:v.new});
      location.reload();
    });

  const select = (label, options, value, onchange) => el("select",{ariaLabel:label,onchange}, ...options.map(([v,t]) => el("option",{value:v,textContent:t,selected:v === value})));
  const stations = () => [["","Keine Station"], ...STATIONS];
  const SCAN = [["2","Scan: Start, dann Fertig"],["1","Scan: gleich Fertig"],["","Scan: nur öffnen"]];
  const fixed = (checked, onchange) => { const box = el("input",{type:"checkbox",checked,onchange}); return [box, el("label",{className:"check"}, box, "Station fest")]; };

  async function showUsers(){
    const users = await api("GET","/api/users");
    let d;
    const error = el("div",{className:"late",role:"alert"});
    const send = async (method, path, body) => {
      try { await api(method, path, body); d.close(); await showUsers(); }
      catch (x) { error.textContent = x.message; error.scrollIntoView({block:"nearest"}); }
    };
    const name = el("input",{placeholder:"Name",required:true,ariaLabel:"Name",autocomplete:"off"});
    const password = el("input",{type:"password",placeholder:"Passwort (mind. 10 Zeichen)",required:true,ariaLabel:"Passwort",autocomplete:"new-password"});
    const role = select("Rolle", Object.entries(ROLE), "werkstatt");
    const station = select("Station", stations(), "");
    const [lock, lockLabel] = fixed(false);
    const scan = select("Beim Scannen", SCAN, "2");
    const add = el("form",{className:"row"}, name, password, role, station, lockLabel, scan, el("button",{className:"primary",textContent:"Benutzer anlegen"}));
    add.onsubmit = e => { e.preventDefault(); send("POST","/api/users",{name:name.value,password:password.value,role:role.value,station:station.value,locked:lock.checked,scanmode:scan.value}); };
    d = dialog("Benutzer", true, add, error, ...users.map(u => {
      const own = u.login === me.login, patch = body => send("PATCH","/api/users/"+u.id, body);
      const st = select("Station von " + u.name, stations(), u.station, () => patch({station:st.value, locked: !!st.value && box.checked}));
      const [box, boxLabel] = fixed(!!u.locked, () => patch({station:st.value, locked:box.checked}));
      const pw = el("input",{type:"password",placeholder:"Neues Passwort",ariaLabel:"Neues Passwort für " + u.name,autocomplete:"new-password"});
      return el("div",{className:"entry row"},
        el("b",{className:"grow",textContent:u.name + (u.active ? "" : " (gesperrt)")}),
        own ? el("span",{textContent:ROLE[u.role]}) : select("Rolle von " + u.name, Object.entries(ROLE), u.role, e => patch({role:e.target.value})),
        st, boxLabel, select("Beim Scannen für " + u.name, SCAN, u.scanmode, e => patch({scanmode:e.target.value})),
        !own && pw, !own && el("button",{textContent:"Passwort setzen",onclick:() => patch({password:pw.value})}),
        !own && el("button",{textContent: u.active ? "Sperren" : "Entsperren",onclick:() => patch({active:!u.active})}));
    }));
  }

  // ---- storage after the last station ----
  const PLACES = ["Halle 1","Halle 2","Kleinteile H1","Kleinteile H2","Draussen"];
  const PACKS = ["Paletten","Palette klein","Verschlag","Schachtel","Lose","Auf Holz"];
  const SIZED = ["Verschlag","Auf Holz"];

  // lastStation is set right after finishing: then the page can only be left by saving or by taking the report back.
  window.askStorage = (order, lastStation) => {
    if (document.querySelector("dialog.lager") || me.role === "buchhaltung") return;
    const rows = [], list = el("div"), error = el("div",{className:"late",role:"alert"});
    function addRow(old){
      const choose = (label, options, value) => { const s = select(label, [["","Bitte wählen"], ...options.map(x => [x,x])], value); s.required = true; return s; };
      const ort = choose("Lagerort", PLACES, old?.ort || ""), pack = choose("Verpackung", PACKS, old?.verpackung || "");
      const count = el("input",{type:"number",min:1,max:99999,required:true,ariaLabel:"Anzahl",value:old?.anzahl || ""});
      const sizes = [["laenge","Länge (m)"],["breite","Breite (m)"],["hoehe","Höhe (m), freiwillig"]]
        .map(([key,label]) => [key, el("input",{type:"number",min:0.01,max:100,step:0.01,inputMode:"decimal",ariaLabel:label,value:old?.[key] || ""}), label]);
      const sizeBox = el("div",{className:"grid"}, ...sizes.map(([,input,label]) => el("label",{},label,input)));
      const sync = () => { const need = SIZED.includes(pack.value); sizeBox.hidden = !need; sizes.forEach(([key,input]) => { input.required = need && key !== "hoehe"; input.disabled = !need; }); };
      pack.onchange = sync; sync();
      const row = {read: () => ({ort:ort.value, verpackung:pack.value, anzahl:count.value, ...Object.fromEntries(sizes.map(([key,input]) => [key,input.value]))})};
      const box = el("div",{className:"entry"}, el("div",{className:"grid"}, el("label",{},"Lagerort",ort), el("label",{},"Verpackung",pack), el("label",{},"Anzahl",count)), sizeBox,
        rows.length > 0 && el("button",{type:"button",textContent:"Position entfernen",onclick:() => { rows.splice(rows.indexOf(row),1); box.remove(); }}));
      rows.push(row); list.append(box);
    }
    (order.lager?.length ? order.lager : [null]).forEach(addRow);
    const leave = el("button",{type:"button",textContent: lastStation ? "Fertigmeldung war falsch" : "Abbrechen", onclick: async () => {
      if (lastStation) {
        try { await write("POST",`/api/orders/${order.id}/book`,{station:lastStation,action:"start"}); } catch (x) { error.textContent = x.message; return; }
      }
      d.close();
    }});
    const f = el("form",{}, list, el("button",{type:"button",textContent:"+ Weitere Position",onclick:() => addRow()}), error,
      el("div",{className:"row"}, el("button",{className:"primary",textContent:"Lagerung speichern"}), leave));
    f.onsubmit = async e => {
      e.preventDefault();
      try { await write("POST",`/api/orders/${order.id}/storage`,{lager:rows.map(r => r.read())}); d.close(); say("Lagerung gespeichert"); }
      catch (x) { error.textContent = x.message; }
    };
    const d = dialog(`Auftrag ${order.nr} fertig: Wo liegt er?`, false, el("p",{textContent:`${order.kunde}`}), f);
    d.classList.add("lager");
  };

  window.orderButtons = o => {
    if (!me) return [];
    const done = o.route.every(k => o.st?.[k]?.ende);
    return [
      done && me.role !== "buchhaltung" && el("button",{type:"button",className:o.lager?.length ? "" : "primary",textContent:o.lager?.length ? "Lagerung ändern" : "Lagerort erfassen",onclick:() => askStorage(o)}),
      (me.role === "admin" || me.role === "buchhaltung") && el("a",{className:"btn",href:`/api/orders/${o.id}/times.xlsx`,textContent:"Zeiterfassung als Excel"})
    ].filter(Boolean);
  };

  // ---- times, for accounting ----
  const hours = s => { const m = Math.round(s/60); return `${Math.floor(m/60)}:${String(m%60).padStart(2,"0")} h`; };
  const when = t => new Date(t*1000).toLocaleString("de-CH",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});

  function showTimes(){
    const from = el("input",{type:"date",id:"zvon"}), to = el("input",{type:"date",id:"zbis"});
    const search = el("input",{type:"search",placeholder:"Auftrag, Offerte, Kunde, Mitarbeiter",ariaLabel:"Zeiten durchsuchen"});
    const link = el("a",{textContent:"Als Excel-Datei (CSV) herunterladen, ganzer Zeitraum"}), box = el("div");
    let rows = [];
    function draw(){
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const groups = new Map();
      for (const r of rows) {
        const text = [r.nr,r.offerte,r.kunde,r.name,r.station].join(" ").toLowerCase();
        if (!words.every(w => text.includes(w))) continue;
        const key = r.nr + "\u0000" + r.kunde;
        (groups.get(key) || groups.set(key,[]).get(key)).push(r);
      }
      const sum = list => list.reduce((n,r) => n + (r.void ? 0 : r.seconds), 0);
      // Groups that are open stay open after reloading.
      const opened = new Set([...box.querySelectorAll("details[open]")].map(d => d.dataset.key));
      box.replaceChildren(el("p",{textContent: groups.size ? "Total: " + hours(sum([...groups.values()].flat())) : "Keine Zeiten gefunden."}),
        ...[...groups].map(([key,list]) => keyed(key, el("details",{className:"entry",open:opened.has(key)},
          el("summary",{textContent:`${list[0].nr} · ${list[0].kunde}${list[0].offerte ? " · Offerte " + list[0].offerte : ""} · ${hours(sum(list))}`}),
          list[0].id && el("a",{href:`/api/orders/${list[0].id}/times.xlsx`,textContent:"Diesen Auftrag als Excel herunterladen"}),
          ...[...new Set(list.map(r => r.station))].map(name => el("div",{}, el("b",{textContent:`${name}: ${hours(sum(list.filter(r => r.station === name)))}`}))),
          ...list.map(r => el("div",{className:"row" + (r.void ? " muted" : "")},
            el("span",{className:"grow",textContent:`${r.station} · ${r.name} · ${when(r.start)} bis ${r.stop ? when(r.stop) : "läuft"} · ${hours(r.seconds)}` +
              (r.void ? " · verworfen" : r.seconds > 43200 ? " · bitte prüfen" : "") + (r.edited ? " · korrigiert" : "")}),
            !r.void && el("button",{type:"button",textContent:"Korrigieren",onclick:e => correct(r, e.target.parentNode)})))))));
    }
    const keyed = (key, e) => { e.dataset.key = key; return e; };
    // Start and end of one entry; the reason goes into the log together with the old and new times.
    function correct(r, line){
      const local = t => { const d = new Date(t*1000 - new Date(t*1000).getTimezoneOffset()*6e4); return d.toISOString().slice(0,16); };
      const input = (label, t) => el("input",{type:"datetime-local",step:60,ariaLabel:label,value:t ? local(t) : "",max:local(Date.now()/1000)});
      const start = input("Start", r.start), stop = input("Ende", r.stop), reason = el("input",{required:true,maxLength:300,placeholder:"z.B. Pause vergessen",ariaLabel:"Grund"});
      stop.required = !!r.stop;
      const error = el("div",{className:"late",role:"alert"});
      const seconds = v => v ? Math.floor(new Date(v).getTime() / 1000) : null;
      const f = el("form",{className:"panel"},
        el("b",{textContent:`Zeit korrigieren: ${r.station} · ${r.name}`}),
        el("div",{className:"grid"}, el("label",{},"Start",start), el("label",{},r.stop ? "Ende" : "Ende (leer lassen, wenn noch am Arbeiten)",stop)),
        el("label",{},"Grund (kommt ins Protokoll)",reason), error,
        el("div",{className:"row"}, el("button",{className:"primary",textContent:"Korrektur speichern"}), el("button",{type:"button",textContent:"Abbrechen",onclick:() => f.replaceWith(line)})));
      f.onsubmit = async e => {
        e.preventDefault(); error.textContent = "";
        try { await api("PATCH",`/api/times/${r.entry}`,{start:seconds(start.value),stop:seconds(stop.value),grund:reason.value}); say("Zeit korrigiert"); await load(); refresh(); }
        catch (x) { error.textContent = x.message; }
      };
      line.replaceWith(f); start.focus();
    }
    async function load(){
      const q = `?from=${from.value}&to=${to.value}`;
      link.href = "/api/times.csv" + q;
      try { rows = await api("GET","/api/times" + q); draw(); } catch (x) { box.textContent = x.message; }
    }
    from.onchange = to.onchange = load; search.oninput = draw;
    dialog("Zeiten", true, el("div",{className:"row"}, el("label",{},"Von",from), el("label",{},"Bis",to), search), link, box);
    load();
  }

  async function showLog(){
    const rows = await api("GET","/api/log");
    dialog("Protokoll", true,
      el("a",{href:"/api/log.csv",textContent:"Ganzes Protokoll als CSV herunterladen"}),
      ...rows.map(r => el("div",{className:"entry"},
        el("div",{textContent:`${new Date(r.ts).toLocaleString("de-CH")} · ${r.login} · ${r.action} ${r.target}`}),
        r.detail !== "{}" && el("div",{className:"muted",textContent:r.detail}))));
  }

  async function showDeleted(){
    const rows = await api("GET","/api/deleted");
    const d = dialog("Gelöschte Aufträge", true, !rows.length && el("p",{textContent:"Keine gelöschten Aufträge."}),
      ...rows.map(o => el("div",{className:"entry row"}, el("span",{className:"grow",textContent:`${o.nr} · ${o.kunde}`}),
        el("button",{textContent:"Wiederherstellen",onclick:async () => { try { await api("POST",`/api/orders/${o.id}/restore`,{}); refresh(); } catch (x) { say(x.message); } d.close(); }}))));
  }

  // ---- data, in the form the app expects ----
  let listener = null, last = "", timer = null;
  async function refresh(){
    clearTimeout(timer);
    try {
      const rows = await api("GET","/api/orders"), text = JSON.stringify(rows);
      if (text !== last) { last = text; listener?.({metadata:{fromCache:false}, docs: rows.map(({id,...d}) => ({id, data:() => structuredClone(d)}))}); }
    } catch (x) { if (last) say("Keine Verbindung zum Server. Die Anzeige kann veraltet sein."); }
    timer = setTimeout(refresh, 4000);
  }
  async function write(method, path, body){
    try { await api(method, path, body); }
    catch (x) { setTimeout(() => say(x.message)); throw x; }
    await refresh();
  }
  const db = { collection: () => ({
    onSnapshot(next){ listener = next; refresh(); },
    doc: id => ({
      set: data => write("PUT","/api/orders/"+id, data),
      delete: () => write("DELETE","/api/orders/"+id),
      async update(patch){
        if (!patch.st) return write("PATCH","/api/orders/"+id, patch);
        for (const [station,x] of Object.entries(patch.st))
          await write("POST",`/api/orders/${id}/book`, {station, action: x.ende ? "done" : x.pause ? "pause" : x.start ? "start" : "reset"});
      }
    })
  })};
  const downloads = { async save({filename,data}){
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data],{type:"text/csv;charset=utf-8"}));
    const a = el("a",{href:url,download:filename}); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }};
  window.claude = { use: async name => { await ready; return {db, downloads}[name] || null; } };

  // ---- live camera ----
  async function camera(){
    if (!navigator.mediaDevices?.getUserMedia) return say("Die Kamera geht nur über HTTPS.");
    const detector = "BarcodeDetector" in window ? new BarcodeDetector({formats:["qr_code"]}) : null;
    if (!detector && !window.jsQR) return say("Der Kamera-Scanner ist noch nicht installiert (siehe Anleitung).");
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"}}); }
    catch { return say("Kein Zugriff auf die Kamera."); }
    const video = el("video",{muted:true,playsInline:true,srcObject:stream});
    const d = dialog("QR-Code vor die Kamera halten", true, video);
    let open = true;
    d.addEventListener("close", () => { open = false; stream.getTracks().forEach(t => t.stop()); });
    await video.play();
    const canvas = el("canvas"), g = canvas.getContext("2d",{willReadFrequently:true});
    (async function look(){
      if (!open) return;
      let text = "";
      if (video.videoWidth) {
        if (detector) text = (await detector.detect(video).catch(() => []))[0]?.rawValue || "";
        else {
          canvas.width = 640; canvas.height = Math.round(640 * video.videoHeight / video.videoWidth);
          g.drawImage(video,0,0,canvas.width,canvas.height);
          text = jsQR(g.getImageData(0,0,canvas.width,canvas.height).data, canvas.width, canvas.height)?.data || "";
        }
      }
      if (text && open) { d.close(); openCode(text); } else setTimeout(look, 150);
    })();
  }

  // ---- login ----
  async function boot(){
    document.getElementById("kamera").onclick = camera;
    // Without HTTPS (home network test) browsers block the live camera; the photo button still works.
    document.getElementById("kamera").hidden = !window.isSecureContext;
    try { me = await api("GET","/api/me"); }
    catch (x) {
      if (x.status !== 401) { setTimeout(boot, 5000); return; }
      return form("Anmelden", false, [["login","Name","text","username"],["password","Passwort","password","current-password"]], "Anmelden",
        async v => { await api("POST","/api/login",v); try { sessionStorage.removeItem("station-gesetzt"); } catch {} location.reload(); });
    }
    if (me.mustChange) return changePassword(true);
    document.body.dataset.role = me.role;
    const office = me.role === "admin" || me.role === "buero";
    document.body.classList.toggle("no-office", !office);
    document.getElementById("who").textContent = `${me.name} · ${ROLE[me.role]}`;
    document.getElementById("wer").value = me.name;
    const nav = (text, onclick) => el("button",{type:"button",textContent:text,onclick});
    document.getElementById("menu").append(
      ...[(me.role === "admin" || me.role === "buchhaltung") && nav("Zeiten", showTimes), office && nav("Protokoll", showLog), me.role === "admin" && nav("Benutzer", showUsers), office && nav("Gelöschte", showDeleted)].filter(Boolean),
      nav("Passwort ändern", () => changePassword(false)),
      nav("Abmelden", async () => { await api("POST","/api/logout",{}); location.reload(); }));
    applyStation();
    signedIn();
  }

  // The user's station: always if fixed, otherwise as the starting value after signing in.
  function applyStation(){
    const station = document.getElementById("station"), auto = document.getElementById("auto");
    let done = false;
    try { done = !!sessionStorage.getItem("station-gesetzt"); sessionStorage.setItem("station-gesetzt","1"); } catch {}
    if (me.locked || !done) { station.value = me.station; station.dispatchEvent(new Event("change")); }
    // What a scan does is set by the admin for each user; only admins can switch it here.
    window.scanFixed = me.role !== "admin";
    let chosen = null;
    try { chosen = localStorage.getItem("auto"); } catch {}
    auto.value = window.scanFixed || chosen === null ? me.scanmode : chosen;
    auto.disabled = window.scanFixed || !station.value;
    // Only the admin sees the scan setting; for everyone else it is fixed in the user settings.
    auto.closest("label").hidden = me.role !== "admin";
    station.disabled = me.locked;
    window.mayBook = k => me.role !== "buchhaltung" && (!me.locked || k === me.station);
  }
  // app.js must be loaded before anything calls say() or openCode().
  addEventListener("DOMContentLoaded", boot);
})();
