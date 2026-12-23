const BASE = location.origin + "/";
// Array order is the standard route.
const STATIONS = [["lasern","Lasern"],["kanten","Kanten"],["schweissen","Schweissen"],["entgraten","Entgraten"],["zusammenbauen","Zusammenbauen"],["grundieren","Grundieren"],["verzinken","Verzinken"],["pulvern","Pulverbeschichten"],["bohren","Bohren/Senken"],["gewinde","Gewindeschneiden"],["scheren","Scheren"],["trowalisieren","Trowalisieren"],["walzen","Walzen"],["saegen","Sägen"]];
// Station name as shown for one order, e.g. "Entgraten (Weber)".
// Choices per station (one of them), free text per station, and which choices must be made.
const OPTIONS = {kanten:["kanten_art",["K40","K250","K320","K1000"]], schweissen:["schweissen_art",["Laser"]], entgraten:["entgraten_art",["Weber","Von Hand"]], walzen:["walzen_art",["Gross","Klein"]]};
const TEXTS = {grundieren:["grundieren_farbe","Farbe"], verzinken:["verzinkerei_offerte","Angebotsnummer Verzinkerei"], pulvern:["pulver_farbe","Farbe (RAL)"]};
// Done by another company: "trip" holds when it was sent, "date" when it has to go there.
const OUTSIDE = {verzinken:{trip:"verzinker",date:"verzinken_termin",who:"Verzinker"}, pulvern:{trip:"beschichter",date:"pulver_termin",who:"Beschichter"}};
const REQUIRED = ["entgraten","walzen"];
const stationLabel = (o,k) => NAME[k] + (OPTIONS[k] && o[OPTIONS[k][0]] ? ` (${o[OPTIONS[k][0]]})` : "");
const NAME = Object.fromEntries(STATIONS);
const $ = id => document.getElementById(id);
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null && k !== false)); return e; };
const store = { get(k){ try { return localStorage.getItem(k) || ""; } catch { return ""; } }, set(k,v){ try { localStorage.setItem(k,v); } catch {} } };

let db = null, downloads = null, orders = [], state = "load", view = "list", currentId = null, confirmDel = false, draft = null, query = "", scope = "offen", prefill = null;
// Accounting starts with the finished orders (set by server-client.js after signing in); «Archiv» at the top too.
window.setScope = s => { scope = s; if ($("bereich")) $("bereich").value = s; };
window.showArchive = () => { window.setScope("archiv"); go("list"); };
window.showOutside = () => { window.setScope("extern"); go("list"); };
// A new order filled in from an offer.
window.newOrderFrom = p => { prefill = p; go("new"); };
const lastScan = {};

$("station").append(el("option",{value:"",textContent:"Alle Stationen"}), ...STATIONS.map(([k,n]) => el("option",{value:k,textContent:n})));
$("station").value = store.get("station");
$("wer").value = store.get("wer");
$("auto").value = store.get("auto");
function syncAuto(){ $("auto").disabled = !$("station").value || !!window.scanFixed; }
syncAuto();
$("station").onchange = e => { store.set("station", e.target.value); syncAuto(); $("result").hidden = true; e.target.blur(); render(); };
$("auto").onchange = e => { store.set("auto", e.target.value); $("result").hidden = true; e.target.blur(); };
$("wer").onchange = e => store.set("wer", e.target.value.trim());

let msgTimer;
function say(text){ const m = $("msg"); m.textContent = text; m.hidden = false; clearTimeout(msgTimer); msgTimer = setTimeout(() => m.hidden = true, 5000); }

// server-client.js narrows this to what the signed-in user may book.
const mayBook = k => !window.mayBook || window.mayBook(k);
const stepState = (o,k) => o.st?.[k]?.ende ? 2 : o.st?.[k]?.start ? 1 : 0;
// First station of the route that is not finished yet.
const nextStep = o => route(o).find(k => stepState(o,k) < 2);
const isCurrent = (o,k) => route(o).includes(k) && (nextStep(o) === k || stepState(o,k) === 1 || (isDone(o) && !o.lager?.length && route(o).at(-1) === k));
const route = o => (Array.isArray(o.route) ? o.route : []).filter(k => NAME[k]);
// Sent to the galvanizer or powder coater and not back yet.
const isAway = (o,k) => !!OUTSIDE[k] && route(o).includes(k) && stepState(o,k) === 1 && !!o[OUTSIDE[k].trip];
const awayAt = o => route(o).filter(k => isAway(o,k));
const awayText = (o,k) => { const t = o[OUTSIDE[k].trip]; return `Beim ${OUTSIDE[k].who}` + (t.versand ? ` seit ${fmtDate(t.versand)}` : "") + (t.erwartet ? ` · zurück erwartet ${fmtDate(t.erwartet)}` : ""); };
const awayLate = (o,k) => { const back = o[OUTSIDE[k].trip].erwartet; return !!back && back < today(); };
// Stations with a planned date to which the order has not been sent yet.
const toSend = o => route(o).filter(k => OUTSIDE[k] && o[OUTSIDE[k].date] && stepState(o,k) < 2 && !isAway(o,k));
const isDone = o => route(o).length > 0 && route(o).every(k => stepState(o,k) === 2);
const fmtTime = t => t ? new Date(t).toLocaleString("de-CH",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}) : "";
const fmtDate = d => d ? d.split("-").reverse().join(".") : "";
const today = () => new Date(Date.now() - new Date().getTimezoneOffset()*6e4).toISOString().slice(0,10);
const details = o => [o.offerte && "Offerte " + o.offerte, o.beschrieb, o.menge && o.menge + " Stk."].filter(Boolean).join(" · ");
// An order is only finished once all stations are done and its storage is recorded.
const isFinished = o => isDone(o) && !!o.lager?.length;
const storageText = r => `${r.anzahl} × ${r.verpackung}, ${r.ort}` + (r.laenge ? `, ${[r.laenge,r.breite,r.hoehe].filter(Boolean).join(" × ")} m` : "");
const deliveredText = o => `${o.lieferart === "Abholung" ? "Abgeholt" : "Ausgeliefert"} ${fmtTime(o.ausgeliefert.zeit)} · ${o.ausgeliefert.wer}`;
const dateLine = o => el("span",{className:"dates"},
  o.lasertermin && route(o).includes("lasern") && stepState(o,"lasern") < 2 && el("span",{className: o.lasertermin < today() ? "late" : "muted", textContent:"Lasern " + fmtDate(o.lasertermin)}),
  ...toSend(o).map(k => { const d = o[OUTSIDE[k].date]; return el("span",{className: d < today() ? "late" : "muted", textContent:`${NAME[k]} ${fmtDate(d)}`}); }),
  el("span",{className: o.termin && o.termin < today() && !isDone(o) ? "late" : "muted", textContent: o.termin ? "Termin " + fmtDate(o.termin) : "ohne Termin"}));

