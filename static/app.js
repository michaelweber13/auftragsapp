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

let db = null, downloads = null, orders = [], state = "load", view = "list", currentId = null, confirmDel = false, draft = null, query = "", scope = "offen", prefill = null, dirty = false;
// Accounting starts with the finished orders (set by server-client.js after signing in).
window.setScope = s => { scope = s; };
// A new order filled in from an offer.
window.newOrderFrom = p => { go("new", null, p); };
const lastScan = {};

// Line icons, drawn in the colour of the text around them.
const ICONS = {alert:"M12 4L2 20h20zM12 10v5M12 17v1",pen:"M4 20l1-5L16 4l4 4L9 19zM13 7l4 4",list:"M4 6h16M4 12h16M4 18h16",offer:"M7 3h8l4 4v14H7zM10 12h6M10 16h6",person:"M12 11a4 4 0 100-8 4 4 0 000 8zM4 21c0-5 4-7 8-7s8 2 8 7",truck:"M2 6h12v10H2zM14 10h4l4 3v3h-8M7 19a2 2 0 100-4 2 2 0 000 4zM18 19a2 2 0 100-4 2 2 0 000 4z",clock:"M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2",calc:"M5 20v-9M12 20V4M19 20v-6",gear:"M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 100-4 2 2 0 000 4zM8 19a2 2 0 100-4 2 2 0 000 4z",scan:"M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 8h3v3H8zM13 13h3v3h-3zM13 8h3M8 14v2",search:"M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5",moon:"M20 14A8 8 0 1110 4a7 7 0 0010 10z",sun:"M12 16a4 4 0 100-8 4 4 0 000 8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2",right:"M9 5l7 7-7 7",down:"M5 9l7 7 7-7",up:"M5 15l7-7 7 7",left:"M15 5l-7 7 7 7",plus:"M12 5v14M5 12h14",check:"M5 12l5 5 9-10",print:"M7 8V3h10v5M7 17H4V8h16v9h-3M7 14h10v7H7z",box:"M4 5h16v4H4zM6 9v10h12V9M10 13h4",key:"M8 16a4 4 0 100-8 4 4 0 000 8zM12 12h9v4M17 12v3",log:"M6 3h12v18H6zM9 8h6M9 12h6M9 16h4",trash:"M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14",out:"M10 4H5v16h5M14 8l4 4-4 4M18 12H9"};
function icon(name){
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS,"svg"), path = document.createElementNS(NS,"path");
  svg.setAttribute("viewBox","0 0 24 24"); svg.setAttribute("class","icon"); svg.setAttribute("aria-hidden","true");
  path.setAttribute("d",ICONS[name]); svg.append(path);
  return svg;
}
for (const e of document.querySelectorAll("[data-icon]")) e.prepend(icon(e.dataset.icon));
const wide = () => matchMedia("(min-width:900px)").matches;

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
// All stored times are seconds since 1970; only the display converts them.
const nowSeconds = () => Date.now() / 1000;
const fmtTime = t => t ? new Date(t*1000).toLocaleString("de-CH",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}) : "";
const fmtDate = d => d ? d.split("-").reverse().join(".") : "";
const today = () => new Date(Date.now() - new Date().getTimezoneOffset()*6e4).toISOString().slice(0,10);
const details = o => [o.offerte && "Offerte " + o.offerte, o.beschrieb, o.menge && o.menge + " Stk."].filter(Boolean).join(" · ");
// An order is only finished once all stations are done and its storage is recorded.
const isFinished = o => isDone(o) && !!o.lager?.length;
const storageText = r => `${r.anzahl} × ${r.verpackung}, ${r.ort}` + (r.laenge ? ", " + sizeText(r) : "");
const sizeText = r => r.laenge ? [r.laenge,r.breite,r.hoehe].filter(Boolean).join(" × ") + " m" : "";
const deliveredText = o => `${o.lieferart === "Abholung" ? "Abgeholt" : "Ausgeliefert"} ${fmtTime(o.ausgeliefert.zeit)} · ${o.ausgeliefert.wer}`;
// Typed input that is not saved yet is not thrown away without asking.
function leave(){
  if (dirty && !confirm("Die Eingaben sind noch nicht gespeichert. Trotzdem verlassen?")) return false;
  dirty = false;
  return true;
}
addEventListener("input", e => { if (e.target.closest?.("#newform, .guard")) dirty = true; });
addEventListener("beforeunload", e => { if (dirty) e.preventDefault(); });

function go(v, id, fill){
  if (!leave()) return false;
  document.body.classList.remove("menu-open");
  view = v; currentId = id || null; confirmDel = false; draft = null; prefill = fill || null; openStep = "";
  try { history.replaceState(null,"", id ? "#"+id : location.pathname); } catch {}
  $("view").replaceChildren(); render(); window.scrollTo(0,0);
  return true;
}
// A page of the menu such as «Transport»; server-client.js fills it. Live updates leave it alone.
let pageKey = "";
function page(key, title, ...content){
  go("page"); pageKey = key; mark();
  const box = el("section",{className:"page " + key}, title && el("h1",{textContent:title}), ...content);
  $("view").append(box);
  return box;
}
// Shows in the menu where one is, and which parts of the frame belong to this view.
function mark(){
  document.body.dataset.view = view;
  const here = view === "page" ? pageKey : "auftraege";
  for (const b of document.querySelectorAll("[data-nav]")) b.dataset.nav === here ? b.setAttribute("aria-current","page") : b.removeAttribute("aria-current");
}

