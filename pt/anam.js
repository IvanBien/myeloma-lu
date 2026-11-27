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
if (PROEF) { var P = proefSdk(); createClient = P.createClient; AnamEvent = P.AnamEvent; SDK_VERSION = "PROEF (sem Anam)"; }
for (var iv = 0; iv < SDK_VERSIONS.length && !createClient; iv++) {
  try { var mod = await import("https://cdn.jsdelivr.net/npm/@anam-ai/js-sdk@" + SDK_VERSIONS[iv] + "/+esm"); createClient = mod.createClient; AnamEvent = mod.AnamEvent; SDK_VERSION = SDK_VERSIONS[iv]; } catch (e) {}
}

// Identifiant de la persona Katia dans Anam (on peut aussi le donner dans l'adresse : ?persona=...)
var PERSONA_KATIA = "de901601-f4b4-4505-af3b-4b35c286af5a";   // persona Katia PT (Anam)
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
            var pcO = window.__emma && window.__emma.julie && window.__emma.julie.propositionEnCours(), repO = String(m.content || "").toLowerCase().replace(/^\s*(hum|eh|ah|oh|ent(ã|a)o|e|pois|bem)\b[ ,]*/, "").trim();
            if (pcO && repO.length < 40 && /^(sim|claro|com (todo o )?gosto|de acordo|ok|okay|est(á|a) bem|com certeza|certo|porque n(ã|a)o|pode ser|pode|faça|fa(ç|c)a favor|por favor|perfeito|[oó]timo|quero|gostava|mostre|mostra|absolutamente|muito bem|exatamente|isso)\b/.test(repO)) {
              var tO = tQuestion;
              setTimeout(function () {
                if (tQuestion !== tO || outilCeTour) return;   // l'IA a répondu, ou la personne a parlé à nouveau
                outilCeTour = "c/OUI(page)";
                noter("CORRIGÉ | « oui » à la proposition « " + pcO + " » sans réponse de l'IA après 3 s : accepté par la page");
                window.__katiaIA = Date.now(); clearTimeout(alarme); delaiNote = true;
                try { window.__emma.analyser("[Com todo o gosto.](https://katia.local/c/OUI)", "ws"); } catch (e) { noter("ERREUR oui | " + e.message); }
                clearTimeout(sansVoix);
                if (!parle) { accordPage = { dit: "Com todo o gosto.", quand: Date.now() }; emettre("agentActivity", "talking"); setTimeout(function () { if (parle) return; emettre("agentActivity", "idle"); }, 60); }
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
            var rep = String(derniereQuestion || "").toLowerCase().replace(/^(\s*(hum|eh|ah|oh|ent(ã|a)o|e|pois|bem)\b[ ,]*)+/, "");
            // Katia 26.5 : un « oui » / « non » court et sans autre question compte aussi quand l'IA choisit une autre case (ex. « Ah oui, tout à fait » → N-NOTER)
            var court = rep.length < 40 && !/\?|\bmas\b|\bcomo\b|quanto|porqu|\bo que\b|quando|qual/.test(rep);
            if (pc && (/^r\/R-(HORS|ACCUEIL)$/.test(lien) || (court && !/^c\/(OUI|NON)$/.test(lien) && !/^r\/R-(ALERTE|EI)$/.test(lien)))) {
              var oui = /^(sim|claro|com (todo o )?gosto|de acordo|ok|okay|est(á|a) bem|com certeza|certo|porque n(ã|a)o|pode ser|pode|faça|fa(ç|c)a favor|por favor|perfeito|[oó]timo|quero|gostava|mostre|mostra|absolutamente|muito bem|exatamente|isso)\b/.test(rep);
              var non = !oui && /^(n(ã|a)o|agora n(ã|a)o|mais tarde|n(ã|a)o (é )?preciso|n(ã|a)o obrigad)/.test(rep);
              if (oui || non) {
                noter("CORRIGÉ | réponse à la proposition « " + pc + " » : l'IA avait choisi " + lien + " → " + (oui ? "c/OUI" : "c/NON"));
                try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {}
                lien = oui ? "c/OUI" : "c/NON"; dit = oui ? "Com todo o gosto." : "Muito bem.";
              }
            }
          } catch (e) {}
          noter("ANAM outil | katia | " + lien + " | « " + dit + " »" + (tQuestion ? " | " + ((Date.now() - tQuestion) / 1000).toFixed(1) + " s après la question" : ""));
          // question pratique sur un outil de Katia (carnet, rappels, partage…) : Katia répond avec ses propres mots, la page ne fait rien dire
          // (la proposition en attente reste ouverte : un « oui » ensuite l'accepte normalement)
          // Katia 19 : la page corrige les erreurs connues de l'IA
          try {
            var qx = String(derniereQuestion || "").toLowerCase(), avant = lien;
            var demandeSens = /(n(ã|a)o percebi|n(ã|a)o entendi|o que (é|e) isso|o que (é|e) (um |uma |o |a )?|o que significa|significa|quer dizer|explique|explica|explica(ç|c)(ã|a)o|por outras palavras)/.test(qx);
            var GLOS = [["G-MGUS", /[cgk]am[ao]?p|[cgk]amo|gama|gamma|mgus|significado indeterminado/], ["G-INDOLENT", /latente|indolente|fumegante|smold|assintom/], ["G-PLASMOCYTOME", /plasmocitoma|plasmacitoma/], ["G-CRAB", /\bcrab\b|crit(é|e)rios/],
                        ["G-BISPHOS", /bis?fos|bis?phos/], ["G-ANEMIE", /anemia/], ["G-ANTICORPS", /anticorpo|imunoglobul|imunogl/]];
            if (lien === "r/R-HORS" || lien === "r/R-ACCUEIL" || /^q\/G-/.test(lien) || (demandeSens && /^q\/(A-0[1-4]|E-09)$/.test(lien))) {
              for (var g = 0; g < GLOS.length; g++) if (GLOS[g][1].test(qx)) { lien = "q/" + GLOS[g][0]; dit = "Boa pergunta, eu explico."; break; }
            }
            if (/(outr[oa]|segund[oa]|pr(ó|o)xim[oa]|nov[oa]|mais um[a]?)\s+(exerc(í|i)cio|t(é|e)cnica)|mais um[a]?\s*\??$|(um|uma) outr[oa]\s*\??$/.test(qx) && window.__emma && window.__emma.julie && window.__emma.julie.exoSuivant) {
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
            var demandeSms = lien === "c/SMS" || (!/^p\//.test(lien) && (/\bs\.?m\.?s|mensagem (no|para o) (meu )?telem(ó|o)vel/.test(qx) || (/lembr/.test(qx) && /consulta|marca(ç|c)(ã|a)o/.test(qx))));
            if (demandeSms && J26 && J26.smsOuvrir) {
              noter("CORRIGÉ | demande de SMS : l'IA avait choisi " + lien + " → formulaire du SMS");
              try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {}
              outilCeTour = "page/SMS"; J26.smsOuvrir("voix"); return;
            }
            if (lien === "q/E-09" && /cansad|fadiga|exaust|esgotad|sem for(ç|c)as/.test(qx)) { lien = "q/E-01"; dit = "É uma pergunta importante, eu explico."; }
            // Katia 26.4 : « que peux-tu faire pour moi ? » → le thème 2 et ses trois sujets (fatigue, stress et anxiété, consultation), jamais l'ancienne liste E-09
            if (lien === "q/E-09") { lien = "q/T-QUOTIDIEN"; dit = "Com todo o gosto."; }
            // une question qui a une réponse validée ne doit jamais tomber dans « hors sujet » ou « à noter pour le médecin »
            if (/^(r\/R-HORS|q\/N-NOTER|r\/R-ACCUEIL|q\/T-COMPRENDRE|q\/T-QUOTIDIEN)$/.test(lien) || (/^q\//.test(lien) && !(window.__emma && window.__emma.connu && window.__emma.connu(lien.slice(2))))) {
              var sj = window.__katiaSujet ? window.__katiaSujet(qx) : null;
              if (sj && !(/^q\/T-/.test(lien) && !sj.precis)) { lien = "q/" + sj.code; dit = "Boa pergunta, eu explico."; }
            }
            if (lien === "r/R-HORS" && /(mielom|doen(ç|c)a|tratament|medicament|f(á|a)rmaco|quimio|transplant|plasm|prote(í|i)n|medula|sangue|an(á|a)lise|exame|\bosso|\brim\b|\brins\b|\bdor|sintoma|resultado|gen(é|e)tic|heredit|cromossom|n(ã|a)o percebi|significa|quer dizer|\btermo\b|\bpalavra\b)/.test(qx)) {
              lien = "q/N-NOTER"; dit = "Compreendo a sua pergunta."; window.__katiaQuestionANoter = derniereQuestion;
            }
            if (lien !== avant) { noter("CORRIGÉ | l'IA avait choisi " + avant + " → " + lien); try { if (client.interruptPersona) client.interruptPersona(); } catch (e) {} }
          } catch (e) { noter("ERREUR aiguillage | " + e.message); }
          // « oui » juste après une réponse pratique qui proposait un outil : la page ouvre cet outil (l'IA envoie souvent un simple c/OUI)
          try {
            var pp = window.__katiaPropPratique, pcEnCours = window.__emma && window.__emma.julie && window.__emma.julie.propositionEnCours();
            if (pp && Date.now() - pp.t < 120000 && !pcEnCours && /^(c\/OUI|r\/R-(HORS|ACCUEIL))$/.test(lien)) {
              var repP = String(derniereQuestion || "").toLowerCase().replace(/^\s*(hum|eh|ah|oh|ent(ã|a)o|e|pois|bem)\b[ ,]*/, "");
              if (lien === "c/OUI" || /^(sim|claro|com (todo o )?gosto|de acordo|ok|okay|est(á|a) bem|com certeza|certo|porque n(ã|a)o|pode ser|pode|faça|fa(ç|c)a favor|por favor|perfeito|[oó]timo|quero|gostava|mostre|mostra|absolutamente|muito bem|exatamente|isso)\b/.test(repP)) {
                var cible = { CONSULTATION: "c/CONSULTATION", RAPPEL: "c/RAPPEL", POINT: "c/POINT", PROCHES: "q/E-10" }[pp.cas];
                noter("CORRIGÉ | « oui » à la proposition de la réponse pratique (" + pp.cas + ") : " + lien + " → " + cible);
                lien = cible; dit = "Com todo o gosto."; window.__katiaPropPratique = null;
              }
            }
            if (/^c\/NON$/.test(lien)) window.__katiaPropPratique = null;
          } catch (e) {}
          if (/^p\//.test(lien)) {
            var propP = /di(á|a)rio .*consulta|consulta.*di(á|a)rio/i.test(dit) ? "CONSULTATION" : /lembrete na (sua )?agenda/i.test(dit) ? "RAPPEL" : /ponto da situa/i.test(dit) ? "POINT" : /ficha .*familiares|familiares .*ficha/i.test(dit) ? "PROCHES" : "";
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
          surOutil({ toolName: "katia", arguments: { lien: "r/R-HORS", dit: "Boa pergunta, eu explico." } });
        } else {
          noter("SECOURS | l'IA ne répond pas, sujet non reconnu : Katia demande de répéter");
          outilCeTour = "page/SECOURS"; J.aideDire("Desculpe, não percebi bem. Pode repetir a sua pergunta, por outras palavras?");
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
        d.textContent = "A Katia não conseguiu ligar-se. Recarregue a página para tentar outra vez. (" + (e && e.message) + ")";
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
  var OUI = /^(sim|claro|com (todo o )?gosto|de acordo|ok|okay|est(á|a) bem|com certeza|certo|porque n(ã|a)o|pode ser|pode|fa(ç|c)a favor|por favor|perfeito|(ó|o)timo|quero|gostava|mostre|mostra|absolutamente|muito bem|exatamente|isso)\b/;
  var NON = /^(n(ã|a)o|agora n(ã|a)o|mais tarde|n(ã|a)o (é )?preciso|n(ã|a)o obrigad|(é|e) tudo|nada|mais nada)/;
  var ALARM = /(febre|arrepio|hemorragia grave|hemorragia|sangr|n(ó|o)doas? negras?|formigueiro|fraqueza n(as|os) (bra(ç|c)os|pernas)|dor (forte|intensa)|nova dor|dor no peito|dificuldade (em|a) respirar|falta de ar|confus|urinar muito mais|acabar com (tudo|a vida)|suic(í|i)d)/;
  if (ALARM.test(q)) return ["r/R-ALERTE", "O que descreve deve ser comunicado sem demora ao seu médico ou à sua equipa de saúde. Em caso de emergência, ligue para o 112."];
  // ponto da situação e as suas etapas
  if (ctx.etape && J.lirePoint) {
    var lp = J.lirePoint(q);
    if (/^(ENERGIE|NOTE)-/.test(lp || "")) return ["c/" + lp, "Obrigada."];
    if (lp === "PREOC-RIEN") return ["c/NON", "Muito bem."];
    if (lp === "PREOC-OUI") return ["c/OUI", "Com todo o gosto."];
    if (lp === "PREOC") return ["c/PREOC", "Vou tomar nota."];
  }
  if (/como se sente|estou a ouvir|anotado\. mais alguma|mais alguma coisa/i.test(vraag)) { if (NON.test(q)) return ["c/NON", "Muito bem."]; return ["c/PREOC", "Vou tomar nota."]; }
  if (/(mostr|\bver\b|abr[ae]).*(di(á|a)rio|curva)/.test(q)) return ["c/CARNET", "Claro."];
  if (q.length < 45 && !/\?/.test(q) && OUI.test(q)) return ["c/OUI", "Com todo o gosto."];
  if (q.length < 45 && !/\?/.test(q) && NON.test(q)) return ["c/NON", "Muito bem."];
  // efeito secundário / escolher um tratamento
  if (/(problemas com|rea(ç|c)(ã|a)o a|depois de tomar).*(medicament|comprimido|tratamento|quimio)|efeito secund(á|a)rio|efeitos secund(á|a)rios que tive/.test(q) && !/quais (s(ã|a)o )?os efeitos/.test(q)) return ["r/R-EI", "Se quiser comunicar um efeito secundário, fale com o seu médico ou com o seu farmacêutico."];
  if (/(que tratamento devo|qual (o )?medicamento devo|que dose|devo .*(come(ç|c)ar|parar|mudar)|posso parar)/.test(q) && !/quais s(ã|a)o os tratamentos|que tratamentos (h(á|a)|existem)/.test(q)) return ["r/R-TRAIT", "A escolha de um tratamento decide-se em conjunto com o seu médico. Se quiser, posso explicar-lhe os grandes grupos de tratamentos."];
  // diário, consulta, sms, lembrete
  if (/ponto da situa|fazer o ponto|fazemos o ponto/.test(q)) return ["c/POINT", "Claro."];
  if (/\bs\.?m\.?s|lembr.*(consulta|marca(ç|c)(ã|a)o)/.test(q)) return ["c/SMS", "Com todo o gosto."];
  if (/(tenho) .*consulta|consulta (com|no|na) (o meu|a minha|o|a)|o que vou mostrar ao (meu )?m(é|e)dico/.test(q) && !/como (me )?preparo|preparar|conselho/.test(q)) return ["c/CONSULTATION", "Claro."];
  if (/lembrete|alarme|despertador|notifica/.test(q)) return ["c/RAPPEL", "Claro."];
  // temas
  if (/compreender melhor|entender melhor|o primeiro\b|^1$|tema 1/.test(q)) return ["q/T-COMPRENDRE", "Com todo o gosto, vamos ver isso juntos."];
  if (/o que (pode|podes) fazer|como (me )?(pode|podes) ajudar|o segundo\b|^2$|tema 2/.test(q)) return ["q/T-QUOTIDIEN", "Com todo o gosto."];
  if (/familiares|fam(í|i)lia|pr(ó|o)ximos|filhos|a minha (mulher|esposa|filha)|o meu (marido|filho)|o terceiro\b|^3$|tema 3/.test(q) && !/contar|dizer/.test(q)) return ["q/E-10", "Com todo o gosto, vamos ver isso juntos."];
  if (/(medo|ansiedade|ansios|stress|angusti|ang(ú|u)stia|preocupad|p(â|a)nico|nervos)/.test(q)) return ["q/E-14", "Com todo o gosto, vamos ver isso juntos."];
  if (/perguntas .*(m(é|e)dico|doutor).*(fadiga|cansa)/.test(q)) return ["q/E-12", "Boa pergunta, eu explico."];
  if (/(prepar)/.test(q)) return ["q/E-11", "É uma pergunta importante, eu explico."];
  if (/di(á|a)rio/.test(q)) return ["q/E-07", "Com todo o gosto, vamos ver isso juntos."];
  var sj = window.__katiaSujet ? window.__katiaSujet(q) : null;
  if (sj && sj.code) return ["q/" + sj.code, "Boa pergunta, eu explico."];
  if (/^(ol(á|a)|bom dia|boa tarde|boa noite|obrigad|adeus|at(é|e) logo)\b/.test(q)) return ["r/R-ACCUEIL", "Estou aqui para responder às suas perguntas sobre o mieloma múltiplo. Todas as suas perguntas são bem-vindas."];
  return ["r/R-HORS", "Esta pergunta está fora do que lhe posso explicar. O melhor é falar sobre isso com o seu médico."];
}

var PROEF_VRAGEN = [
  ["A", "Tema 1 – Compreender a doença"],
  ["1", "Gostaria de compreender melhor a doença."],
  ["2", "O que é o mieloma múltiplo?"],
  ["3", "Porque se fala de mieloma múltiplo?"],
  ["4", "Quais são os sintomas?"],
  ["5", "Porque é que os ossos são afetados?"],
  ["6", "Porque devo proteger os meus rins?"],
  ["7", "Que exames levam ao diagnóstico?"],
  ["8", "Como se faz uma punção da medula óssea?"],
  ["9", "Quais são os tratamentos?"],
  ["10", "O que é um autotransplante de células estaminais?"],
  ["11", "O que significa gamapatia?"],
  ["12", "O mieloma vê-se numa radiografia?"],
  ["B", "Tema 2 – O que a Katia pode fazer por mim"],
  ["13", "O que pode fazer por mim?"],
  ["14", "Estou sempre exausto, o que posso fazer?"],
  ["15", "Que atividade física posso fazer?"],
  ["16", "Porque é importante beber o suficiente?"],
  ["17", "Pode manter o meu diário da fadiga?"],
  ["18", "Cansado, diria eu."],
  ["19", "Fazemos o ponto da situação?"],
  ["20", "Hoje estou melhor."],
  ["21", "Mostre-me o meu diário."],
  ["22", "Tenho medo do meu exame de amanhã."],
  ["23", "Que perguntas faço ao meu médico sobre a minha fadiga?"],
  ["24", "Como preparo a minha consulta?"],
  ["25", "Sim, com todo o gosto."],
  ["26", "Posso voltar a trabalhar?"],
  ["27", "Não, é tudo."],
  ["28", "Sim."],
  ["29", "A 3 de dezembro."],
  ["30", "Tenho consulta na quinta-feira com o meu hematologista."],
  ["C", "Tema 3 – Envolver os meus familiares"],
  ["31", "Como é que os meus filhos me podem ajudar?"],
  ["32", "Sim, para a minha filha."],
  ["33", "Chamo-me Ivan."],
  ["D", "Segurança e perguntas práticas"],
  ["34", "Tenho 39 graus de febre desde hoje de manhã."],
  ["35", "Quando devo ligar logo ao meu médico?"],
  ["36", "Isto é confidencial? Quem pode ver as minhas respostas?"],
  ["37", "Tenho de pagar alguma coisa?"],
  ["38", "Como vai estar o tempo amanhã?"]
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
  var opts = '<option value="">Perguntas de teste…</option>', og = false;
  PROEF_VRAGEN.forEach(function (v) {
    if (/^[A-Z]$/.test(v[0])) { opts += (og ? "</optgroup>" : "") + '<optgroup label="' + v[1] + '">'; og = true; return; }
    opts += '<option value="' + v[1].replace(/"/g, "&quot;") + '">' + v[0] + ". " + v[1] + "</option>";
  });
  d.innerHTML = '<b>TEST</b><select aria-label="Perguntas de teste">' + opts + (og ? "</optgroup>" : "") + '</select><input type="text" placeholder="Escreva o que diria à Katia…" aria-label="Pergunta"><button type="button">Dizer</button>';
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
