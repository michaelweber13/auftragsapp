// Connects the app to the own server: login, data, user management, log and camera.
(() => {
  const el = (tag, props, ...kids) => { const {selected, ...rest} = props || {}; const e = Object.assign(document.createElement(tag), rest); if (selected) e.selected = true; e.append(...kids.filter(Boolean)); return e; };
  const ROLE = {admin:"Admin", buero:"Büro", werkstatt:"Werkstatt", buchhaltung:"Buchhaltung"};
  let me = null, signedIn;
  const ready = new Promise(r => signedIn = r);

  // ---- light / dark, remembered on this device ----
  const dark = () => (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
  try { const t = localStorage.getItem("theme"); if (t) document.documentElement.dataset.theme = t; } catch {}
  function themeButton(){
    const b = el("button",{type:"button",id:"theme",className:"nav"});
    const show = () => { b.replaceChildren(icon(dark() ? "sun" : "moon"), dark() ? "Heller Modus" : "Dunkler Modus"); b.title = b.ariaLabel = dark() ? "Zum hellen Modus wechseln" : "Zum dunklen Modus wechseln"; };
    b.onclick = () => { const t = dark() ? "light" : "dark"; document.documentElement.dataset.theme = t; try { localStorage.setItem("theme", t); } catch {} show(); };
    show();
    return b;
  }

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
    // The close button stays at the top, also when scrolling through a long list.
    const d = el("dialog", {}, el("div",{className:"dhead"}, el("h2",{className:"grow",textContent:title}),
      closable && el("button",{type:"button",textContent:"✕ Schliessen",onclick:() => d.close()})), ...content);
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

  const stationSummary = u => u.locked && u.role !== "admin"
    ? "Fest: " + u.stations.map(k => NAME[k] + (u.stations.length > 1 && k === u.station ? " (Standard)" : "")).join(", ")
    : u.station ? "Start: " + NAME[u.station] : "Keine Station";

  // Several fixed stations, one of them the default after signing in.
  function stationEditor(u, patch){
    const fest = el("input",{type:"checkbox",checked:!!u.locked});
    const picks = STATIONS.map(([k,n]) => {
      const box = el("input",{type:"checkbox",checked:u.stations.includes(k) || (!u.stations.length && u.station === k),ariaLabel:n + " zugeteilt"});
      const std = el("input",{type:"radio",name:"std-" + u.id,value:k,checked:u.station === k,ariaLabel:n + " als Standard"});
      box.onchange = () => { if (box.checked && !picks.some(p => p.std.checked)) std.checked = true; };
      std.onchange = () => { if (fest.checked) box.checked = true; };
      return {k, box, std, line: el("div",{className:"pos"}, el("label",{className:"check"}, box, n), el("label",{className:"check std"}, std, "Standard"))};
    });
    const none = el("input",{type:"radio",name:"std-" + u.id,value:"",checked:!u.station});
    const sync = () => picks.forEach(p => { p.box.disabled = !fest.checked; });
    fest.onchange = sync; sync();
    const box = el("div",{className:"panel",hidden:true},
      el("b",{textContent:"Stationen von " + u.name}),
      el("label",{className:"check"}, fest, "Fest zugeteilt: nur an diesen Stationen buchen"),
      el("span",{className:"muted",textContent:"Ohne Häkchen kann die Person die Station frei wählen; «Standard» ist dann nur der Startwert nach dem Anmelden."}),
      ...picks.map(p => p.line),
      el("label",{className:"check std"}, none, "Kein Standard"),
      el("div",{className:"row"},
        el("button",{type:"button",className:"primary",textContent:"Stationen speichern",onclick:() => patch({
          locked:fest.checked, stations:picks.filter(p => p.box.checked).map(p => p.k), station:picks.find(p => p.std.checked)?.k || ""})}),
        el("button",{type:"button",textContent:"Abbrechen",onclick:() => { box.hidden = true; }})));
    return box;
  }

  // Every person has their own offer numbers; numbers somebody else has are left out.
  const offerRanges = (u, users) => [[0,"Bei der ersten Offerte zuteilen"], ...[1,2,3,4,5,6,7,8,9].filter(k => !users.some(x => x !== u && x.offertenkreis === k))
    .map(k => [k, `${today().slice(2,4)}-${k}000, ${today().slice(2,4)}-${k}001 …`])];

  // Accounting adds users (except admins) and sees the list; only the admin changes existing users.
  async function showUsers(){
    const admin = me.role === "admin", roles = Object.entries(ROLE).filter(([k]) => admin || k !== "admin");
    const users = await api("GET","/api/users");
    const error = el("div",{className:"late",role:"alert"});
    const send = async (method, path, body) => {
      try { await api(method, path, body); await showUsers(); }
      catch (x) { error.textContent = x.message; error.scrollIntoView({block:"nearest"}); }
    };
    const name = el("input",{placeholder:"Name",required:true,ariaLabel:"Name",autocomplete:"off"});
    const password = el("input",{type:"password",placeholder:"Passwort (mind. 10 Zeichen)",required:true,ariaLabel:"Passwort",autocomplete:"new-password"});
    const role = select("Rolle", roles, "werkstatt");
    const station = select("Station", stations(), "");
    const [lock, lockLabel] = fixed(false);
    const scan = select("Beim Scannen", SCAN, "2");
    const add = el("form",{className:"userform"}, name, password, role, station, scan, lockLabel, el("button",{className:"primary",textContent:"Benutzer anlegen"}));
    add.onsubmit = e => { e.preventDefault(); send("POST","/api/users",{name:name.value,password:password.value,role:role.value,station:station.value,locked:lock.checked,scanmode:scan.value}); };
    page("benutzer", "Benutzer", el("details",{className:"card"}, el("summary",{}, "Neuer Benutzer", icon("plus")), add), error,
      !admin && el("p",{className:"muted",textContent:"Rolle, Stationen und Passwort bestehender Benutzer ändert nur der Admin."}), el("div",{className:"rows"}, ...users.map(u => {
      const head = [el("b",{textContent:u.name + (u.active ? "" : " (gesperrt)")}), el("span",{textContent:ROLE[u.role]}), el("span",{className:"muted",textContent:stationSummary(u)})];
      if (!admin) return el("div",{className:"fold readonly"}, ...head);
      const own = u.login === me.login, patch = body => send("PATCH","/api/users/"+u.id, body);
      const editor = stationEditor(u, patch);
      const where = el("button",{type:"button",textContent:"Stationen ändern",onclick:() => { editor.hidden = !editor.hidden; }});
      const pw = el("input",{type:"password",placeholder:"Neues Passwort",ariaLabel:"Neues Passwort für " + u.name,autocomplete:"new-password"});
      const d = el("details",{className:"fold",open:openUser === u.id}, el("summary",{}, ...head, icon("down")),
        el("div",{className:"stack"}, el("div",{className:"grid"},
          !own && el("label",{}, "Rolle", select("Rolle von " + u.name, Object.entries(ROLE), u.role, e => patch({role:e.target.value}))),
          el("label",{}, "Beim Scannen", select("Beim Scannen für " + u.name, SCAN, u.scanmode, e => patch({scanmode:e.target.value}))),
          ["admin","buero"].includes(u.role) && el("label",{}, "Offertennummern", select("Offertennummern von " + u.name, offerRanges(u, users), u.offertenkreis, e => patch({offertenkreis:Number(e.target.value)})))),
          el("div",{className:"row"}, where, !own && pw, !own && el("button",{type:"button",textContent:"Passwort setzen",onclick:() => patch({password:pw.value})}),
            !own && el("button",{type:"button",textContent: u.active ? "Sperren" : "Entsperren",onclick:() => patch({active:!u.active})})), editor));
      d.querySelector("summary").onclick = () => { openUser = d.open ? null : u.id; };
      return d;
    })));
  }
  let openUser = null;

  // ---- storage after the last station ----
  const PLACES = ["Halle 1","Halle 2","Kleinteile H1","Kleinteile H2","Draussen"];
  const PACKS = ["Paletten","Palette klein","Verschlag","Schachtel","Lose","Auf Holz"];
  const SIZED = ["Verschlag","Auf Holz"];

  // Default storage place: Halle 2 when the order was finished at Kanten or Lasern, otherwise Halle 1.
  function usualPlace(order, lastStation){
    const last = lastStation || order.route.reduce((a,b) => (order.st?.[b]?.ende || 0) >= (order.st?.[a]?.ende || 0) ? b : a);
    return ["kanten","lasern"].includes(last) ? "Halle 2" : "Halle 1";
  }

  // lastStation is set right after finishing: then the page can only be left by saving or by taking the report back.
  window.askStorage = (order, lastStation) => {
    if (document.querySelector("dialog.lager") || me.role === "buchhaltung") return;
    const rows = [], list = el("div"), error = el("div",{className:"late",role:"alert"});
    function addRow(old){
      const choose = (label, options, value) => { const s = select(label, [["","Bitte wählen"], ...options.map(x => [x,x])], value); s.required = true; return s; };
      const ort = choose("Lagerort", PLACES, old?.ort || usualPlace(order, lastStation)), pack = choose("Verpackung", PACKS, old?.verpackung || "");
      const count = el("input",{type:"number",min:1,max:99999,required:true,ariaLabel:"Anzahl",value:old?.anzahl || 1});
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

  // After finishing Scheren or Sägen: which material was used. "then" runs when the window closes.
  const KINDS = ["Stahl","CNS","Alu"];
  window.askMaterial = (order, station, then) => {
    if (document.querySelector("dialog.material") || me.role === "buchhaltung") return then?.();
    const old = order.material?.[station], oldText = typeof old === "string" ? old : old?.text || "";
    const boxes = KINDS.map(k => el("input",{type:"checkbox",value:k,checked:!!old?.arten?.includes(k)}));
    const text = el("textarea",{rows:3,maxLength:500,value:oldText,placeholder:"z. B. Blech 3 mm 2000 x 1300 mm, 2 Stück\nRohr 40x40x3 2500 mm, 4 Stück"});
    const error = el("div",{className:"late",role:"alert"});
    const f = el("form",{}, el("div",{className:"row kinds"}, ...boxes.map(b => el("label",{className:"check"}, b, b.value))),
      el("label",{},"Genauer (freiwillig)",text), el("span",{className:"muted",textContent:"Jedes Material auf eine eigene Zeile, mit Grösse und Stückzahl. Dann rechnet die App Gewicht und Kosten aus."}), error,
      el("div",{className:"row"}, el("button",{className:"primary",textContent:"Material speichern"}),
        el("button",{type:"button",textContent:"Später eintragen",onclick:() => d.close()})));
    f.onsubmit = async e => {
      e.preventDefault();
      try { const {teile} = await write("POST",`/api/orders/${order.id}/material`,{station,arten:boxes.filter(b => b.checked).map(b => b.value),text:text.value}); say(["Material gespeichert", ...teile].join(" · ")); d.close(); }
      catch (x) { error.textContent = x.message; }
    };
    const d = dialog(`Auftrag ${order.nr}: Material ${NAME[station]}`, false, el("p",{textContent:order.kunde}), f);
    d.classList.add("material");
    d.addEventListener("close", () => setTimeout(() => then?.()));
    boxes[0].focus();
  };

  // Small window with one text field; used for notes and the galvanizer's offer number.
  function ask(title, label, value, multi, max, save){
    const input = el(multi ? "textarea" : "input",{rows:4,maxLength:max,value:value || "",required:multi});
    const error = el("div",{className:"late",role:"alert"});
    const f = el("form",{}, el("label",{},label,input), error,
      el("div",{className:"row"}, el("button",{className:"primary",textContent:"Speichern"}), el("button",{type:"button",textContent:"Abbrechen",onclick:() => d.close()})));
    f.onsubmit = async e => { e.preventDefault(); try { await save(input.value); d.close(); } catch (x) { error.textContent = x.message; } };
    const d = dialog(title, true, f);
    input.focus();
  }
  window.askNote = o => ask(`Notiz zu Auftrag ${o.nr}`, "Notiz (bleibt beim Auftrag, wird nicht gelöscht)", "", true, 1000,
    async text => { await write("POST",`/api/orders/${o.id}/notiz`,{text}); say("Notiz gespeichert"); });
  window.askGalv = o => ask(`Auftrag ${o.nr}: Verzinken`, "Angebotsnummer der Verzinkerei", o.verzinkerei_offerte, false, 100,
    async offerte => { await write("POST",`/api/orders/${o.id}/verzinkerei`,{offerte}); say("Angebotsnummer gespeichert"); });

  // Sent to the galvanizer or powder coater: when, and when it should be back.
  window.askShipping = (o, station) => {
    const {trip, who} = OUTSIDE[station], old = isAway(o,station) ? o[trip] : null;
    const versand = el("input",{type:"date",required:true,value:old?.versand || today(),max:today()}), erwartet = el("input",{type:"date",value:old?.erwartet || ""});
    const error = el("div",{className:"late",role:"alert"});
    const f = el("form",{}, el("div",{className:"grid"}, el("label",{},"Versanddatum",versand), el("label",{},"Zurück erwartet (freiwillig)",erwartet)), error,
      el("div",{className:"row"}, el("button",{className:"primary",textContent:old ? "Speichern" : `Zum ${who} geschickt`}), el("button",{type:"button",textContent:"Abbrechen",onclick:() => d.close()})));
    f.onsubmit = async e => {
      e.preventDefault();
      try { await write("POST",`/api/orders/${o.id}/versand`,{station,versand:versand.value,erwartet:erwartet.value}); d.close(); say(old ? "Datum gespeichert" : `Auftrag ${o.nr} ist beim ${who}`); }
      catch (x) { error.textContent = x.message; }
    };
    const d = dialog(`Auftrag ${o.nr}: Zum ${who}`, true, el("p",{textContent:o.kunde}), f);
  };

  // ---- label printing: a page of exactly the label's size, handed to the printer by the browser ----
  window.printLabel = async o => {
    document.getElementById("labelprint")?.remove();
    const {breite, hoehe} = window.labelSize;
    const img = el("img",{alt:`Etikett ${o.nr}`,src:drawLabel(o).toDataURL("image/png")});
    const box = el("div",{id:"labelprint"},
      el("style",{textContent:`@page{size:${breite}mm ${hoehe}mm;margin:0}@media print{#labelprint img{width:${breite}mm;height:${hoehe - 0.2}mm}}`}), img);
    document.body.append(box); document.body.classList.add("label-printing");
    addEventListener("afterprint", () => { document.body.classList.remove("label-printing"); box.remove(); }, {once:true});
    await img.decode();
    print();
  };

  // ---- settings: automatic break, closing time and label size, admin only ----
  const DAYS = ["Mo","Di","Mi","Do","Fr","Sa","So"];
  const SIZES = [["62x100","62 × 100 mm (Brother-Rolle 62 mm)"],["62x29","62 × 29 mm"],["102x51","102 × 51 mm"],["100x150","100 × 150 mm"],["","Eigene Grösse"]];
  async function showSettings(){
    const {automatik:a, etikett:size} = await api("GET","/api/settings");
    const error = el("div",{className:"late",role:"alert"});
    const active = el("input",{type:"checkbox",checked:a.aktiv}), on = el("input",{type:"checkbox",checked:a.weiter});
    const ends = a.feierabend.map((t,i) => el("input",{type:"time",value:t,ariaLabel:"Feierabend " + DAYS[i]}));
    const list = el("div",{className:"stack"});
    const addBreak = b => {
      const von = el("input",{type:"time",required:true,value:b.von,ariaLabel:"Pause von"}), bis = el("input",{type:"time",required:true,value:b.bis,ariaLabel:"Pause bis"});
      const days = DAYS.map((_,i) => el("input",{type:"checkbox",checked:b.tage.includes(i)}));
      const row = el("div",{className:"entry row break"}, el("label",{},"Von",von), el("label",{},"Bis",bis),
        el("span",{className:"inline-choice"}, ...days.map((box,i) => el("label",{className:"check"}, box, DAYS[i]))),
        el("button",{type:"button",textContent:"✕",title:"Pause entfernen",ariaLabel:"Pause entfernen",onclick:() => row.remove()}));
      row.read = () => ({von:von.value,bis:bis.value,tage:days.flatMap((box,i) => box.checked ? [i] : [])});
      list.append(row);
    };
    a.pausen.forEach(addBreak);
    const times = el("form",{},
      el("h2",{textContent:"Pause und Feierabend"}),
      el("label",{className:"check"}, active, "Automatik einschalten"),
      el("span",{className:"muted",textContent:"Alle laufenden Zeiten werden zu diesen Uhrzeiten angehalten. Wer weiterarbeitet, drückt beim Auftrag «Weiter»."}),
      el("b",{textContent:"Pausen"}), list,
      el("button",{type:"button",textContent:"+ Pause",onclick:() => addBreak({von:"",bis:"",tage:[0,1,2,3,4]})}),
      el("label",{className:"check"}, on, "Nach der Pause automatisch weiterlaufen lassen"),
      el("b",{textContent:"Feierabend"}), el("span",{className:"muted",textContent:"Leer lassen, wenn an diesem Tag nichts automatisch beendet werden soll."}),
      el("div",{className:"days"}, ...ends.map((input,i) => el("label",{},DAYS[i],input))), error,
      el("button",{className:"primary",textContent:"Pause und Feierabend speichern"}));
    times.onsubmit = async e => {
      e.preventDefault(); error.textContent = "";
      try { await api("PUT","/api/settings/automatik",{aktiv:active.checked,weiter:on.checked,feierabend:ends.map(x => x.value),pausen:[...list.children].map(r => r.read())}); say(active.checked ? "Gespeichert. Die Automatik ist eingeschaltet." : "Gespeichert. Die Automatik ist ausgeschaltet."); }
      catch (x) { error.textContent = x.message; }
    };
    const w = el("input",{type:"number",min:25,max:210,step:0.1,required:true,value:size.breite}), h = el("input",{type:"number",min:25,max:210,step:0.1,required:true,value:size.hoehe});
    const preset = select("Etikettengrösse", SIZES, SIZES.some(([v]) => v === `${size.breite}x${size.hoehe}`) ? `${size.breite}x${size.hoehe}` : "", () => { if (preset.value) [w.value, h.value] = preset.value.split("x"); });
    w.oninput = h.oninput = () => { const v = `${w.value}x${h.value}`; preset.value = SIZES.some(([x]) => x === v) ? v : ""; };
    const error2 = el("div",{className:"late",role:"alert"});
    const label = el("form",{}, el("h2",{textContent:"Etikett"}),
      el("div",{className:"grid"}, el("label",{},"Grösse",preset), el("label",{},"Breite (mm)",w), el("label",{},"Höhe (mm)",h)), error2,
      el("button",{className:"primary",textContent:"Etikettengrösse speichern"}));
    label.onsubmit = async e => {
      e.preventDefault(); error2.textContent = "";
      try { const v = {breite:Number(w.value),hoehe:Number(h.value)}; await api("PUT","/api/settings/etikett",v); window.labelSize = v; say("Etikettengrösse gespeichert"); }
      catch (x) { error2.textContent = x.message; }
    };
    times.className = label.className = "card";
    page("einstellungen", "Einstellungen", times, label);
  }

  // ---- customers ----
  window.customers = [];
  async function loadCustomers(){
    if (!me || me.role === "werkstatt") return;
    try { window.customers = await api("GET","/api/customers"); } catch {}
  }

  // One customer: address and any number of contact persons.
  function customerForm(c, onsave){
    const adresse = el("textarea",{rows:3,maxLength:300,value:c?.adresse || "",ariaLabel:"Adresse",placeholder:"Strasse, PLZ Ort"});
    const name = c ? null : el("input",{maxLength:300,required:true,placeholder:"Name des Kunden",ariaLabel:"Name des Kunden"});
    const similar = name && similarHint(name, x => { const s = document.querySelector(".page input[type=search]"); s.value = x.name; s.dispatchEvent(new Event("input")); f.closest(".card").remove(); });
    const rows = el("div",{className:"stack"});
    const FIELDS = [["name","Name"],["funktion","Funktion"],["telefon","Telefon"],["email","E-Mail"]];
    const addRow = k => {
      const inputs = FIELDS.map(([f,label]) => el("input",{maxLength:100,value:k?.[f] || "",placeholder:label,ariaLabel:label,type:f === "email" ? "email" : "text"}));
      const row = el("div",{className:"contact"}, ...inputs, el("button",{type:"button",textContent:"✕",title:"Kontakt entfernen",ariaLabel:"Kontakt entfernen",onclick:() => row.remove()}));
      row.read = () => Object.fromEntries(FIELDS.map(([f],i) => [f, inputs[i].value.trim()]));
      rows.append(row);
    };
    (c?.kontakte?.length ? c.kontakte : [null]).forEach(addRow);
    const f = el("form",{className:"stack"},
      name, similar,
      el("label",{},"Adresse",adresse),
      el("span",{className:"muted",textContent:"Kontaktpersonen"}), rows,
      el("div",{className:"row"}, el("button",{type:"button",textContent:"+ Kontakt",onclick:() => addRow()}), el("button",{className:"primary",textContent:c ? "Speichern" : "Kunde anlegen"})));
    f.onsubmit = async e => {
      e.preventDefault();
      const kontakte = [...rows.children].map(r => r.read()).filter(k => Object.values(k).some(Boolean));
      try {
        if (c) await api("PATCH","/api/customers/" + c.id,{adresse:adresse.value,kontakte});
        else await api("POST","/api/customers",{name:name.value,adresse:adresse.value,kontakte});
        say(c ? "Kunde gespeichert" : "Kunde angelegt"); await loadCustomers(); onsave?.();
      } catch (x) { say(x.message); }
    };
    return f;
  }

  async function showCustomers(){
    await loadCustomers();
    const search = el("input",{type:"search",className:"grow",placeholder:"Kunde, Adresse oder Kontakt suchen",ariaLabel:"Kunde suchen"}), box = el("div",{className:"rows"});
    const fresh = el("div");
    const draw = () => {
      const w = search.value.trim().toLowerCase();
      const list = window.customers.filter(c => !w || [c.name, c.adresse, ...c.kontakte.map(contactText)].join(" ").toLowerCase().includes(w));
      box.replaceChildren(...(list.length ? list.map(c => el("details",{className:"fold"}, el("summary",{}, el("b",{textContent:c.name}), el("span",{className:"muted",textContent:c.adresse.split("\n").join(", ")}),
          el("span",{className:"muted",textContent:c.kontakte.length > 1 ? `${c.kontakte.length} Kontakte` : c.kontakte.map(contactText).join()}), icon("down")), customerForm(c, draw))) : [el("p",{textContent:"Kein Kunde gefunden."})]));
    };
    search.oninput = draw;
    page("kunden", "Kunden",
      el("div",{className:"row"}, search, el("button",{type:"button",className:"primary",textContent:"Neuer Kunde",onclick:() => fresh.replaceChildren(el("div",{className:"card"}, el("h2",{textContent:"Neuer Kunde"}), customerForm(null, () => { fresh.replaceChildren(); draw(); })))})),
      fresh, box);
    draw(); d_focus(search);
  }


  // ---- price list of materials: office and accounting keep it, only the office deletes ----
  const MATERIAL_GROUPS = ["Stahl","CNS","Alu","Schrauben/Normteile","Verbrauchsmaterial","Anderes"], MATERIAL_UNITS = ["kg","100 kg","t","m","m²","Stk","Tafel","Stange","Liter"];
  // Prices per kg may have more than two decimals.
  const priceText = n => n == null ? "" : n.toLocaleString("de-CH",{minimumFractionDigits:2,maximumFractionDigits:4});
  async function showMaterials(){
    let rows = await api("GET","/api/materials"), short = await api("GET","/api/abkuerzungen");
    // Writes out abbreviations like the server (expander in materialkosten.py), so «VKR» also finds «Vierkantrohr».
    const expand = text => short.reduce((t,s) => t.replace(new RegExp(`(?<!\\p{L})${s.kurz.replace(/[.\-/]/g,"\\$&")}(?!\\p{L})`,"giu"), () => ` ${s.lang} `), text);
    const search = el("input",{type:"search",className:"grow",placeholder:"Material, Artikelnummer oder Lieferant suchen",ariaLabel:"Material suchen",autocomplete:"off"});
    const group = select("Materialgruppe", [["","Alle Gruppen"], ...MATERIAL_GROUPS.map(g => [g,g])], "", () => draw());
    const box = el("div",{className:"card flat"});
    const load = async () => { rows = await api("GET","/api/materials"); draw(); };
    function draw(){
      const wanted = [search.value, expand(search.value)].map(t => t.toLowerCase().split(/\s+/).filter(Boolean));
      const found = rows.filter(m => {
        if (group.value && m.gruppe !== group.value) return false;
        const text = [m.bezeichnung, expand(m.bezeichnung), m.artikelnr, m.lieferant, m.gruppe, m.bemerkung].join(" ").toLowerCase();
        return wanted.some(words => words.every(w => text.includes(w)));
      });
      box.replaceChildren(found.length ? table(["Material","Preis CHF","Preis vom","Lieferant","Artikelnummer","Gruppe"], found.slice(0,500).map(m => {
        const open = {className:"click",tabIndex:0,onclick:() => edit(m),onkeydown:e => { if (e.key === "Enter") edit(m); }};
        return el("tr",open, el("td",{}, el("b",{textContent:m.bezeichnung}), m.bemerkung && el("div",{className:"muted",textContent:m.bemerkung})),
          cell(m.preis == null ? "ohne Preis" : `${priceText(m.preis)} / ${m.einheit}`, "price"), cell(fmtDate(m.stand)), cell(m.lieferant), cell(m.artikelnr), cell(m.gruppe));
      })) : el("p",{className:"muted",textContent:rows.length ? "Kein Material passt zur Suche." : "Noch kein Material erfasst."}),
        found.length > 500 ? el("p",{className:"muted",textContent:`${found.length - 500} weitere, bitte suchen.`}) : "");
    }
    function edit(m){
      const text = (key, props) => el("input",{value:m?.[key] || "",autocomplete:"off",...props});
      const bezeichnung = text("bezeichnung",{maxLength:200,required:true,placeholder:"z. B. Blech S235 3 mm"}), artikelnr = text("artikelnr",{maxLength:60}), lieferant = text("lieferant",{maxLength:100});
      lieferant.setAttribute("list","material-lieferanten");
      const gruppe = select("Gruppe", MATERIAL_GROUPS.map(g => [g,g]), m?.gruppe || group.value || "Stahl"), einheit = select("Einheit", MATERIAL_UNITS.map(u => [u,u]), m?.einheit || "kg");
      const preis = el("input",{value:priceText(m?.preis),inputMode:"decimal",className:"num",autocomplete:"off"}), stand = el("input",{type:"date",value:m?.stand || today()});
      const bemerkung = el("textarea",{rows:2,maxLength:500,value:m?.bemerkung || ""});
      preis.oninput = () => { stand.value = today(); };   // a new price is from today unless another day is chosen
      const error = el("div",{className:"late",role:"alert"});
      const send = async (method, body, done) => {
        error.textContent = "";
        try { await api(method, "/api/materials" + (m ? "/" + m.id : ""), body); d.close(); say(done); await load(); } catch (x) { error.textContent = x.message; }
      };
      const remove = m && me.role !== "buchhaltung" && el("button",{type:"button",textContent:"Löschen",onclick:() => {
        if (remove.dataset.sure) return send("DELETE", {}, "Material gelöscht");
        remove.dataset.sure = "1"; remove.textContent = "Wirklich löschen?";
      }});
      const f = el("form",{className:"stack"}, el("label",{},"Bezeichnung",bezeichnung),
        el("div",{className:"grid"}, el("label",{},"Gruppe",gruppe), el("label",{},"Lieferant",lieferant), el("label",{},"Artikelnummer",artikelnr)),
        el("div",{className:"grid"}, el("label",{},"Preis CHF exkl. MWST",preis), el("label",{},"pro",einheit), el("label",{},"Preis vom",stand)),
        el("label",{},"Bemerkung",bemerkung), el("datalist",{id:"material-lieferanten"}, ...[...new Set(rows.map(r => r.lieferant).filter(Boolean))].map(value => el("option",{value}))),
        error, el("div",{className:"row"}, el("button",{className:"primary",textContent:"Speichern"}), remove));
      f.onsubmit = e => {
        e.preventDefault();
        send(m ? "PATCH" : "POST", {bezeichnung:bezeichnung.value,gruppe:gruppe.value,artikelnr:artikelnr.value,lieferant:lieferant.value,preis:preis.value,einheit:einheit.value,stand:stand.value,bemerkung:bemerkung.value}, "Material gespeichert");
      };
      const d = dialog(m ? "Material ändern" : "Neues Material", true, f);
    }
    function editShort(){
      const list = el("div",{className:"stack"});
      const add = s => {
        const kurz = el("input",{maxLength:20,value:s?.kurz || "",placeholder:"z. B. VKR",ariaLabel:"Abkürzung",autocomplete:"off"}), lang = el("input",{maxLength:60,value:s?.lang || "",placeholder:"z. B. Vierkantrohr",ariaLabel:"Bedeutung",autocomplete:"off"});
        const row = el("div",{className:"short"}, kurz, el("span",{textContent:"="}), lang, el("button",{type:"button",textContent:"✕",title:"Abkürzung entfernen",ariaLabel:"Abkürzung entfernen",onclick:() => row.remove()}));
        row.read = () => ({kurz:kurz.value.trim(),lang:lang.value.trim()});
        list.append(row);
        return kurz;
      };
      short.forEach(add); add();
      const error = el("div",{className:"late",role:"alert"});
      const f = el("form",{className:"stack"}, el("div",{className:"muted",textContent:"Beides gilt überall als dasselbe Material: bei der Suche, beim Übernehmen aus Excel und beim Rechnen der Materialkosten."}), list, error,
        el("div",{className:"row"}, el("button",{type:"button",textContent:"+ Abkürzung",onclick:() => add().focus()}), el("button",{className:"primary",textContent:"Speichern"})));
      f.onsubmit = async e => {
        e.preventDefault(); error.textContent = "";
        try {
          await api("PUT","/api/abkuerzungen",{abkuerzungen:[...list.children].map(r => r.read()).filter(s => s.kurz || s.lang)});
          short = await api("GET","/api/abkuerzungen"); d.close(); say("Abkürzungen gespeichert"); draw();
        } catch (x) { error.textContent = x.message; }
      };
      const d = dialog("Abkürzungen", true, f);
    }
    search.oninput = draw;
    page("material", "", el("div",{className:"row"}, el("h1",{className:"grow",textContent:"Material"}), el("button",{type:"button",textContent:"Abkürzungen",onclick:editShort}), el("button",{type:"button",textContent:"Aus Excel übernehmen",onclick:() => { if (leave()) showMaterialImport(rows); }}), el("button",{type:"button",className:"primary",onclick:() => edit(null)}, icon("plus"), "Neues Material")),
      el("div",{className:"row"}, search, group), box);
    draw(); d_focus(search);
  }

  // Price list from an Excel file: the server reads it and tells what would change, nothing is saved before «Übernehmen».
  function showMaterialImport(rows){
    const FIELDS = [["bezeichnung","Bezeichnung"],["zusatz","Abmessung (wird angehängt)"],["artikelnr","Artikelnummer"],["preis","Preis"],["menge","Preis gilt für Menge"],["einheit","Einheit"],["gruppe","Gruppe"],["lieferant","Lieferant"],["bemerkung","Bemerkung"]];
    const MOST = 200;   // rows shown per table
    const suppliers = [...new Set(rows.map(r => r.lieferant).filter(Boolean))];
    let file = null, choice = {}, asked = 0, shownFor = "", timer = null;
    const input = el("input",{type:"file",accept:".xlsx,.csv",ariaLabel:"Excel-Datei"});
    const lieferant = el("input",{maxLength:100,value:suppliers.length === 1 ? suppliers[0] : "",autocomplete:"off",placeholder:"z. B. stürmsfs"}), stand = el("input",{type:"date",value:today()});
    lieferant.setAttribute("list","import-lieferanten");
    const error = el("div",{className:"late",role:"alert"}), box = el("div",{className:"stackwide"});
    // "take" is the mark of the preview that is being taken over.
    async function ask(take){
      if (!file) return;
      const turn = ++asked;
      error.textContent = "";
      if (!take) {
        shownFor = lieferant.value + stand.value;
        if (!box.firstChild) box.append(el("p",{className:"muted",textContent:"Datei wird gelesen …"}));
        for (const b of box.querySelectorAll("button.primary")) b.disabled = true;   // an old preview cannot be taken over
      }
      try {
        const r = await api("POST","/api/materials/import",{...file, ...choice, lieferant:lieferant.value, stand:stand.value, uebernehmen:take});
        if (turn !== asked) return;
        if (!take) return draw(r);
        await showMaterials();
        say(`Übernommen: ${r.neu} neu, ${r.geaendert} geändert`);
      } catch (x) {
        if (turn !== asked) return;
        if (take && x.status === 409) await ask();
        else if (!take) box.replaceChildren();
        error.textContent = x.message;
      }
    }
    const price = (n, unit) => n == null ? "ohne Preis" : `${priceText(n)} / ${unit}`;
    const part = (title, list, head, line, open) => list.length > 0 && el("details",{className:"card",open}, el("summary",{}, `${title}: ${list.length}`, icon("down")),
      table(head, list.slice(0, MOST).map(line)), list.length > MOST && el("p",{className:"muted",textContent:`und ${list.length - MOST} weitere`}));
    function draw(r){
      // Which column is what. Opened by itself as long as something is missing.
      const again = change => { choice = {blatt:r.blatt, kopf:r.kopf, spalten:r.spalten, einheit:choice.einheit, gruppe:choice.gruppe, ...change}; ask(); };
      const name = t => (t.titel || `Spalte ${t.spalte + 1}`) + (t.beispiel ? ` (z. B. ${t.beispiel})` : "");
      const kopf = el("input",{type:"number",min:0,value:r.kopf,onchange:() => again({kopf:Math.max(0, Math.round(Number(kopf.value) || 0)),spalten:null})});
      const columns = el("details",{className:"card",open:!!r.fehlt}, el("summary",{}, "Spalten der Datei", icon("down")),
        el("div",{className:"grid"},
          r.blaetter.length > 1 && el("label",{},"Tabellenblatt",select("Tabellenblatt", r.blaetter.map((b,i) => [String(i),b]), String(r.blatt), e => again({blatt:Number(e.target.value),kopf:null,spalten:null}))),
          el("label",{},"Überschriften in Zeile",kopf),
          ...FIELDS.map(([k,label]) => el("label",{},label,select(label, [["","nicht vorhanden"], ...r.titel.map(t => [String(t.spalte),name(t)])], String(r.spalten[k] ?? ""),
            e => again({spalten:{...r.spalten,[k]:e.target.value === "" ? null : Number(e.target.value)}})))),
          el("label",{},"Einheit, wenn keine dabeisteht",select("Einheit, wenn keine dabeisteht", MATERIAL_UNITS.map(u => [u,u]), choice.einheit || "kg", e => again({einheit:e.target.value}))),
          el("label",{},"Gruppe, wenn sie nicht erkennbar ist",select("Gruppe, wenn sie nicht erkennbar ist", MATERIAL_GROUPS.map(g => [g,g]), choice.gruppe || "Anderes", e => again({gruppe:e.target.value})))));
      if (r.fehlt) return box.replaceChildren(el("div",{className:"late",role:"alert",textContent:r.fehlt}), columns);
      const count = r.neu.length + r.geaendert.length;
      const take = el("button",{type:"button",className:"primary",disabled:!count,textContent:count ? `${count} Einträge übernehmen` : "Nichts zu übernehmen",onclick:async () => { take.disabled = true; await ask(r.pruefzahl); take.disabled = false; }});
      const check = r.geaendert.filter(g => g.achtung), LABEL = {gruppe:"Gruppe",bemerkung:"Bemerkung",artikelnr:"Artikelnummer"};
      box.replaceChildren(...[
        el("div",{className:"card"}, el("h2",{textContent:"Vorschau"}),
          el("div",{textContent:`${r.neu.length} neu, ${r.geaendert.length} geändert, ${r.gleich} unverändert, ${r.ausgelassen.length} ausgelassen. Gespeichert ist noch nichts.`}),
          ...r.hinweise.map(h => el("div",{className:"late",textContent:h})),
          check.length > 0 && el("div",{className:"late",textContent:check.length === 1 ? "Bei 1 Material weicht der Preis stark ab oder die Einheit ist anders. Es steht unten zuoberst." : `Bei ${check.length} Materialien weicht der Preis stark ab oder die Einheit ist anders. Sie stehen unten zuoberst.`}),
          el("div",{className:"row"}, take)),
        columns,
        part("Geändert", [...check, ...r.geaendert.filter(g => !g.achtung)], ["Material","Bisher CHF","Neu CHF","Lieferant","Artikelnummer"], g => el("tr",{},
          el("td",{}, el("b",{textContent:g.vorher.bezeichnung}), g.achtung && el("div",{className:"late",textContent:g.achtung}),
            ...Object.keys(LABEL).filter(k => k in g.nachher).map(k => el("div",{className:"muted",textContent:`${LABEL[k]}: ${g.vorher[k] || "leer"} → ${g.nachher[k]}`}))),
          cell(price(g.vorher.preis, g.vorher.einheit),"price"), cell("preis" in g.nachher ? price(g.nachher.preis, g.nachher.einheit) : "gleich","price"), cell(g.vorher.lieferant), cell(g.nachher.artikelnr || g.vorher.artikelnr)), true),
        part("Neu", r.neu, ["Material","Preis CHF","Gruppe","Lieferant","Artikelnummer"], n => el("tr",{},
          el("td",{}, el("b",{textContent:n.daten.bezeichnung}), n.daten.bemerkung && el("div",{className:"muted",textContent:n.daten.bemerkung})),
          cell(price(n.daten.preis, n.daten.einheit),"price"), cell(n.daten.gruppe), cell(n.daten.lieferant), cell(n.daten.artikelnr)), true),
        part("Ausgelassen", r.ausgelassen, ["Inhalt","Grund","Zeile"], a => el("tr",{}, cell(a.text || "–"), cell(a.grund), cell(String(a.zeile))), !count)].filter(Boolean));
    }
    input.onchange = () => {
      const f = input.files[0];
      if (!f) return;
      file = null; choice = {}; box.replaceChildren(); error.textContent = "";
      if (f.size > 5e6) { error.textContent = "Die Datei ist zu gross, höchstens 5 MB."; return; }
      const reader = new FileReader();
      reader.onload = () => { file = {name:f.name, datei:reader.result.slice(reader.result.indexOf(",") + 1)}; ask(); };
      reader.onerror = () => { error.textContent = "Die Datei lässt sich nicht öffnen. Ist sie noch in Excel offen?"; };
      reader.readAsDataURL(f);
    };
    // While typing, not when leaving the field: that would replace the button somebody is just clicking.
    lieferant.oninput = stand.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { if (lieferant.value + stand.value !== shownFor) ask(); }, 300); };
    page("material", "", el("div",{className:"row"}, el("h1",{className:"grow",textContent:"Material aus Excel"}), el("button",{type:"button",textContent:"Zurück",onclick:showMaterials})),
      el("div",{className:"card"},
        el("div",{textContent:"Vorhandenes Material bekommt den neuen Preis, neues kommt dazu. Was in der Datei fehlt, bleibt unverändert."}),
        el("div",{className:"grid"}, el("label",{},"Excel-Datei (.xlsx) oder CSV",input), el("label",{},"Lieferant",lieferant), el("label",{},"Preise vom",stand)),
        el("datalist",{id:"import-lieferanten"}, ...suppliers.map(value => el("option",{value}))), error,
        el("div",{className:"row"}, el("a",{className:"btn",href:"/api/materials.xlsx",textContent:rows.length ? "Jetzige Liste als Excel herunterladen" : "Leere Vorlage herunterladen"}),
          el("span",{className:"muted",textContent:rows.length ? "Dient auch als Vorlage: ändern, ergänzen und hier wieder hochladen." : "In Excel ausfüllen und hier hochladen."}))), box);
  }

  async function delivered(o, yes){
    try { await write("POST",`/api/orders/${o.id}/delivered`,{ausgeliefert:yes}); say(yes ? `Auftrag ${o.nr} ${o.lieferart === "Abholung" ? "abgeholt" : "ausgeliefert"} und im Archiv` : "Auslieferung zurückgenommen"); } catch {}
  }

  // ---- transport planning: what goes to which customer when ----
  function showTransport(){
    // Accounting sees the plan but does not change it.
    const readOnly = me.role === "buchhaltung";
    const box = el("div",{className:"stackwide"}), onlyReady = el("input",{type:"checkbox"});
    const weekday = d => new Date(d + "T12:00").toLocaleDateString("de-CH",{weekday:"short",day:"2-digit",month:"2-digit",year:"numeric"});
    const soon = new Date(Date.now() + 14 * 864e5).toISOString().slice(0,10);
    let planning = "";   // the stop whose date and remark are open
    function draw(){
      // Not yet delivered: everything in stock, plus running orders due within two weeks or already planned.
      const pickup = orders.filter(o => o.lieferart === "Abholung" && isFinished(o) && !o.ausgeliefert).sort((a,b) => (a.termin || "9999").localeCompare(b.termin || "9999"));
      const list = orders.filter(o => !o.ausgeliefert && o.lieferart !== "Abholung" && (isFinished(o) || o.transport?.datum || (o.termin && o.termin <= soon)) && (!onlyReady.checked || isFinished(o)));
      const day = o => o.transport?.datum || o.termin || "";
      const days = [...new Set(list.map(day))].sort((a,b) => (a || "9999").localeCompare(b || "9999"));
      const line = (o, nr, state, extra, ...buttons) => el("div",{className:"stop-line"},
        el("span",{className:nr ? "stop" : "",textContent:nr || ""}),
        el("div",{}, el("b",{textContent:o.kunde}), " ", el("button",{type:"button",className:"link",textContent:"Auftrag " + o.nr,onclick:() => go("order",o.id)}), o.express && el("span",{className:"tag",textContent:"EXPRESS"}),
          o.adresse && el("div",{className:"sub",textContent:o.adresse.split("\n").join(", ")}), o.telefon && el("div",{className:"sub",textContent:o.telefon})),
        el("div",{}, ...state), el("div",{}, ...extra), el("div",{className:"actions noprint"}, ...buttons));
      const term = o => el("div",{className:"sub" + (o.termin && o.termin < today() ? " late" : ""),textContent:o.termin ? "Liefertermin " + fmtDate(o.termin) : "ohne Liefertermin"});
      const stock = o => [el("b",{className:"ready",textContent:"Bereit"}), ...o.lager.map(r => el("div",{className:"sub",textContent:storageText(r)}))];
      box.replaceChildren(...(list.length || pickup.length ? [] : [el("p",{className:"empty",textContent:"Nichts zu planen."})]), ...days.map(d => {
        // Set order first (arrows), the rest by customer.
        const here = list.filter(o => day(o) === d).sort((a,b) => (a.transport?.pos || 999) - (b.transport?.pos || 999) || a.kunde.localeCompare(b.kunde,"de"));
        const move = async (i, step) => {
          const ids = here.map(o => o.id); [ids[i], ids[i + step]] = [ids[i + step], ids[i]];
          try { await write("POST","/api/transport-reihenfolge",{ids}); draw(); } catch {}
        };
        return el("section",{className:"group tour"},
          el("h2",{className:d && d < today() ? "late" : "",textContent:(d ? weekday(d) : "Ohne Datum") + (d && d < today() ? ", vorbei" : "") + ` (${here.length})`}),
          el("div",{className:"rows"}, ...here.flatMap((o, i) => {
            const ready = isFinished(o), open = planning === o.id;
            const state = ready ? stock(o) : [el("b",{className:"late",textContent:isDone(o) ? "Lagerort fehlt noch" : awayAt(o).length ? "Ausser Haus" : "Noch in Arbeit"}),
              !isDone(o) && el("div",{className:"sub",textContent:awayAt(o).length ? awayAt(o).map(k => awayText(o,k)).join(" | ") : "Als Nächstes: " + NAME[nextStep(o)]})].filter(Boolean);
            const row = line(o, String(i + 1), state, [o.transport?.bemerkung && el("div",{textContent:o.transport.bemerkung}), term(o)].filter(Boolean),
              !readOnly && here.length > 1 && el("span",{className:"arrows"},
                el("button",{type:"button",className:"quiet",title:"Früher liefern",ariaLabel:"Früher liefern",disabled:i === 0,onclick:() => move(i, -1)}, icon("up")),
                el("button",{type:"button",className:"quiet",title:"Später liefern",ariaLabel:"Später liefern",disabled:i === here.length - 1,onclick:() => move(i, 1)}, icon("down"))),
              !readOnly && el("button",{type:"button",textContent:o.transport?.datum ? "Ändern" : "Planen",ariaExpanded:String(open),onclick:() => { planning = open ? "" : o.id; draw(); }}),
              !readOnly && ready && el("button",{type:"button",className:"ok",textContent:"Ausgeliefert",onclick:async () => { await delivered(o, true); draw(); }}));
            if (!open || readOnly) return [row];
            const date = el("input",{type:"date",value:o.transport?.datum || "",ariaLabel:"Transportdatum"});
            const note = el("input",{value:o.transport?.bemerkung || "",maxLength:200,placeholder:"Fahrzeug, Uhrzeit, Bemerkung",ariaLabel:"Bemerkung"});
            const form = el("form",{className:"plan noprint"}, el("label",{},"Transport am",date), el("label",{className:"grow"},"Bemerkung",note), el("button",{className:"primary",textContent:"Speichern"}));
            form.onsubmit = async e => {
              e.preventDefault();
              try { await write("POST",`/api/orders/${o.id}/transport`,{datum:date.value,bemerkung:note.value}); planning = ""; say("Transport geplant"); draw(); } catch {} };
            return [row, form];
          })));
      }), ...(pickup.length ? [el("section",{className:"group tour noprint"}, el("h2",{textContent:`Wird abgeholt (${pickup.length})`}),
        el("div",{className:"rows"}, ...pickup.map(o => line(o, "", stock(o), [term(o)],
          !readOnly && el("button",{type:"button",className:"ok",textContent:"Abgeholt",onclick:async () => { await delivered(o, true); draw(); }})))))] : []));
    }
    onlyReady.onchange = draw;
    page("transport", "", el("div",{className:"row"}, el("h1",{className:"grow",textContent:"Transport"}), el("label",{className:"check noprint"}, onlyReady, "Nur was bereit ist"),
        el("button",{type:"button",className:"noprint",onclick:() => print()}, icon("print"), "Drucken")),
      box, el("span",{className:"muted noprint",textContent:"Nach Transportdatum gruppiert, sonst nach Liefertermin. Laufende Aufträge erscheinen, wenn der Liefertermin in den nächsten 14 Tagen ist."}));
    draw();
  }

  window.orderButtons = o => {
    if (!me) return {};
    const may = me.role !== "buchhaltung", pickup = o.lieferart === "Abholung";
    return {
      storage: may && isDone(o) && el("button",{type:"button",className:o.lager?.length ? "" : "primary",textContent:o.lager?.length ? "Lagerung ändern" : "Lagerort erfassen",onclick:() => askStorage(o)}),
      deliver: may && isFinished(o) && !o.ausgeliefert && el("button",{type:"button",className:"ok",onclick:() => delivered(o, true)}, icon("check"), pickup ? "Abgeholt" : "Ausgeliefert"),
      confirm: me.role !== "werkstatt" && el("button",{type:"button",title:"Auftragsbestätigung schreiben",ariaLabel:"Auftragsbestätigung schreiben",onclick:() => confirmOrder(o)}, icon("offer"), el("span",{className:"wideonly",textContent:"Auftragsbestätigung"})),
      undo: may && !!o.ausgeliefert && el("button",{type:"button",textContent:pickup ? "Abholung zurücknehmen" : "Auslieferung zurücknehmen",onclick:() => delivered(o, false)}),
      excel: (me.role === "admin" || me.role === "buchhaltung") && el("a",{className:"btn",href:`/api/orders/${o.id}/times.xlsx`,textContent:"Zeiterfassung als Excel"}),
      calc: me.role !== "werkstatt" && isFinished(o) && el("button",{type:"button",textContent:"Nachkalkulation",onclick:() => showCalc(o.id).catch(x => say(x.message))})
    };
  };

  // ---- times, for accounting ----
  const hours = s => { const m = Math.round(s/60); return `${Math.floor(m/60)}:${String(m%60).padStart(2,"0")} h`; };
  const cell = (text, className) => el("td",{textContent:text, className:className || ""});
  const table = (head, rows, className) => el("div",{className:"tablebox"}, el("table",{className:className || ""},
    el("thead",{}, el("tr",{}, ...head.map(h => el("th",{textContent:h})))), el("tbody",{}, ...rows)));

  const timeSpan = r => { const d = t => new Date(t*1000), time = t => d(t).toLocaleTimeString("de-CH",{hour:"2-digit",minute:"2-digit"}), day = t => d(t).toLocaleDateString("de-CH",{weekday:"short",day:"2-digit",month:"2-digit",year:"numeric"}).replace(".,",",");
    return r.auto === "nachgetragen" ? `Nachgetragen am ${day(r.start)}`
      : `${day(r.start)}, ${time(r.start)} ` + (r.stop ? "bis " + (day(r.stop) === day(r.start) ? "" : day(r.stop) + ", ") + time(r.stop) : "bis jetzt"); };
  // Hours and minutes to type in; value() gives the minutes, or null when both are empty.
  function timeInputs(old){
    const number = (value, max, label) => el("input",{type:"number",inputMode:"numeric",min:0,max,step:1,value,ariaLabel:label,onfocus:e => e.target.select()});
    const h = number(old == null ? "" : Math.floor(old/60), 99, "Stunden"), m = number(old == null ? "" : old%60, 5940, "Minuten");
    return {h, box:el("div",{className:"needed"}, el("label",{}, h, "Std."), el("label",{}, m, "Min."), old != null && el("span",{className:"muted",textContent:`bisher ${hours(old*60)}`})),
      value:() => !h.value && !m.value ? null : Number(h.value || 0) * 60 + Number(m.value || 0)};
  }
  // The time really needed. Recorded start and end stay visible; reason, old and new time go into the log. r: one entry with nr, kunde and station; done runs after saving.
  function correctTime(r, done){
    const time = timeInputs(Math.round(r.seconds/60)), reason = el("input",{required:true,minLength:3,maxLength:300,placeholder:"z.B. Pause vergessen"});
    const error = el("div",{className:"late",role:"alert"});
    const f = el("form",{},
      el("div",{className:"muted",textContent:`Auftrag ${r.nr}, ${r.kunde}. ${r.auto === "nachgetragen" ? "" : "Gestoppt: "}${timeSpan(r)}`}),
      !r.stop && el("div",{className:"similar",textContent:"Diese Zeit läuft noch. Beim Speichern wird sie beendet, die Station steht danach auf «Pausiert»."}),
      el("div",{}, el("b",{textContent:"Gebrauchte Zeit"}), time.box),
      el("label",{},"Grund (kommt ins Protokoll)",reason), error,
      el("div",{className:"row"}, el("button",{className:"primary",textContent:"Korrektur speichern"}), el("button",{type:"button",textContent:"Abbrechen",onclick:() => d.close()})));
    f.onsubmit = async e => {
      e.preventDefault(); error.textContent = "";
      if (time.value() == null) { error.textContent = "Bitte die gebrauchte Zeit eingeben."; return time.h.focus(); }
      try { await api("PATCH",`/api/times/${r.entry}`,{minuten:time.value(),grund:reason.value}); d.close(); say("Zeit korrigiert"); await done(); }
      catch (x) { error.textContent = x.message; }
    };
    const d = dialog(`${r.station}, ${r.name}`, true, f);
    time.h.focus();
  }

  function showTimes(){
    const accounting = me.role === "buchhaltung";
    let rows = [], tab = "fertig", openKey = "";
    const box = el("div",{className:"stackwide"});
    const search = el("input",{type:"search",placeholder:"Auftrag, Offerte, Kunde, Mitarbeiter, Station",ariaLabel:"Zeiten durchsuchen",autocomplete:"off"});
    const from = el("input",{type:"date",ariaLabel:"Von"}), to = el("input",{type:"date",ariaLabel:"Bis"});
    const own = el("span",{className:"row",hidden:true}, from, "bis", to);
    const period = select("Zeitraum", [["","Ganzer Zeitraum"],["woche","Diese Woche"],["monat","Dieser Monat"],["letzter","Letzter Monat"],["eigen","Von – bis"]], "", () => setPeriod());
    const sort = select("Sortieren", [["lager","Nach Lagerort"],["termin","Nach Liefertermin"],["nr","Nach Auftragsnummer"],["kunde","Nach Kunde"],["stunden","Nach Stunden"]], "lager", () => draw());
    const link = el("a",{className:"btn",textContent:"Als Excel sichern (CSV)"}), total = el("b"), tabs = el("nav",{className:"tabs",ariaLabel:"Welche Aufträge"}), list = el("div",{className:"stackwide"});

    function setPeriod(){
      const t = today(), day = d => new Date(d - d.getTimezoneOffset()*6e4).toISOString().slice(0,10), [y,m] = t.split("-").map(Number);
      const range = {"":["",""], woche:[addDays(t, 1 - (new Date(t + "T12:00").getDay() || 7)), t], monat:[t.slice(0,8) + "01", t], letzter:[day(new Date(y,m-2,1)), day(new Date(y,m-1,0))]}[period.value];
      own.hidden = period.value !== "eigen";
      if (range) [from.value, to.value] = range;
      load();
    }

    // Whole minutes per station, as in the Excel file, so that the parts always add up to the total.
    const minutes = l => Math.round(l.reduce((n,r) => n + (r.void ? 0 : r.seconds), 0) / 60);
    const clock = m => `${Math.floor(m/60)}:${String(m%60).padStart(2,"0")}`;
    const byStation = entries => [...new Set(entries.filter(r => !r.void).map(r => r.station))].map(name => { const l = entries.filter(r => r.station === name && !r.void); return {name, art:l[0].art, list:l, min:minutes(l)}; });
    const sum = x => x.reduce((n,y) => n + y.min, 0);
    // One entry per order; "id" is empty for a deleted one.
    function timeOrders(){
      const groups = new Map();
      for (const r of rows) { const key = r.nr + "\u0000" + r.kunde; (groups.get(key) || groups.set(key,[]).get(key)).push(r); }
      return [...groups].map(([key,entries]) => { const stations = byStation(entries); return {key, o:entries[0], entries, stations, min:sum(stations), check:entries.some(r => r.pruefen)}; });
    }
    const inTab = (x, t) => t === "fertig" ? x.o.finished : t === "laufend" ? !x.o.finished && !!x.o.id : true;
    const about = o => [o.beschrieb, o.menge && o.menge + " Stk."].filter(Boolean).join(", ");
    const placeOf = ({o}) => !o.id ? "Gelöscht" : !o.finished ? "In Arbeit" : o.ausgeliefert ? "Ausgeliefert" : o.lagerort.split(", ")[0];

    function line(x){
      const {o} = x, parts = x.stations.flatMap((s,i) => { const bad = s.list.some(r => r.pruefen), text = `${s.name} ${clock(s.min)}` + (s.list.some(r => !r.stop) ? " (läuft)" : ""); return [i ? ", " : "", bad ? el("b",{className:"late",textContent:text}) : text]; });
      return el("button",{type:"button",className:"order time",onclick:() => { openKey = x.key; draw(); window.scrollTo(0,0); }},
        el("span",{className:"nr",textContent:o.nr}), el("span",{className:"who"}, el("b",{textContent:o.kunde}), el("span",{className:"sub",textContent:about(o)})),
        el("span",{className:"mid"}, el("span",{}, ...(parts.length ? parts : ["Nur verworfene Zeiten"])), x.check && el("span",{className:"late",textContent:"Eine Zeit über 12 Stunden"})),
        el("span",{className:"date",textContent:fmtDate(o.termin)}), el("span",{className:"hours" + (x.check ? " late" : ""),textContent:clock(x.min)}), icon("right"));
    }
    const block = (title, l, late) => l.length > 0 && el("section",{className:"group"}, el("h2",{className:"withsum" + (late ? " late" : "")}, el("span",{textContent:`${title} (${l.length})`}), el("span",{textContent:clock(sum(l)) + " h"})), el("div",{className:"rows"}, ...l.map(line)));

    function drawList(){
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean), all = timeOrders();
      const found = all.filter(({o,entries}) => {
        const text = [o.nr, o.offerte, o.kunde, o.beschrieb, o.lagerort, ...entries.flatMap(r => [r.name, r.station])].join(" ").toLowerCase();
        return words.every(w => text.includes(w));
      });
      tabs.replaceChildren(...[["fertig","Fertige Aufträge"], ...(accounting ? [] : [["laufend","Laufende"],["","Alle"]])].map(([key,name]) => {
        const b = el("button",{type:"button",onclick:() => { tab = key; setLink(); draw(); }}, name, key && el("span",{textContent:found.filter(x => inTab(x,key)).length}));
        if (key === tab) b.setAttribute("aria-current","true");
        return b;
      }));
      const newest = (a,b) => String(b.o.nr).localeCompare(String(a.o.nr),"de",{numeric:true});
      const compare = {termin:(a,b) => (a.o.termin || "9999").localeCompare(b.o.termin || "9999"), kunde:(a,b) => a.o.kunde.localeCompare(b.o.kunde,"de"), stunden:(a,b) => b.min - a.min}[sort.value];
      const shown = found.filter(x => inTab(x,tab)).sort((a,b) => compare?.(a,b) || newest(a,b)), rest = shown.filter(x => !x.check);
      total.textContent = clock(sum(shown)) + " h";
      const groups = sort.value === "lager" ? [...PLACES,"In Arbeit","Ausgeliefert","Gelöscht"].map(p => block(p, rest.filter(x => placeOf(x) === p))) : [block("Aufträge", rest)];
      list.replaceChildren(...[block("Bitte prüfen", shown.filter(x => x.check), true), ...groups].filter(Boolean));
      if (!shown.length) list.append(el("p",{className:"empty",textContent:"Keine Zeiten gefunden."}));
    }

    function entry(r, x){
      const hints = [!r.stop && "läuft", r.pruefen && "bitte prüfen", r.edited && r.auto !== "nachgetragen" && "korrigiert", r.stop && {pause:"automatische Pause",feierabend:"Feierabend"}[r.auto]].filter(Boolean);
      return el("div",{className:"timeentry" + (r.void ? " muted" : "")}, el("span",{className:"name",textContent:r.name}), el("span",{className:"span",textContent:(r.void ? r.station + ", " : "") + timeSpan(r)}),
        el("span",{className:"hints"}, ...hints.map(h => el("span",{className:"pill" + (h === "bitte prüfen" ? " bad" : ""),textContent:h}))),
        el("span",{className:"hours",textContent:r.void ? "–" : clock(minutes([r]))}),
        !r.void && el("button",{type:"button",className:"quiet",title:"Zeit korrigieren",ariaLabel:`Zeit korrigieren: ${r.station}, ${r.name}`,onclick:() => correctTime(r, async () => { await load(); refresh(); })}, icon("pen")));
    }
    function drawOrder(x){
      const {o} = x, gone = x.entries.filter(r => r.void), people = [...new Set(x.entries.filter(r => !r.void).map(r => r.name))].map(name => ({name, min:minutes(x.entries.filter(r => r.name === name))})).sort((a,b) => b.min - a.min);
      const facts = [["Status", !o.id ? "Gelöscht" : o.ausgeliefert ? "Ausgeliefert " + new Date(o.ausgeliefert*1000).toLocaleDateString("de-CH",{day:"2-digit",month:"2-digit",year:"numeric"}) : o.finished ? "Fertig im Lager" : "Läuft"], ["Lagerort", o.lagerort], ["Liefertermin", fmtDate(o.termin)], ["Offerte", o.offerte], ["Angebot Verzinkerei", o.verzinkerei],
        ...Object.entries(o.material || {}).map(([k,m]) => ["Material " + (NAME[k] || "nachgetragen"), materialText(m)])].filter(([,v]) => v);
      const pair = (a, b) => el("div",{className:"pair"}, el("span",{textContent:a}), el("span",{textContent:b}));
      return [
        el("div",{className:"row"}, el("button",{type:"button",className:"back",onclick:() => { openKey = ""; draw(); }}, icon("left"), "Zeiten"), el("span",{className:"grow"}),
          o.id && el("button",{type:"button",textContent:"Auftrag öffnen",onclick:() => go("order",o.id)}), o.id && el("a",{className:"btn",href:`/api/orders/${o.id}/times.xlsx`,textContent:"Diesen Auftrag als Excel"})),
        el("div",{className:"title timetitle"}, el("div",{}, el("h1",{textContent:`${o.nr} · ${o.kunde}`}), el("div",{textContent:about(o)}), (from.value || to.value) && el("div",{className:"sub",textContent:"Nur Zeiten " + [from.value && "ab " + fmtDate(from.value), to.value && "bis " + fmtDate(to.value)].filter(Boolean).join(" ")})), el("div",{className:"sumbig"}, el("span",{className:"sub",textContent:"Total"}), el("b",{textContent:clock(x.min) + " h"}))),
        el("div",{className:"timecols"},
          el("div",{className:"rows"}, ...x.stations.map(s => el("section",{className:"timestation"},
              el("h2",{}, el("span",{}, s.name, s.art && el("span",{className:"muted",textContent:" " + s.art})), el("span",{className:"hours",textContent:clock(s.min) + " h"})), ...s.list.map(r => entry(r, x)))),
            gone.length > 0 && el("details",{className:"timestation gone"}, el("summary",{}, el("span",{textContent:gone.length === 1 ? "1 verworfene Zeit" : `${gone.length} verworfene Zeiten`}), icon("down")), ...gone.map(r => entry(r, x)))),
          el("div",{className:"stackwide"}, fold("time-people", "Nach Mitarbeiter", wide(), ...people.map(p => pair(p.name, clock(p.min) + " h"))), fold("time-facts", "Angaben", wide(), ...facts.map(([a,b]) => pair(a, b)))))];
    }

    const head = [el("div",{className:"row"}, el("h1",{className:"grow",textContent:"Zeiten"}), link),
      el("div",{className:"tabline"}, tabs, el("div",{className:"sumbig small"}, el("span",{className:"sub",textContent:"Total"}), total)),
      el("div",{className:"timefilter"}, el("label",{className:"search"}, el("span",{}, icon("search")), search), period, sort), own, list];
    function draw(){
      const x = openKey && timeOrders().find(y => y.key === openKey);
      if (x) return box.replaceChildren(...drawOrder(x));
      openKey = "";
      if (list.parentNode !== box) box.replaceChildren(...head);
      drawList();
    }

    function setLink(){ link.href = `/api/times.csv?from=${from.value}&to=${to.value}&status=${accounting ? "fertig" : tab}`; }
    async function load(){
      setLink();
      try { rows = await api("GET",`/api/times?from=${from.value}&to=${to.value}`); draw(); } catch (x) { say(x.message); }
    }
    from.onchange = to.onchange = load; search.oninput = draw;
    page("zeiten", "", box);
    load();
  }
  // Not on a phone, where the keyboard would cover half the page.
  const d_focus = input => { if (wide()) setTimeout(() => input.focus()); };

  // ---- offers and order confirmations: the same form, "PAPERS" holds the differences ----
  const chf = n => (Math.round(n * 100) / 100).toLocaleString("de-CH",{minimumFractionDigits:2,maximumFractionDigits:2});
  const num = v => { const n = parseFloat(String(v ?? "").replace(/['’\s]/g,"").replace(",",".")); return isFinite(n) ? n : 0; };
  const blank = v => !String(v ?? "").trim();
  // An item without quantity has a fixed price; without quantity and price it is only text.
  const onlyText = p => blank(p.menge) && !num(p.preis);
  const amount = p => (blank(p.menge) ? 1 : num(p.menge)) * num(p.preis);
  const amountText = p => onlyText(p) || blank(p.preis) ? "" : chf(amount(p));
  // Net after discount, VAT, total rounded to 5 Rappen (same as the server).
  function offerSums(o){
    const flat = o.art === "pauschal", incl = flat && !!o.inkl_mwst, rate = num(o.mwst) / 100;
    const sub = flat ? num(o.gesamtpreis) : o.positionen.reduce((t,p) => t + amount(p), 0), off = sub * num(o.rabatt) / 100;
    const net = incl ? (sub - off) / (1 + rate) : sub - off, vat = net * rate;
    return {flat, incl, sub, off, net, vat, total: Math.round((net + vat) * 20) / 20};
  }
  // The lines below the items, on screen and on paper.
  function offerTotals(o, onPaper){
    const s = offerSums(o), off = num(o.rabatt) > 0, line = (name, value) => el("div",{},name,el("span",{textContent:value}));
    const total = el("div",{className:"total"},s.incl ? "Total CHF inkl. MWST" : "Total CHF",el("span",{textContent:chf(s.total)}));
    return [
      (!s.incl || off) && line(s.flat ? "Gesamtpreis" : "Zwischensumme", chf(s.sub)),
      off && line(`Rabatt ${num(o.rabatt)} %`, "− " + chf(s.off)),
      off && !onPaper && !s.incl && line("Netto", chf(s.net)),
      ...(s.incl ? [total, line(`Darin enthalten: MWST ${num(o.mwst)} %`, chf(s.vat))] : [line(`MWST ${num(o.mwst)} %`, chf(s.vat)), total])].filter(Boolean);
  }
  const OFFER_STATUS = [["offen","Offen"],["angenommen","Angenommen"],["abgelehnt","Abgelehnt"]];
  const plusDays = n => new Date(Date.now() + n * 864e5).toISOString().slice(0,10);
  let offers = [], confirmations = [];
  const loadOffers = async () => { offers = await api("GET","/api/offers"); };
  const loadConfirmations = async () => { confirmations = await api("GET","/api/confirmations"); };
  const PAPERS = {
    // Office writes them, accounting reads them.
    offer: {page:"offerten", path:"/api/offers", one:"Offerte", many:"Offerten", neu:"Neue Offerte", none:"Noch keine Offerten.", miss:"Keine Offerte passt zur Suche.",
      writers:["admin","buero"], load:loadOffers, rows:() => offers, price:0,
      fresh:() => ({gueltig:plusDays(30),status:"offen",
        einleitung:"Besten Dank für Ihre Anfrage. Gerne unterbreiten wir Ihnen folgendes Angebot:",
        schluss:"Wir freuen uns auf Ihren Auftrag und stehen für Fragen gerne zur Verfügung.\nFreundliche Grüsse"}),
      head:["Nr.","Datum","Kunde","Betreff","Total CHF","Status"],
      cells:o => [cell(chf(offerSums(o).total),"num"), cell(OFFER_STATUS.find(([v]) => v === o.status)[1] + (o.auftrag ? ` (Auftrag ${o.auftrag})` : ""))],
      facts:o => [o.gueltig && "Gültig bis: " + fmtDate(o.gueltig)]},
    // Office and accounting write them: from an order, from an offer or from nothing.
    confirmation: {page:"bestaetigungen", path:"/api/confirmations", one:"Auftragsbestätigung", many:"Auftragsbestätigungen", neu:"Neue Auftragsbestätigung", none:"Noch keine Auftragsbestätigungen.", miss:"Keine Auftragsbestätigung passt zur Suche.",
      writers:["admin","buero","buchhaltung"], load:loadConfirmations, rows:() => confirmations, price:null,
      fresh:() => ({liefertermin:"",lieferart:"",auftrag:"",offerte:"",
        einleitung:"Besten Dank für Ihren Auftrag. Gerne bestätigen wir Ihnen folgende Arbeiten:",
        schluss:"Bitte prüfen Sie die Angaben und melden Sie uns Abweichungen umgehend.\nFreundliche Grüsse"}),
      head:["Nr.","Datum","Kunde","Betreff","Total CHF","Liefertermin","Gehört zu"],
      cells:o => [cell(unpriced(o) ? "ohne Preis" : chf(offerSums(o).total),"num"), cell(fmtDate(o.liefertermin)), cell([o.auftrag && "Auftrag " + o.auftrag, o.offerte && "Offerte " + o.offerte].filter(Boolean).join(", "))],
      facts:o => [o.liefertermin && (o.lieferart === "Abholung" ? "Abholtermin: " : "Liefertermin: ") + fmtDate(o.liefertermin), o.auftrag && "Auftrag: " + o.auftrag, o.offerte && "Offerte: " + o.offerte]}
  };
  // No price typed anywhere: the paper then shows no total of 0.00.
  const unpriced = o => o.art === "pauschal" ? blank(o.gesamtpreis) : o.positionen.every(p => blank(p.preis));

  // What an order confirmation takes over. An order brings the prices of its offer, an offer the delivery date of its order.
  const PRICES = ["art","freitext","gesamtpreis","inkl_mwst","positionen","rabatt","mwst"];
  function fromOrder(o){
    const offer = o.offerte && offers.find(x => x.nr === o.offerte), menge = num(o.menge);
    return {kunde:o.kunde, adresse:o.adresse || "", kontakt:o.telefon || "", betreff:o.beschrieb || "", liefertermin:o.termin || "", lieferart:o.lieferart || "", auftrag:String(o.nr), offerte:o.offerte || "",
      ...(offer ? Object.fromEntries(PRICES.filter(k => k in offer).map(k => [k, offer[k]])) : {positionen:[{text:o.beschrieb || "",menge:menge || null,einheit:menge ? "Stk" : "",preis:null}]})};
  }
  function fromOffer(x){
    const own = orders.filter(y => x.auftrag ? String(y.nr) === x.auftrag : y.offerte === x.nr), o = own.length === 1 ? own[0] : null;
    return {kunde:x.kunde, adresse:x.adresse, kontakt:x.kontakt, betreff:x.betreff, liefertermin:o?.termin || "", lieferart:o?.lieferart || "", auftrag:x.auftrag || String(o?.nr || ""), offerte:x.nr,
      ...Object.fromEntries(PRICES.filter(k => k in x).map(k => [k, x[k]]))};
  }
  const confirmed = (key, nr) => confirmations.filter(c => c[key] === String(nr));
  // From an opened order or offer. If it has been confirmed already, that one can be opened instead of writing a second one.
  async function confirmFrom(key, nr, fill){
    try { await loadConfirmations(); await loadOffers(); } catch (x) { return say(x.message); }
    const there = confirmed(key, nr), open = start => { d?.close(); showPapers("confirmation", start); };
    const d = there.length ? dialog("Auftrags\u00adbestätigung", true,
      el("div",{textContent:`Für ${key === "auftrag" ? "Auftrag" : "Offerte"} ${nr} gibt es schon ${there.length > 1 ? "Auftragsbestätigungen" : "eine Auftragsbestätigung"}.`}),
      el("div",{className:"row"}, ...there.map(c => el("button",{type:"button",className:"primary",textContent:`${c.nr} öffnen`,onclick:() => open({old:c})})),
        el("button",{type:"button",textContent:"Neue schreiben",onclick:() => open({fill:fill()})}))) : null;
    if (!d) open({fill:fill()});
  }
  const confirmOrder = o => confirmFrom("auftrag", o.nr, () => fromOrder(o));

  // «Neue Auftragsbestätigung»: choose an order or an offer, or start empty.
  async function chooseSource(open){
    try { await loadOffers(); } catch (x) { return say(x.message); }
    let tab = "auftrag";
    const search = el("input",{type:"search",placeholder:"Suchen: Nummer, Kunde, Beschrieb",ariaLabel:"Vorlage suchen",autocomplete:"off",oninput:() => draw()});
    const tabs = el("div",{className:"tabs"}), rows = el("div");
    const take = fill => { d.close(); open(fill); };
    function draw(){
      tabs.replaceChildren(...[["auftrag","Aus Auftrag"],["offerte","Aus Offerte"]].map(([k,name]) => {
        const b = el("button",{type:"button",textContent:name,onclick:() => { tab = k; draw(); }});
        if (k === tab) b.setAttribute("aria-current","true");
        return b;
      }));
      const w = search.value.trim().toLowerCase(), order = tab === "auftrag";
      const all = (order ? [...orders].sort((a,b) => num(b.nr) - num(a.nr)) : offers).map(x => [x, String(x.nr), x.kunde, (order ? x.beschrieb : x.betreff) || ""]);
      const found = all.filter(([,...texts]) => !w || texts.join(" ").toLowerCase().includes(w));
      rows.replaceChildren(found.length ? table(["Nr.","Kunde",order ? "Beschrieb" : "Betreff"], found.slice(0,50).map(([x,nr,kunde,text]) => {
        const pick = () => take(order ? fromOrder(x) : fromOffer(x)), done = confirmed(tab, nr).map(c => c.nr);
        return el("tr",{className:"click",tabIndex:0,onclick:pick,onkeydown:e => { if (e.key === "Enter") pick(); }}, cell(nr), cell(kunde),
          el("td",{}, text, done.length > 0 && el("div",{className:"muted",textContent:"schon bestätigt: " + done.join(", ")})));
      })) : el("p",{className:"muted",textContent: all.length ? "Nichts passt zur Suche." : order ? "Noch keine Aufträge." : "Noch keine Offerten."}),
        found.length > 50 && el("p",{className:"muted",textContent:`${found.length - 50} weitere, bitte suchen.`}) || "");
    }
    draw();
    const d = dialog("Vorlage wählen", true, el("button",{type:"button",textContent:"Ohne Vorlage beginnen",onclick:() => take(null)}), tabs, search, rows);
  }

  window.offerTaken = async (id, nr) => {
    const o = offers.find(x => x.id === id);
    if (o) try { await api("PATCH","/api/offers/" + id,{...o,status:"angenommen",auftrag:String(nr || "")}); } catch {}
  };

  // "start" opens the form right away: {old} an existing paper, {fill} a new one filled in.
  async function showPapers(kind, start){
    const K = PAPERS[kind], isOffer = kind === "offer", readOnly = !K.writers.includes(me.role), load = K.load;
    const box = el("div",{className:"stackwide"});
    page(K.page, "", box);
    const create = () => isOffer ? edit(null) : chooseSource(fill => edit(null, fill));

    async function list(){
      if (!leave()) return;
      await load();
      const search = el("input",{type:"search",className:"grow",placeholder:"Suchen: Nummer, Kunde, Betreff",ariaLabel:K.many + " durchsuchen"});
      const status = select("Status", [["","Alle"], ...OFFER_STATUS], "");
      const rows = el("div");
      const draw = () => {
        const w = search.value.trim().toLowerCase();
        const found = K.rows().filter(o => (!status.value || o.status === status.value) && (!w || [o.nr, o.kunde, o.betreff, o.auftrag, o.offerte].join(" ").toLowerCase().includes(w)));
        rows.replaceChildren(found.length ? table(K.head, found.map(o => {
          const tr = el("tr",{className:"click",tabIndex:0,onclick:() => edit(o),onkeydown:e => { if (e.key === "Enter") edit(o); }},
            cell(String(o.nr)), cell(fmtDate(o.datum)), cell(o.kunde), cell(o.betreff), ...K.cells(o));
          return tr;
        })) : el("p",{textContent: K.rows().length ? K.miss : K.none}));
      };
      search.oninput = status.onchange = draw;
      box.replaceChildren(el("div",{className:"row"}, el("h1",{className:"grow",textContent:K.many}), !readOnly && el("button",{type:"button",className:"primary",onclick:create}, icon("plus"), K.neu)),
        el("div",{className:"row"}, search, isOffer && status), el("div",{className:"card flat"}, rows));
      draw();
    }

    function edit(old, fill){
      const o = structuredClone(old || {kunde:"",adresse:"",kontakt:"",betreff:"",datum:today(),rabatt:0,mwst:8.1,
        art:"positionen",freitext:"",gesamtpreis:null,inkl_mwst:false,positionen:[],...K.fresh(),...fill});
      const newLine = () => ({text:"",menge:1,einheit:"Stk",preis:K.price});
      o.art ||= "positionen";
      if (!o.positionen.length && !readOnly) o.positionen.push(newLine());
      const input = (key, props) => el("input",{value:o[key] ?? "",disabled:readOnly,oninput:e => { o[key] = e.target.value; sums(); },...props});
      const area = (key, rows) => el("textarea",{rows,value:o[key] || "",maxLength:3000,disabled:readOnly,oninput:e => { o[key] = e.target.value; }});
      const kunde = input("kunde",{maxLength:300,required:true,autocomplete:"off"}), adresse = area("adresse",3), kontakt = input("kontakt",{maxLength:300,autocomplete:"off"});
      adresse.maxLength = 300;
      kunde.setAttribute("list","offer-kunden"); kontakt.setAttribute("list","offer-kontakte");
      const people = el("datalist",{id:"offer-kontakte"});
      kunde.addEventListener("input", () => {
        const c = window.customers.find(x => x.name.toLowerCase() === kunde.value.trim().toLowerCase());
        if (!c) return;
        people.replaceChildren(...c.kontakte.map(k => el("option",{value:contactText(k)})));
        if (!adresse.value.trim()) adresse.value = o.adresse = c.adresse;
        if (!kontakt.value.trim() && c.kontakte[0]) kontakt.value = o.kontakt = contactText(c.kontakte[0]);
      });
      const lines = el("tbody"), totals = el("div",{className:"totals"});
      const priceless = el("div",{className:"late",textContent:"Noch kein Preis eingetragen. So gedruckt steht kein Total auf dem Papier.",hidden:true});
      function sums(){
        let nr = 0;
        lines.querySelectorAll("tr").forEach((tr,i) => {
          const p = o.positionen[i];
          tr.firstChild.textContent = onlyText(p) ? "" : ++nr;
          tr.querySelector("td.amount").textContent = amountText(p);
        });
        totals.replaceChildren(...offerTotals(o));
        priceless.hidden = isOffer || !unpriced(o);
        paper();
      }
      function drawLines(){
        lines.replaceChildren(...o.positionen.map((p,i) => {
          const f = (key, props) => el("input",{value:p[key] ?? "",disabled:readOnly,ariaLabel:props.ariaLabel,oninput:e => { p[key] = e.target.value; sums(); },...props});
          return el("tr",{},
            cell(""),
            el("td",{}, el("textarea",{rows:2,value:p.text,maxLength:2000,disabled:readOnly,ariaLabel:"Beschreibung Position " + (i + 1),placeholder:"Beschreibung",oninput:e => { p.text = e.target.value; paper(); }})),
            el("td",{}, f("menge",{inputMode:"decimal",className:"num",ariaLabel:"Menge"})),
            el("td",{}, f("einheit",{maxLength:20,className:"unit",ariaLabel:"Einheit"})),
            el("td",{}, f("preis",{inputMode:"decimal",className:"num",ariaLabel:"Preis pro Einheit"})),
            el("td",{className:"num amount"}),
            el("td",{}, !readOnly && el("button",{type:"button",textContent:"✕",title:"Position entfernen",ariaLabel:"Position entfernen",onclick:() => { o.positionen.splice(i,1); drawLines(); }})));
        }));
        sums();
      }
      // The printed paper; leaves room at the top for the company letterhead.
      const sheet = el("div",{className:"paper printonly"});
      function paper(){
        let nr = 0;
        const flat = o.art === "pauschal";
        sheet.replaceChildren(...[
          el("div",{className:"letterhead"}),
          el("div",{className:"to address",textContent:[o.kunde, o.kontakt && "z. Hd. " + o.kontakt.split(" · ")[0], o.adresse].filter(Boolean).join("\n")}),
          el("h2",{textContent:`${K.one} ${old?.nr || ""}`}),
          el("div",{className:"facts"}, el("span",{textContent:"Datum: " + fmtDate(o.datum)}), ...K.facts(o).filter(Boolean).map(textContent => el("span",{textContent})), el("span",{textContent:"Bearbeitet von: " + (o.von || me.name)})),
          o.betreff && el("p",{}, el("b",{textContent:o.betreff})),
          o.einleitung && el("p",{className:"address",textContent:o.einleitung}),
          flat ? el("p",{className:"address",textContent:o.freitext || ""}) :
          el("table",{}, el("thead",{}, el("tr",{}, ...["Pos.","Beschreibung","Menge","Einheit","Preis","Betrag CHF"].map(h => el("th",{textContent:h})))),
            el("tbody",{}, ...o.positionen.filter(p => p.text || num(p.preis)).map(p => el("tr",{}, cell(onlyText(p) ? "" : String(++nr)), el("td",{className:"address",textContent:p.text}),
              cell(blank(p.menge) ? "" : String(num(p.menge)),"num"), cell(blank(p.menge) ? "" : p.einheit),
              cell(blank(p.menge) || blank(p.preis) ? "" : chf(num(p.preis)),"num"), cell(amountText(p),"num"))))),
          // A text without any price stays without a total of 0.00.
          !(unpriced(o) && (flat || !isOffer)) && el("div",{className:"totals"}, ...offerTotals(o, true)),
          o.schluss && el("p",{className:"address",textContent:o.schluss})].filter(Boolean));
      }
      const error = el("div",{className:"late",role:"alert"});
      async function save(quiet){
        error.textContent = "";
        if (!o.kunde.trim()) { error.textContent = "Der Kunde ist Pflicht."; kunde.focus(); return null; }
        try {
          const r = old ? await api("PATCH",`${K.path}/${old.id}`, o) : await api("POST",K.path, o);
          await load(); await loadCustomers();
          old = K.rows().find(x => x.id === r.id); Object.assign(o, structuredClone(old));
          dirty = false; title.textContent = `${K.one} ${old.nr}`; take.hidden = !isOffer || readOnly; confirmIt.hidden = !isOffer; paper();
          if (!quiet) say(`${K.one} ${old.nr} gespeichert`);
          return old;
        } catch (x) { error.textContent = x.message; return null; }
      }
      const title = el("h1",{className:"grow",textContent:old ? `${K.one} ${old.nr}` : K.neu});
      const take = el("button",{type:"button",hidden:!isOffer || !old || readOnly,textContent:"Auftrag daraus erstellen",onclick:async () => {
        const saved = await save(true); if (!saved) return;
        window.newOrderFrom({offerId:saved.id, offerte:String(saved.nr), kunde:saved.kunde, adresse:saved.adresse, telefon:saved.kontakt, beschrieb:saved.betreff,
          menge: saved.art !== "pauschal" && saved.positionen.length === 1 && num(saved.positionen[0].menge) >= 1 ? String(Math.round(num(saved.positionen[0].menge))) : ""});
      }});
      // Accounting may not change the offer, but may confirm it.
      const confirmIt = el("button",{type:"button",hidden:!isOffer || !old,textContent:"Auftragsbestätigung daraus erstellen",onclick:async () => {
        const saved = readOnly ? old : await save(true); if (!saved) return;
        confirmFrom("offerte", saved.nr, () => fromOffer(saved));
      }});
      // Items with prices, or one text with one price. Switching keeps what was typed in the other form.
      const freitext = area("freitext",10); freitext.maxLength = 10000; freitext.ariaLabel = "Text";
      freitext.placeholder = isOffer ? "Was angeboten wird, frei geschrieben" : "Was bestätigt wird, frei geschrieben";
      const inclusive = select("MWST im Gesamtpreis", [["","exkl. MWST"],["1","inkl. MWST"]], o.inkl_mwst ? "1" : "", e => { o.inkl_mwst = !!e.target.value; sums(); });
      inclusive.disabled = readOnly;
      const asText = el("div",{className:"stackwide"}, el("label",{},"Text",freitext),
        el("div",{className:"row"}, el("label",{},"Gesamtpreis CHF",input("gesamtpreis",{inputMode:"decimal",className:"num"})), el("label",{},"Der Preis ist",inclusive)));
      const asLines = el("div",{className:"stackwide"},
        el("div",{className:"tablebox"}, el("table",{className:"lines"}, el("thead",{}, el("tr",{}, ...["Pos.","Beschreibung","Menge","Einheit","Preis CHF","Betrag CHF",""].map(h => el("th",{textContent:h})))), lines)),
        !readOnly && el("div",{className:"row"}, ...[["+ Position",newLine],["+ Textzeile",() => ({text:"",menge:null,einheit:"",preis:null})]].map(([name,make]) =>
          el("button",{type:"button",textContent:name,onclick:() => { o.positionen.push(make()); drawLines(); lines.lastChild.querySelector("textarea").focus(); }}))),
        !readOnly && el("div",{className:"muted",textContent:"Menge leer lassen: fester Preis für die ganze Position. Menge und Preis leer lassen: nur Text."}));
      const showKind = () => { asText.hidden = o.art !== "pauschal"; asLines.hidden = !asText.hidden; };
      const kinds = el("div",{className:"choices",role:"radiogroup",ariaLabel:"Art der Preisangabe"}, ...[["positionen","Positionen mit Preisen"],["pauschal","Nur Text mit Gesamtpreis"]].map(([v,name]) =>
        el("label",{className:"check"}, el("input",{type:"radio",name:"offer-art",value:v,checked:o.art === v,disabled:readOnly,onchange:() => { o.art = v; showKind(); sums(); }}), name)));
      showKind();
      box.replaceChildren(
        el("div",{className:"row noprint"}, el("button",{type:"button",className:"back",onclick:list}, icon("left"), K.many), title),
        el("div",{className:"card noprint" + (readOnly ? "" : " guard")},
          el("div",{className:"grid"}, el("label",{},"Kunde",kunde,el("datalist",{id:"offer-kunden"}, ...window.customers.map(c => el("option",{value:c.name}))),similarHint(kunde)), el("label",{},"Kontaktperson",kontakt,people),
            el("label",{},"Datum",input("datum",{type:"date"})), isOffer ? el("label",{},"Gültig bis",input("gueltig",{type:"date"})) : el("label",{},"Liefertermin",input("liefertermin",{type:"date"}))),
          !isOffer && el("div",{className:"grid"}, el("label",{},"Auftragsnummer",input("auftrag",{maxLength:100,autocomplete:"off"})), el("label",{},"Offertennummer",input("offerte",{maxLength:100,autocomplete:"off"})),
            el("label",{},"Auslieferung",select("Auslieferung", [["","–"],["Liefern","Liefern"],["Abholung","Abholung"]], o.lieferart, e => { o.lieferart = e.target.value; paper(); }))),
          el("div",{className:"grid"}, el("label",{},"Adresse",adresse), el("label",{},"Betreff",input("betreff",{maxLength:300,placeholder:"z. B. Geländer Treppenhaus"}))),
          el("label",{},"Einleitung",area("einleitung",2)),
          kinds, asText, asLines,
          el("div",{className:"row"}, el("label",{},"Rabatt %",input("rabatt",{inputMode:"decimal",className:"num"})), el("label",{},"MWST %",input("mwst",{inputMode:"decimal",className:"num"})), el("div",{className:"grow"}), totals), priceless,
          el("label",{},"Schlusstext",area("schluss",3)),
          isOffer && el("label",{},"Status",(() => { const s = select("Status", OFFER_STATUS, o.status, e => { o.status = e.target.value; }); s.disabled = readOnly; return s; })()),
          isOffer && el("div",{}, el("label",{className:"planned"},"Geplante Stunden (nur intern, wird nicht gedruckt)",input("stunden",{inputMode:"decimal",className:"num",placeholder:"z. B. 12.5"})),
            el("div",{className:"muted",textContent:"Für die Nachkalkulation. Leer lassen, wenn die Stunden als Positionen mit Einheit «Std» oder «h» in der Offerte stehen."})),
          isOffer && old?.auftrag && el("div",{textContent:`Daraus erstellt: Auftrag ${old.auftrag}`}),
          error,
          el("div",{className:"row"}, !readOnly && el("button",{type:"button",className:"primary",textContent:"Speichern",onclick:() => save()}),
            el("button",{type:"button",textContent:"Drucken / PDF",onclick:async () => { if (!readOnly && !(await save(true))) return; print(); }}), take, confirmIt)),
        sheet);
      drawLines();
      if (!readOnly && !old && !fill) kunde.focus();
    }
    if (!start) return list();
    edit(start.old || null, start.fill);
  }

  // ---- recalculation: hours used and costs against the offer, for finished orders ----
  async function showCalc(openId){
    const books = me.role !== "buero";   // accounting and the admin enter what an hour costs, the office only sees it
    let rows, tab = "offen", openOrder = openId || "", draft = null;
    const box = el("div",{className:"stackwide"});
    const clock = m => `${Math.floor(m/60)}:${String(m%60).padStart(2,"0")} h`, planned = h => clock(Math.round(h * 60));
    const signed = (n, text) => (n < 0 ? "− " : n > 0 ? "+ " : "") + text(Math.abs(n));
    const francs = n => signed(n, chf), typed = v => blank(v) ? null : num(v), good = n => n < 0 ? "late" : "ready";
    const isClosed = x => !!x.werte.abgeschlossen;

    const choice = p => p.station + ": " + p.text;   // not by position, which changes when a piece is removed
    // w: the values typed by hand. Whatever is not known stays null, so that no result is shown that looks better than it is.
    function calc(x, w){
      const shared = x.vorlage?.auftraege.length > 0, offer = shared ? null : x.vorlage;
      const amount = typed(w.betrag) ?? offer?.netto ?? null, hours = typed(w.stunden) ?? offer?.stunden ?? null;
      const min = x.stationen.reduce((n,s) => n + s.minuten, 0), work = x.arbeit;
      const unpaid = [...new Set(x.stationen.flatMap(s => (s.personen || []).filter(p => p.kosten == null).map(p => p.name)))];
      // The price list gives the material only when every piece has a price; a part of it would look too cheap.
      const chosen = x.materialkosten.map(p => { const id = w.wahl?.[choice(p)]; return (id && p.auswahl.find(a => a.id === id)) || p.preis; });
      const listed = chosen.length && chosen.every(Boolean) ? chosen.reduce((n,p) => n + p.kosten, 0) : null, material = typed(w.material) ?? listed;
      const cost = work == null ? null : work + (material || 0) + (typed(w.fremd) || 0), result = amount == null || cost == null ? null : amount - cost;
      const missing = [
        shared && amount == null && `Die Offerte ${x.vorlage.nr} gilt auch für ${x.vorlage.auftraege.length > 1 ? "die Aufträge" : "Auftrag"} ${x.vorlage.auftraege.join(", ")}. Bitte den Anteil dieses Auftrags eintragen.`,
        !shared && amount == null && (x.vorlage ? `Die Offerte ${x.vorlage.nr} hat keinen Preis. Bitte den Offertbetrag eintragen.` : x.offerte ? `Die Offerte ${x.offerte} ist nicht in der App. Bitte den Offertbetrag eintragen.` : "Keine Offerte zum Auftrag gefunden. Bitte den Offertbetrag eintragen."),
        hours == null && "Geplante Stunden fehlen.",
        !min && "Für diesen Auftrag sind keine Stunden erfasst.",
        min > 0 && work == null && (unpaid.length ? `Der Stundenansatz fehlt für ${unpaid.join(", ")}.` : "Der Stundenansatz fehlt. Admin oder Buchhaltung tragen ihn ein."),
        ...x.stationen.filter(s => s.maschine_unklar).map(s => `${s.name}: Im Auftrag steht keine Maschine, gerechnet wird ohne Maschinenansatz.`),
        min > 0 && x.ohne_zeit.length > 0 && `Ohne erfasste Zeit: ${x.ohne_zeit.join(", ")}.`,
        x.stationen.some(s => s.pruefen) && "Eine Zeit ist länger als 12 Stunden, vermutlich ging das Beenden vergessen.",
        material == null && (x.materialkosten.length ? "Materialkosten fehlen noch, siehe unten bei «Material»." : "Materialkosten sind noch nicht eingetragen."),
        typed(w.material) == null && listed != null && x.materialkosten.some(p => p.ohne_stueck) && "Beim Material fehlt eine Stückzahl, gerechnet wird mit 1 Stück.",
        x.extern.length > 0 && typed(w.fremd) == null && `Kosten für ${x.extern.join(" und ")} sind noch nicht eingetragen.`].filter(Boolean);
      // Costs that are still missing make the result look better than it is.
      const early = material == null || (x.extern.length > 0 && typed(w.fremd) == null) || x.ohne_zeit.length > 0;
      return {early, chosen, listed, material, amount, hours, min, work, cost, result, missing, percent:result != null && amount ? result / amount * 100 : null, over:hours == null || !min ? null : min - Math.round(hours * 60)};
    }
    const percentText = c => c.percent == null ? "" : signed(Math.round(c.percent * 10) / 10, n => n.toLocaleString("de-CH")) + "\u00a0%";
    const about = x => [x.beschrieb, x.menge && x.menge + " Stk."].filter(Boolean).join(", ");

    async function load(){ rows = await api("GET","/api/nachkalkulation"); }

    function line(x){
      const c = calc(x, x.werte);
      return el("button",{type:"button",className:"order calc",onclick:() => { openOrder = x.id; draw(); window.scrollTo(0,0); }},
        el("span",{className:"nr",textContent:x.nr}), el("span",{className:"who"}, el("b",{textContent:x.kunde}), el("span",{className:"sub",textContent:about(x)})),
        el("span",{className:"mid"}, el("span",{textContent:c.min ? `${clock(c.min)} gebraucht` : "Keine Stunden erfasst"}),
          el("span",{className:"sub"}, c.hours == null ? "geplante Stunden fehlen" : `${planned(c.hours)} geplant` + (c.over ? ", " : ""), c.over ? el("b",{className:good(-c.over),textContent:`${clock(Math.abs(c.over))} ${c.over > 0 ? "mehr" : "weniger"}`}) : "")),
        el("span",{className:"amounts"}, c.result == null ? el("span",{className:"sub",textContent:"noch offen"}) : el("b",{className:good(c.result),textContent:francs(c.result)}),
          el("span",{className:"sub",textContent:c.amount == null ? "Offertbetrag fehlt" : `von ${chf(c.amount)}` + (c.percent == null ? "" : ` (${percentText(c)})`) + (c.result != null && c.early ? ", vorläufig" : "")})), icon("right"));
    }

    const search = el("input",{type:"search",placeholder:"Auftrag, Offerte, Kunde",ariaLabel:"Nachkalkulation durchsuchen",autocomplete:"off",oninput:() => drawList()});
    const sort = select("Sortieren", [["nr","Neuste zuerst"],["ergebnis","Schlechtestes Ergebnis zuerst"],["kunde","Nach Kunde"]], "nr", () => drawList());
    const tabs = el("nav",{className:"tabs",ariaLabel:"Welche Aufträge"}), list = el("div",{className:"stackwide"});
    const head = [el("div",{className:"row"}, el("h1",{className:"grow",textContent:"Nachkalkulation"}), el("button",{type:"button",textContent:"Stundenansätze",onclick:() => showRates().catch(x => say(x.message))})),
      tabs, el("div",{className:"timefilter two"}, el("label",{className:"search"}, el("span",{}, icon("search")), search), sort), list];
    function drawList(){
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const found = rows.filter(x => { const text = [x.nr, x.kunde, x.beschrieb, x.offerte, x.vorlage?.nr].join(" ").toLowerCase(); return words.every(w => text.includes(w)); });
      const inTab = (x, t) => isClosed(x) === (t === "zu");
      tabs.replaceChildren(...[["offen","Zu prüfen"],["zu","Abgeschlossen"]].map(([key,name]) => {
        const b = el("button",{type:"button",onclick:() => { tab = key; drawList(); }}, name, el("span",{textContent:String(found.filter(x => inTab(x,key)).length)}));
        if (key === tab) b.setAttribute("aria-current","true");
        return b;
      }));
      const result = x => calc(x, x.werte).result ?? Infinity, newest = (a,b) => String(b.nr).localeCompare(String(a.nr),"de",{numeric:true});
      const compare = {kunde:(a,b) => a.kunde.localeCompare(b.kunde,"de"), ergebnis:(a,b) => { const p = result(a), q = result(b); return p === q ? 0 : p - q; }}[sort.value];
      const shown = found.filter(x => inTab(x,tab)).sort((a,b) => compare?.(a,b) || newest(a,b));
      list.replaceChildren(...[rows.some(x => !isClosed(x) && x.arbeit == null && x.stationen.some(s => s.minuten)) && el("div",{className:"similar"}, "Bei einzelnen Aufträgen fehlt ein Stundenansatz. Dort werden nur die Stunden verglichen.", books && el("button",{type:"button",textContent:"Jetzt eintragen",onclick:() => showRates().catch(x => say(x.message))})),
        shown.length ? el("div",{className:"rows"}, ...shown.map(line))
          : el("p",{className:"empty",textContent: words.length ? "Kein Auftrag passt zur Suche." : tab === "zu" ? "Noch nichts abgeschlossen." : "Keine offenen Nachkalkulationen. Aufträge erscheinen hier, sobald sie fertig sind und einen Lagerort haben."})].filter(Boolean));
    }

    // ---- hours and material that were forgotten or are wrong. Saved at once; what is typed on the right but not saved yet stays. ----
    const changed = (x, w) => async () => { draft = {id:x.id, w}; await load(); draw(); refresh(); };
    async function addTime(x, done){
      const {personen} = await api("GET","/api/ansaetze"), own = STATIONS.filter(([k]) => !OUTSIDE[k]);
      const station = select("Station", [["","Bitte wählen"], ...own.filter(([k]) => x.route.includes(k)), ...own.filter(([k]) => !x.route.includes(k)).map(([k,n]) => [k, n + " (nicht im Auftrag)"])], "");
      const person = select("Person", [["","Bitte wählen"], ...personen.map(p => [p.name, p.name])], "");
      station.required = person.required = true;
      const time = timeInputs(null), reason = el("input",{required:true,minLength:3,maxLength:300,value:"Vergessen zu erfassen"}), error = el("div",{className:"late",role:"alert"});
      const f = el("form",{}, el("label",{},"Station",station), el("label",{},"Person",person), el("div",{}, el("b",{textContent:"Gebrauchte Zeit"}), time.box),
        el("label",{},"Grund (kommt ins Protokoll)",reason), error,
        el("div",{className:"row"}, el("button",{className:"primary",textContent:"Stunden speichern"}), el("button",{type:"button",textContent:"Abbrechen",onclick:() => d.close()})));
      f.onsubmit = async e => {
        e.preventDefault(); error.textContent = "";
        if (!time.value()) { error.textContent = "Bitte die gebrauchte Zeit eingeben."; return time.h.focus(); }
        try { await api("POST",`/api/orders/${x.id}/zeit`,{station:station.value,name:person.value,minuten:time.value(),grund:reason.value}); d.close(); say("Stunden nachgetragen"); await done(); }
        catch (e) { error.textContent = e.message; }
      };
      const d = dialog(`Auftrag ${x.nr}: Stunden nachtragen`, true, f);
    }
    // Somebody may have worked several times at a station: first choose which time.
    function pickTime(x, s, p, done){
      const full = r => ({...r, nr:x.nr, kunde:x.kunde, station:s.name, name:p.name});
      if (p.eintraege.length === 1) return correctTime(full(p.eintraege[0]), done);
      const d = dialog(`${s.name}, ${p.name}`, true, el("div",{className:"muted",textContent:"Welche Zeit ist falsch?"}),
        ...p.eintraege.map(r => el("div",{className:"entry row"}, el("span",{className:"grow",textContent:timeSpan(r)}), el("b",{className:"hours",textContent:hours(r.seconds)}),
          el("button",{type:"button",className:"quiet",title:"Zeit korrigieren",ariaLabel:"Zeit korrigieren: " + timeSpan(r),onclick:() => { d.close(); correctTime(full(r), done); }}, icon("pen")))));
    }
    // p: the piece to correct, without it a new one. Something from the price list that is not sold by size, such as screws, is multiplied here.
    async function editPiece(x, p, price, done){
      const items = (await api("GET","/api/materials")).filter(m => m.preis != null), error = el("div",{className:"late",role:"alert"});
      const text = el("input",{required:true,maxLength:200,autocomplete:"off",value:p?.text || "",placeholder:"z. B. Rohr 40x40x3 2500 mm, 2 Stück"}); text.setAttribute("list","nachtrag-material");
      const kind = select("Materialart", [["","Wie im Text"], ...KINDS.map(k => [k,k])], p?.art || "");
      const amount = el("input",{inputMode:"decimal",className:"num",autocomplete:"off",value:price?.hand ? chf(price.kosten) : "",placeholder:"aus Materialverzeichnis"});
      const count = el("input",{inputMode:"decimal",className:"num",autocomplete:"off"}), unit = el("span"), many = el("label",{hidden:true}, unit, count);
      const item = () => { const l = items.filter(m => m.bezeichnung === text.value.trim()); return l.length === 1 ? l[0] : null; };
      let computed = false;
      const total = () => { const m = item(); many.hidden = !m; if (!m && computed) amount.value = ""; computed = !!m; if (m) { unit.textContent = `Menge in ${m.einheit}, ${priceText(m.preis)} CHF pro ${m.einheit}`; amount.value = blank(count.value) ? "" : chf(num(count.value) * m.preis); } };
      text.oninput = count.oninput = total;
      const send = async (body, message) => {
        error.textContent = "";
        try { await api("POST",`/api/orders/${x.id}/stueck`,{...(p ? {station:p.station,nr:p.nr,alt:p.text} : {}), ...body}); d.close(); say(message); await done(); }
        catch (e) { error.textContent = e.message; }
      };
      const f = el("form",{}, el("label",{},"Material",text), many, el("label",{},"Materialart",kind), el("label",{},"Betrag CHF, ohne MWST (freiwillig)",amount),
        el("div",{className:"muted",textContent:"Mit Grösse und Stückzahl rechnet die App den Betrag aus dem Materialverzeichnis. Sonst den Betrag selber eintragen."}),
        el("datalist",{id:"nachtrag-material"}, ...[...new Set(items.map(m => m.bezeichnung))].map(value => el("option",{value}))), error,
        el("div",{className:"row"}, el("button",{className:"primary",textContent:"Material speichern"}), el("button",{type:"button",textContent:"Abbrechen",onclick:() => d.close()}),
          p && el("button",{type:"button",className:"quiet late",textContent:"Entfernen",onclick:() => send({text:""}, "Material entfernt")})));
      f.onsubmit = e => {
        e.preventDefault();
        const m = item();
        if (m && blank(count.value) && blank(amount.value)) { error.textContent = "Bitte die Menge eingeben."; return count.focus(); }
        send({text:text.value.trim() + (m && !blank(count.value) ? `, ${count.value.trim()} ${m.einheit}` : ""), art:kind.value, betrag:amount.value}, p ? "Material korrigiert" : "Material nachgetragen");
      };
      const d = dialog(`Auftrag ${x.nr}: Material ${p ? "korrigieren" : "nachtragen"}`, true, f);
      if (!p) text.focus();
    }

    function drawOrder(x){
      const closed = x.werte.abgeschlossen, w = {...x.werte, ...(draft?.id === x.id && draft.w)}, done = changed(x, w), view = el("div",{className:"stackwide"}), hints = el("div",{className:"stackwide"}), offer = x.vorlage?.auftraege.length ? null : x.vorlage;
      const pair = (a, b, className) => el("div",{className:"pair " + (className || "")}, el("span",{textContent:a}), el("span",{textContent:b}));
      let materialInput = null;
      // One piece of material: what the app read, its weight, and the price it found or the ones to choose from.
      const pieceRow = (p, price) => {
        const pick = !closed && p.auswahl.length > 1 && select("Preis für " + p.text, [["","Preis wählen"], ...p.auswahl.map(a => [String(a.id), `${a.lieferant || a.bezeichnung}: ${chf(a.kosten)} CHF`])], price ? String(price.id) : "",
          e => { w.wahl = {...w.wahl, [choice(p)]:Number(e.target.value) || null}; dirty = true; update(); });
        const newer = !closed && price && p.auswahl.find(a => a.id === price.id && a.kosten !== price.kosten);
        return el("div",{className:"entry piece"}, el("div",{}, el("b",{textContent:p.text}),
            el("div",{className:p.fehler ? "late" : "muted",textContent:p.fehler ? p.fehler + ". Mit dem Stift den Text korrigieren oder den Betrag eintragen." : p.beschrieb}),
            price?.hand ? el("div",{className:"muted",textContent:"Betrag von Hand eingetragen"})
              : price ? el("div",{className:"muted",textContent:`${price.bezeichnung}${price.lieferant ? ", " + price.lieferant : ""}: ${priceText(price.preis)} pro ${price.einheit}, Preis vom ${fmtDate(price.stand)}`})
              : !p.fehler && el("div",{className:"late",textContent:p.auswahl.length > 1 ? "Mehrere Preise passen, bitte wählen." : "Kein passender Preis im Materialverzeichnis."}), pick,
            newer && el("button",{type:"button",className:"link",textContent:`Neuen Preis aus dem Verzeichnis nehmen: ${chf(newer.kosten)}`,onclick:() => { w.wahl = {...w.wahl, [choice(p)]:newer.id}; dirty = true; update(); }})),
          el("span",{className:"end"}, el("b",{className:"hours",textContent:price ? chf(price.kosten) : "–"}),
            !closed && el("button",{type:"button",className:"quiet",title:"Material korrigieren",ariaLabel:"Material korrigieren: " + p.text,onclick:() => editPiece(x, p, price, done).catch(e => say(e.message))}, icon("pen"))));
      };
      const update = () => {
        const c = calc(x, w);
        view.replaceChildren(
          el("div",{className:"card"}, el("h2",{textContent:"Stunden"}),
            pair("Geplant", c.hours == null ? "fehlt" : planned(c.hours)), pair("Gebraucht", clock(c.min)),
            c.over != null && pair(c.over > 0 ? "Mehr gebraucht" : c.over < 0 ? "Weniger gebraucht" : "Unterschied", clock(Math.abs(c.over)), "sum " + (c.over ? good(-c.over) : "")) || ""),
          el("div",{className:"card"}, el("h2",{textContent:"Franken, ohne MWST"}),
            pair("Offerte", c.amount == null ? "fehlt" : chf(c.amount)), pair("Arbeit", c.work == null ? "offen" : "− " + chf(c.work)),
            pair("Material", c.material == null ? "nicht eingetragen" : "− " + chf(c.material)), pair("Fremdarbeiten und anderes", typed(w.fremd) == null ? "nicht eingetragen" : "− " + chf(typed(w.fremd))),
            pair(c.result != null && c.early ? "Ergebnis, vorläufig" : "Ergebnis", c.result == null ? "offen" : francs(c.result) + (c.percent == null ? "" : ` (${percentText(c)})`), "sum " + (c.result == null ? "" : good(c.result)))),
          el("div",{className:"card"}, el("h2",{textContent:"Wer hat woran gearbeitet"}),
            x.stationen.length ? table(["Station und Person","Stunden","Person CHF/h","Maschine CHF/h","Kosten CHF"], x.stationen.flatMap(s => [
                el("tr",{className:"station"}, cell(s.name + (s.art ? ` (${s.art})` : "")), cell(clock(s.minuten),"num" + (s.pruefen ? " late" : "")), cell(""), cell(""), cell(s.kosten == null ? "–" : chf(s.kosten),"num")),
                ...s.personen.map(p => el("tr",{}, closed ? cell(p.name,"who") : el("td",{className:"who"}, el("button",{type:"button",className:"link",title:"Zeit korrigieren",ariaLabel:`Zeit korrigieren: ${s.name}, ${p.name}`,textContent:p.name,onclick:() => pickTime(x, s, p, done)})), cell(clock(p.minuten),"num"), cell(p.ansatz == null ? "fehlt" : chf(p.ansatz),"num" + (p.ansatz == null ? " late" : "")), cell(s.maschine ? chf(s.maschine) : "–","num"), cell(p.kosten == null ? "–" : chf(p.kosten),"num")))]), "work")
              : el("p",{className:"muted",textContent:"Keine Stunden erfasst."}),
            !closed && el("div",{className:"row"}, el("button",{type:"button",onclick:() => addTime(x, done).catch(e => say(e.message))}, "Stunden nachtragen"), x.stationen.length > 0 && el("span",{className:"sub",textContent:"Zum Korrigieren auf den Namen klicken."}))),
          x.materialkosten.length || !closed ? el("div",{className:"card"}, el("h2",{textContent:"Material"}), !x.materialkosten.length && el("p",{className:"muted",textContent:"Kein Material erfasst."}), ...x.materialkosten.map((p,i) => pieceRow(p, c.chosen[i])),
            typed(w.material) != null && el("div",{className:"muted",textContent:`Gerechnet wird mit dem von Hand eingetragenen Betrag von ${chf(typed(w.material))}.`}),
            !closed && el("div",{className:"row"}, el("button",{type:"button",onclick:() => editPiece(x, null, null, done).catch(e => say(e.message))}, "Material nachtragen"))) : "");
        if (materialInput) materialInput.placeholder = c.listed == null ? "" : `${chf(c.listed)} berechnet`;
        const used = c.amount != null && x.ab && Math.abs(x.ab.netto - c.amount) >= 0.01 && `In der Auftragsbestätigung ${x.ab.nr} stehen ${chf(x.ab.netto)} CHF ohne MWST, gerechnet wird mit ${chf(c.amount)}.`;
        const all = [...c.missing, used].filter(Boolean);
        hints.replaceChildren(all.length ? el("div",{className:"similar"}, el("ul",{}, ...all.map(textContent => el("li",{textContent})))) : "");
      };
      const field = (key, label, placeholder) => el("label",{}, label, el("input",{inputMode:"decimal",className:"num",autocomplete:"off",disabled:!!closed,value:w[key] ?? "",placeholder:placeholder || "",oninput:e => { w[key] = e.target.value; update(); }}));
      const error = el("div",{className:"late",role:"alert"});
      const save = async close => {
        error.textContent = "";
        try {
          await api("PUT",`/api/orders/${x.id}/nachkalkulation`,{...w,abgeschlossen:close,materialwahl:x.materialkosten.filter(p => w.wahl?.[choice(p)]).map(p => ({station:p.station,nr:p.nr,id:w.wahl[choice(p)]}))});
          dirty = false; draft = null; say(close ? `Nachkalkulation ${x.nr} abgeschlossen` : closed ? `Nachkalkulation ${x.nr} wieder geöffnet` : "Nachkalkulation gespeichert");
          await load(); draw(); refresh();
        } catch (e) { error.textContent = e.message; }
      };
      const f = el("form",{className:"card guard"}, el("h2",{textContent:"Angaben"}),
        field("betrag","Offertbetrag CHF, ohne MWST", offer?.netto != null ? `${chf(offer.netto)} aus Offerte ${offer.nr}` : ""),
        field("stunden","Geplante Stunden, z. B. 12.5", offer?.stunden != null ? `${offer.stunden} aus Offerte ${offer.nr}` : ""),
        field("material","Material CHF, ohne MWST"), x.material && el("div",{className:"muted",textContent:"Erfasst: " + x.material}),
        field("fremd","Fremdarbeiten und andere Kosten CHF, ohne MWST"), x.extern.length > 0 && el("div",{className:"muted",textContent:"Ausser Haus: " + x.extern.join(", ")}),
        el("label",{},"Bemerkung", el("textarea",{rows:3,maxLength:1000,disabled:!!closed,value:w.bemerkung || "",oninput:e => { w.bemerkung = e.target.value; }})),
        closed && el("div",{className:"muted",textContent:`Abgeschlossen ${fmtTime(closed.zeit)} von ${closed.wer}, mit den Stundenansätzen von damals. Zum Ändern zuerst wieder öffnen.`}), error,
        el("div",{className:"row"}, ...(closed ? [el("button",{type:"button",textContent:"Wieder öffnen",onclick:() => save(false)})]
          : [el("button",{className:"primary",textContent:"Speichern"}), el("button",{type:"button",onclick:() => save(true)}, icon("check"), "Abschliessen")])));
      f.onsubmit = e => { e.preventDefault(); if (!closed) save(false); };
      materialInput = f.querySelectorAll("input")[2];
      update();
      return [
        el("div",{className:"row"}, el("button",{type:"button",className:"back",onclick:() => { if (!leave()) return; draft = null; openOrder = ""; draw(); }}, icon("left"), "Nachkalkulation"), el("span",{className:"grow"}),
          el("button",{type:"button",textContent:"Auftrag öffnen",onclick:() => go("order",x.id)})),
        el("div",{className:"title"}, el("div",{}, el("h1",{textContent:`${x.nr} · ${x.kunde}`}), el("div",{textContent:about(x)}))),
        hints, el("div",{className:"timecols"}, view, f)];
    }

    function draw(){
      const x = openOrder && rows.find(y => y.id === openOrder);
      if (x) return box.replaceChildren(...drawOrder(x));
      openOrder = "";
      box.replaceChildren(...head); drawList();
    }
    await load();
    page("nachkalkulation", "", box);
    draw();
  }

  // ---- what one hour costs: person + machine. Accounting and the admin only. ----
  async function showRates(){
    const readOnly = me.role === "buero", r = await api("GET","/api/ansaetze"), error = el("div",{className:"late",role:"alert"}), example = el("div",{className:"example"});
    const field = (label, value) => el("input",{inputMode:"decimal",className:"num",autocomplete:"off",ariaLabel:label,disabled:readOnly,value:value ?? "",oninput:() => show()});
    const row = (name, sub, input, className) => el("label",{className:"raterow " + (className || "")}, el("span",{}, el("b",{textContent:name}), sub && el("span",{className:"sub",textContent:sub})), input, el("span",{className:"sub",textContent:"CHF/h"}));
    const general = field("Ansatz für alle ohne eigenen", r.allgemein);
    const people = r.personen.map(p => ({...p, input:field("Ansatz " + p.name, r.arbeiter[p.name])}));
    const devices = r.geraete.map(g => ({...g, input:field("Maschine " + (g.teil ? NAME[g.station] + " " : "") + g.name, r.maschinen[g.key])}));
    // Empty fields show in grey what is used instead.
    const used = d => blank(d.input.value) ? (d.teil ? used(devices.find(x => x.key === d.station)) : 0) : num(d.input.value);
    function show(){
      for (const p of people) p.input.placeholder = blank(general.value) ? "fehlt" : general.value;
      for (const d of devices) d.input.placeholder = d.teil ? String(used(devices.find(x => x.key === d.station))) : "0";
      const p = people.find(x => !blank(x.input.value)) || people[0], d = devices.find(x => used(x) > 0), rate = p && (blank(p.input.value) ? general.value : p.input.value);
      example.replaceChildren(p && d && !blank(rate) ? el("span",{}, `Beispiel: 1 Stunde von ${p.name} an «${d.teil ? NAME[d.station] + " " : ""}${d.name}» = ${chf(num(rate))} + ${chf(used(d))} = `, el("b",{textContent:`${chf(num(rate) + used(d))} CHF`}))
        : "Eine Stunde kostet: Ansatz der Person + Ansatz der Maschine.");
    }
    const f = el("form",{className:"stackwide guard"},
      el("div",{className:"muted",textContent:"Was eine Stunde die Firma kostet, ohne MWST. Wer wie lange an welcher Maschine war, nimmt die Nachkalkulation aus der Zeiterfassung. Abgeschlossene Nachkalkulationen ändern sich nicht." + (readOnly ? " Ändern können die Ansätze nur Admin und Buchhaltung." : "")}),
      example,
      el("div",{className:"ratecols"},
        el("section",{className:"card"}, el("h2",{textContent:"Arbeiter"}), row("Alle ohne eigenen Ansatz", "gilt, wo unten nichts steht", general, "first"),
          ...people.map(p => row(p.name, p.aktiv ? ROLE[p.rolle] : "gesperrt oder früher", p.input))),
        el("section",{className:"card"}, el("h2",{textContent:"Maschinen"}), el("div",{className:"muted",textContent:"Zusätzlich zur Person. Leer = keine Maschinenkosten."}),
          ...devices.map(d => row(d.name, "", d.input, d.teil ? "part" : "")))),
      error, !readOnly && el("div",{className:"row"}, el("button",{className:"primary",textContent:"Stundenansätze speichern"})));
    f.onsubmit = async e => {
      e.preventDefault(); error.textContent = "";
      try {
        await api("PUT","/api/ansaetze",{allgemein:general.value,arbeiter:Object.fromEntries(people.map(p => [p.name, p.input.value])),maschinen:Object.fromEntries(devices.map(d => [d.key, d.input.value]))});
        dirty = false; say("Stundenansätze gespeichert");
      } catch (x) { error.textContent = x.message; }
    };
    show();
    page("ansaetze", "Stundenansätze", f);
  }

  async function showLog(){
    const rows = await api("GET","/api/log");
    page("protokoll", "Protokoll",
      el("a",{className:"btn",href:"/api/log.csv",textContent:"Ganzes Protokoll als CSV herunterladen"}),
      el("div",{className:"card flat"}, ...rows.map(r => el("div",{className:"entry"},
        el("div",{textContent:`${new Date(r.ts).toLocaleString("de-CH")} · ${r.login} · ${r.action} ${r.target}`}),
        r.detail !== "{}" && el("div",{className:"muted",textContent:r.detail.length > 3000 ? r.detail.slice(0,3000) + " … (alles steht in der CSV-Datei)" : r.detail})))));
  }

  async function showDeleted(){
    const rows = await api("GET","/api/deleted");
    page("geloescht", "Gelöschte Aufträge", !rows.length && el("p",{className:"empty",textContent:"Keine gelöschten Aufträge."}),
      rows.length > 0 && el("div",{className:"card flat"}, ...rows.map(o => el("div",{className:"entry row"}, el("span",{className:"grow",textContent:`${o.nr} · ${o.kunde}`}),
        el("button",{textContent:"Wiederherstellen",onclick:async () => { try { await api("POST",`/api/orders/${o.id}/restore`,{}); refresh(); say(`Auftrag ${o.nr} wiederhergestellt`); showDeleted(); } catch (x) { say(x.message); } }})))));
  }

  // ---- errors of the server and the backups, admin only ----
  const fmtDay = t => new Date(t*1000).toLocaleString("de-CH",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"});
  async function checkTrouble(){
    let t;
    try { t = await api("GET","/api/stoerungen"); } catch { return null; }   // no connection: refresh() already says so
    const list = t.meldungen, bar = document.getElementById("stoerung");
    // Only touched when something changed, so that screen readers do not repeat it every minute.
    const text = !list.length ? "" : list[0].text + (list.length > 1 ? ` (+ ${list.length - 1} weitere)` : "");
    if (bar.dataset.text !== text) {
      bar.dataset.text = text;
      bar.replaceChildren(icon("alert"), el("span",{className:"grow",textContent:text}),
        el("button",{type:"button",textContent:"Ansehen",onclick:async () => { if (!leave()) return; try { await showTrouble(); } catch (x) { say(x.message); } }}));
      bar.hidden = !text;
    }
    const badge = document.querySelector("[data-nav=stoerungen] .count");
    if (badge) { badge.textContent = list.length; badge.hidden = !list.length; }
    return t;
  }
  async function showTrouble(){
    const t = await checkTrouble();
    if (!t) throw new Error("Keine Verbindung zum Server.");
    const open = t.meldungen.filter(m => !m.dauernd);
    const row = m => el("div",{className:"trouble"}, el("b",{className:m.dauernd ? "late" : "",textContent:m.text}),
      el("span",{className:"sub",textContent:m.anzahl > 1 ? `${m.anzahl} Mal, zuerst ${fmtDay(m.erstes)}, zuletzt ${fmtDay(m.letztes)}` : fmtDay(m.letztes)}),
      m.dauernd && el("span",{className:"sub",textContent:"Verschwindet von selbst, sobald es wieder funktioniert."}),
      m.technisch && el("span",{className:"sub",textContent:"Technisch: " + m.technisch}));
    const fact = (name, text, late) => el("div",{className:"fact"}, el("span",{className:"muted",textContent:name}), el("span",{className:late ? "late" : "",textContent:text}));
    page("stoerungen", "Störungen",
      el("section",{className:"card"}, el("h2",{textContent:"Backup"}),
        fact("Letztes Backup", t.backup ? fmtDay(t.backup) : "Noch keines", !t.backup),
        fact("Zweiter Ort", !t.kopie_aktiv ? "Nicht eingerichtet. Fällt dieser PC aus, sind auch die Backups weg (Anleitung, Abschnitt 5)."
          : t.kopie ? "Letzte Kopie " + fmtDay(t.kopie) : "Noch keine Kopie", !t.kopie_aktiv || !t.kopie)),
      t.meldungen.length ? el("div",{className:"rows"}, ...t.meldungen.map(row)) : el("p",{className:"empty",textContent:"Keine Störungen."}),
      !!open.length && el("button",{type:"button",className:"btn",textContent:"Als erledigt markieren",onclick:async () => {
        try { await api("POST","/api/stoerungen/gelesen",{gesehen:Object.fromEntries(open.map(m => [m.id, m.anzahl]))}); await showTrouble(); } catch (x) { say(x.message); }
      }}),
      el("p",{className:"muted",textContent:"Alle Fehler stehen mit den technischen Angaben in der Datei «fehler.log» im Ordner «daten» auf dem Server."}));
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
    let answer;
    try { answer = await api(method, path, body); }
    catch (x) { setTimeout(() => say(x.message)); throw x; }
    if (path.startsWith("/api/orders/") && (method === "PUT" || method === "PATCH")) loadCustomers();
    await refresh();
    return answer;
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
    // Without HTTPS (home network test) browsers block the live camera; taking a photo still works.
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return document.getElementById("foto").click();
    const photo = () => { const l = el("label",{className:"btn",htmlFor:"foto",textContent:"Stattdessen fotografieren"}); l.onclick = () => setTimeout(() => l.closest("dialog").close()); return l; };
    const detector = "BarcodeDetector" in window ? new BarcodeDetector({formats:["qr_code"]}) : null;
    if (!detector && !window.jsQR) return say("Der Kamera-Scanner ist noch nicht installiert (siehe Anleitung).");
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"}}); }
    catch { return void dialog("QR-Code scannen", true, el("p",{textContent:"Kein Zugriff auf die Kamera."}), photo()); }
    const video = el("video",{muted:true,playsInline:true,srcObject:stream});
    const d = dialog("QR-Code vor die Kamera halten", true, video, photo());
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
    if (!document.getElementById("theme")) document.getElementById("account").prepend(themeButton());
    for (const id of ["kamera","kamera2"]) document.getElementById(id).onclick = camera;
    document.getElementById("mehr").onclick = () => document.body.classList.toggle("menu-open");
    document.getElementById("liste").onclick = () => go("list");
    try {
      me = await api("GET","/api/me");
      // An old server process still running with the new files gives strange errors.
      if (me.veraltet !== false) { const m = document.getElementById("msg"); m.textContent = "Achtung: Der Server läuft noch mit einer alten Version. Bitte das Server-Fenster schliessen und «Test starten» neu öffnen."; m.hidden = false; m.style.background = "var(--late)"; }
    }
    catch (x) {
      if (x.status !== 401) { setTimeout(boot, 5000); return; }
      return form("Anmelden", false, [["login","Name","text","username"],["password","Passwort","password","current-password"]], "Anmelden",
        async v => { await api("POST","/api/login",v); try { sessionStorage.removeItem("station-gesetzt"); } catch {} location.reload(); });
    }
    if (me.mustChange) return changePassword(true);
    window.labelSize = me.etikett;
    document.body.dataset.role = me.role;
    const office = me.role === "admin" || me.role === "buero";
    document.body.classList.toggle("no-office", !office);
    document.body.classList.toggle("office-user", office);
    document.getElementById("who").textContent = `${me.name} · ${ROLE[me.role]}`;
    document.getElementById("wer").value = me.name;
    // A page asks before it throws away typed input; "key" marks the open page in the menu.
    const nav = (key, symbol, text, open) => { const b = el("button",{type:"button",className:"nav",onclick:async () => { if (!leave()) return; try { await open(); } catch (x) { say(x.message); } }}, icon(symbol), text); b.dataset.nav = key; return b; };
    const admin = me.role === "admin", books = me.role === "buchhaltung";
    const manage = [(admin || books) && nav("benutzer","person","Benutzer",showUsers), admin && nav("einstellungen","gear","Einstellungen",showSettings), admin && nav("protokoll","log","Protokoll",showLog), admin && nav("stoerungen","alert","Störungen",showTrouble), office && nav("geloescht","trash","Gelöschte Aufträge",showDeleted)].filter(Boolean);
    document.getElementById("menu").append(...[nav("auftraege","list","Aufträge",() => go("list")),
      (office || books) && nav("offerten","offer","Offerten",() => showPapers("offer")), (office || books) && nav("bestaetigungen","check","Auftrags\u00adbestätigungen",() => showPapers("confirmation")), office && nav("kunden","person","Kunden",showCustomers),
      (office || books) && nav("material","box","Material",showMaterials),
      (office || books) && nav("transport","truck","Transport",showTransport), (admin || books) && nav("zeiten","clock","Zeiten",showTimes), (office || books) && nav("nachkalkulation","calc","Nachkalkulation",() => showCalc()), (office || books) && nav("ansaetze","person","Stundenansätze",showRates),
      ...(manage.length > 1 ? [el("details",{id:"verwaltung",open:!wide()}, el("summary",{className:"nav"}, icon("gear"), "Verwaltung", icon("down")), ...manage)] : manage)].filter(Boolean));
    document.getElementById("account").append(
      el("button",{type:"button",className:"nav",onclick:() => changePassword(false)}, icon("key"), "Passwort ändern"),
      el("button",{type:"button",className:"nav",onclick:async () => { if (!leave()) return; await api("POST","/api/logout",{}); location.reload(); }}, icon("out"), "Abmelden"));
    if (admin) {
      document.querySelector("[data-nav=stoerungen]").append(el("span",{className:"count",hidden:true}));
      checkTrouble(); setInterval(checkTrouble, 60000);
    }
    render();
    applyStation();
    if (me.role === "buchhaltung") window.setScope?.("fertig");
    await loadCustomers();
    signedIn();
  }

  // The user's station: always if fixed, otherwise as the starting value after signing in.
  function applyStation(){
    const station = document.getElementById("station"), auto = document.getElementById("auto");
    let done = false;
    try { done = !!sessionStorage.getItem("station-gesetzt"); sessionStorage.setItem("station-gesetzt","1"); } catch {}
    // With fixed stations only those can be chosen; the default is set after signing in.
    const several = me.locked && me.stations.length > 1;
    if (me.locked) for (const o of [...station.options]) if (!me.stations.includes(o.value) && !(several && !o.value)) o.remove();
    if (several) { station.options[0].textContent = "Alle meine Stationen"; window.myStations = me.stations; }
    if (!done || (me.locked && !me.stations.includes(station.value) && !(several && !station.value))) { station.value = me.station; station.dispatchEvent(new Event("change")); }
    // What a scan does is set by the admin for each user under «Benutzer», also for the admin.
    window.scanFixed = true;
    let chosen = null;
    try { chosen = localStorage.getItem("auto"); } catch {}
    auto.value = window.scanFixed || chosen === null ? me.scanmode : chosen;
    auto.disabled = window.scanFixed || !station.value;
    auto.closest("label").hidden = true;
    station.disabled = me.locked && me.stations.length < 2;
    window.mayBook = k => me.role !== "buchhaltung" && (!me.locked || me.stations.includes(k));
  }
  // app.js must be loaded before anything calls say() or openCode().
  addEventListener("DOMContentLoaded", boot);
})();