function render(){
  mark();
  // The form is only built once so live updates do not wipe typed input.
  if (view === "page" || ((view === "new" || view === "edit") && $("newform")) || (draft && $("routeedit"))) return;
  const v = $("view");
  if (view === "new") { v.replaceChildren(); return renderForm(v); }
  if (state !== "ok") return v.replaceChildren(el("p",{textContent: state === "load" ? "Aufträge werden geladen …" : "Keine Verbindung zum Server."}));
  if (view === "edit") { const o = orders.find(x => x.id === currentId); if (o) { v.replaceChildren(); return renderForm(v,o); } view = "order"; mark(); }
  v.replaceChildren();
  view === "order" ? renderOrder(v) : drawResults();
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

// ---- list of orders ----
const SCOPES = [["offen","Laufend"],["extern","Ausser Haus"],["fertig","Fertig im Lager"],["archiv","Archiv"]];
const PLACES = ["Halle 1","Halle 2","Kleinteile H1","Kleinteile H2","Draussen"];
const inScope = (o, s) => s === "offen" ? !isFinished(o) : s === "extern" ? !o.ausgeliefert && (awayAt(o).length || toSend(o).length) > 0 : s === "fertig" ? isFinished(o) && !o.ausgeliefert : !!o.ausgeliefert;
// "Alle meine Stationen": only orders that pass one of the user's fixed stations.
const isMine = o => !window.myStations || route(o).some(k => window.myStations.includes(k));
const byDate = (a,b) => !!b.express - !!a.express || (a.termin || "9999").localeCompare(b.termin || "9999") || Number(a.nr) - Number(b.nr);
const addDays = (d, n) => { const x = new Date(d + "T12:00"); x.setDate(x.getDate() + n); return new Date(x - x.getTimezoneOffset()*6e4).toISOString().slice(0,10); };
function daysText(d){
  const n = Math.round((new Date(d + "T12:00") - new Date(today() + "T12:00")) / 864e5);
  return n < -1 ? `${-n} Tage zu spät` : n === -1 ? "1 Tag zu spät" : n === 0 ? "heute" : n === 1 ? "morgen" : `in ${n} Tagen`;
}
const what = o => [o.beschrieb, o.menge && o.menge + " Stk.", o.lieferart === "Abholung" && "Abholung"].filter(Boolean).join(", ");

// One part per station: green is finished, yellow running, dashed away, grey open.
function progress(o){
  const words = route(o).map(k => stationLabel(o,k) + ": " + (isAway(o,k) ? "extern" : ["offen", o.st?.[k]?.pause ? "pausiert" : "läuft", "fertig"][stepState(o,k)])).join(", ");
  return el("span",{className:"progress",title:words,role:"img",ariaLabel:words}, ...route(o).map(k => el("i",{className: isAway(o,k) ? "away" : "p" + stepState(o,k)})));
}
// Where the order is now and what comes next, in words.
function nowText(o){
  if (isDone(o)) return el("span",{className:"late",textContent:"Lagerort fehlt"});
  const running = route(o).filter(k => stepState(o,k) === 1), now = running.length ? running : [nextStep(o)];
  const then = route(o).find(k => stepState(o,k) === 0 && !now.includes(k));
  return el("span",{}, ...now.flatMap((k,i) => {
    const away = isAway(o,k), back = away && o[OUTSIDE[k].trip].erwartet;
    return [i > 0 && " und ", el("b",{className: away && awayLate(o,k) ? "late" : "",textContent: away ? "Beim " + OUTSIDE[k].who : stationLabel(o,k)}),
      away ? (back ? `, zurück am ${fmtDate(back)}` : "") : stepState(o,k) ? (o.st[k].pause ? " pausiert" : " läuft") : " offen"];
  }), then && `, danach ${NAME[then]}`);
}

// A line of any list: number, customer, middle part, date.
function orderRow(o, middle, date, below, late){
  return el("button",{type:"button",className:"order",onclick:() => go("order",o.id)},
    el("span",{className:"nr",textContent:o.nr}),
    el("span",{className:"who"}, el("b",{textContent:o.kunde}), o.express && el("span",{className:"tag",textContent:"EXPRESS"}), el("span",{className:"sub",textContent:what(o)}),
      o.notizen?.length && !o.ausgeliefert && el("span",{className:"sub note1",textContent:`Notiz: ${o.notizen.at(-1).text}` + (o.notizen.length > 1 ? ` (+${o.notizen.length - 1})` : "")})),
    el("span",{className:"mid"}, ...middle),
    el("span",{className:"when" + (late ? " late" : "")}, el("b",{textContent:date}), el("span",{className:"sub",textContent:below})),
    icon("right"));
}
const termRow = (o, middle) => orderRow(o, middle, o.termin ? fmtDate(o.termin) : "ohne Termin", o.termin ? daysText(o.termin) : "", !!o.termin && o.termin < today());
const runningRow = o => termRow(o, [progress(o), nowText(o),
  ...toSend(o).map(k => el("span",{className:"sub" + (o[OUTSIDE[k].date] < today() ? " late" : ""),textContent:`Muss zum ${OUTSIDE[k].who} am ${fmtDate(o[OUTSIDE[k].date])}`}))]);
const storedRow = o => termRow(o, [el("b",{textContent:o.lager.map(r => `${r.anzahl} × ${r.verpackung}`).join(", ")}),
  el("span",{className:"sub",textContent:[...new Set(o.lager.map(r => r.ort))].length > 1 ? o.lager.map(storageText).join(" | ") : [o.lager.map(sizeText).filter(Boolean).join(", "), o.lieferart === "Abholung" ? "Wird abgeholt" : o.transport?.datum ? "Transport am " + fmtDate(o.transport.datum) : "Noch kein Transport geplant"].slice(0, document.body.dataset.role === "werkstatt" && o.lieferart !== "Abholung" ? 1 : 2).filter(Boolean).join(", ")})]);
const goneRow = o => { const d = new Date(o.ausgeliefert.zeit*1000); return orderRow(o, [el("b",{textContent:o.lieferart === "Abholung" ? "Abgeholt" : "Ausgeliefert"}), el("span",{className:"sub",textContent:o.ausgeliefert.wer})],
  d.toLocaleDateString("de-CH",{day:"2-digit",month:"2-digit",year:"numeric"}), d.toLocaleTimeString("de-CH",{hour:"2-digit",minute:"2-digit"})); };
const anyRow = o => o.ausgeliefert ? goneRow(o) : isFinished(o) ? storedRow(o) : runningRow(o);
// "folded" groups only show their title until they are opened; that survives live updates.
const unfolded = new Set();
function group(title, list, row, {late, folded} = {}){
  if (!list.length) return "";
  const head = `${title} (${list.length})`, rows = el("div",{className:"rows"}, ...list.map(row));
  if (!folded) return el("section",{className:"group"}, el("h2",{className: late ? "late" : "",textContent:head}), rows);
  const d = el("details",{className:"group",open:unfolded.has(title)}, el("summary",{textContent:head}), rows);
  d.ontoggle = () => d.open ? unfolded.add(title) : unfolded.delete(title);
  return d;
}

function drawTabs(searching){
  const known = SCOPES.filter(([s]) => s !== "extern" || document.body.dataset.role !== "werkstatt");
  $("tabs").replaceChildren(...known.map(([s,name]) => {
    const b = el("button",{type:"button",onclick:() => { scope = s; query = $("suche").value = ""; render(); }}, name, s !== "archiv" && el("span",{textContent:orders.filter(o => inScope(o,s) && (s === "extern" || isMine(o))).length}));
    if (s === scope && !searching) b.setAttribute("aria-current","true");
    return b;
  }));
}

function drawResults(){
  if (state !== "ok") return;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), v = $("view");
  drawTabs(words.length > 0);
  const st = $("station").value, box = [];
  $("stationbox").hidden = scope !== "offen" || words.length > 0;
  $("listtitle").textContent = words.length ? "Suche" : scope !== "offen" ? SCOPES.find(([s]) => s === scope)[1] : st ? NAME[st] : "Aufträge";
  const list = s => orders.filter(o => inScope(o,s) && (s === "extern" || isMine(o))).sort(byDate);
  const newest = (a,b) => b.ausgeliefert.zeit - a.ausgeliefert.zeit;
  let empty = "";
  if (words.length) {
    // A search looks everywhere: running, in stock and in the archive.
    const hit = s => list(s).filter(o => words.every(w => matches(searchText(o), w)));
    box.push(group("Laufend", hit("offen"), anyRow), group("Fertig im Lager", hit("fertig"), anyRow), group("Archiv", hit("archiv").sort(newest), anyRow));
    empty = "Kein Auftrag passt zur Suche.";
  } else if (scope === "offen" && st) {
    const here = orders.filter(o => inScope(o,"offen") && route(o).includes(st)).sort(byDate);
    box.push(group("Jetzt hier", here.filter(o => isCurrent(o,st)), runningRow),
      group("Kommt noch", here.filter(o => !isCurrent(o,st) && stepState(o,st) < 2), runningRow),
      group("Hier erledigt", here.filter(o => !isCurrent(o,st) && stepState(o,st) === 2), runningRow, {folded:true}));
    empty = `Bei ${NAME[st]} ist nichts offen.`;
  } else if (scope === "offen") {
    const all = list("offen"), open = all.filter(o => !isDone(o)), t = today(), sunday = addDays(t, 14 - (new Date(t + "T12:00").getDay() || 7));
    box.push(group("Lagerort fehlt", all.filter(isDone), runningRow, {late:true}),
      group("Überfällig", open.filter(o => o.termin && o.termin < t), runningRow, {late:true}),
      group("Diese und nächste Woche", open.filter(o => o.termin >= t && o.termin <= sunday), runningRow),
      group("Später", open.filter(o => o.termin > sunday), runningRow),
      group("Ohne Termin", open.filter(o => !o.termin), runningRow));
    empty = orders.length ? "Hier ist nichts offen." : "Noch keine Aufträge." + (document.body.classList.contains("office-user") ? " Erfasse den ersten mit «Neuer Auftrag»." : "");
  } else if (scope === "extern") {
    // What is away, longest first, then what still has to go, by its planned date.
    const sent = o => awayAt(o).map(k => o[OUTSIDE[k].trip].versand).sort()[0], due = o => toSend(o).map(k => o[OUTSIDE[k].date]).sort()[0];
    const all = list("extern"), first = f => (a,b) => String(f(a)).localeCompare(String(f(b)));
    box.push(group("Jetzt ausser Haus", all.filter(o => awayAt(o).length).sort(first(sent)), o => {
        const k = awayAt(o)[0], t = o[OUTSIDE[k].trip];
        return orderRow(o, [el("b",{textContent:"Beim " + OUTSIDE[k].who}), el("span",{className:"sub",textContent:t.versand ? "seit " + fmtDate(t.versand) : ""})], t.erwartet ? fmtDate(t.erwartet) : "offen", awayLate(o,k) ? "überfällig" : "zurück erwartet", awayLate(o,k));
      }),
      group("Muss noch weg", all.filter(o => toSend(o).length).sort(first(due)), o => {
        const k = toSend(o).sort((a,b) => o[OUTSIDE[a].date].localeCompare(o[OUTSIDE[b].date]))[0], d = o[OUTSIDE[k].date];
        const before = route(o).slice(0, route(o).indexOf(k)).filter(x => stepState(o,x) < 2).map(x => NAME[x]);
        return orderRow(o, [el("b",{textContent:"Zum " + OUTSIDE[k].who}), el("span",{className:"sub",textContent:before.length ? "vorher noch " + before.join(", ") : "bereit zum Versand"})], fmtDate(d), "Versand geplant", d < today());
      }));
    empty = "Im Moment ist nichts ausser Haus und nichts eingeplant.";
  } else if (scope === "fertig") {
    // Grouped by storage place, so it is clear where things are.
    const all = list("fertig"), place = o => PLACES.includes(o.lager[0].ort) ? o.lager[0].ort : "Ohne Lagerort";
    box.push(...[...PLACES,"Ohne Lagerort"].map(p => group(p, all.filter(o => place(o) === p), storedRow)));
    empty = "Keine fertigen Aufträge im Lager.";
  } else {
    const all = list("archiv").sort(newest), month = o => new Date(o.ausgeliefert.zeit*1000).toLocaleDateString("de-CH",{month:"long",year:"numeric"});
    box.push(...[...new Set(all.map(month))].map(m => group(m, all.filter(o => month(o) === m), goneRow)));
    empty = "Noch nichts ausgeliefert.";
  }
  const shown = box.filter(Boolean);
  v.replaceChildren(...(shown.length ? shown : [el("p",{className:"empty",textContent:empty})]),
    ...(downloads && orders.length ? [el("button",{type:"button",className:"office quiet",textContent:"Alle Aufträge als Excel sichern (CSV)",onclick:exportCsv})] : []));
}

