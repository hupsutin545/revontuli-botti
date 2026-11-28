const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason, Browsers } = require('@whiskeysockets/baileys');
const pino = require('pino');
const qrcode = require('qrcode-terminal');

const KANAVA_KOODI = '0029VbF1uQu3AzNPRxY4kO1A';

function laskeKuunVaihe() {
    const nyt = new Date();
    const tunnettuUusikuu = new Date('2024-01-11T11:57:00Z');
    const kierto = 29.53058867;
    const paivat = (nyt - tunnettuUusikuu) / (1000 * 60 * 60 * 24);
    const vaihe = (paivat % kierto) / kierto;
    const valaistus = Math.round((1 - Math.cos(2 * Math.PI * vaihe)) / 2 * 100);
    
    let kuvaus = "Uusikuu / sirppi (pimeä taivas, loistavat olosuhteet 🌑)";
    if (valaistus > 75) kuvaus = `Lähes täysikuu (${valaistus} % valaistu – kirkas kuu himmentää heikkoja revontulia 🌕)`;
    else if (valaistus > 30) kuvaus = `Puolikuu (${valaistus} % valaistu – kohtalaisesti luonnonvaloa 🌓)`;
    return kuvaus;
}

async function haeRevontuliUutiset() {
    try {
        const yleHost = ['feeds', 'yle', 'fi'].join('.');
        const rssUrl = `https://${yleHost}/uutiset/v1/recent.rss?publisherIds=YLE_UUTISET`;
        const res = await fetch(rssUrl);
        const xml = await res.text();
        
        const items = xml.split('<item>').slice(1);
        const osumat = new Array();

        for (const item of items) {
            const titleMatch = item.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>|<title>(.*?)<\/title>/);
            const linkMatch = item.match(/<link>(.*?)<\/link>/);
            const otsikko = titleMatch ? (titleMatch[1] || titleMatch[2]) : '';
            const linkki = linkMatch ? linkMatch[1] : '';

            if (/revontul|aurinkomyrsky|geomagneett/i.test(otsikko)) {
                osumat.push(`• ${otsikko}\n  ${linkki}`);
                if (osumat.length >= 2) break;
            }
        }
        return osumat;
    } catch (e) {
        return new Array();
    }
}

function arvioiMahdollisuus(kp, pilvi, tunti) {
    const onValoisaa = (tunti >= 9 && tunti < 15);
    if (onValoisaa) {
        if (kp >= 5) return "☀️ Päivänvalo estää näkymän (vahva aktiivisuus!)";
        return "☀️ Päivänvalo (ei näy valoisalla)";
    }

    if (kp >= 6 && pilvi <= 35) return "🟢 Erinomainen mahdollisuus!";
    if (kp >= 5 && pilvi <= 45) return "🟢 Hyvä mahdollisuus";
    if (kp >= 4.5 && pilvi <= 65) return "🟡 Kohtalainen (tarkkaile pohjoistaivasta)";
    if (kp >= 5 && pilvi > 65) return "☁️ Avaruussää suosii, mutta liian pilvistä";
    if (kp >= 4 && pilvi <= 30) return "🟡 Heikko / himmeä kajo mahdollinen";
    return "🔴 Heikko mahdollisuus";
}

