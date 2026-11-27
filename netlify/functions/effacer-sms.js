// Katia 26 : chaque heure, efface de l'historique Twilio les SMS déjà envoyés (numéro + texte).
// Ainsi, aucun numéro n'est conservé, ni chez nous, ni chez Twilio. Ne garde rien et n'écrit jamais de numéro dans les journaux.
// Le compte Twilio doit servir uniquement à Katia (tous les SMS terminés du compte sont effacés).
const FINIS = new Set(["sent", "delivered", "undelivered", "failed", "canceled", "read", "received"]);

async function handler() {
  const { TWILIO_SID, TWILIO_TOKEN } = process.env;
  if (!TWILIO_SID || !TWILIO_TOKEN) return { statusCode: 200, body: "non configuré" };
  const auth = "Basic " + Buffer.from(TWILIO_SID + ":" + TWILIO_TOKEN).toString("base64");
  const base = "https://api.twilio.com";
  let page = "/2010-04-01/Accounts/" + encodeURIComponent(TWILIO_SID) + "/Messages.json?PageSize=200", effaces = 0, erreurs = 0, tours = 0;
  const aEffacer = [];
  while (page && tours++ < 20) {
    const r = await fetch(base + page, { headers: { Authorization: auth } });
    if (!r.ok) { console.log("effacer-sms : liste refusée " + r.status); return { statusCode: 502, body: "liste" }; }
    const j = await r.json();
    (j.messages || []).forEach(m => { if (FINIS.has(m.status) && /^(SM|MM)[0-9a-f]{32}$/.test(m.sid || "")) aEffacer.push(m.sid); });
    page = j.next_page_uri || null;
  }
  for (const sid of aEffacer) {
    try {
      const r = await fetch(base + "/2010-04-01/Accounts/" + encodeURIComponent(TWILIO_SID) + "/Messages/" + sid + ".json", { method: "DELETE", headers: { Authorization: auth } });
      if (r.ok || r.status === 404) effaces++; else erreurs++;
    } catch (e) { erreurs++; }
  }
  console.log("effacer-sms : " + effaces + " SMS effacé(s), " + erreurs + " erreur(s)");
  return { statusCode: 200, body: JSON.stringify({ effaces, erreurs }) };
}
module.exports = { handler };