// "list" is the route itself: its order gives the numbers.
// With "details" (the order form) some stations get their own choice right beside them.
function routeEditor(list, details, onchange){
  const box = el("div",{id:"routeedit"});
  const std = STATIONS.map(([k]) => k), checks = {}, nums = {}, extras = {}, rows = {};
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
      extras[k] = el("span",{className:"outside"}, el("label",{title:`Muss zum ${who} am`}, "Muss weg am", el("input",{type:"date",ariaLabel:`Muss zum ${who} am`,name:date,id:"f-"+date,value:details[date] || "",onchange:e => { if (e.target.value) pick(k); }})), extras[k]);
  }
  const preview = el("div",{id:"ablauf",className:"muted"});
  function refresh(){
    for (const k of std) { const i = list.indexOf(k); checks[k].checked = i >= 0; nums[k].value = i >= 0 ? i + 1 : ""; }
    for (const k of std) rows[k]?.classList.toggle("on", list.includes(k));
    if (onchange) return onchange();
    preview.textContent = list.length ? "Ablauf: " + list.map(k => NAME[k]).join(" → ") : "Noch keine Station gewählt.";
  }
  // A newly ticked station goes before the first chosen one that comes later in the standard route.
  function add(k){
    const i = list.findIndex(x => std.indexOf(x) > std.indexOf(k));
    list.splice(i < 0 ? list.length : i, 0, k);
  }
  function remove(k){ const i = list.indexOf(k); if (i >= 0) list.splice(i,1); }
  box.append(el("span",{className:"muted",textContent:"Benötigte Stationen ankreuzen. Zum Umstellen die gewünschte Zahl eingeben."}),
    el("div",{className:"stations"}, ...STATIONS.map(([k,n]) => {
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
      return rows[k] = el("div",{className:"pos"}, el("label",{className:"check"}, checks[k], n), extras[k], nums[k]);
    })), onchange ? "" : preview);
  refresh();
  return box;
}

