// Katia 26 : programme UN SMS la veille de la consultation (10 h, heure de Luxembourg = Bruxelles), avec le lien vers les questions.
// Les clés Twilio sont dans les variables d'environnement Netlify (jamais dans la page) :
//   TWILIO_SID, TWILIO_TOKEN, TWILIO_SERVICE (Messaging Service, obligatoire pour programmer un SMS)
// Le numéro n'est ni enregistré ni écrit dans les journaux : il est seulement transmis à Twilio.

const ZONE = "Europe/Luxembourg";
const MIN_MS = 16 * 60000;            // Twilio : au moins 15 minutes à l'avance
const MAX_MS = 35 * 86400000 - 3600000; // Twilio : au plus 35 jours (marge d'une heure)

function rep(code, corps) {
  return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(corps) };
}

// heure locale de Bruxelles → instant UTC (gère l'heure d'été)
function decalage(instant) {
  const p = {};
  new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(instant)).forEach(x => { p[x.type] = x.value; });
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - instant;
}
function bruxelles(a, m, j, h) {
  const g = Date.UTC(a, m - 1, j, h, 0, 0);
  let t = g - decalage(g);
  t = g - decalage(t);
  return t;
}
function jourBruxelles(instant) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instant));
}

function numero(t) {
  t = String(t || "").replace(/[\s.\-\/()]/g, "");
  if (/^00\d+$/.test(t)) t = "+" + t.slice(2);
  else if (/^6\d{8}$/.test(t)) t = "+352" + t;   // Luxembourg : 621 123 456
  else if (/^0\d{8,9}$/.test(t)) t = "+32" + t.slice(1);
  return /^\+\d{8,15}$/.test(t) ? t : null;
}

// calcule le moment d'envoi ; renvoie { envoi } ou { erreur }
function moment(date, maintenant) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
  if (!m) return { erreur: "date" };
  const a = +m[1], mo = +m[2], j = +m[3];
  const debutConsult = bruxelles(a, mo, j, 0);
  if (isNaN(debutConsult) || jourBruxelles(debutConsult) !== date) return { erreur: "date" };
  if (debutConsult - maintenant < MIN_MS) return { erreur: "date-passee" };   // aujourd'hui, ou déjà passée
  let envoi = bruxelles(a, mo, j - 1, 10);                                    // la veille à 10 h
  if (envoi - maintenant < MIN_MS) return { envoi: maintenant, immediat: true };   // veille déjà entamée : le SMS part tout de suite (Katia 27.4)
  if (envoi - maintenant > MAX_MS) return { erreur: "trop-loin" };
  return { envoi };
}

function texte(date, envoi, site, lang) {
  const auj = jourBruxelles(envoi) === date;
  if (lang === "pt") {
    // texte sans « ã » ni « á » : il reste en alphabet SMS standard (1 seul SMS au lieu de 2)
    const quand = auj ? "hoje" : "a " + date.slice(8, 10) + "/" + date.slice(5, 7);
    return "Bom dia, aqui é a Katia. A sua consulta é " + quand + ". As suas perguntas para o médico: " + site + "/pt/?veille=1";
  }
  return "Guten Tag, hier ist Katia. Ihr Arzttermin ist " + (auj ? "heute" : "morgen") + ". Ihre Fragen für den Arzt: " + site + "/de/?veille=1";
}