function go(v, id){ view = v; currentId = id || null; confirmDel = false; draft = null; try { history.replaceState(null,"", id ? "#"+id : location.pathname); } catch {} render(); window.scrollTo(0,0); }

function render(){
  // The form is only built once so live updates do not wipe typed input.
  if (((view === "new" || view === "edit") && $("newform")) || (draft && $("routeedit"))) return;
  if (view === "list" && state === "ok" && $("results")) return drawResults();
  const v = $("view"); v.replaceChildren();
  v.style.cssText = "display:flex;flex-direction:column;gap:10px";
  if (view === "new") return renderForm(v);
  if (state === "load") return v.append(el("p",{textContent:"Aufträge werden geladen …"}));
  if (state === "off") return v.append(el("p",{textContent:"Keine Verbindung zum Server."}));
  if (view === "edit") { const o = orders.find(x => x.id === currentId); if (o) return renderForm(v,o); view = "order"; }
  view === "order" ? renderOrder(v) : renderList(v);
}

// Everything a search word may match: numbers, customer and the delivery date in the usual spellings.
function searchText(o){
  const [y,m,d] = String(o.termin || "").split("-");
  const dates = d ? [`${d}.${m}.${y}`, `${+d}.${+m}.${y}`, `${d}.${m}.${y.slice(2)}`, `${+d}.${+m}.${y.slice(2)}`] : [];
  return [o.nr, o.offerte, o.kunde, o.verzinkerei_offerte, ...dates].join(" | ").toLowerCase();
}

// A date such as 7.12 must not match 17.12.
function matches(text, word){
  if (!/^\d{1,2}\./.test(word)) return text.includes(word);
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i+1)) if (!/\d/.test(text[i-1] || "")) return true;
  return false;
}

// Semicolon and BOM so that Excel opens the file with columns and umlauts intact.
function csvText(){
  const cell = x => { let t = String(x ?? ""); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g,'""') + '"'; };
  const head = ["Auftragsnummer","Offertennummer","Kunde","Beschrieb","Stückzahl","Liefertermin","Termin Verzinken","Termin Pulverbeschichten","Auslieferung","Express","Status","Lagerung","Ablauf", ...STATIONS.map(([,n]) => n)];
  const rows = [...orders].sort((a,b) => String(a.nr).localeCompare(String(b.nr),"de",{numeric:true})).map(o => [
    o.nr, o.offerte, o.kunde, o.beschrieb, o.menge, fmtDate(o.termin), fmtDate(o.verzinken_termin), fmtDate(o.pulver_termin), o.lieferart, o.express ? "ja" : "", isFinished(o) ? "Fertig" : isDone(o) ? "Lagerort fehlt" : awayAt(o).length ? awayAt(o).map(k => awayText(o,k)).join(" | ") : "Laufend", (o.lager || []).map(storageText).join(" | "), route(o).map(k => NAME[k]).join(" > "),
    ...STATIONS.map(([k]) => { if (!route(o).includes(k)) return ""; const x = o.st?.[k] || {}; return [["Offen",(x.pause ? "Pausiert, Start " : "Läuft seit ") + fmtTime(x.start),"Fertig " + fmtTime(x.ende)][stepState(o,k)], stepState(o,k) && x.wer].filter(Boolean).join(" / "); })]);
  return "\ufeff" + [head, ...rows].map(r => r.map(cell).join(";")).join("\r\n");
}
async function exportCsv(){
  try { await downloads.save({filename:`Auftraege_${today()}.csv`, data:csvText()}); }
  catch (e) { if (e.code !== "declined") say("Export hat nicht geklappt."); }
}