// Without an order the form creates a new one, with an order it edits that one.
function renderForm(v, old){
  const picked = old ? [...route(old)] : [];
  const val = old || prefill, offer = !old && prefill?.offerId; prefill = null;
  const field = (name,label,type,req) => el("label",{className: name === "beschrieb" ? "f2" : ""}, label, el("input",{name,type,required:!!req,id:"f-"+name, value:val?.[name] || "", ...(type === "number" ? {min:1} : {})}));
  const flow = el("ol",{className:"flow"}), due = el("b"), side = el("span",{className:"muted"});
  // The summary on the right follows every change in the form.
  const summary = () => {
    const get = name => form.elements[name]?.value || "", ticked = name => [...form.querySelectorAll(`input[name=${name}]:checked`)].map(x => x.value).join();
    flow.replaceChildren(...(picked.length ? picked.map(k => {
      const more = [k === "lasern" && get("lasertermin") && "bis " + fmtDate(get("lasertermin")), OPTIONS[k] && ticked(OPTIONS[k][0]), OUTSIDE[k] && get(OUTSIDE[k].date) && "weg am " + fmtDate(get(OUTSIDE[k].date)), TEXTS[k] && get(TEXTS[k][0])].filter(Boolean).join(", ");
      return el("li",{}, el("b",{textContent:NAME[k]}), more && el("span",{className:"sub",textContent:more}));
    }) : [el("li",{className:"none",textContent:"Noch keine Station gewählt."})]));
    side.textContent = ticked("lieferart") === "Abholung" ? "Abholung am" : "Liefern am";
    due.textContent = fmtDate(get("termin")) || "ohne Termin";
  };
  const form = el("form",{id:"newform"});
  form.append(
    el("div",{className:"head"}, el("button",{type:"button",className:"back",onclick:() => old ? go("order",old.id) : go("list")}, icon("left"), old ? `Auftrag ${old.nr}` : "Aufträge"),
      el("h1",{textContent: old ? `Auftrag ${old.nr} bearbeiten` : "Neuer Auftrag"}),
      !old && offer && el("span",{className:"muted",textContent:`Angaben aus Offerte ${val.offerte} übernommen.`})),
    el("div",{className:"formgrid"},
      el("div",{className:"stackwide"},
        el("div",{className:"card"}, el("h2",{textContent:"Kunde und Termine"}),
          el("div",{className:"fields"}, customerField(val), contactField(val),
            el("label",{className:"f2"}, "Lieferadresse", el("textarea",{name:"adresse",id:"f-adresse",rows:2,maxLength:300,value:val?.adresse || "",placeholder:"Strasse, PLZ Ort"})),
            field("beschrieb","Beschrieb","text"), field("menge","Stückzahl","number"), field("offerte","Offertennummer","text"), field("lasertermin","Lasertermin","date"), field("termin","Liefertermin","date")),
          // One of the two must be chosen for a new order; older orders may still be without.
          el("div",{className:"choices"}, el("span",{id:"f-lieferart",className:"inline-choice",role:"radiogroup",ariaLabel:"Auslieferung"}, ...["Liefern","Abholung"].map(value =>
              el("label",{className:"check"}, el("input",{type:"radio",name:"lieferart",value,required:!old,checked:old?.lieferart === value}), value))),
            el("label",{className:"check"}, el("input",{type:"checkbox",name:"express",id:"f-express",checked:!!old?.express}), "Express"),
            !old && el("textarea",{name:"notiz",id:"f-notiz",rows:1,maxLength:1000,ariaLabel:"Notiz",placeholder:"Notiz, bleibt beim Auftrag sichtbar"}))),
        el("div",{className:"card"}, el("h2",{textContent:"Stationen"}), routeEditor(picked, old || {}, () => summary()))),
      el("aside",{className:"card aside"}, el("h2",{textContent:"Ablauf"}), flow, el("div",{className:"due"}, side, due),
        el("button",{className:"primary",textContent: old ? "Änderungen speichern" : "Auftrag speichern"}),
        el("button",{type:"button",textContent:"Abbrechen",onclick:() => old ? go("order",old.id) : go("list")}),
        !old && el("span",{className:"muted",textContent:"Die Auftragsnummer wird automatisch vergeben."}))));
  form.addEventListener("input", summary); form.addEventListener("change", summary);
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
        dirty = false; go("order",id); say(reprint ? "Gespeichert. Bitte die Etikette neu drucken." : "Gespeichert");
      } else {
        const data = {...fields,route:r,st:{},erstellt:nowSeconds(),notiz:get("notiz")};
        await ref.set(data);
        if (offer) window.offerTaken?.(offer, orders.find(x => x.id === id)?.nr);
        dirty = false; go("order",id);
      }
    }
    catch { btn.disabled = false; say("Nicht gespeichert. Prüfe Verbindung und Schreibrecht."); }
  };
  v.append(form); summary();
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
  return el("div",{className:"stack f2"}, el("label",{}, "Kunde", input, list), similarHint(input));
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
  return el("label",{className:"f2"}, "Kontaktperson", input, el("datalist",{id:"kontakte"}, ...(c?.kontakte || []).map(k => el("option",{value:contactText(k)}))));
}

