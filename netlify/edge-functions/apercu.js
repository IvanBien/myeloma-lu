// Katia 27 : aperçu WhatsApp personnalisé. Quand le lien contient ?pour=Sophie&de=Didier,
// le titre de la carte devient « Sophie, Didier lädt dich ein, Katia zu entdecken ». En cas de problème, la page part telle quelle.
const INTERDITS = "arsch arschloch fotze hure schlampe wichser hurensohn scheisse schwuchtel trottel depp merda puta caralho cona foda fodase cabrao paneleiro preto idiota estupido burro kut lul eikel klootzak hoer slet trut kanker kankerlijer tering tyfus mongool flikker neger idioot debiel sukkel con conne connard connasse salope salaud pute putain merde encule enculer bite couille couilles cul nique niquer batard pd pede tapette gouine negre bougnoule nazi hitler fdp ntm fuck shit bitch dick idiot debile abruti cretin".split(" ");
export function prenomPropre(s) {
  s = String(s || "").normalize("NFC").replace(/[^A-Za-zÀ-ÖØ-öø-ÿ' -]/g, "").replace(/\s+/g, " ").replace(/-+/g, "-").replace(/^[ '-]+|[ '-]+$/g, "").slice(0, 25).replace(/[ '-]+$/, "");
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ]{2}/.test(s) || s.split(" ").length > 3) return "";
  const mots = s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[ '-]+/);
  if (mots.some((m) => INTERDITS.includes(m))) return "";
  return s.toLowerCase().replace(/(^|[ -])([a-zà-öø-ÿ])/g, (a, b, c) => b + c.toUpperCase());
}
export function personnaliser(html, pour, de, lang) {
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const pt = lang === "pt";
  const titre = esc(pt ? (de ? `${pour}, ${de} convida-te a conhecer a Katia` : `${pour}, conhece a Katia`) : (de ? `${pour}, ${de} lädt dich ein, Katia zu entdecken` : `${pour}, entdecke Katia`));
  const desc = esc(pt ? (de ? "A Katia recebe-te pelo teu nome: acompanha pessoas com mieloma no seu dia a dia." : "A Katia recebe-te pelo teu nome: a demonstração do avatar que acompanha os doentes com mieloma.") : de ? "Katia begrüßt dich mit deinem Vornamen: sie begleitet Menschen mit Myelom in ihrem Alltag." : "Katia begrüßt dich mit deinem Vornamen: die Vorführung des Avatars, der Patienten mit Myelom begleitet.");
  return html
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${titre}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${desc}$2`)
    .replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${titre}$2`)
    .replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${desc}$2`);
}
export default async (request, context) => {
  const url = new URL(request.url);
  const pour = prenomPropre(url.searchParams.get("pour"));
  if (!pour) return;
  let de = prenomPropre(url.searchParams.get("de"));
  if (de && de.toLowerCase() === pour.toLowerCase()) de = "";
  const res = await context.next();
  try {
    if (!(res.headers.get("content-type") || "").includes("text/html")) return res;
    const html = personnaliser(await res.text(), pour, de, url.pathname.startsWith("/pt") ? "pt" : "de");
    const h = new Headers(res.headers); h.delete("content-length"); h.delete("etag");
    return new Response(html, { status: res.status, headers: h });
  } catch (e) {
    return context.next();
  }
};
export const config = { path: ["/de/", "/de/index.html", "/pt/", "/pt/index.html"] };