async function handler(event) {
  if (event.httpMethod !== "POST") return rep(405, { erreur: "methode" });
  // Katia 27.5 : espaces ou retours à la ligne invisibles autour des valeurs collées dans Netlify → retirés
  const net = v => String(v || "").replace(/[\s\u200b\u00a0"']/g, "");
  const TWILIO_SID = net(process.env.TWILIO_SID), TWILIO_TOKEN = net(process.env.TWILIO_TOKEN), TWILIO_SERVICE = net(process.env.TWILIO_SERVICE);
  const diag = { sid: /^AC[0-9a-f]{32}$/.test(TWILIO_SID), token: TWILIO_TOKEN.length === 32 && /^[0-9a-f]+$/.test(TWILIO_TOKEN), service: /^MG[0-9a-f]{32}$/.test(TWILIO_SERVICE) };   // jamais les valeurs elles-mêmes
  if (!TWILIO_SID || !TWILIO_TOKEN || !TWILIO_SERVICE) return rep(503, { erreur: "non-configure" });
  let d;
  try { d = JSON.parse(event.body || "{}"); } catch (e) { return rep(400, { erreur: "requete" }); }
  if (!d || typeof d !== "object" || String(event.body || "").length > 500) return rep(400, { erreur: "requete" });
  const auth = "Basic " + Buffer.from(TWILIO_SID + ":" + TWILIO_TOKEN).toString("base64");
  const base = "https://api.twilio.com/2010-04-01/Accounts/" + encodeURIComponent(TWILIO_SID) + "/Messages";
  // annuler un SMS programmé (la page ne garde que sa référence, jamais le numéro)
  async function annuler(sid) {
    const r = await fetch(base + "/" + sid + ".json", { method: "POST", headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" }, body: "Status=canceled" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) console.log("rappel-sms : annulation refusée " + r.status + " code " + (j && j.code));
    return r.ok;
  }
  const SID = /^SM[0-9a-f]{32}$/;
  if (d.annuler !== undefined) {
    if (!SID.test(String(d.annuler))) return rep(400, { erreur: "reference" });
    try { return (await annuler(d.annuler)) ? rep(200, { ok: true, annule: true }) : rep(502, { erreur: "annulation" }); }
    catch (e) { return rep(502, { erreur: "twilio" }); }
  }
  const tel = numero(d.tel);
  if (!tel) return rep(400, { erreur: "numero-invalide" });
  const mo = moment(d.date, Date.now());
  if (mo.erreur) return rep(400, { erreur: mo.erreur });
  // adresse neutre pour le lien du SMS (sans le nom de la maladie) : variable LIEN_SITE dans Netlify
  const site = (process.env.LIEN_SITE || process.env.URL || "https://myeloma-lu.netlify.app").replace(/\/$/, "");
  const corps = new URLSearchParams({ To: tel, MessagingServiceSid: TWILIO_SERVICE, Body: texte(d.date, mo.envoi, site, d.lang === "pt" ? "pt" : "de") });
  if (!mo.immediat) { corps.set("ScheduleType", "fixed"); corps.set("SendAt", new Date(mo.envoi).toISOString().replace(/\.\d{3}Z$/, "Z")); }
  let r, j = {};
  try {
    r = await fetch(base + ".json", {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: corps.toString()
    });
    j = await r.json().catch(() => ({}));
  } catch (e) {
    console.log("rappel-sms : Twilio injoignable");
    return rep(502, { erreur: "twilio" });
  }
  if (!r.ok) {
    const c = j && j.code;
    console.log("rappel-sms : refus Twilio " + r.status + " code " + c + " | " + String((j && j.message) || "").replace(/\+?\d{6,}/g, "…") + " | formats " + JSON.stringify(diag));   // jamais le numéro
    if (c === 21608) return rep(400, { erreur: "numero-non-verifie", code: c });
    if (c === 21211 || c === 21614) return rep(400, { erreur: "numero-invalide", code: c });
    return rep(502, { erreur: "twilio", code: c, detail: String((j && j.message) || "").replace(/\+?\d{6,}/g, "…").slice(0, 160), formats: diag });
  }
  console.log("rappel-sms : SMS " + (mo.immediat ? "envoyé tout de suite" : "programmé pour " + new Date(mo.envoi).toISOString()));
  // nouvelle date : l'ancien SMS est annulé (seulement une fois le nouveau bien programmé)
  let remplace = false;
  if (d.remplace !== undefined && SID.test(String(d.remplace))) { try { remplace = await annuler(d.remplace); } catch (e) {} }
  return rep(200, { ok: true, envoi: new Date(mo.envoi).toISOString(), immediat: !!mo.immediat, sid: !mo.immediat && SID.test(String(j.sid || "")) ? j.sid : null, remplace });
}

module.exports = { handler, _test: { numero, moment, texte, bruxelles } };