const MATERIAL = ["scheren","saegen"];
// "Stahl, CNS · Blech 3 mm"; older entries are plain text.
// Weight worked out from the sizes, for the office; the workshop does not get these details.
const materialWeight = l => l?.length && l.every(p => p.kg) ? ` (${l.reduce((n,p) => n + p.kg, 0).toLocaleString("de-CH",{maximumFractionDigits:1})} kg)` : "";
const materialText = m => !m ? "" : typeof m === "string" ? m : [m.arten?.join(", "), m.text].filter(Boolean).join(" · ");

function afterDone(id,k){
  const storage = () => { const o = orders.find(x => x.id === id); if (o && isDone(o) && !o.lager?.length) window.askStorage?.(o,k); };
  const o = orders.find(x => x.id === id);
  // Scheren and Sägen first ask for the material, then the storage page may follow.
  if (o && MATERIAL.includes(k) && window.askMaterial) return window.askMaterial(o, k, storage);
  storage();
}
// ---- one order ----
let openStep = "";
// A card that can be folded. On a phone the less important ones start closed.
const folds = {};
function fold(key, title, open, ...content){
  const d = el("details",{className:"card",open:folds[key] ?? open}, el("summary",{}, title, icon("down")), ...content);
  d.querySelector("summary").onclick = () => { folds[key] = !d.open; };
  return d;
}
function stationInfo(o, k){
  const s = o.st?.[k] || {}, n = stepState(o,k), out = OUTSIDE[k];
  const auto = s.auto === "feierabend" ? "Feierabend, automatisch pausiert" : s.auto === "pause" ? "Automatische Pause" + (s.auto_bis ? `, läuft um ${new Date(s.auto_bis*1000).toLocaleTimeString("de-CH",{hour:"2-digit",minute:"2-digit"})} weiter` : "") : "";
  const text = n === 2 ? `Fertig ${fmtTime(s.ende)}` : isAway(o,k) ? awayText(o,k) : n === 1 ? (s.pause ? auto || "Pausiert" : `Läuft seit ${fmtTime(s.start)}`) : out && o[out.date] ? `Offen, muss zum ${out.who} am ${fmtDate(o[out.date])}` : "Offen";
  const late = isAway(o,k) ? awayLate(o,k) : !!out && toSend(o).includes(k) && o[out.date] < today();
  return el("span",{className: late ? "late" : "muted",textContent:text + (n && s.wer ? " · " + s.wer : "")});
}
// Everything the signed-in person may do at this station.
function stationButtons(o, k){
  const s = o.st?.[k] || {}, n = stepState(o,k), out = OUTSIDE[k], away = isAway(o,k), may = mayBook(k);
  const maySend = window.askShipping && (may || document.body.classList.contains("office-user"));
  return [
    out && n < 2 && maySend && el("button",{type:"button",className:away ? "" : "run",textContent:away ? "Datum ändern" : "Zum " + out.who,onclick:() => window.askShipping(o,k)}),
    may && n === 1 && !s.pause && !away && el("button",{type:"button",textContent:"Pause",onclick:() => book(o,k,{start:s.start,ende:null,pause:true},NAME[k]+" pausiert")}),
    may && n === 1 && s.pause && !out && el("button",{type:"button",className:"run",textContent:"Weiter",onclick:() => book(o,k,{start:s.start,ende:null},NAME[k]+" läuft wieder")}),
    may && n === 0 && !out && el("button",{type:"button",className:"run",textContent:"Start",onclick:() => book(o,k,{start:nowSeconds(),ende:null},NAME[k]+" gestartet")}),
    may && n < 2 && el("button",{type:"button",className:"ok",onclick:() => book(o,k,{start:s.start || nowSeconds(),ende:nowSeconds()},away ? "Zurück vom " + out.who : NAME[k]+" fertig gemeldet")}, icon("check"), away ? "Zurück vom " + out.who : "Fertig"),
    may && n > 0 && el("button",{type:"button",className:"quiet",textContent:"Zurücksetzen",onclick:() => book(o,k,{start:null,ende:null},NAME[k]+" zurückgesetzt")})].filter(Boolean);
}
const fact = (name, value, button) => value && el("div",{className:"fact"}, el("span",{className:"muted",textContent:name}), el("span",{className:"address",textContent:value}), button);