function renderList(v){
  v.append(
    el("div",{className:"row"}, el("h2",{id:"listtitle",className:"grow"}), el("button",{className:"primary office",textContent:"Neuer Auftrag",onclick:() => go("new")})),
    el("div",{className:"row"},
      el("input",{type:"search",id:"suche",className:"grow",value:query,autocomplete:"off",placeholder:"Auftrags-Nr., Offerten-Nr., Kunde, Termin",ariaLabel:"Aufträge suchen",
        oninput:e => { query = e.target.value; drawResults(); },
        // A hand scanner may fire while the cursor is in the search field.
        onkeydown:e => { if (e.key === "Enter" && /#a-[a-z0-9]{8}\s*$/.test(query)) { const code = query; query = e.target.value = ""; openCode(code); } }}),
      el("select",{id:"bereich",ariaLabel:"Welche Aufträge",onchange:e => { scope = e.target.value; e.target.blur(); drawResults(); }},
        ...[["offen","Laufende"],["extern","Ausser Haus"],["fertig","Fertig im Lager"],["archiv","Archiv (ausgeliefert)"],["alle","Alle"]].filter(([value]) => value !== "extern" || document.body.dataset.role !== "werkstatt").map(([value,textContent]) => el("option",{value,textContent,selected:value === scope})))),
    el("div",{id:"results"}),
    el("div",{className:"row"}, downloads && el("button",{className:"office",textContent:"Alle Aufträge als Excel sichern (CSV)",onclick:exportCsv})));
  drawResults();
}

function drawResults(){
  const box = $("results"); box.replaceChildren();
  box.style.cssText = "display:flex;flex-direction:column;gap:10px";
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // The station filter applies to the normal work list only; a search covers all stations.
  const st = !words.length && scope === "offen" ? $("station").value : "";
  const onlyNow = !!st && store.get("alle") !== "1";
  const inScope = orders.filter(o => scope === "alle" || (scope === "offen" ? !isFinished(o) : scope === "extern" ? awayAt(o).length || toSend(o).length : scope === "fertig" ? isFinished(o) && !o.ausgeliefert : !!o.ausgeliefert));
  // "Alle meine Stationen": only orders that pass one of the user's fixed stations.
  const mineOnly = o => st || scope === "extern" || !window.myStations || route(o).some(k => window.myStations.includes(k));
  const here = inScope.filter(o => (!st || route(o).includes(st)) && mineOnly(o) && words.every(w => matches(searchText(o), w)));
  const found = here.filter(o => !onlyNow || isCurrent(o,st))
    .sort((a,b) => isFinished(a) - isFinished(b) || !!b.express - !!a.express || (a.termin || "9999").localeCompare(b.termin || "9999"));
  const later = onlyNow ? here.filter(o => stepState(o,st) < 2 && !isCurrent(o,st)).length : 0;
  const what = {offen:"Laufende Aufträge",extern:"Ausser Haus: Verzinken und Pulverbeschichten",fertig:"Fertige Aufträge im Lager",archiv:"Archiv: ausgelieferte Aufträge",alle:"Alle Aufträge"}[scope];
  if (scope === "archiv") found.sort((a,b) => b.ausgeliefert.zeit - a.ausgeliefert.zeit);
  $("listtitle").textContent = words.length ? `${what}: ${found.length} Treffer` : !st ? what : (onlyNow ? "Jetzt bei " : "Alle für ") + NAME[st];
  if (st) box.append(el("label",{className:"check"}, el("input",{type:"checkbox",id:"onlynow",checked:onlyNow,onchange:e => { store.set("alle", e.target.checked ? "" : "1"); e.target.blur(); drawResults(); }}), "Nur aktuelle Aufträge"));
  if (later) box.append(el("span",{className:"muted",textContent:`Noch bei früheren Stationen: ${later}`}));
  if (!found.length) box.append(el("p",{textContent: !orders.length ? "Noch keine Aufträge. Erfasse den ersten mit «Neuer Auftrag»." : words.length ? "Kein Auftrag passt zur Suche." : scope === "fertig" ? "Keine fertigen Aufträge im Lager." : scope === "extern" ? "Im Moment ist nichts ausser Haus und nichts eingeplant." : scope === "archiv" ? "Noch nichts ausgeliefert." : "Hier ist nichts offen."}));
  const status = o => o.ausgeliefert ? el("span",{className:"muted",textContent:deliveredText(o)}) : isDone(o) ? el("span",{className: o.lager?.length ? "muted" : "late",textContent: o.lager?.length ? "Fertig · " + o.lager.map(storageText).join(" | ") : "Lagerort fehlt"}) : !st || onlyNow ? null : el("span",{className:"muted",textContent: stepState(o,st) === 2 ? "Hier erledigt" : isCurrent(o,st) ? "Bereit" : "Wartet auf " + NAME[nextStep(o)]});
  const card = o => el("button",{className:"panel order" + (o.express ? " express" : ""),onclick:() => go("order",o.id)},
    o.express && el("span",{className:"tag",textContent:"EXPRESS"}),
    el("span",{className:"row"}, el("b",{className:"grow",textContent:`${o.nr} · ${o.kunde}`}), dateLine(o)),
    el("span",{textContent:[details(o), o.lieferart === "Abholung" && "Abholung"].filter(Boolean).join(" · ")}),
    o.notizen?.length && el("span",{className:"note",textContent:`Notiz: ${o.notizen.at(-1).text}` + (o.notizen.length > 1 ? ` (+${o.notizen.length - 1})` : "")}),
    ...awayAt(o).map(k => el("span",{className:"away" + (awayLate(o,k) ? " late" : ""),textContent:awayText(o,k)})),
    status(o),
    el("span",{className:"chips"}, ...route(o).map(k => el("span",{className:"chip s"+stepState(o,k),textContent:stationLabel(o,k) + ["",isAway(o,k) ? ": extern" : o.st?.[k]?.pause ? ": Pause" : ": läuft"," ✓"][stepState(o,k)]}))));
  // Finished orders are grouped by storage place, so it is clear where they are.
  if (scope === "extern") {
    // What is away, longest first, then what still has to go, by its planned date.
    const sent = o => awayAt(o).map(k => o[OUTSIDE[k].trip].versand).sort()[0], due = o => toSend(o).map(k => o[OUTSIDE[k].date]).sort()[0];
    const away = found.filter(sent).sort((a,b) => sent(a).localeCompare(sent(b))), next = found.filter(o => !sent(o)).sort((a,b) => due(a).localeCompare(due(b)));
    for (const [title,list] of [["Jetzt ausser Haus",away],["Muss noch weg",next]])
      if (list.length) box.append(el("h3",{className:"group",textContent:`${title} (${list.length})`}), ...list.map(card));
    return;
  }
  if (scope !== "fertig") return box.append(...found.map(card));
  const PLACES = ["Halle 1","Halle 2","Kleinteile H1","Kleinteile H2","Draussen"];
  const place = o => o.lager?.[0]?.ort || "";
  for (const p of [...PLACES, ""]) {
    const here = found.filter(o => (PLACES.includes(place(o)) ? place(o) : "") === p);
    if (here.length) box.append(el("h3",{className:"group",textContent:`${p || "Ohne Lagerort"} (${here.length})`}), ...here.map(card));
  }
}

// "list" is the route itself: its order gives the numbers.
// With "details" (the order form) some stations get their own choice right beside them.
function routeEditor(list, details){
  const box = el("div",{id:"routeedit"});
  box.style.cssText = "display:flex;flex-direction:column;gap:6px";
  const std = STATIONS.map(([k]) => k), checks = {}, nums = {}, extras = {};
  if (details) {
    // Always visible, square boxes; only one can be ticked. Choosing something also ticks the station.
    const pick = k => { if (!list.includes(k)) { add(k); refresh(); } };
    for (const [k,[key,choices]] of Object.entries(OPTIONS)) {
      const boxes = choices.map(c => el("input",{type:"checkbox",name:key,value:c,checked:details[key] === c,
        onchange:e => { if (e.target.checked) { boxes.forEach(b => { if (b !== e.target) b.checked = false; }); pick(k); } }}));
      extras[k] = el("span",{className:"inline-choice",id:"opt-"+k}, ...boxes.map((b,i) => el("label",{className:"check"}, b, choices[i])));
    }
    for (const [k,[key,label]] of Object.entries(TEXTS))
      extras[k] = el("input",{name:key,id:"f-"+key,className:"inline-input",maxLength:100,value:details[key] || "",placeholder:label,ariaLabel:label,
        oninput:e => { if (e.target.value.trim()) pick(k); }});
    for (const [k,{date,who}] of Object.entries(OUTSIDE))
      extras[k] = el("span",{className:"outside"}, el("label",{}, `Muss zum ${who} am`, el("input",{type:"date",name:date,id:"f-"+date,value:details[date] || "",onchange:e => { if (e.target.value) pick(k); }})), extras[k]);
  }
  const preview = el("div",{id:"ablauf",className:"muted"});
  function refresh(){
    for (const k of std) { const i = list.indexOf(k); checks[k].checked = i >= 0; nums[k].value = i >= 0 ? i + 1 : ""; }
    preview.textContent = list.length ? "Ablauf: " + list.map(k => NAME[k]).join(" → ") : "Noch keine Station gewählt.";
  }
  // A newly ticked station goes before the first chosen one that comes later in the standard route.
  function add(k){
    const i = list.findIndex(x => std.indexOf(x) > std.indexOf(k));
    list.splice(i < 0 ? list.length : i, 0, k);
  }
  function remove(k){ const i = list.indexOf(k); if (i >= 0) list.splice(i,1); }
  box.append(el("span",{className:"muted",textContent:"Benötigte Stationen ankreuzen. Zum Umstellen die gewünschte Zahl eingeben."}),
    ...STATIONS.map(([k,n]) => {
      checks[k] = el("input",{type:"checkbox",id:"st-"+k,onchange:e => { e.target.checked ? add(k) : remove(k); refresh(); }});
      // Two-digit positions: a "1" waits for a possible second digit unless it cannot be the start of a larger number.
      const move = (input, now) => {
        const pos = parseInt(input.value,10), count = list.length + (list.includes(k) ? 0 : 1);
        if (!(pos >= 1) || (!now && pos * 10 <= count)) return;
        remove(k); list.splice(Math.min(pos-1,list.length), 0, k); refresh(); input.select();
      };
      nums[k] = el("input",{id:"nr-"+k,className:"nr",inputMode:"numeric",maxLength:2,autocomplete:"off",ariaLabel:"Reihenfolge " + n,
        onfocus:e => e.target.select(),
        onkeydown:e => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } },
        onblur:e => { if (e.target.value !== String(list.indexOf(k) + 1)) move(e.target, true); refresh(); },
        oninput:e => move(e.target, false)});
      return el("div",{className:"pos"}, el("label",{className:"check"}, checks[k], n), extras[k], nums[k]);
    }), preview);
  refresh();
  return box;
}

// Without an order the form creates a new one, with an order it edits that one.
function renderForm(v, old){
  const picked = old ? [...route(old)] : [];
  const val = old || prefill, offer = !old && prefill?.offerId; prefill = null;
  const field = (name,label,type,req) => el("label",{}, label, el("input",{name,type,required:!!req,id:"f-"+name, value:val?.[name] || "", ...(type === "number" ? {min:1} : {})}));
  const form = el("form",{id:"newform",className:"panel"},
    el("h2",{textContent: old ? `Auftrag ${old.nr} bearbeiten` : "Neuer Auftrag"}),
    !old && el("span",{className:"muted",textContent:"Die Auftragsnummer wird beim Speichern automatisch vergeben." + (offer ? ` Angaben aus Offerte ${val.offerte} übernommen.` : "")}),
    el("div",{className:"grid"}, field("offerte","Offertennummer","text"), customerField(val), field("beschrieb","Beschrieb","text"), field("menge","Stückzahl","number"), field("lasertermin","Lasertermin","date"), field("termin","Liefertermin","date")),
    el("div",{className:"grid"},
      el("label",{}, "Lieferadresse", el("textarea",{name:"adresse",id:"f-adresse",rows:3,maxLength:300,value:val?.adresse || "",placeholder:"Strasse, PLZ Ort"})),
      contactField(val)),
    // One of the two must be chosen for a new order; older orders may still be without.
    el("div",{className:"choice",id:"f-lieferart"}, el("b",{textContent:"Auslieferung"}), ...["Liefern","Abholung"].map(value =>
      el("label",{className:"check"}, el("input",{type:"radio",name:"lieferart",value,required:!old,checked:old?.lieferart === value}), value))),
    el("label",{className:"check"}, el("input",{type:"checkbox",name:"express",id:"f-express",checked:!!old?.express}), "Express"),
    old && el("b",{textContent:"Stationen"}),
    !old && el("label",{}, "Notiz", el("textarea",{name:"notiz",id:"f-notiz",rows:2,maxLength:1000,placeholder:"Bleibt beim Auftrag sichtbar, bis er fertig ist"})),
    routeEditor(picked, old || {}),
    el("div",{className:"row"}, el("button",{className:"primary",textContent: old ? "Änderungen speichern" : "Auftrag speichern"}), el("button",{type:"button",textContent:"Abbrechen",onclick:() => old ? go("order",old.id) : go("list")})));
  form.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(form), r = [...picked];
    if (!db) return say("Speichern ist hier nicht möglich.");
    if (!r.length) return say("Wähle mindestens eine Station.");
    for (const k of REQUIRED)
      if (r.includes(k) && !f.get(OPTIONS[k][0])) return say(`Beim ${NAME[k]} bitte «${OPTIONS[k][1].join("» oder «")}» ankreuzen.`);
    const get = k => String(f.get(k) || "").trim();
    const fields = {offerte:get("offerte"),express:f.has("express"),kunde:get("kunde"),beschrieb:get("beschrieb"),menge:get("menge"),termin:get("termin"),lasertermin:get("lasertermin"),lieferart:get("lieferart"),adresse:get("adresse"),telefon:get("telefon"),
      ...Object.fromEntries([...Object.entries(OPTIONS), ...Object.entries(TEXTS)].map(([k,[key]]) => [key, r.includes(k) ? get(key) : ""])),
      ...Object.fromEntries(Object.entries(OUTSIDE).map(([k,{date}]) => [date, r.includes(k) ? get(date) : ""]))};
    const id = old ? old.id : "a-" + Math.random().toString(36).slice(2,10).padEnd(8,"0");
    const ref = db.collection("auftraege").doc(id);
    const btn = e.submitter; btn.disabled = true;
    try {
      if (old) {
        // Only the form fields and the route: bookings made in the meantime stay.
        if (r.join() !== route(old).join()) fields.route = r;
        await ref.update(fields);
        const reprint = fields.kunde !== old.kunde || fields.express !== !!old.express || fields.termin !== (old.termin || "") || fields.lasertermin !== (old.lasertermin || "");
        go("order",id); say(reprint ? "Gespeichert. Bitte die Etikette neu drucken." : "Gespeichert");
      } else {
        const data = {...fields,route:r,st:{},erstellt:Date.now(),notiz:get("notiz")};
        await ref.set(data);
        if (offer) window.offerTaken?.(offer, orders.find(x => x.id === id)?.nr);
        go("order",id);
      }
    }
    catch { btn.disabled = false; say("Nicht gespeichert. Prüfe Verbindung und Schreibrecht."); }
  };
  v.append(form);
}

async function book(o, k, patch, text){
  try { await db.collection("auftraege").doc(o.id).update({st:{[k]:{wer:$("wer").value.trim(), ...patch}}}); say(text); }
  catch { return say("Nicht gebucht. Prüfe Verbindung und Schreibrecht."); }
  if (patch.ende) afterDone(o.id,k);
}

// After the last station the storage page opens.
// Customer name with suggestions of known customers; choosing one fills in its address.
function customerField(old){
  const list = el("datalist",{id:"kunden"}, ...(window.customers || []).map(c => el("option",{value:c.name})));
  const input = el("input",{name:"kunde",type:"text",required:true,id:"f-kunde",value:old?.kunde || "",autocomplete:"off"});
  input.setAttribute("list","kunden");
  // Filled in as soon as the typed name matches a known customer, also when picked from the suggestions.
  let filled = null;
  input.oninput = input.onchange = () => {
    const c = (window.customers || []).find(x => x.name.toLowerCase() === input.value.trim().toLowerCase());
    if (!c || c === filled) return;
    filled = c;
    const people = (c.kontakte || []).map(contactText);
    $("kontakte").replaceChildren(...people.map(t => el("option",{value:t})));
    const fill = (id, value) => { if (value && (!$(id).value.trim() || $(id).dataset.auto)) { $(id).value = value; $(id).dataset.auto = "1"; } };
    fill("f-adresse", c.adresse);
    fill("f-telefon", people.length === 1 ? people[0] : "");
    if (input.value !== c.name && document.activeElement !== input) input.value = c.name;
  };
  return el("div",{className:"stack"}, el("label",{}, "Kunde", input, list), similarHint(input));
}

// ---- similar customers: "Müller AG" and "Mueller Metallbau AG" are probably the same ----
// Legal forms and trade words say little about who it is.
const LEGAL = new Set("ag gmbh sa sarl sagl kg ohg klg llc ltd inc co cie und and et partner sohn soehne sone gebr gebruder".split(" "));
const TRADE = new Set("metallbau metall metal stahlbau stahl bau bauunternehmung schlosserei technik holding schweiz suisse swiss group gruppe".split(" "));
function nameWords(name){
  const plain = name.toLowerCase().replace(/ß/g,"ss").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/([aou])e/g,"$1");
  const words = plain.split(/[^a-z0-9]+/).filter(w => w && !LEGAL.has(w));
  const special = words.filter(w => !TRADE.has(w));
  return special.length ? special : words;
}
// Number of typing differences between two words.
function typos(a, b){
  let row = Array.from({length:b.length + 1}, (_,i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j-1] + 1, row[j-1] + (a[i-1] !== b[j-1]));
    row = next;
  }
  return row[b.length];
}
function similarNames(a, b){
  let [x, y] = [nameWords(a), nameWords(b)];
  if (x.length > y.length) [x, y] = [y, x];
  const same = (v,w) => v === w || (Math.min(v.length,w.length) >= 4 && (v.startsWith(w) || w.startsWith(v))) || (Math.min(v.length,w.length) >= 5 && typos(v,w) <= (Math.min(v.length,w.length) >= 8 ? 2 : 1));
  return (x.length > 0 && x.join("").length >= 3 && x.every(v => y.some(w => same(v,w)))) || (x.join("").length >= 4 && x.join("") === y.join(""));
}
// Hint below a customer field. It never blocks saving. "take": what a click on a suggestion does.
function similarHint(input, take){
  const box = el("div",{className:"similar",role:"status",hidden:true});
  const check = () => {
    const name = input.value.trim(), known = window.customers || [];
    const hits = name.length < 3 || known.some(c => c.name.toLowerCase() === name.toLowerCase()) ? [] : known.filter(c => similarNames(name, c.name)).slice(0,4);
    box.hidden = !hits.length;
    box.replaceChildren(...(hits.length ? [el("span",{textContent: hits.length > 1 ? "Ähnliche Kunden vorhanden:" : "Ähnlicher Kunde vorhanden:"}),
      ...hits.map(c => el("button",{type:"button",textContent:c.name,title:"Diesen Kunden übernehmen",onclick:() => {
        if (take) return take(c);
        input.value = c.name; input.dispatchEvent(new Event("input"));
      }}))] : []));
  };
  input.addEventListener("input", check);
  return box;
}

