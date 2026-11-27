// Katia LB : ouvre une session Anam en mode « audio passthrough » (Anam fait bouger les lèvres de Katia
// sur nos fichiers audio luxembourgeois ; pas d'IA, pas de micro). La clé API reste ici, côté serveur :
// variable d'environnement Netlify ANAM_API_KEY (jamais dans la page).
const AVATAR = "13d44a08-1b1b-42ce-b91b-a55ed177ad73";   // visage de Katia (Anam)
const ORIGINES = /^https:\/\/([a-z0-9-]+--)?myeloma-lu\.netlify\.app$|^http:\/\/localhost(:\d+)?$/;

function rep(code, corps) {
  return { statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(corps) };
}

async function jeton(cle, config) {
  const r = await fetch("https://api.anam.ai/v1/auth/session-token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + cle },
    body: JSON.stringify({ personaConfig: config })
  });
  let j = {}; try { j = await r.json(); } catch (e) {}
  return { ok: r.ok && !!j.sessionToken, statut: r.status, jeton: j.sessionToken, message: (j && (j.message || j.error)) || "" };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return rep(405, { erreur: "methode" });
  const origine = event.headers.origin || event.headers.Origin || "";
  if (origine && !ORIGINES.test(origine)) return rep(403, { erreur: "origine" });
  const cle = process.env.ANAM_API_KEY;
  if (!cle) return rep(500, { erreur: "cle-absente" });
  const avatar = process.env.ANAM_AVATAR_ID || AVATAR;
  const modele = process.env.ANAM_AVATAR_MODEL;
  try {
    // 1er essai : le modèle d'avatar par défaut d'Anam (ou celui de la variable ANAM_AVATAR_MODEL)
    const base = { avatarId: avatar, enableAudioPassthrough: true };
    let r = await jeton(cle, modele ? Object.assign({ avatarModel: modele }, base) : base);
    // 2e essai : le modèle cité dans la documentation d'Anam pour le passthrough
    if (!r.ok && !modele && r.statut !== 401 && r.statut !== 403) r = await jeton(cle, Object.assign({ avatarModel: "cara-4.1-express" }, base));
    if (!r.ok) { console.log("anam-lb : refus Anam " + r.statut + " " + r.message); return rep(502, { erreur: "anam", statut: r.statut, message: String(r.message).slice(0, 200) }); }
    return rep(200, { sessionToken: r.jeton });
  } catch (e) {
    console.log("anam-lb : Anam injoignable"); return rep(502, { erreur: "reseau" });
  }
};