function renderOrder(v){
  const o = orders.find(x => x.id === currentId), office = document.body.classList.contains("office-user");
  const back = el("button",{type:"button",className:"back",onclick:() => go("list")}, icon("left"), query ? "Suche" : SCOPES.find(([s]) => s === scope)[1]);
  if (!o) return v.append(back, el("p",{textContent:"Diesen Auftrag gibt es nicht (mehr)."}));
  const has = k => route(o).includes(k), mine = $("station").value, btn = window.orderButtons?.(o) || {};
  v.append(el("div",{className:"row"}, back, el("span",{className:"grow"}),
      window.printLabel && el("button",{type:"button",title:"Etikett drucken",onclick:() => window.printLabel(o)}, icon("print"), el("span",{className:"wideonly",textContent:"Etikett drucken"})),
      btn.confirm,
      el("button",{type:"button",className:"office",textContent:"Bearbeiten",onclick:() => go("edit",o.id)})),
    el("div",{className:"title"}, el("div",{}, el("h1",{}, `${o.nr} · ${o.kunde}`, o.express && el("span",{className:"tag",textContent:"EXPRESS"})), el("div",{textContent:what(o)})),
      el("div",{className:"when" + (o.termin && o.termin < today() && !o.ausgeliefert ? " late" : "")}, el("span",{className:"sub",textContent:o.lieferart === "Abholung" ? "Abholtermin" : "Liefertermin"}),
        el("b",{textContent:fmtDate(o.termin) || "ohne Termin"}), o.termin && !o.ausgeliefert && el("span",{textContent:" " + daysText(o.termin)}))));
  if (mine && !has(mine)) v.append(el("div",{className:"late",textContent:"Dieser Auftrag läuft nicht über " + NAME[mine] + "."}));

  // On top: what is to be done now.
  const running = route(o).filter(k => stepState(o,k) === 1);
  const now = isDone(o) ? [] : mine && has(mine) && stepState(o,mine) < 2 ? [mine] : running.length ? running : [nextStep(o)].filter(Boolean);
  if (o.ausgeliefert) v.append(el("div",{className:"card now stored"}, icon("box"), el("div",{className:"grow"}, el("b",{textContent:o.lieferart === "Abholung" ? "Abgeholt" : "Ausgeliefert"}), el("div",{textContent:`${fmtTime(o.ausgeliefert.zeit)} · ${o.ausgeliefert.wer}`})), el("div",{className:"actions"}, btn.undo)));
  else if (isDone(o)) v.append(el("div",{className:"card now stored"}, icon("box"),
    el("div",{className:"grow"}, el("b",{className:o.lager?.length ? "" : "late",textContent:o.lager?.length ? "Fertig, steht in " + [...new Set(o.lager.map(r => r.ort))].join(" und ") : "Fertig, Lagerort fehlt noch"}), ...(o.lager || []).map(r => el("div",{textContent:storageText(r)}))),
    el("div",{className:"actions"}, btn.storage, btn.deliver)));
  for (const k of now) v.append(el("div",{className:"card now s" + stepState(o,k)},
    el("div",{className:"grow"}, el("b",{textContent:stationLabel(o,k)}), el("div",{}, stationInfo(o,k))), el("div",{className:"actions"}, ...stationButtons(o,k))));

  const step = k => {
    const n = stepState(o,k), buttons = now.includes(k) ? [] : stationButtons(o,k);
    const line = [el("span",{className:"dot s" + n + (isAway(o,k) ? " away" : "")}, n === 2 && icon("check")), el("b",{textContent:stationLabel(o,k)}), stationInfo(o,k)];
    if (!buttons.length) return el("div",{className:"step"}, ...line);
    const d = el("details",{className:"steps",open:openStep === k}, el("summary",{className:"step",title:"Buchen"}, ...line, icon("down")), el("div",{className:"actions"}, ...buttons));
    d.querySelector("summary").onclick = () => { openStep = d.open ? "" : k; };
    return d;
  };
  const stations = draft
    ? el("div",{className:"card"}, el("h2",{textContent:"Reihenfolge ändern"}), routeEditor(draft), el("div",{className:"row"},
        el("button",{type:"button",className:"primary",textContent:"Reihenfolge speichern",onclick:async () => {
          if (!draft.length) return say("Wähle mindestens eine Station.");
          try { await db.collection("auftraege").doc(o.id).update({route:[...draft]}); draft = null; render(); say("Reihenfolge gespeichert"); }
          catch { say("Nicht gespeichert. Prüfe Verbindung und Schreibrecht."); } }}),
        el("button",{type:"button",textContent:"Abbrechen",onclick:() => { draft = null; render(); }})))
    : fold("stations", isDone(o) ? `Stationen, alle ${route(o).length} fertig` : "Stationen", wide() || !isDone(o), ...route(o).map(step),
        el("div",{className:"row"}, office && el("button",{type:"button",textContent:"Reihenfolge ändern",onclick:() => { draft = [...route(o)]; render(); }}), btn.excel, btn.calc));

  // What the stations need to know: colours, dates, offer numbers, material.
  const extra = [
    fact("Lasertermin", fmtDate(o.lasertermin)),
    has("entgraten") && !o.entgraten_art && fact("Entgraten", "noch nicht festgelegt"), has("walzen") && !o.walzen_art && fact("Walzen", "noch nicht festgelegt"), has("kanten") && !o.kanten_art && fact("Kanten", "noch nicht festgelegt"),
    has("grundieren") && fact("Farbe Grundieren", o.grundieren_farbe || "noch nicht festgelegt"),
    has("pulvern") && fact("Farbe Pulverbeschichten", o.pulver_farbe || "noch nicht festgelegt"),
    has("verzinken") && fact("Angebotsnummer Verzinkerei", o.verzinkerei_offerte || "noch nicht erfasst", (mayBook("verzinken") || office) && window.askGalv && el("button",{type:"button",className:"quiet",textContent:o.verzinkerei_offerte ? "Ändern" : "Eingeben",onclick:() => window.askGalv(o)})),
    ...route(o).filter(k => OUTSIDE[k] && o[OUTSIDE[k].trip] && stepState(o,k) === 2).map(k => fact(OUTSIDE[k].who, `${o[OUTSIDE[k].trip].versand ? `verschickt ${fmtDate(o[OUTSIDE[k].trip].versand)}, ` : ""}zurück ${fmtTime(o.st[k].ende)}`)),
    ...route(o).filter(k => MATERIAL.includes(k) && (o.material?.[k] || stepState(o,k) === 2)).map(k => fact("Material " + NAME[k], (materialText(o.material?.[k]) || "noch nicht erfasst") + materialWeight(o.materialkosten?.[k]), mayBook(k) && window.askMaterial && el("button",{type:"button",className:"quiet",textContent:"Ändern",onclick:() => window.askMaterial(o,k)}))),
    fact("Material nachgetragen", materialText(o.material?.nachtrag))].filter(Boolean);
  const delivery = [fact("Auslieferung", o.lieferart === "Abholung" ? "Wird abgeholt" : o.lieferart),
    fact("Transport", [fmtDate(o.transport?.datum), o.transport?.bemerkung].filter(Boolean).join(", ")),
    fact("Adresse", o.adresse), fact("Kontakt", o.telefon), fact("Offerte", o.offerte)].filter(Boolean);
  const label = drawLabel(o);
  v.append(el("div",{className:"cols"},
    el("div",{className:"stackwide"}, stations,
      fold("label", "Etikett mit QR-Code", false, label, el("div",{className:"row"},
        window.printLabel && el("button",{type:"button",textContent:"Etikett drucken",onclick:() => window.printLabel(o)}),
        downloads && el("button",{type:"button",textContent:"Als Bild speichern",onclick:() => label.toBlob(async b => {
          try { await downloads.save({filename:`Etikette_${String(o.nr).replace(/[^\w-]+/g,"_")}.png`,data:b}); } catch (e) { if (e.code !== "declined") say("Speichern hat nicht geklappt."); } })})))),
    el("div",{className:"stackwide"},
      el("div",{className:"card"}, el("div",{className:"row"}, el("h2",{className:"grow",textContent:`Notizen (${o.notizen?.length || 0})`}), window.askNote && el("button",{type:"button",className:"quiet",textContent:"Hinzufügen",onclick:() => window.askNote(o)})),
        ...(o.notizen || []).map(n => el("div",{className:"entry"}, el("div",{className:"address",textContent:n.text}), el("div",{className:"muted",textContent:`${fmtTime(n.zeit)} · ${n.wer}`})))),
      extra.length > 0 && fold("extra", "Angaben für die Werkstatt", true, ...extra),
      delivery.length > 0 && fold("delivery", "Lieferung und Kontakt", wide(), ...delivery))),
    el("div",{className:"row office"}, el("button",{type:"button",className:"quiet",textContent: o.express ? "Express entfernen" : "Als Express markieren", onclick: async () => {
      try { await db.collection("auftraege").doc(o.id).update({express:!o.express}); } catch { say("Nicht gespeichert. Prüfe Verbindung und Schreibrecht."); }
    }}), el("button",{type:"button",className:"quiet late",textContent: confirmDel ? "Wirklich löschen?" : "Auftrag löschen", onclick: async () => {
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
  const o = id ? orders.find(x => x.id === id) : orders.find(x => String(x.nr).toLowerCase() === t.toLowerCase());
  if (state !== "ok") return say("Aufträge werden noch geladen. Bitte nochmals scannen.");
  if (!o) return $("station").value && $("auto").value ? result("warn","Kein Auftrag zu diesem Code gefunden.") : say("Kein Auftrag zu diesem Code gefunden.");
  if (!go("order",o.id)) return;
  // Only a scanned code books. A typed number could be a search, so it just opens the order.
  if (id && $("station").value && $("auto").value) autoBook(o);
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
  const patch = {wer:$("wer").value.trim(), start: start ? nowSeconds() : before.start || nowSeconds(), ende: start ? null : nowSeconds()};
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
  if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.target.closest?.("input,select,textarea")) $(view === "list" ? "suche" : "scan").focus({preventScroll:true});
});
$("suche").oninput = e => { query = e.target.value; if (view === "list") drawResults(); };
$("suche").onkeydown = e => {
  if (e.key !== "Enter") return;
  const text = query.trim(), code = /(?:^|#)a-[a-z0-9]{8}$/.test(text);
  if (!code && !orders.some(o => String(o.nr) === text)) return e.target.blur();
  query = e.target.value = ""; openCode(text);
};
$("neu").onclick = () => go("new");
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
window.claude?.use("downloads").then(d => { downloads = d; if (view === "order" || view === "list") render(); });