const contactText = c => ["name","funktion","telefon","email"].map(k => c[k]).filter(Boolean).join(" · ");

// Contact person: suggestions are the contacts of the chosen customer.
function contactField(old){
  const c = (window.customers || []).find(x => x.name.toLowerCase() === (old?.kunde || "").toLowerCase());
  const input = el("input",{name:"telefon",id:"f-telefon",value:old?.telefon || "",autocomplete:"off",placeholder:"Name, Telefon, E-Mail"});
  input.setAttribute("list","kontakte");
  return el("label",{}, "Kontaktperson", input, el("datalist",{id:"kontakte"}, ...(c?.kontakte || []).map(k => el("option",{value:contactText(k)}))));
}

const MATERIAL = ["scheren","saegen"];
// "Stahl, CNS · Blech 3 mm"; older entries are plain text.
const materialText = m => !m ? "" : typeof m === "string" ? m : [m.arten?.join(", "), m.text].filter(Boolean).join(" · ");

function afterDone(id,k){
  const storage = () => { const o = orders.find(x => x.id === id); if (o && isDone(o) && !o.lager?.length) window.askStorage?.(o,k); };
  const o = orders.find(x => x.id === id);
  // Scheren and Sägen first ask for the material, then the storage page may follow.
  if (o && MATERIAL.includes(k) && window.askMaterial) return window.askMaterial(o, k, storage);
  storage();
}
function renderOrder(v){
  const o = orders.find(x => x.id === currentId);
  v.append(el("div",{className:"row"}, el("button",{textContent:"← Alle Aufträge",onclick:() => go("list")}), o && window.printLabel && el("button",{type:"button",textContent:"Etikett drucken",onclick:() => window.printLabel(o)})));
  if (!o) return v.append(el("p",{textContent:"Diesen Auftrag gibt es nicht (mehr)."}));
  const mine = $("station").value;
  const maySend = k => window.askShipping && (mayBook(k) || document.body.classList.contains("office-user"));
  const steps = route(o).map(k => {
    const s = o.st?.[k] || {}, n = stepState(o,k);
    const out = OUTSIDE[k], away = isAway(o,k);
    const auto = s.auto === "feierabend" ? "Feierabend, automatisch pausiert" : s.auto === "pause" ? "Automatische Pause" + (s.auto_bis ? `, läuft um ${new Date(s.auto_bis*1000).toLocaleTimeString("de-CH",{hour:"2-digit",minute:"2-digit"})} weiter` : "") : "";
    const info = n === 2 ? `Fertig ${fmtTime(s.ende)}` : away ? "Extern · " + awayText(o,k) : n === 1 ? (s.pause ? auto || "Pausiert" : `Läuft seit ${fmtTime(s.start)}`) : out && o[out.date] ? `Offen · muss zum ${out.who} am ${fmtDate(o[out.date])}` : "Offen";
    return el("div",{className:"step" + (k === mine ? " mine" : "")},
      el("div",{}, el("span",{className:"chip s"+n,textContent:stationLabel(o,k)}), el("div",{className:(away ? awayLate(o,k) : out && toSend(o).includes(k) && o[out.date] < today()) ? "late" : "muted",textContent:info + (n && s.wer ? " · " + s.wer : "")})),
      out && n < 2 && maySend(k) && el("button",{className:away ? "" : "run",textContent:away ? "Datum ändern" : "Zum " + out.who,onclick:() => window.askShipping(o,k)}),
      mayBook(k) && n === 1 && !s.pause && !away && el("button",{textContent:"Pause",onclick:() => book(o,k,{start:s.start,ende:null,pause:true},NAME[k]+" pausiert")}),
      mayBook(k) && n === 1 && s.pause && !out && el("button",{className:"run",textContent:"Weiter",onclick:() => book(o,k,{start:s.start,ende:null},NAME[k]+" läuft wieder")}),
      mayBook(k) && n === 0 && !out && el("button",{className:"run",textContent:"Start",onclick:() => book(o,k,{start:Date.now(),ende:null},NAME[k]+" gestartet")}),
      mayBook(k) && n < 2 && el("button",{className:"ok",textContent:away ? "Zurück vom " + out.who : "Fertig",onclick:() => book(o,k,{start:s.start || Date.now(),ende:Date.now()},away ? "Zurück vom " + out.who : NAME[k]+" fertig gemeldet")}),
      mayBook(k) && n > 0 && el("button",{textContent:"Zurücksetzen",onclick:() => book(o,k,{start:null,ende:null},NAME[k]+" zurückgesetzt")}));
  });
  v.append(el("div",{className:"panel" + (o.express ? " express" : "")},
    o.express && el("span",{className:"tag",textContent:"EXPRESS"}),
    el("h2",{textContent:`${o.nr} · ${o.kunde}`}),
    el("div",{textContent:details(o)}), dateLine(o),
    o.adresse && el("div",{className:"address",textContent:"Lieferadresse: " + o.adresse}),
    o.telefon && el("div",{textContent:"Kontakt: " + o.telefon}),
    o.lieferart && el("div",{textContent:"Auslieferung: " + (o.lieferart === "Abholung" ? "wird abgeholt" : "liefern")}),
    (o.transport?.datum || o.transport?.bemerkung) && el("div",{textContent:"Transport geplant: " + [fmtDate(o.transport.datum), o.transport.bemerkung].filter(Boolean).join(" · ")}),
    o.ausgeliefert && el("div",{className:"delivered",textContent:deliveredText(o)}),
    o.lasertermin && el("div",{textContent:"Lasertermin: " + fmtDate(o.lasertermin)}),
    ...route(o).filter(k => OPTIONS[k] && (o[OPTIONS[k][0]] || REQUIRED.includes(k) || k === "kanten")).map(k => el("div",{textContent:`${NAME[k]}: ${o[OPTIONS[k][0]] || "noch nicht festgelegt"}`})),
    route(o).includes("grundieren") && el("div",{textContent:"Farbe Grundieren: " + (o.grundieren_farbe || "noch nicht festgelegt")}),
    route(o).includes("pulvern") && el("div",{textContent:"Farbe Pulverbeschichten: " + (o.pulver_farbe || "noch nicht festgelegt")}),
    ...route(o).filter(k => MATERIAL.includes(k) && (o.material?.[k] || stepState(o,k) === 2)).map(k => el("div",{className:"row"},
      el("span",{className:"grow",textContent:`Material ${NAME[k]}: ${materialText(o.material?.[k]) || "noch nicht erfasst"}`}),
      mayBook(k) && window.askMaterial && el("button",{type:"button",textContent:"Material ändern",onclick:() => window.askMaterial(o,k)}))),
    ...route(o).filter(k => OUTSIDE[k] && o[OUTSIDE[k].trip] && stepState(o,k) === 2).map(k => el("div",{textContent:`${OUTSIDE[k].who}: ${o[OUTSIDE[k].trip].versand ? `verschickt ${fmtDate(o[OUTSIDE[k].trip].versand)}, ` : ""}zurück ${fmtTime(o.st[k].ende)}`})),
    route(o).includes("verzinken") && el("div",{className:"row"},
      el("span",{className:"grow",textContent:"Angebotsnummer Verzinkerei: " + (o.verzinkerei_offerte || "noch nicht erfasst")}),
      (mayBook("verzinken") || document.body.classList.contains("office-user")) && window.askGalv && el("button",{type:"button",textContent:o.verzinkerei_offerte ? "Angebotsnummer ändern" : "Angebotsnummer eingeben",onclick:() => window.askGalv(o)})),
    ...(o.lager || []).map(r => el("div",{textContent:"Lagerung: " + storageText(r)})),
    isDone(o) && !o.lager?.length && el("div",{className:"late",textContent:"Lagerort fehlt noch."}),
    ...(window.orderButtons?.(o) || []),
    mine && !route(o).includes(mine) && el("div",{className:"late",textContent:"Dieser Auftrag läuft nicht über " + NAME[mine] + "."}),
    ...(draft ? [routeEditor(draft), el("div",{className:"row"},
      el("button",{className:"primary",textContent:"Reihenfolge speichern",onclick:async () => {
        if (!draft.length) return say("Wähle mindestens eine Station.");
        try { await db.collection("auftraege").doc(o.id).update({route:[...draft]}); draft = null; render(); say("Reihenfolge gespeichert"); }
        catch { say("Nicht gespeichert. Prüfe Verbindung und Schreibrecht."); } }}),
      el("button",{textContent:"Abbrechen",onclick:() => { draft = null; render(); }}))]
    : [...steps, el("div",{className:"row"}, el("button",{className:"office",textContent:"Reihenfolge ändern",onclick:() => { draft = [...route(o)]; render(); }}))])));

  v.append(el("div",{className:"panel"},
    el("div",{className:"row"}, el("h2",{className:"grow",textContent:"Notizen"}), window.askNote && el("button",{type:"button",className:"primary",textContent:"Notiz hinzufügen",onclick:() => window.askNote(o)})),
    !o.notizen?.length && el("span",{className:"muted",textContent:"Noch keine Notizen."}),
    ...(o.notizen || []).map(n => el("div",{className:"entry"}, el("div",{className:"muted",textContent:`${fmtTime(n.zeit)} · ${n.wer}`}), el("div",{className:"address",textContent:n.text})))));
  const label = drawLabel(o);
  v.append(el("div",{className:"panel"}, el("h2",{textContent:"QR-Etikette"}), label,
    window.printLabel && el("button",{type:"button",className:"primary",textContent:"Etikett drucken",onclick:() => window.printLabel(o)}),
    downloads && el("button",{textContent:"Als Bild speichern",onclick:() => label.toBlob(async b => {
      try { await downloads.save({filename:`Etikette_${String(o.nr).replace(/[^\w-]+/g,"_")}.png`,data:b}); } catch (e) { if (e.code !== "declined") say("Speichern hat nicht geklappt."); } })})));
  v.append(el("div",{className:"row"}, el("button",{className:"primary office",textContent:"Auftrag bearbeiten",onclick:() => go("edit",o.id)}), el("button",{className:"office",textContent: o.express ? "Express entfernen" : "Als Express markieren", onclick: async () => {
    try { await db.collection("auftraege").doc(o.id).update({express:!o.express}); } catch { say("Nicht gespeichert. Prüfe Verbindung und Schreibrecht."); }
  }}), el("button",{className:"office",textContent: confirmDel ? "Wirklich löschen?" : "Auftrag löschen", onclick: async () => {
    if (!confirmDel) { confirmDel = true; return render(); }
    try { await db.collection("auftraege").doc(o.id).delete(); go("list"); } catch { say("Löschen hat nicht geklappt."); }
  }})));
}

