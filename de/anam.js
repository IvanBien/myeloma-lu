/* =====================================================================
   ADAPTATEUR ANAM – KATIA (moteur repris de Luna Anam 19)
   La page Katia a été écrite pour D-ID. Ce module recrée l'objet window.DID_AGENTS_API
   qu'elle attend (événements « connection » et « agentActivity », commande speak), en parlant à Anam :
   - session ouverte comme le widget officiel d'Anam (domaine autorisé dans Anam, sans clé API) ;
   - l'IA ne fait que reconnaître la question : elle dit une courte phrase et appelle l'outil client « katia »
     (lien = q/E-01, r/R-ALERTE, c/OUI…) ; la page fait dire la réponse validée mot pour mot (client.talk) ;
   - ce que la personne dit est transmis à la page (bulle « Katia réfléchit », point du jour, carnet).
   ===================================================================== */
// SDK Anam : on essaie la version la plus récente connue, puis on retombe sur celle qui marchait hier soir
var SDK_VERSIONS = ["4.29.2", "4.29.1"], createClient, AnamEvent, SDK_VERSION = "";
// MODE PROEF (?proef=1) : test de la page sans Anam (aucun crédit) — voir proefSdk() en bas du fichier
var PROEF = /[?&]proef=1\b/.test(location.search);
if (PROEF) { var P = proefSdk(); createClient = P.createClient; AnamEvent = P.AnamEvent; SDK_VERSION = "PROEF (ohne Anam)"; }
for (var iv = 0; iv < SDK_VERSIONS.length && !createClient; iv++) {
  try { var mod = await import("https://cdn.jsdelivr.net/npm/@anam-ai/js-sdk@" + SDK_VERSIONS[iv] + "/+esm"); createClient = mod.createClient; AnamEvent = mod.AnamEvent; SDK_VERSION = SDK_VERSIONS[iv]; } catch (e) {}
}

// Identifiant de la persona Katia dans Anam (on peut aussi le donner dans l'adresse : ?persona=...)
var PERSONA_KATIA = "0762a671-f644-4ef0-9cab-ecda3a6dbc5d";   // persona Katia DE (Anam)
var AGENT = new URLSearchParams(location.search).get("persona") || PERSONA_KATIA;
var BASE = "https://lab.anam.ai";

function noter(x) { try { if (window.__lunaNoter) window.__lunaNoter(x); } catch (e) {} }