async function haeRevontuletHameenlinna() {
    // 1. Avaruussää (NOAA Kp-indeksi, 3h jaksot)
    const kpHost = ['services', 'swpc', 'noaa', 'gov'].join('.');
    const kpRes = await fetch(`https://${kpHost}/products/noaa-planetary-k-index-forecast.json`);
    const kpData = await kpRes.json();

    // 2. Hämeenlinnan pilvisyys (3 päivää tuntikohtaisesti)
    const saaHost = ['api', 'open-meteo', 'com'].join('.');
    const saaUrl = `https://${saaHost}/v1/forecast?latitude=60.996&longitude=24.464&hourly=cloud_cover&timezone=Europe/Helsinki&forecast_days=3`;
    const saaRes = await fetch(saaUrl);
    const saaData = await saaRes.json();

    const nyt = new Date();
    const rajaAika = new Date(nyt.getTime() - 3 * 60 * 60 * 1000);
    let aikatauluRivit = new Array();

    for (let i = 0; i < kpData.length; i++) {
        const rivi = kpData[i];
        if (!rivi) continue;

        // Tuetaan sekä uutta objektia (time_tag, kp) että vanhaa taulukkoa
        const aikaStr = Array.isArray(rivi) ? rivi[0] : rivi.time_tag;
        const kpVal = Array.isArray(rivi) ? rivi[1] : rivi.kp;

        if (!aikaStr || aikaStr === 'time_tag' || kpVal === undefined) continue;

        const puhdasAika = aikaStr.includes('T') ? aikaStr : aikaStr.replace(' ', 'T');
        const utcAika = new Date(puhdasAika.endsWith('Z') ? puhdasAika : puhdasAika + 'Z');
        if (isNaN(utcAika.getTime()) || utcAika < rajaAika) continue;

        // Seuraavat 8 jaksoa = täydet 24 tuntia eteenpäin
        if (aikatauluRivit.length >= 8) break;

        const suomiAika = new Date(utcAika.toLocaleString("en-US", { timeZone: "Europe/Helsinki" }));
        const tunti = suomiAika.getHours();
        const paiva = suomiAika.getDate();
        const kk = suomiAika.getMonth() + 1;
        const kp = parseFloat(kpVal);

        const alkuKlo = String(tunti).padStart(2, '0') + ':00';
        const loppuTunti = (tunti + 3) % 24;
        const loppuKlo = String(loppuTunti).padStart(2, '0') + ':00';
        const pvmLeima = `${paiva}.${kk}.`;

        const saaIndeksi = saaData.hourly.time.findIndex(t => {
            const d = new Date(t);
            return d.getDate() === paiva && d.getHours() === tunti;
        });

        let pilvi = 50;
        if (saaIndeksi !== -1) {
            const jakso = saaData.hourly.cloud_cover.slice(saaIndeksi, saaIndeksi + 3);
            pilvi = Math.round(jakso.reduce((a, b) => a + b, 0) / jakso.length);
        }

        const tila = arvioiMahdollisuus(kp, pilvi, tunti);
        aikatauluRivit.push(`🕒 *${pvmLeima} klo ${alkuKlo}–${loppuKlo}* | Kp *${kp.toFixed(1)}* | Pilvet ${pilvi} %\n   ↳ ${tila}`);
    }

    // 3. Viralliset myrskyvaroitukset
    let myrskyVaroitus = "";
    try {
        const alertRes = await fetch(`https://${kpHost}/products/alerts.json`);
        const alerts = await alertRes.json();
        for (const a of alerts.slice(0, 5)) {
            if (a.message && (a.message.includes('Geomagnetic Storm') || a.message.includes('Kp'))) {
                const rivi = a.message.split('\n').find(r => r.includes('WARNING:') || r.includes('WATCH:') || r.includes('ALERT:'));
                if (rivi) {
                    myrskyVaroitus = `🚨 *Avaruussäähälytys:* ${rivi.trim()}\n\n`;
                    break;
                }
            }
        }
    } catch (e) {}

    const kuuTeksti = laskeKuunVaihe();
    const uutiset = await haeRevontuliUutiset();

    let viesti = `🌌 *Revontuliennuste – Hämeenlinna*\n` +
                 `📅 _Seuraavan 24 tunnin ennuste (Suomen aikaa)_\n\n` +
                 `${myrskyVaroitus}` +
                 `${aikatauluRivit.join('\n\n')}\n\n` +
                 `🌙 *Kuun vaihe:* ${kuuTeksti}`;

    if (uutiset.length > 0) {
        viesti += `\n\n📰 *Tuoreet revontuliuutiset:*\n${uutiset.join('\n')}`;
    }

    viesti += `\n\n💡 *Vinkit revontulien bongaamiseen:*\n` +
              `• *Paikat:* Suuntaa pois keskustan katuvaloista (esim. Aulangon näkötornin ympäristö, Ahvenisto tai Vanajaveden pohjoispuolen rannat).\n` +
              `• *Suunta:* Katso suoraan pohjoiseen horisonttiin.\n` +
              `• *Kuvaaminen:* Käytä puhelimen yötilaa (3–10 s valotus) – kamera näkee himmeätkin revontulet ennen paljasta silmää.\n` +
              `• *Hämäränäkö:* Anna silmien tottua pimeään 15 minuuttia ilman puhelimen ruudun tuijottamista.`;

    return viesti;
}

async function kaynnista() {
    console.log('Käynnistetään yhteys...');
    const { state, saveCreds } = await useMultiFileAuthState('auth_info');
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        browser: Browsers.ubuntu('Chrome')
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;
        
        if (qr) {
            qrcode.generate(qr, { small: true });
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            if (statusCode !== DisconnectReason.loggedOut) {
                kaynnista();
            } else {
                console.log('Kirjauduttu ulos. Poista auth_info ja yritä uudelleen.');
            }
        }

        if (connection === 'open') {
            console.log('✅ Yhdistetty onnistuneesti!');
            try {
                const metadata = await sock.newsletterMetadata("invite", KANAVA_KOODI);
                const viesti = await haeRevontuletHameenlinna();
                await sock.sendMessage(metadata.id, { text: viesti });
                console.log('🚀 24h ennuste ja vinkit lähetetty kanavalle:', metadata.name);
            } catch (err) {
                console.error('Virhe viestin lähetyksessä:', err.message);
            }
            setTimeout(() => process.exit(0), 3000);
        }
    });
}

kaynnista();