// The label always has the same layout, drawn for the size the admin has set: number, customer, both dates and the QR code.
// Upright labels have the code below the text, wide ones beside it.
function drawLabel(o){
  const size = window.labelSize || {breite:62,hoehe:100}, PX = 16;   // 16 dots per mm is finer than any label printer
  const W = Math.round(size.breite * PX), H = Math.round(size.hoehe * PX), pad = 3 * PX, wide = W > H * 1.15;
  const c = el("canvas",{id:"qr",width:W,height:H}), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0,0,W,H);
  const band = o.express ? Math.round(Math.min(H * .13, 14 * PX)) : 0;
  if (band) {
    // Black, because most label printers know no other colour.
    g.fillStyle = "#000"; g.fillRect(0,0,W,band); g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `bold ${Math.round(band * .72)}px Arial, sans-serif`; g.fillText("EXPRESS", W/2, band/2 + band*.04, W - 2*pad);
  }
  const top = band + pad, free = H - top - pad;
  const qr = Math.round(wide ? Math.min(free, W * .45) : Math.min(W - 2*pad, free * .56));
  const textW = wide ? W - qr - 3*pad : W - 2*pad, textH = wide ? free : free - qr - pad;
  g.fillStyle = "#000"; g.textAlign = "left"; g.textBaseline = "alphabetic";
  // Shrinks a text until it fits; what still does not fit ends with "…".
  const line = (text, x, y, width, height, bold) => {
    let px = height;
    const set = () => { g.font = `${bold ? "bold " : ""}${Math.round(px)}px Arial, sans-serif`; };
    for (set(); px > height * .6 && g.measureText(text).width > width; set()) px *= .95;
    if (g.measureText(text).width > width) { while (text && g.measureText(text + "…").width > width) text = text.slice(0,-1); text += "…"; }
    g.fillText(text, x, y);
  };
  const u = textH / 100, half = (textW - pad) / 2;
  line(String(o.nr), pad, top + 30*u, textW, Math.min(38*u, textW * .4), true);
  line(o.kunde, pad, top + 52*u, textW, Math.min(17*u, textW * .16), true);
  [["Liefertermin",o.termin],["Lasertermin",o.lasertermin]].forEach(([name,date],i) => {
    const x = pad + i * (half + pad);
    line(name, x, top + 74*u, half, Math.min(11*u, half * .17), false);
    line(fmtDate(date) || "–", x, top + 94*u, half, Math.min(17*u, half * .2), true);
  });
  if (window.qrcode) {
    const q = qrcode(0,"M"); q.addData(BASE ? BASE + "#" + o.id : o.id); q.make();
    const n = q.getModuleCount(), s = Math.floor(qr / n), left = wide ? W - pad - n*s : Math.round((W - n*s) / 2), y0 = wide ? top + Math.round((free - n*s) / 2) : H - pad - n*s;
    for (let y=0;y<n;y++) for (let x=0;x<n;x++) if (q.isDark(y,x)) g.fillRect(left+x*s, y0+y*s, s, s);
  }
  return c;
}