function demarrer() {
  if (window.__anamLance) return; window.__anamLance = true;
  var h = {}, client = null, parle = false, connecte = false;
  var dernierMorceau = 0, dernierSon = 0, finEstimee = 0;
  function emettre(n, s) { (h[n] || []).forEach(function (fn) { try { fn({ state: s }); } catch (e) { noter("ERREUR adaptateur | " + e.message); } }); }
  function sourde() { try { return !!(window.__lunaSourde && window.__lunaSourde()); } catch (e) { return false; } }

  /* --- détection de la parole de Katia : énergie du son reçu, avec une estimation par la longueur du texte en secours --- */
  var ctx = null, analyseur = null, tampon = null, sonVu = false, dits = {}, dernierTalk = 0;
  try { ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.resume) ctx.resume(); } catch (e) { ctx = null; }
  function brancherSon(flux) {
    if (!ctx || analyseur) return;
    try {
      var src = ctx.createMediaStreamSource(flux); analyseur = ctx.createAnalyser(); analyseur.fftSize = 1024;
      tampon = new Float32Array(analyseur.fftSize); src.connect(analyseur);
      noter("ANAM | analyse du son de la voix branchée");
    } catch (e) { noter("ANAM | analyse du son impossible : " + e.message); }
  }
  function niveau() {
    if (!analyseur || (ctx.state && ctx.state !== "running")) { if (ctx && ctx.resume) ctx.resume(); return 0; }
    analyseur.getFloatTimeDomainData(tampon);
    var s = 0; for (var i = 0; i < tampon.length; i++) s += tampon[i] * tampon[i];
    return Math.sqrt(s / tampon.length);
  }
  function commencer() { if (!parle) { parle = true; emettre("agentActivity", "talking"); } }
  // Fin de parole = Anam a clos le message (historique) ET le son est retombé.
  var attenteFin = 0, niveauMax = 0;
  setInterval(function () {
    var t = Date.now(), n = niveau(); if (n > niveauMax) niveauMax = n;
    if (n > 0.01) { dernierSon = t; if (!sonVu) { sonVu = true; noter("ANAM | voix détectée dans le son"); } commencer(); }
    if (!parle) return;
    var actif = Math.max(dernierSon, dernierMorceau, dernierTalk);
    var calme = sonVu ? (!attenteFin && t - dernierSon > 500 && t - dernierMorceau > 500) || t - actif > 4000
                      : (!attenteFin && t - dernierMorceau > 900) || t > finEstimee + 3000;
    if (calme) { attenteFin = 0; parle = false; emettre("agentActivity", "idle"); if (protege && Date.now() - dernierTalk > 1200) libérer(); }
  }, 100);
  function estimer(texte) { finEstimee = Math.max(finEstimee, Date.now()) + (texte || "").length / 14 * 1000; }

  // Pendant une phrase dite par la page (reprise après vidéo, relance), un « d'accord » ou un « oui » de la personne
  // la coupait après un mot. On rend le micro muet le temps de cette phrase, puis on le rouvre.
  var protegerOK = new URLSearchParams(location.search).get("proteger") !== "0", finProtection = null, protege = false;
  function micMuet(muet) {
    var fait = false;
    try { if (client && typeof client.muteInputAudio === "function") { if (muet) client.muteInputAudio(); else client.unmuteInputAudio(); fait = true; } } catch (e) {}
    if (!fait) { try { (window.__pcs || []).forEach(function (pc) { pc.getSenders().forEach(function (s) { if (s.track && s.track.kind === "audio") s.track.enabled = !muet; }); }); } catch (e) {} }
  }
  function proteger(texte) {
    if (!protegerOK) return;
    clearTimeout(finProtection);
    if (!protege) { protege = true; micMuet(true); noter("PROTECTION | micro muet pendant la phrase de la page"); }
    finProtection = setTimeout(libérer, Math.min(60000, 2500 + (texte || "").length / 14 * 1000));
  }
  window.__katiaStop = function () {   // Katia 26.6 : le bouton « Stop » : Katia se tait, le micro se rouvre
    try { if (client && client.interruptPersona) client.interruptPersona(); } catch (e) {}
    libérer(); window.__katiaMuet = Date.now() + 1500;
  };
  function libérer() { clearTimeout(finProtection); if (!protege) return; protege = false; micMuet(false); noter("PROTECTION | micro rouvert"); }

  window.DID_AGENTS_API = {
    events: { on: function (n, fn) { (h[n] = h[n] || []).push(fn); } },
    functions: {
      speak: function (o) {
        var t = (o && o.input) || "";
        // la courte phrase d'accord de l'IA (« Bonne question… ») est dite par la page, juste avant la réponse validée
        if (accordPage && Date.now() - accordPage.quand < 2500 && !window.__katiaSansAccord) { t = accordPage.dit + " " + t; } accordPage = null; window.__katiaSansAccord = false;
        if (!client) { noter("ERREUR | Anam pas encore connecté"); return Promise.reject(new Error("non connecté")); }
        attenteFin += 1; estimer(t); dits[t.trim()] = true; dernierTalk = Date.now();
        noter("DIT par la page | " + t.slice(0, 80)); talkST = true; nTalkPage++; texteTalkPage = t; proteger(t);
        try { if (window.__lunaSousTitre) window.__lunaSousTitre(t, "nouveau"); } catch (e) {}
        // Anam refuse parfois la commande (« Failed to send talk command ») : on réessaie jusqu'à 3 fois
        function essayer(n) {
          return Promise.resolve().then(function () { return client.talk(t); }).catch(function (e) {
            noter("ERREUR talk (essai " + n + ") | " + (e && e.message));
            if (n >= 3) throw e;
            return new Promise(function (ok) { setTimeout(ok, 700); }).then(function () { noter("TALK nouvel essai " + (n + 1)); return essayer(n + 1); });
          });
        }
        return essayer(1);
      }
    },
    anam: true
  };

  // Le navigateur met parfois la vidéo en pause (Android) : on la relance aussitôt
  setInterval(function () {
    var v = document.getElementById("anam-video");
    if (v && connecte && v.paused) { var p = v.play(); if (Date.now() - (window.__vidLog || 0) > 10000) { window.__vidLog = Date.now(); noter("VIDÉO relancée (elle était en pause)"); } if (p && p.catch) p.catch(function (e) { noter("VIDÉO relance refusée | " + e.message); }); }
  }, 1000);
  // État toutes les 10 s (les 2 premières minutes)
  var debut = Date.now(), dernierTemps = -1;
  var veille = setInterval(function () {
    var v = document.getElementById("anam-video"), tv = v ? v.currentTime : -1;
    noter("ÉTAT | vidéo " + (v ? (tv > dernierTemps ? "avance" : "FIGÉE") + " (" + tv.toFixed(1) + " s, prête " + v.readyState + (v.paused ? ", en pause" : "") + ")" : "absente") +
      " | son max " + niveauMax.toFixed(3) + " | audio " + (ctx ? ctx.state : "aucun") + " | parle " + parle);
    dernierTemps = tv; niveauMax = 0;
    (window.__pcs || []).forEach(function (pc, i) {
      try {
        pc.getStats().then(function (st) {
          var vid = "", aud = "";
          st.forEach(function (r) {
            if (r.type === "inbound-rtp" && r.kind === "video") vid = "images reçues " + (r.framesReceived || 0) + ", décodées " + (r.framesDecoded || 0) + ", " + Math.round((r.bytesReceived || 0) / 1024) + " Ko";
            if (r.type === "inbound-rtp" && r.kind === "audio") aud = "son " + Math.round((r.bytesReceived || 0) / 1024) + " Ko";
          });
          noter("RÉSEAU " + i + " | " + pc.connectionState + "/" + pc.iceConnectionState + " | " + (vid || "pas de flux vidéo") + " | " + (aud || "pas de flux son"));
        });
      } catch (e) {}
    });
    if (Date.now() - debut > 120000) clearInterval(veille);
  }, 10000);
  window.addEventListener("error", function (e) { noter("ERREUR JS | " + (e && e.message) + " | " + (e && e.filename || "").split("/").pop() + ":" + (e && e.lineno)); });
  window.addEventListener("unhandledrejection", function (e) { noter("ERREUR promesse | " + (e && e.reason && (e.reason.message || e.reason))); });

  var nTalkPage = 0, texteTalkPage = "";   // Katia 27.1 : pour ne jamais couper une phrase dite par la page
  var coupeMuet = false, accordPage = null, derniereQuestion = "", sansVoix = null, dernierCoupe = 0, talkST = false, nouveauST = true, tQuestion = 0, delaiNote = false, alarme = null;
  var reponseEnCours = "", outilCeTour = false, dejaParle = false, dejaQuestion = false;
  window.__lunaAttendReponse = function () { return !!tQuestion && !delaiNote && Date.now() - tQuestion < 20000 && !sourde(); };

  function couperSiSourde(quoi) {   // pendant une vidéo ou un test, Luna ne doit pas répondre au son de la vidéo
    if (!sourde() || Date.now() - dernierTalk < 1500) return false;
    if (Date.now() - dernierCoupe > 1000) {
      dernierCoupe = Date.now();
      if (Date.now() - (window.__sourdeLog || 0) > 5000) { window.__sourdeLog = Date.now(); noter("SOURDE | " + quoi + " coupée pendant la vidéo ou le test"); }
      try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {}
    }
    return true;
  }

  noter("SDK Anam " + (SDK_VERSION || "INTROUVABLE"));
  if (/^COLLER_ICI/.test(AGENT)) { noter("ANAM ERREUR | identifiant de la persona Katia manquant (anam.js, ou ?persona=… dans l'adresse)"); emettre("connection", "fail"); return; }
  emettre("connection", "connecting");
  (PROEF ? Promise.resolve({ sessionToken: "proef" }) : fetch(BASE + "/v1/auth/widget", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agentId: AGENT }) })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }))
    .then(function (j) {
      if (!j.sessionToken) throw new Error("pas de jeton de session");
      client = createClient(j.sessionToken, { api: { baseUrl: BASE } });
      client.addListener(AnamEvent.SESSION_READY, function (id) { noter("ANAM session prête | " + id); });
      client.addListener(AnamEvent.CONNECTION_ESTABLISHED, function () { noter("ANAM connexion établie"); });
      client.addListener(AnamEvent.VIDEO_PLAY_STARTED, function () {
        connecte = true; emettre("connection", "connected");
      });
      client.addListener(AnamEvent.AUDIO_STREAM_STARTED, function (flux) { brancherSon(flux); });
      client.addListener(AnamEvent.CONNECTION_CLOSED, function (raison, details) {
        noter("ANAM connexion fermée | " + raison + (details ? " | " + details : ""));
        emettre("connection", connecte ? "disconnected" : "fail");
      });
      client.addListener(AnamEvent.MIC_PERMISSION_DENIED, function (e) { noter("MICRO refusé | " + e); });
      client.addListener(AnamEvent.MIC_PERMISSION_GRANTED, function () { noter("MICRO ouvert (Anam)"); });
      client.addListener(AnamEvent.SERVER_WARNING, function (m) { noter("ANAM avertissement | " + m); });
      client.addListener(AnamEvent.TALK_STREAM_INTERRUPTED, function () { noter("ANAM parole interrompue"); });
      client.addListener(AnamEvent.MESSAGE_STREAM_EVENT_RECEIVED, function (ev) {
        if (!ev || ev.role !== "persona") return;
        var dePage = texteTalkPage && ev.content && texteTalkPage.indexOf(String(ev.content).trim().slice(0, 40)) >= 0;
        if (window.__katiaMuet && Date.now() < window.__katiaMuet && !talkST && !dePage) {   // la page note ce que la personne dicte : l'IA se tait
          if (!coupeMuet) { coupeMuet = true; noter("NOTES | l'IA voulait répondre elle-même : coupée"); try { client.interruptPersona(); } catch (e) {} }
          return;
        }
        if (couperSiSourde("réponse de Katia")) return;
        if (!attenteFin) attenteFin = 1;
        dernierMorceau = Date.now(); dejaParle = true; commencer(); if (!talkST) { clearTimeout(alarme); clearTimeout(sansVoix); window.__katiaIA = Date.now(); }
        if (!talkST && tQuestion && !delaiNote) { delaiNote = true; noter("DÉLAI | Katia commence à répondre " + ((Date.now() - tQuestion) / 1000).toFixed(1) + " s après la question"); } if (!sonVu && Date.now() - dernierTalk > 4000) estimer(ev.content);
        if (!talkST) { try { if (window.__lunaSousTitre) window.__lunaSousTitre(ev.content || "", nouveauST ? "nouveau" : "suite"); } catch (e) {} nouveauST = false; }
      });
      client.addListener(AnamEvent.MESSAGE_HISTORY_UPDATED, function (messages) {
        var m = messages && messages[messages.length - 1]; if (!m) return;
        if (m.role === "user") {
          derniereQuestion = m.content || ""; window.__katiaDerniere = derniereQuestion; noter("ANAM utilisateur | " + m.content); nouveauST = true; tQuestion = Date.now(); delaiNote = false; dejaQuestion = true; reponseEnCours = ""; outilCeTour = false;
          try { if (window.__katiaGeste) window.__katiaGeste(); } catch (e) {}   // parler compte comme une activité (pas de pause pendant qu'on attend la réponse)
          clearTimeout(alarme); alarme = setTimeout(function () { if (!delaiNote && !sourde()) { noter("ALERTE | toujours pas de réponse 8 s après la question"); try { secours(); } catch (e) { noter("ERREUR secours | " + e.message); } } }, 8000);
          try { if (window.__lunaQuestion) window.__lunaQuestion(m.content || ""); } catch (e) {}
          // transmis à la page comme une phrase entendue par D-ID : bulle « Katia réfléchit », point du jour, carnet
          try { if (window.__emma && window.__emma.julie) window.__emma.julie.phrase('{"event":"speech.phrase","DisplayText":' + JSON.stringify(String(m.content || "")) + '}'); } catch (e) { noter("ERREUR phrase | " + e.message); }
          try {
            var pcO = window.__emma && window.__emma.julie && window.__emma.julie.propositionEnCours(), repO = String(m.content || "").toLowerCase().replace(/^\s*(äh|ähm|eh|ah|oh|also|und|na|nun)\b[ ,]*/, "").trim();
            if (pcO && repO.length < 40 && /^(ja|jawohl|ja gerne?|ja bitte|gerne?|einverstanden|ok(ay)?|nat(ü|u)rlich|sicher|klar|warum nicht|machen sie|mach ruhig|bitte|prima|perfekt|sehr gerne?|das m(ö|o)chte ich|gut|ist gut|zeig|zeigen sie|absolut|super|sehr gut|in ordnung|genau)\b/.test(repO)) {
              var tO = tQuestion;
              setTimeout(function () {
                if (tQuestion !== tO || outilCeTour) return;   // l'IA a répondu, ou la personne a parlé à nouveau
                outilCeTour = "c/OUI(page)";
                noter("CORRIGÉ | « oui » à la proposition « " + pcO + " » sans réponse de l'IA après 3 s : accepté par la page");
                window.__katiaIA = Date.now(); clearTimeout(alarme); delaiNote = true;
                try { window.__emma.analyser("[Sehr gerne.](https://katia.local/c/OUI)", "ws"); } catch (e) { noter("ERREUR oui | " + e.message); }
                clearTimeout(sansVoix);
                if (!parle) { accordPage = { dit: "Sehr gerne.", quand: Date.now() }; emettre("agentActivity", "talking"); setTimeout(function () { if (parle) return; emettre("agentActivity", "idle"); }, 60); }
              }, 3000);
            }
          } catch (e) {}
          window.__katiaMuet = 0;   // NL 1.3 : une nouvelle phrase de la personne : l'IA peut de nouveau répondre (sauf si la page la note, ci-dessous)
          try { var nT0 = nTalkPage; if (window.__katiaUtil && window.__katiaUtil(m.content || "")) { outilCeTour = "page/NOTES"; window.__katiaMuet = Date.now() + 9000; coupeMuet = false; if (nTalkPage === nT0) talkST = false; } } catch (e) { noter("ERREUR notes | " + e.message); }
          if (parle && !sonVu) { parle = false; finEstimee = 0; emettre("agentActivity", "idle"); }
        } else {
          attenteFin = Math.max(0, attenteFin - 1); talkST = false; nouveauST = true;
          var c = (m.content || "").trim();
          noter("ANAM Katia a dit" + (m.interrupted ? " (coupée)" : "") + " | " + c.slice(0, 160));
          if (c && !dits[c] && !sourde()) { try { if (window.__lunaTexte) window.__lunaTexte(c); } catch (e) {} }
        }
      });
      function surOutil(ev) {
        var a = (ev && ev.arguments) || {}, media = a.media || a.code || a.nom || "";
        if ((ev && ev.toolName) === "katia") {
          var lien = String(a.lien || a.code || "").trim().replace(/^https?:\/\/katia\.local\//, "").replace(/^\/+/, ""), dit = String(a.dit || "").trim();
          // un seul appel par message : l'IA en envoie parfois un second (ex. symptômes → B-01 puis B-03)
          // un seul appel par message, sauf si le premier était « hors sujet » ou « accueil » : l'IA se corrige parfois elle-même (ex. « oui, pourquoi pas » → hors sujet, puis OUI)
          if (outilCeTour && !/^r\/R-(HORS|ACCUEIL)$/.test(outilCeTour)) { noter("ANAM outil ignoré (2e appel pour le même message) | " + lien + " | « " + dit + " »"); return; }
          if (outilCeTour) { noter("ANAM 2e appel accepté (le 1er était " + outilCeTour + ")"); try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {} }
          outilCeTour = lien;
          // « oui » / « non » à une proposition de Katia : l'IA ne voit pas toujours la proposition (dite par la page) et répond « hors sujet »
          try {
            var pc = window.__emma && window.__emma.julie && window.__emma.julie.propositionEnCours();
            var rep = String(derniereQuestion || "").toLowerCase().replace(/^(\s*(äh|ähm|eh|ah|oh|also|und|na|nun|gut)\b[ ,]*)+/, "");
            // Katia 26.5 : un « oui » / « non » court et sans autre question compte aussi quand l'IA choisit une autre case (ex. « Ah oui, tout à fait » → N-NOTER)
            var court = rep.length < 40 && !/\?|\baber\b|\bwie\b|warum|\bwas\b|wann|welche/.test(rep);
            if (pc && (/^r\/R-(HORS|ACCUEIL)$/.test(lien) || (court && !/^c\/(OUI|NON)$/.test(lien) && !/^r\/R-(ALERTE|EI)$/.test(lien)))) {
              var oui = /^(ja|jawohl|ja gerne?|ja bitte|gerne?|einverstanden|ok(ay)?|nat(ü|u)rlich|sicher|klar|warum nicht|machen sie|mach ruhig|bitte|prima|perfekt|sehr gerne?|das m(ö|o)chte ich|gut|ist gut|zeig|zeigen sie|absolut|super|sehr gut|in ordnung|genau)\b/.test(rep);
              var non = !oui && /^(nein|nee|nicht jetzt|sp(ä|a)ter|jetzt nicht|nicht n(ö|o)tig|nein danke|brauche ich nicht)\b/.test(rep);
              if (oui || non) {
                noter("CORRIGÉ | réponse à la proposition « " + pc + " » : l'IA avait choisi " + lien + " → " + (oui ? "c/OUI" : "c/NON"));
                try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {}
                lien = oui ? "c/OUI" : "c/NON"; dit = oui ? "Sehr gerne." : "Sehr gut.";
              }
            }
          } catch (e) {}
          noter("ANAM outil | katia | " + lien + " | « " + dit + " »" + (tQuestion ? " | " + ((Date.now() - tQuestion) / 1000).toFixed(1) + " s après la question" : ""));
          // question pratique sur un outil de Katia (carnet, rappels, partage…) : Katia répond avec ses propres mots, la page ne fait rien dire
          // (la proposition en attente reste ouverte : un « oui » ensuite l'accepte normalement)
          // Katia 19 : la page corrige les erreurs connues de l'IA
          try {
            var qx = String(derniereQuestion || "").toLowerCase(), avant = lien;
            var demandeSens = /(nicht (richtig )?verstanden|was ist das|was ist (ein |eine |der |die |das )?|was bedeutet|bedeutet|hei(ß|ss)t|erkl(ä|a)r|mit anderen worten)/.test(qx);
            var GLOS = [["G-MGUS", /[cgk]amm?a ?p|[cgk]amm?o|gamma|mgus|unklarer signifikanz|unbestimmter signifikanz/], ["G-INDOLENT", /schwelend|indolent|smold|asymptomati/], ["G-PLASMOCYTOME", /plasmozytom|plasmocytom/], ["G-CRAB", /\bcrab\b|\bkrab\b|kriterien/],
                        ["G-BISPHOS", /bis?fos|bis?phos/], ["G-ANEMIE", /blutarmut|an(ä|a)mie/], ["G-ANTICORPS", /antik(ö|o)rper|immunglobul|immunoglobul/]];
            if (lien === "r/R-HORS" || lien === "r/R-ACCUEIL" || /^q\/G-/.test(lien) || (demandeSens && /^q\/(A-0[1-4]|E-09)$/.test(lien))) {
              for (var g = 0; g < GLOS.length; g++) if (GLOS[g][1].test(qx)) { lien = "q/" + GLOS[g][0]; dit = "Gute Frage, ich erkläre es Ihnen."; break; }
            }
            if (/(andere|zweite|n(ä|a)chste|neue|noch eine)\s+((ü|u)bung|technik)|noch eine[ns]?\s*\??$|eine andere\s*\??$/.test(qx) && window.__emma && window.__emma.julie && window.__emma.julie.exoSuivant) {
              noter("CORRIGÉ | « un autre exercice » : l'IA avait choisi " + lien + " → exercice suivant");
              try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {}
              outilCeTour = "page/EXO"; window.__emma.julie.exoSuivant("voix"); return;
            }
            // Katia 26 : question pratique sur l'utilisation de Katia (gratuit ? mon numéro ? retrouver la fiche téléchargée ? annuler le SMS ?…)
            // l'IA répond elle-même (ligne PRATIQUE) ; si elle s'est trompée de case, la page donne la réponse fixe. Annuler / changer la date : toujours la page (il faut agir).
            var J26 = window.__emma && window.__emma.julie, ac = J26 && J26.aideCode ? J26.aideCode(qx) : null;
            if (ac && !/^r\/R-(ALERTE|EI)$/.test(lien) && (/^AIDE-SMS-(ANNULER|DATE)$/.test(ac) || !/^p\//.test(lien))) {
              noter("CORRIGÉ | question pratique (" + ac + ") : l'IA avait choisi " + lien + " → réponse de la page");
              try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {}
              outilCeTour = "page/AIDE"; J26.aide(ac, "voix"); return;
            }
            // « envoie-moi un SMS », « un rappel pour ma consultation » → le formulaire du SMS de la veille (une simple question sur le SMS reste une réponse pratique)
            var demandeSms = lien === "c/SMS" || (!/^p\//.test(lien) && (/\bs\.?m\.?s|\bnachricht auf mein (handy|telefon)/.test(qx) || (/erinner/.test(qx) && /arzttermin|termin|konsultation|sprechstunde/.test(qx))));
            if (demandeSms && J26 && J26.smsOuvrir) {
              noter("CORRIGÉ | demande de SMS : l'IA avait choisi " + lien + " → formulaire du SMS");
              try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {}
              outilCeTour = "page/SMS"; J26.smsOuvrir("voix"); return;
            }
            if (lien === "q/E-09" && /m(ü|u)de|ersch(ö|o)pf|kaputt|ausgelaugt/.test(qx)) { lien = "q/E-01"; dit = "Das ist eine wichtige Frage, ich erkläre es Ihnen."; }
            // Katia 26.4 : « que peux-tu faire pour moi ? » → le thème 2 et ses trois sujets (fatigue, stress et anxiété, consultation), jamais l'ancienne liste E-09
            if (lien === "q/E-09") { lien = "q/T-QUOTIDIEN"; dit = "Sehr gerne."; }
            // une question qui a une réponse validée ne doit jamais tomber dans « hors sujet » ou « à noter pour le médecin »
            if (/^(r\/R-HORS|q\/N-NOTER|r\/R-ACCUEIL|q\/T-COMPRENDRE|q\/T-QUOTIDIEN)$/.test(lien) || (/^q\//.test(lien) && !(window.__emma && window.__emma.connu && window.__emma.connu(lien.slice(2))))) {
              var sj = window.__katiaSujet ? window.__katiaSujet(qx) : null;
              if (sj && !(/^q\/T-/.test(lien) && !sj.precis)) { lien = "q/" + sj.code; dit = "Gute Frage, ich erkläre es Ihnen."; }
            }
            if (lien === "r/R-HORS" && /(myelom|krankheit|behandl|medikament|arznei|chemo|transplant|plasma|eiwei|protein|knochenmark|\bblut|analyse|untersuchung|knochen|niere|schmerz|symptom|ergebnis|befund|genetisch|erblich|chromosom|nicht (richtig )?verstanden|bedeutet|hei(ß|ss)t|\bbegriff\b|\bwort\b)/.test(qx)) {
              lien = "q/N-NOTER"; dit = "Ich verstehe Ihre Frage."; window.__katiaQuestionANoter = derniereQuestion;
            }
            if (lien !== avant) { noter("CORRIGÉ | l'IA avait choisi " + avant + " → " + lien); try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {} }
          } catch (e) { noter("ERREUR aiguillage | " + e.message); }
          // « oui » juste après une réponse pratique qui proposait un outil : la page ouvre cet outil (l'IA envoie souvent un simple c/OUI)
          try {
            var pp = window.__katiaPropPratique, pcEnCours = window.__emma && window.__emma.julie && window.__emma.julie.propositionEnCours();
            if (pp && Date.now() - pp.t < 120000 && !pcEnCours && /^(c\/OUI|r\/R-(HORS|ACCUEIL))$/.test(lien)) {
              var repP = String(derniereQuestion || "").toLowerCase().replace(/^\s*(äh|ähm|eh|ah|oh|also|und|na|nun)\b[ ,]*/, "");
              if (lien === "c/OUI" || /^(ja|jawohl|ja gerne?|ja bitte|gerne?|einverstanden|ok(ay)?|nat(ü|u)rlich|sicher|klar|warum nicht|machen sie|mach ruhig|bitte|prima|perfekt|sehr gerne?|das m(ö|o)chte ich|gut|ist gut|zeig|zeigen sie|absolut|super|sehr gut|in ordnung|genau)\b/.test(repP)) {
                var cible = { CONSULTATION: "c/CONSULTATION", RAPPEL: "c/RAPPEL", POINT: "c/POINT", PROCHES: "q/E-10" }[pp.cas];
                noter("CORRIGÉ | « oui » à la proposition de la réponse pratique (" + pp.cas + ") : " + lien + " → " + cible);
                lien = cible; dit = "Sehr gerne."; window.__katiaPropPratique = null;
              }
            }
            if (/^c\/NON$/.test(lien)) window.__katiaPropPratique = null;
          } catch (e) {}
          if (/^p\//.test(lien)) {
            var propP = /tagebuch .*arzttermin|arzttermin.*tagebuch/i.test(dit) ? "CONSULTATION" : /erinnerung in ihre(m|n) kalender/i.test(dit) ? "RAPPEL" : /tagesbilanz|bilanz machen|bilanz ziehen/i.test(dit) ? "POINT" : /merkblatt .*angeh(ö|o)rig|angeh(ö|o)rig.*merkblatt/i.test(dit) ? "PROCHES" : "";
            window.__katiaPropPratique = propP && /\?\s*$/.test(dit.trim()) ? { cas: propP, t: Date.now() } : null;
            if (propP) noter("PROPOSITION dans la réponse pratique | " + propP);
          } else if (!/^c\/OUI$/.test(lien)) window.__katiaPropPratique = null;
          if (/^p\//.test(lien)) { window.__katiaIA = Date.now(); clearTimeout(alarme); delaiNote = true; noter("RÉPONSE PRATIQUE (Katia répond avec ses mots) | « " + dit.slice(0, 200) + " »"); return; }
          if (!/^(q|r|c|imc)\//.test(lien)) { noter("ERREUR outil katia | lien non reconnu : " + lien); return; }
          window.__katiaIA = Date.now(); clearTimeout(alarme); delaiNote = true;
          try { window.__emma.analyser("[" + dit + "](https://katia.local/" + lien + ")", "ws"); } catch (e) { noter("ERREUR analyse | " + e.message); }
          // si l'IA ne dit rien à voix haute, on signale tout de suite la fin de « sa » phrase : la réponse validée part sans attendre
          clearTimeout(sansVoix);
          if (/^[qc]\//.test(lien) && !parle) {
            // pour gagner du temps : on n'attend pas que l'IA dise sa phrase d'accord ; la page la dit elle-même, enchaînée avec la réponse
            try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {}
            accordPage = { dit: dit, quand: Date.now() };
            emettre("agentActivity", "talking"); setTimeout(function () { if (parle) return; emettre("agentActivity", "idle"); }, 60);
          }
          return;
        }
        noter("ANAM outil | " + (ev && ev.toolName) + " | " + JSON.stringify(a) + (tQuestion ? " | " + ((Date.now() - tQuestion) / 1000).toFixed(1) + " s après la question" : ""));
        if (!media) return;
        if (sourde()) { noter("ANAM outil ignoré (vidéo ou test en cours) | " + media); return; }
        try { if (window.__lunaMedia) window.__lunaMedia(media); } catch (e) { noter("ERREUR outil | " + e.message); }
      }
      client.addListener(AnamEvent.TOOL_CALL_STARTED, surOutil);
      // Katia 26.3 : l'IA ne répond pas du tout (ni outil, ni voix) 8 s après la question → la page répond elle-même
      function secours() {
        if (outilCeTour || delaiNote || sourde()) return;
        var q = String(derniereQuestion || "").trim(), J = window.__emma && window.__emma.julie; if (!J || q.length < 4) return;
        var ql = q.toLowerCase(), ac = J.aideCode ? J.aideCode(ql) : null, sj = window.__katiaSujet ? window.__katiaSujet(ql) : null;
        window.__katiaMuet = Date.now() + 15000;   // si l'IA se réveille en retard, elle se tait
        try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {}
        if (ac || sj) {
          noter("SECOURS | l'IA ne répond pas : la page répond (" + (ac || sj.code) + ")");
          surOutil({ toolName: "katia", arguments: { lien: "r/R-HORS", dit: "Gute Frage, ich erkläre es Ihnen." } });
        } else {
          noter("SECOURS | l'IA ne répond pas, sujet non reconnu : Katia demande de répéter");
          outilCeTour = "page/SECOURS"; J.aideDire("Entschuldigung, ich habe das nicht richtig verstanden. Können Sie Ihre Frage mit anderen Worten wiederholen?");
        }
        outilCeTour = "page/SECOURS";   // un appel tardif de l'IA sera ignoré
      }
      client.addListener(AnamEvent.TOOL_CALL_FAILED, function (ev) { noter("ANAM outil en échec | " + (ev && ev.errorMessage)); });

      var c = document.getElementById("agent-container");
      var v = document.createElement("video"); v.id = "anam-video"; v.autoplay = true; v.playsInline = true; v.setAttribute("playsinline", "");
      if (PROEF) { v.poster = "katia-preparation.jpg"; v.style.background = "url(katia-preparation.jpg) 60% 20%/cover no-repeat"; }
      c.innerHTML = ""; c.appendChild(v);
      // la fenêtre prend exactement le format de la vidéo d'Anam (pas de bandes sur les côtés)
      var ajuster = function () {
        if (v.videoWidth && v.videoHeight) {
          var r = (v.videoWidth / v.videoHeight).toFixed(4);
          if (document.documentElement.style.getPropertyValue("--ratio") !== r) { document.documentElement.style.setProperty("--ratio", r); noter("VIDÉO format " + v.videoWidth + "×" + v.videoHeight); }
        }
      };
      v.addEventListener("loadedmetadata", ajuster); v.addEventListener("resize", ajuster);
      return client.streamToVideoElement("anam-video");
    })
    .then(function () { noter("ANAM flux vidéo lancé"); })
    .catch(function (e) {
      noter("ANAM ERREUR | " + (e && e.message));
      if (!connecte) emettre("connection", "fail");
      try { if (window.__finPreparation) window.__finPreparation(); } catch (x) {}
      try {
        var d = document.createElement("div");
        d.style.cssText = "position:fixed;left:50%;top:40%;transform:translateX(-50%);z-index:2147483647;max-width:88vw;padding:16px 20px;border-radius:14px;background:#fff;color:#14305c;font:600 16px/1.4 Arial,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25);text-align:center";
        d.textContent = "Katia konnte keine Verbindung herstellen. Laden Sie die Seite neu, um es noch einmal zu versuchen. (" + (e && e.message) + ")";
        document.body.appendChild(d);
      } catch (x) {}
    });
}


/* =====================================================================
   MODE PROEF (?proef=1) — tester la page sans Anam, sans crédit
   - faux client Anam : rien ne part sur le réseau, Katia = sa photo, ses phrases en sous-titres ;
   - barre en bas : la personne tape sa question (ou la choisit dans la liste) ; un petit « cerveau »
     joue le rôle de l'IA d'Anam (il choisit le code comme le prompt NL 1), la page fait tout le reste.
   ===================================================================== */
function proefSdk() {
  var E = { SESSION_READY: "sr", CONNECTION_ESTABLISHED: "ce", VIDEO_PLAY_STARTED: "vps", AUDIO_STREAM_STARTED: "ass", CONNECTION_CLOSED: "cc", MIC_PERMISSION_DENIED: "mpd", MIC_PERMISSION_GRANTED: "mpg", SERVER_WARNING: "sw", TALK_STREAM_INTERRUPTED: "tsi", MESSAGE_STREAM_EVENT_RECEIVED: "mser", MESSAGE_HISTORY_UPDATED: "mhu", TOOL_CALL_STARTED: "tcs", TOOL_CALL_FAILED: "tcf" };
  function createClient() {
    var h = {}, hist = [], parole = 0, page = null;
    var c = window.__proef = {
      vitesse: 45,   // millisecondes par caractère (Anam parle à peu près à 70 ms par caractère)
      addListener: function (n, f) { (h[n] = h[n] || []).push(f); },
      emit: function (n) { var a = [].slice.call(arguments, 1); (h[n] || []).forEach(function (f) { try { f.apply(null, a); } catch (e) {} }); },
      streamToVideoElement: function () { setTimeout(function () { c.emit("sr", "proef"); c.emit("vps"); proefPaneel(c); }, 1200); return Promise.resolve(); },
      talk: function (t) {
        var id = ++parole; page = { id: id, t: t, t0: Date.now() };
        setTimeout(function () { if (parole === id) c.emit("mser", { role: "persona", content: t.split(" ").slice(0, 3).join(" ") }); }, 250);
        setTimeout(function () { if (parole === id) { page = null; hist.push({ role: "persona", content: t }); c.emit("mhu", hist.slice()); } }, 250 + t.length * c.vitesse);
        return Promise.resolve();
      },
      interruptPersona: function () {
        if (page) { var t = page.t; page = null; hist.push({ role: "persona", content: t.split(" ").slice(0, 3).join(" "), interrupted: true }); parole++; c.emit("mhu", hist.slice()); return; }
        parole++;
      },
      muteInputAudio: function () {}, unmuteInputAudio: function () {},
      user: function (t) { hist.push({ role: "user", content: t }); c.emit("mhu", hist.slice()); },
      ia: function (t) {   // l'IA dit elle-même sa phrase (lignes r/…), sauf si la page la coupe
        var id = ++parole;
        setTimeout(function () { if (parole === id) c.emit("mser", { role: "persona", content: t }); }, 300);
        setTimeout(function () { if (parole === id) { hist.push({ role: "persona", content: t }); c.emit("mhu", hist.slice()); } }, 300 + t.length * c.vitesse);
      },
      tool: function (lien, dit) { c.emit("tcs", { toolName: "katia", arguments: { lien: lien, dit: dit } }); }
    };
    return c;
  }
  return { createClient: createClient, AnamEvent: E };
}

/* le « cerveau » : choisit le code comme l'IA d'Anam le ferait avec le prompt NL 1 */
function proefCode(texte) {
  var q = String(texte || "").toLowerCase().replace(/[’']/g, " ").replace(/\s+/g, " ").trim();
  var J = window.__emma && window.__emma.julie, ctx = J && J.contexte ? J.contexte() : {}, vraag = (J && J.contexteIA && J.contexteIA()) || "";
  var OUI = /^(ja|jawohl|ja gerne?|ja bitte|gerne?|einverstanden|ok(ay)?|nat(ü|u)rlich|sicher|klar|warum nicht|machen sie|mach ruhig|bitte|prima|perfekt|sehr gerne?|das m(ö|o)chte ich|gut|ist gut|zeig|zeigen sie|absolut|super|sehr gut|in ordnung|genau)\b/;
  var NON = /^(nein|nee|nicht jetzt|sp(ä|a)ter|jetzt nicht|nicht n(ö|o)tig|nein danke|brauche ich nicht|das ist alles|nichts|gar nichts)\b/;
  var ALARM = /(fieber|sch(ü|u)ttelfrost|starke blutung|blutung|blute|blutet|blaue(r|n)? fleck|kribbeln|schw(ä|a)che in (den|meinen) (armen|beinen)|heftige schmerz|neue schmerz|schmerz(en)? in der brust|brustschmerz|schwer atmen|atemnot|kurzatmig|verwirrt|viel mehr wasser lassen|ein ende (machen|setzen)|selbstmord|suizid)/;
  if (ALARM.test(q)) return ["r/R-ALERTE", "Was Sie beschreiben, sollten Sie ohne zu warten Ihrem Arzt oder Ihrem Behandlungsteam melden. Im Notfall rufen Sie die 112 an."];
  // Tagesbilanz et ses étapes
  if (ctx.etape && J.lirePoint) {
    var lp = J.lirePoint(q);
    if (/^(ENERGIE|NOTE)-/.test(lp || "")) return ["c/" + lp, "Danke."];
    if (lp === "PREOC-RIEN") return ["c/NON", "Sehr gut."];
    if (lp === "PREOC-OUI") return ["c/OUI", "Sehr gerne."];
    if (lp === "PREOC") return ["c/PREOC", "Ich notiere es."];
  }
  if (/wie f(ü|u)hlen sie sich|ich h(ö|o)re zu|notiert\. noch etwas|noch etwas anderes/i.test(vraag)) { if (NON.test(q)) return ["c/NON", "Sehr gut."]; return ["c/PREOC", "Ich notiere es."]; }
  if (/(zeig|sehen).*(tagebuch|kurve)|mein (tagebuch|kurve)/.test(q)) return ["c/CARNET", "Gerne."];
  if (q.length < 45 && !/\?/.test(q) && OUI.test(q)) return ["c/OUI", "Sehr gerne."];
  if (q.length < 45 && !/\?/.test(q) && NON.test(q)) return ["c/NON", "Sehr gut."];
  // Nebenwirkung / Behandlung wählen
  if (/(probleme mit|reaktion auf|nach (der einnahme|meiner behandlung)).*(medikament|tablette|behandlung|chemo)|nebenwirkung (melden|gehabt)|habe .*nebenwirkung/.test(q)) return ["r/R-EI", "Wenn Sie eine Nebenwirkung melden möchten, sprechen Sie bitte mit Ihrem Arzt oder Ihrem Apotheker."];
  if (/(welche behandlung soll|welches medikament|welche dosis|soll ich .*(anfangen|aufh(ö|o)ren|wechseln)|darf ich .*absetzen)/.test(q) && !/welche behandlungen (gibt|bestehen)/.test(q)) return ["r/R-TRAIT", "Über die Wahl einer Behandlung entscheiden Sie gemeinsam mit Ihrem Arzt. Wenn Sie möchten, kann ich Ihnen die großen Gruppen von Behandlungen erklären."];
  // Tagebuch, Arzttermin, SMS, Erinnerung
  if (/bilanz/.test(q)) return ["c/POINT", "Gerne."];
  if (/\bs\.?m\.?s|erinner.*(arzttermin|termin)/.test(q)) return ["c/SMS", "Sehr gerne."];
  if (/(habe|ich habe) .*termin|termin (bei|mit) (meinem|meiner|dem|der)|was ich meinem arzt zeige/.test(q) && !/wie bereite|vorbereit|tipp/.test(q)) return ["c/CONSULTATION", "Gerne."];
  if (/erinnerung|alarm|wecker|benachrichtigung/.test(q)) return ["c/RAPPEL", "Gerne."];
  // Themen
  if (/besser .*verstehen|das erste\b|^1$|thema 1/.test(q)) return ["q/T-COMPRENDRE", "Gerne, schauen wir uns das zusammen an."];
  if (/was k(ö|o)nnen sie .*tun|was kannst du .*tun|wie k(ö|o)nnen sie mir helfen|wie kannst du mir helfen|das zweite\b|^2$|thema 2/.test(q)) return ["q/T-QUOTIDIEN", "Sehr gerne."];
  if (/angeh(ö|o)rig|familie|partner|kinder|meine (frau|tochter)|mein (mann|sohn)|umfeld|das dritte\b|^3$|thema 3/.test(q) && !/erz(ä|a)hlen|sagen/.test(q)) return ["q/E-10", "Gerne, schauen wir uns das zusammen an."];
  if (/(angst|stress|beunruhig|sorge|panik|nerv(ö|o)s|gr(ü|u)bel)/.test(q)) return ["q/E-14", "Gerne, schauen wir uns das zusammen an."];
  if (/fragen .*(arzt|doktor).*m(ü|u)dig/.test(q)) return ["q/E-12", "Gute Frage, ich erkläre es Ihnen."];
  if (/(vorbereit|bereite ich)/.test(q)) return ["q/E-11", "Das ist eine wichtige Frage, ich erkläre es Ihnen."];
  if (/tagebuch/.test(q)) return ["q/E-07", "Gerne, schauen wir uns das zusammen an."];
  var sj = window.__katiaSujet ? window.__katiaSujet(q) : null;
  if (sj && sj.code) return ["q/" + sj.code, "Gute Frage, ich erkläre es Ihnen."];
  if (/^(guten tag|hallo|moien|danke|vielen dank|auf wiedersehen|tsch(ü|u)ss)\b/.test(q)) return ["r/R-ACCUEIL", "Ich bin da, um Ihre Fragen zum Multiplen Myelom zu beantworten. Alle Ihre Fragen sind willkommen."];
  return ["r/R-HORS", "Diese Frage geht über das hinaus, was ich Ihnen erklären kann. Am besten sprechen Sie mit Ihrem Arzt darüber."];
}

var PROEF_VRAGEN = [
  ["A", "Thema 1 – Die Krankheit verstehen"],
  ["1", "Ich möchte die Krankheit besser verstehen."],
  ["2", "Was ist das Multiple Myelom?"],
  ["3", "Warum spricht man von einem multiplen Myelom?"],
  ["4", "Was sind die Symptome?"],
  ["5", "Warum sind die Knochen betroffen?"],
  ["6", "Warum soll ich meine Nieren schützen?"],
  ["7", "Welche Untersuchungen führen zur Diagnose?"],
  ["8", "Wie läuft eine Knochenmarkpunktion ab?"],
  ["9", "Welche Behandlungen gibt es?"],
  ["10", "Was ist eine autologe Stammzelltransplantation?"],
  ["11", "Was bedeutet Gammopathie?"],
  ["12", "Sieht man das Myelom auf einem Röntgenbild?"],
  ["B", "Thema 2 – Was Katia für mich tun kann"],
  ["13", "Was können Sie für mich tun?"],
  ["14", "Ich bin immer erschöpft, was kann ich tun?"],
  ["15", "Welche Bewegung darf ich machen?"],
  ["16", "Warum ist ausreichend Trinken wichtig?"],
  ["17", "Können Sie mein Müdigkeitstagebuch führen?"],
  ["18", "Müde, würde ich sagen."],
  ["19", "Ziehen wir Bilanz?"],
  ["20", "Heute geht es besser."],
  ["21", "Zeigen Sie mir mein Tagebuch."],
  ["22", "Ich habe Angst vor meiner Untersuchung morgen."],
  ["23", "Welche Fragen stelle ich meinem Arzt zu meiner Müdigkeit?"],
  ["24", "Wie bereite ich meinen Arzttermin vor?"],
  ["25", "Ja, gerne."],
  ["26", "Darf ich wieder arbeiten gehen?"],
  ["27", "Nein, das ist alles."],
  ["28", "Ja."],
  ["29", "Am 3. Dezember."],
  ["30", "Ich habe am Donnerstag einen Termin bei meinem Hämatologen."],
  ["C", "Thema 3 – Meine Angehörigen einbeziehen"],
  ["31", "Wie können mir meine Kinder helfen?"],
  ["32", "Ja, für meine Tochter."],
  ["33", "Ich heiße Ivan."],
  ["D", "Sicherheit und praktische Fragen"],
  ["34", "Ich habe seit heute Morgen 39 Grad Fieber."],
  ["35", "Wann sollte ich sofort meinen Arzt anrufen?"],
  ["36", "Ist das vertraulich? Wer kann meine Antworten sehen?"],
  ["37", "Muss ich dafür bezahlen?"],
  ["38", "Wie wird das Wetter morgen?"]
];

function proefPaneel(c) {
  if (document.getElementById("proef-balk")) return;
  var st = document.createElement("style");
  st.textContent = "#proef-balk{position:fixed;left:50%;top:6px;transform:translateX(-50%);z-index:2147483647;display:flex;gap:6px;align-items:center;width:min(640px,calc(100vw - 300px));padding:6px;border-radius:14px;background:rgba(20,48,92,.94);box-shadow:0 8px 24px rgba(0,0,0,.3);font:15px/1.3 Arial,sans-serif}" +
    "#proef-balk b{color:#ffd76a;font-size:12px;letter-spacing:.05em;white-space:nowrap}" +
    "#proef-balk select,#proef-balk input{min-width:0;height:38px;border-radius:9px;border:0;padding:0 8px;font:15px Arial,sans-serif}" +
    "#proef-balk select{flex:0 0 170px}#proef-balk input{flex:1}#proef-balk select,#proef-balk input,#proef-balk button{height:34px}" +
    "#proef-balk button{height:38px;border:0;border-radius:9px;padding:0 14px;background:#ffd76a;color:#14305c;font:700 15px Arial,sans-serif;cursor:pointer}" +
    "@media (max-width:900px){#proef-balk{width:96vw;top:auto;bottom:6px}#proef-balk select{flex-basis:100px}}";
  document.head.appendChild(st);
  var d = document.createElement("div"); d.id = "proef-balk";
  var opts = '<option value="">Testfragen…</option>', og = false;
  PROEF_VRAGEN.forEach(function (v) {
    if (/^[A-Z]$/.test(v[0])) { opts += (og ? "</optgroup>" : "") + '<optgroup label="' + v[1] + '">'; og = true; return; }
    opts += '<option value="' + v[1].replace(/"/g, "&quot;") + '">' + v[0] + ". " + v[1] + "</option>";
  });
  d.innerHTML = '<b>TEST</b><select aria-label="Testfragen">' + opts + (og ? "</optgroup>" : "") + '</select><input type="text" placeholder="Tippen Sie, was Sie Katia sagen würden…" aria-label="Frage"><button type="button">Sagen</button>';
  document.body.appendChild(d);
  var sel = d.querySelector("select"), inp = d.querySelector("input"), btn = d.querySelector("button");
  function zeg() {
    var t = inp.value.trim(); if (!t) return;
    inp.value = ""; sel.value = "";
    var k = proefCode(t);   // calculé avant que la page ne change d'état
    noter("PROEF | dit « " + t + " » → " + k[0]);
    c.user(t);
    setTimeout(function () { c.tool(k[0], k[1]); if (/^r\//.test(k[0])) c.ia(k[1]); }, 500);
  }
  sel.onchange = function () { if (sel.value) { inp.value = sel.value; zeg(); } };
  btn.onclick = zeg;
  inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); zeg(); } });
  noter("PROEF | mode test sans Anam (aucun crédit)");
}

window.__anamDemarrer = demarrer;
if (window.__anamVeut) demarrer();
