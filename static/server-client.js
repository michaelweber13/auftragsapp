// Connects the app to the own server: login, data, user management, log and camera.
const VERSION = "2026-12-11.5";   // same value as in server.py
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
      const editor = stationEditor(u, patch);
      const where = el("button",{type:"button",className:"grow",title:"Stationen ändern",textContent:stationSummary(u),onclick:() => { editor.hidden = !editor.hidden; }});
      const pw = el("input",{type:"password",placeholder:"Neues Passwort",ariaLabel:"Neues Passwort für " + u.name,autocomplete:"new-password"});
      return el("div",{className:"entry row"},
        el("b",{className:"grow",textContent:u.name + (u.active ? "" : " (gesperrt)")}),
        own ? el("span",{textContent:ROLE[u.role]}) : select("Rolle von " + u.name, Object.entries(ROLE), u.role, e => patch({role:e.target.value})),
        where, select("Beim Scannen für " + u.name, SCAN, u.scanmode, e => patch({scanmode:e.target.value})),
        !own && pw, !own && el("button",{textContent:"Passwort setzen",onclick:() => patch({password:pw.value})}),
        !own && el("button",{textContent: u.active ? "Sperren" : "Entsperren",onclick:() => patch({active:!u.active})}), editor);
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
    const text = el("textarea",{rows:3,maxLength:500,value:oldText,placeholder:"z.B. Blech 3 mm, 2 Tafeln 1500 × 3000"});
    const error = el("div",{className:"late",role:"alert"});
    const f = el("form",{}, el("div",{className:"row kinds"}, ...boxes.map(b => el("label",{className:"check"}, b, b.value))),
      el("label",{},"Genauer (freiwillig)",text), error,
      el("div",{className:"row"}, el("button",{className:"primary",textContent:"Material speichern"}),
        el("button",{type:"button",textContent:"Später eintragen",onclick:() => d.close()})));
    f.onsubmit = async e => {
      e.preventDefault();
      try { await write("POST",`/api/orders/${order.id}/material`,{station,arten:boxes.filter(b => b.checked).map(b => b.value),text:text.value}); say("Material gespeichert"); d.close(); }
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

  // ---- customers ----
  window.customers = [];
  async function loadCustomers(){
    if (!me || !["admin","buero"].includes(me.role)) return;
    try { window.customers = await api("GET","/api/customers"); } catch {}
  }

  // One customer: address and any number of contact persons.
  function customerForm(c, onsave){
    const adresse = el("textarea",{rows:3,maxLength:300,value:c?.adresse || "",ariaLabel:"Adresse",placeholder:"Strasse, PLZ Ort"});
    const name = c ? null : el("input",{maxLength:300,required:true,placeholder:"Name des Kunden",ariaLabel:"Name des Kunden"});
    const rows = el("div",{className:"stack"});
    const FIELDS = [["name","Name"],["funktion","Funktion"],["telefon","Telefon"],["email","E-Mail"]];
    const addRow = k => {
      const inputs = FIELDS.map(([f,label]) => el("input",{maxLength:100,value:k?.[f] || "",placeholder:label,ariaLabel:label,type:f === "email" ? "email" : "text"}));
      const row = el("div",{className:"contact"}, ...inputs, el("button",{type:"button",textContent:"✕",title:"Kontakt entfernen",ariaLabel:"Kontakt entfernen",onclick:() => row.remove()}));
      row.read = () => Object.fromEntries(FIELDS.map(([f],i) => [f, inputs[i].value.trim()]));
      rows.append(row);
    };
    (c?.kontakte?.length ? c.kontakte : [null]).forEach(addRow);
    const f = el("form",{className:"entry"},
      c ? el("b",{textContent:c.name}) : name,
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
    const search = el("input",{type:"search",className:"grow",placeholder:"Kunde, Adresse oder Kontakt suchen",ariaLabel:"Kunde suchen"}), box = el("div");
    const fresh = el("div");
    const draw = () => {
      const w = search.value.trim().toLowerCase();
      const list = window.customers.filter(c => !w || [c.name, c.adresse, ...c.kontakte.map(contactText)].join(" ").toLowerCase().includes(w));
      box.replaceChildren(...(list.length ? list.map(c => customerForm(c, draw)) : [el("p",{textContent:"Kein Kunde gefunden."})]));
    };
    search.oninput = draw;
    dialog("Kunden", true,
      el("div",{className:"row"}, search, el("button",{type:"button",className:"primary",textContent:"Neuer Kunde",onclick:() => fresh.replaceChildren(customerForm(null, () => { fresh.replaceChildren(); draw(); }))})),
      fresh, box);
    draw(); search.focus();
  }


  async function delivered(o, yes){
    try { await write("POST",`/api/orders/${o.id}/delivered`,{ausgeliefert:yes}); say(yes ? `Auftrag ${o.nr} ausgeliefert und im Archiv` : "Auslieferung zurückgenommen"); } catch {}
  }

  // ---- transport planning: what goes to which customer when ----
  function showTransport(){
    // Accounting sees the plan but does not change it.
    const readOnly = me.role === "buchhaltung";
    const box = el("div"), onlyReady = el("input",{type:"checkbox"});
    const weekday = d => new Date(d + "T12:00").toLocaleDateString("de-CH",{weekday:"short",day:"2-digit",month:"2-digit",year:"numeric"});
    const soon = new Date(Date.now() + 14 * 864e5).toISOString().slice(0,10);
    function draw(){
      // Not yet delivered: everything in stock, plus running orders due within two weeks or already planned.
      const list = orders.filter(o => !o.ausgeliefert && (isFinished(o) || o.transport?.datum || (o.termin && o.termin <= soon)) && (!onlyReady.checked || isFinished(o)));
      const day = o => o.transport?.datum || o.termin || "";
      const days = [...new Set(list.map(day))].sort((a,b) => (a || "9999").localeCompare(b || "9999"));
      box.replaceChildren(...(list.length ? [] : [el("p",{textContent:"Nichts zu planen."})]), ...days.map(d => {
        // Set order first (arrows), the rest by customer.
        const here = list.filter(o => day(o) === d).sort((a,b) => (a.transport?.pos || 999) - (b.transport?.pos || 999) || a.kunde.localeCompare(b.kunde,"de"));
        const move = async (i, step) => {
          const ids = here.map(o => o.id); [ids[i], ids[i + step]] = [ids[i + step], ids[i]];
          try { await write("POST","/api/transport-reihenfolge",{ids}); draw(); } catch {}
        };
        return el("section",{className:"tour"},
          el("h3",{className:"group" + (d && d < today() ? " late" : ""),textContent:(d ? weekday(d) : "Ohne Datum") + (d && d < today() ? " (vorbei)" : "") + ` · ${here.length}`}),
          ...here.map((o, i) => {
            const date = el("input",{type:"date",value:o.transport?.datum || "",ariaLabel:"Transportdatum"});
            const note = el("input",{value:o.transport?.bemerkung || "",maxLength:200,placeholder:"Fahrzeug, Uhrzeit, Bemerkung",ariaLabel:"Bemerkung"});
            const ready = isFinished(o);
            return el("div",{className:"entry stack"},
              el("div",{className:"row"},
                el("span",{className:"stop",textContent:String(i + 1)}),
                el("b",{className:"grow",textContent:`${o.kunde} · Auftrag ${o.nr}`}),
                !readOnly && here.length > 1 && el("span",{className:"arrows noprint"},
                  el("button",{type:"button",textContent:"▲",title:"Früher liefern",ariaLabel:"Früher liefern",disabled:i === 0,onclick:() => move(i, -1)}),
                  el("button",{type:"button",textContent:"▼",title:"Später liefern",ariaLabel:"Später liefern",disabled:i === here.length - 1,onclick:() => move(i, 1)})),
                el("span",{className:o.termin && o.termin < today() ? "late" : "muted",textContent:o.termin ? "Liefertermin " + fmtDate(o.termin) : "ohne Liefertermin"})),
              o.adresse && el("div",{className:"address",textContent:o.adresse}),
              o.telefon && el("div",{textContent:"Kontakt: " + o.telefon}),
              el("div",{className:ready ? "" : "late",textContent: ready ? "Bereit: " + o.lager.map(storageText).join(" | ") : isDone(o) ? "Lagerort fehlt noch" : "Noch in Arbeit, als Nächstes: " + NAME[nextStep(o)]}),
              readOnly ? o.transport?.bemerkung && el("div",{textContent:"Bemerkung: " + o.transport.bemerkung}) : el("div",{className:"row noprint"}, el("label",{},"Transport am",date), el("label",{className:"grow"},"Bemerkung",note),
                el("button",{type:"button",textContent:"Planen",onclick:async () => {
                  try { await write("POST",`/api/orders/${o.id}/transport`,{datum:date.value,bemerkung:note.value}); say("Transport geplant"); draw(); } catch {} }}),
                ready && el("button",{type:"button",className:"ok",textContent:"Ausgeliefert",onclick:async () => { await delivered(o, true); draw(); }})),
              !readOnly && o.transport?.bemerkung && el("div",{className:"printonly",textContent:"Bemerkung: " + o.transport.bemerkung}));
          }));
      }));
    }
    onlyReady.onchange = draw;
    const d = dialog("Transportplanung", true,
      el("div",{className:"row noprint"}, el("label",{className:"check grow"}, onlyReady, "Nur Aufträge, die bereit sind"),
        el("button",{type:"button",textContent:"Drucken",onclick:() => print()})),
      el("span",{className:"muted noprint",textContent:"Gruppiert nach geplantem Transportdatum, sonst nach Liefertermin. Laufende Aufträge erscheinen, wenn der Liefertermin in den nächsten 14 Tagen ist."}),
      box);
    d.classList.add("transport");
    draw();
  }

  window.orderButtons = o => {
    if (!me) return [];
    const done = o.route.every(k => o.st?.[k]?.ende);
    return [
      done && me.role !== "buchhaltung" && el("button",{type:"button",className:o.lager?.length ? "" : "primary",textContent:o.lager?.length ? "Lagerung ändern" : "Lagerort erfassen",onclick:() => askStorage(o)}),
      me.role !== "buchhaltung" && isFinished(o) && !o.ausgeliefert && el("button",{type:"button",className:"ok",textContent:"Ausgeliefert",onclick:() => delivered(o, true)}),
      me.role !== "buchhaltung" && o.ausgeliefert && el("button",{type:"button",textContent:"Auslieferung zurücknehmen",onclick:() => delivered(o, false)}),
      (me.role === "admin" || me.role === "buchhaltung") && el("a",{className:"btn",href:`/api/orders/${o.id}/times.xlsx`,textContent:"Zeiterfassung als Excel"})
    ].filter(Boolean);
  };

  // ---- times, for accounting ----
  const hours = s => { const m = Math.round(s/60); return `${Math.floor(m/60)}:${String(m%60).padStart(2,"0")} h`; };
  const when = t => new Date(t*1000).toLocaleString("de-CH",{day:"2-digit",month:"2-digit",year:"2-digit",hour:"2-digit",minute:"2-digit"});
  const cell = (text, className) => el("td",{textContent:text, className:className || ""});
  const table = (head, rows, className) => el("div",{className:"tablebox"}, el("table",{className:className || ""},
    el("thead",{}, el("tr",{}, ...head.map(h => el("th",{textContent:h})))), el("tbody",{}, ...rows)));

  function showTimes(){
    const accounting = me.role === "buchhaltung";
    const search = el("input",{type:"search",className:"grow",placeholder:"Suchen: Auftrag, Offerte, Kunde, Lagerort, Mitarbeiter, Station",ariaLabel:"Zeiten durchsuchen"});
    const from = el("input",{type:"date",ariaLabel:"Von"}), to = el("input",{type:"date",ariaLabel:"Bis"});
    const status = accounting ? null : select("Welche Aufträge", [["fertig","Fertige Aufträge"],["laufend","Laufende Aufträge"],["","Alle Aufträge"]], "fertig", () => load());
    const order = select("Sortieren nach", [["lager","Lagerort"],["termin","Liefertermin"],["nr","Auftragsnummer"],["kunde","Kunde"],["stunden","Stunden"]], "lager", () => draw());
    const link = el("a",{className:"btn",textContent:"Als Excel-Datei (CSV)"}), summary = el("p",{className:"muted"}), box = el("div");
    const opened = new Set();
    let rows = [];
    const sum = list => list.reduce((n,r) => n + (r.void ? 0 : r.seconds), 0);

    function draw(){
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const groups = new Map();
      for (const r of rows) {
        const key = r.nr + "\u0000" + r.kunde;
        (groups.get(key) || groups.set(key,[]).get(key)).push(r);
      }
      // A search word may match the order or any of its entries; the whole order is shown.
      const shown = [...groups].filter(([,list]) => {
        const text = [list[0].nr, list[0].offerte, list[0].kunde, list[0].lagerort, ...list.flatMap(r => [r.name, r.station])].join(" ").toLowerCase();
        return words.every(w => text.includes(w));
      }).sort(([,a],[,b]) => compare(a, b));
      summary.textContent = shown.length ? `${shown.length} ${shown.length === 1 ? "Auftrag" : "Aufträge"} · Total ${hours(sum(shown.flatMap(([,l]) => l)))}` : "Keine Zeiten gefunden.";
      const lines = [];
      for (const [key,list] of shown) {
        const open = opened.has(key), o = list[0];
        const toggle = () => { open ? opened.delete(key) : opened.add(key); draw(); };
        lines.push(el("tr",{className:"order-line" + (open ? " open" : ""),tabIndex:0,onclick:toggle,onkeydown:e => { if (e.key === "Enter") toggle(); }},
          cell(o.kunde), cell((open ? "▾ " : "▸ ") + o.nr, "nr"), cell(o.offerte || "–"), cell(o.termin ? o.termin.split("-").reverse().join(".") : "–")));
        if (open) lines.push(el("tr",{className:"detail"}, el("td",{colSpan:4}, detail(list))));
      }
      box.replaceChildren(shown.length ? table(["Kunde","Auftrag","Offerte","Liefertermin"], lines, "times") : "");
    }
    // Ties are broken by the order number, newest first.
    function compare(a, b){
      const x = a[0], y = b[0], byNr = String(y.nr).localeCompare(String(x.nr),"de",{numeric:true});
      const place = o => { const i = PLACES.indexOf((o.lagerort || "").split(", ")[0]); return i < 0 ? 99 : i; };
      switch (order.value) {
        case "lager": return place(x) - place(y) || byNr;
        case "termin": return (x.termin || "9999").localeCompare(y.termin || "9999") || byNr;
        case "kunde": return String(x.kunde || "").localeCompare(y.kunde,"de") || byNr;
        case "stunden": return sum(b) - sum(a) || byNr;
        default: return byNr;
      }
    }

    function detail(list){
      const stations = [...new Set(list.map(r => r.station))];
      const entries = list.map(r => {
        const line = el("tr",{className: r.void ? "muted" : ""},
          cell(r.station), cell(r.name), cell(when(r.start)), cell(r.stop ? when(r.stop) : "läuft"), cell(hours(r.void ? 0 : r.seconds), "num"),
          cell([r.void && "verworfen", !r.void && r.seconds > 43200 && "bitte prüfen", r.edited && "korrigiert"].filter(Boolean).join(", "), r.seconds > 43200 && !r.void ? "late" : ""),
          el("td",{}, !r.void && el("button",{type:"button",textContent:"Korrigieren",onclick:() => correct(r, line)})));
        return line;
      });
      const o = list[0];
      return el("div",{className:"stack"},
        el("div",{className:"facts"},
          el("span",{textContent:"Status: " + (o.ausgeliefert ? "Ausgeliefert " + when(o.ausgeliefert / 1000) : o.finished ? "Fertig, im Lager" : "Läuft")}),
          el("span",{textContent:"Lagerort: " + (o.lagerort || "–")}),
          el("b",{textContent:"Total: " + hours(sum(list))})),
        o.verzinkerei && el("div",{textContent:"Angebot Verzinkerei: " + o.verzinkerei}),
        ...Object.entries(o.material || {}).map(([k,m]) => el("div",{textContent:`Material ${NAME[k] || k}: ${materialText(m)}`})),
        table(["Station","Mitarbeiter","Stunden"], stations.map(name => { const mine = list.filter(r => r.station === name);
          return el("tr",{}, cell(name), cell([...new Set(mine.map(r => r.name))].join(", ")), cell(hours(sum(mine)), "num")); })),
        table(["Station","Mitarbeiter","Start","Ende","Dauer","Hinweis",""], entries),
        list[0].id && el("a",{className:"btn",href:`/api/orders/${list[0].id}/times.xlsx`,textContent:"Diesen Auftrag als Excel"}));
    }

    // Start and end of one entry; the reason goes into the log together with the old and new times.
    function correct(r, line){
      if (line.nextSibling?.classList?.contains("fix")) return;
      const local = t => { const d = new Date(t*1000 - new Date(t*1000).getTimezoneOffset()*6e4); return d.toISOString().slice(0,16); };
      const input = (label, t) => el("input",{type:"datetime-local",step:60,ariaLabel:label,value:t ? local(t) : "",max:local(Date.now()/1000)});
      const start = input("Start", r.start), stop = input("Ende", r.stop), reason = el("input",{required:true,maxLength:300,placeholder:"z.B. Pause vergessen",ariaLabel:"Grund"});
      stop.required = !!r.stop;
      const error = el("div",{className:"late",role:"alert"});
      const seconds = v => v ? Math.floor(new Date(v).getTime() / 1000) : null;
      const row = el("tr",{className:"fix"});
      const f = el("form",{className:"panel"},
        el("b",{textContent:`Zeit korrigieren: ${r.station} · ${r.name}`}),
        el("div",{className:"grid"}, el("label",{},"Start",start), el("label",{},r.stop ? "Ende" : "Ende (leer lassen, wenn noch am Arbeiten)",stop)),
        el("label",{},"Grund (kommt ins Protokoll)",reason), error,
        el("div",{className:"row"}, el("button",{className:"primary",textContent:"Korrektur speichern"}), el("button",{type:"button",textContent:"Abbrechen",onclick:() => row.remove()})));
      f.onsubmit = async e => {
        e.preventDefault(); error.textContent = "";
        try { await api("PATCH",`/api/times/${r.entry}`,{start:seconds(start.value),stop:seconds(stop.value),grund:reason.value}); say("Zeit korrigiert"); await load(); refresh(); }
        catch (x) { error.textContent = x.message; }
      };
      row.append(el("td",{colSpan:7}, f));
      line.after(row); start.focus();
    }

    async function load(){
      const q = `?from=${from.value}&to=${to.value}&status=${status ? status.value : "fertig"}`;
      link.href = "/api/times.csv" + q;
      try { rows = await api("GET","/api/times" + q); draw(); } catch (x) { box.textContent = x.message; }
    }
    from.onchange = to.onchange = load; search.oninput = draw;
    dialog(accounting ? "Zeiten der fertigen Aufträge" : "Zeiten", true,
      el("div",{className:"row"}, search),
      el("div",{className:"row"}, el("label",{},"Sortieren nach",order), el("label",{},"Von",from), el("label",{},"Bis",to), status && el("label",{},"Anzeigen",status), link),
      summary, box);
    d_focus(search);
    load();
  }
  const d_focus = input => setTimeout(() => input.focus());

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
    if (path.startsWith("/api/orders/") && (method === "PUT" || method === "PATCH")) loadCustomers();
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
    try {
      me = await api("GET","/api/me");
      // An old server process still running with the new files gives strange errors.
      if (me.version !== VERSION) { const m = document.getElementById("msg"); m.textContent = "Achtung: Der Server läuft noch mit einer alten Version. Bitte das Server-Fenster schliessen und «Test starten» neu öffnen."; m.hidden = false; m.style.background = "var(--late)"; }
    }
    catch (x) {
      if (x.status !== 401) { setTimeout(boot, 5000); return; }
      return form("Anmelden", false, [["login","Name","text","username"],["password","Passwort","password","current-password"]], "Anmelden",
        async v => { await api("POST","/api/login",v); try { sessionStorage.removeItem("station-gesetzt"); } catch {} location.reload(); });
    }
    if (me.mustChange) return changePassword(true);
    document.body.dataset.role = me.role;
    const office = me.role === "admin" || me.role === "buero";
    document.body.classList.toggle("no-office", !office);
    document.body.classList.toggle("office-user", office);
    document.getElementById("who").textContent = `${me.name} · ${ROLE[me.role]}`;
    document.getElementById("wer").value = me.name;
    const nav = (text, onclick) => el("button",{type:"button",textContent:text,onclick});
    document.getElementById("menu").append(
      ...[(me.role === "admin" || me.role === "buchhaltung") && nav("Zeiten", showTimes), nav("Transport", showTransport), office && nav("Kunden", showCustomers), office && nav("Protokoll", showLog), me.role === "admin" && nav("Benutzer", showUsers), office && nav("Gelöschte", showDeleted)].filter(Boolean),
      nav("Passwort ändern", () => changePassword(false)),
      nav("Abmelden", async () => { await api("POST","/api/logout",{}); location.reload(); }));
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