function openCode(text){
  const t = text.trim();
  const id = t.match(/(?:^|#)(a-[a-z0-9]{8})$/)?.[1];
  const o = orders.find(x => x.id === id) || orders.find(x => String(x.nr).toLowerCase() === t.toLowerCase());
  if (state !== "ok") return say("Aufträge werden noch geladen. Bitte nochmals scannen.");
  if (!o) return $("station").value && $("auto").value ? result("warn","Kein Auftrag zu diesem Code gefunden.") : say("Kein Auftrag zu diesem Code gefunden.");
  go("order",o.id);
  if ($("station").value && $("auto").value) autoBook(o);
}

function result(kind, text, undo){
  const r = $("result"); r.className = kind; r.hidden = false;
  r.replaceChildren(el("span",{textContent:text}), ...(undo ? [el("button",{textContent:"Rückgängig",onclick:undo})] : []));
}

async function autoBook(o){
  const k = $("station").value, name = NAME[k], two = $("auto").value === "2";
  if (!route(o).includes(k)) return result("warn",`${o.nr} läuft nicht über ${name}. Nichts gebucht.`);
  const n = stepState(o,k), before = {start:null,ende:null,wer:"",...o.st?.[k]};
  if (n === 2) return result("warn",`${o.nr}: ${name} ist schon fertig.`);
  // Guards against a double trigger pull.
  const key = o.id + k;
  if (Date.now() - (lastScan[key] || 0) < 10000) return;
  lastScan[key] = Date.now();
  const paused = !!o.st?.[k]?.pause, start = two && (n === 0 || paused);
  const patch = {wer:$("wer").value.trim(), start: start ? Date.now() : before.start || Date.now(), ende: start ? null : Date.now()};
  const open = route(o).slice(0, route(o).indexOf(k)).filter(x => stepState(o,x) < 2).map(x => NAME[x]);
  const ref = db.collection("auftraege").doc(o.id);
  try { await ref.update({st:{[k]:patch}}); }
  catch { delete lastScan[key]; return result("warn",`${o.nr}: NICHT gebucht. Prüfe Verbindung und Schreibrecht.`); }
  if (!start) setTimeout(() => afterDone(o.id,k));
  result(open.length ? "warn" : "good", `${o.nr}: ${name} ${OUTSIDE[k] ? (start ? `zum ${OUTSIDE[k].who} geschickt` : "zurück ✓") : start ? (paused ? "läuft wieder" : "gestartet") : "fertig ✓"}` + (open.length ? ` (vorher noch offen: ${open.join(", ")})` : ""),
    async () => { try { await ref.update({st:{[k]:before}}); delete lastScan[key]; result("warn",`${o.nr}: Buchung zurückgenommen.`); } catch { say("Zurücknehmen hat nicht geklappt."); } });
}

// A hand scanner types like a keyboard: send its input to the scan field wherever the focus is.
addEventListener("keydown", e => {
  if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.target.closest?.("input,select,textarea")) $("scan").focus();
});
$("scanform").onsubmit = e => { e.preventDefault(); openCode($("scan").value); $("scan").value = ""; };
$("foto").onchange = async e => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  try {
    const img = await createImageBitmap(file);
    let hit = null;
    for (const max of [1200,800,1800]) {
      const f = Math.min(1, max / Math.max(img.width,img.height));
      const c = el("canvas",{width:Math.round(img.width*f),height:Math.round(img.height*f)}), g = c.getContext("2d");
      g.drawImage(img,0,0,c.width,c.height);
      const d = g.getImageData(0,0,c.width,c.height);
      if ((hit = jsQR(d.data,d.width,d.height))) break;
    }
    hit ? openCode(hit.data) : say("Kein QR-Code erkannt. Näher ran und nochmals fotografieren.");
  } catch { say("Das Foto konnte nicht gelesen werden."); }
};

function fromHash(){ const h = location.hash.slice(1); if (/^a-[a-z0-9]{8}$/.test(h)) { view = "order"; currentId = h; } }
addEventListener("hashchange", () => { fromHash(); render(); });
fromHash(); render();

(async () => {
  db = await window.claude?.use("db") ?? null;
  if (!db) { state = "off"; return render(); }
  const timer = setTimeout(() => say("Keine Verbindung zu den Daten. Die Anzeige kann veraltet sein."), 10000);
  db.collection("auftraege").onSnapshot(s => {
    if (!s.metadata.fromCache) clearTimeout(timer);
    orders = s.docs.map(d => ({id:d.id, ...d.data()})); state = "ok"; render();
  }, () => { clearTimeout(timer); state = "off"; render(); });
})();
window.claude?.use("downloads").then(d => { downloads = d; if (view === "list") $("view").replaceChildren(); if (view === "order" || view === "list") render(); });
