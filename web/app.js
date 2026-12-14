const PREFIX = 'music_downloader_';

// Los valores tienen que coincidir con los que entiende main.py (build_*_command)
const FORMAT_OPTIONS = {
    mp3: [['mp3', 'MP3'], ['m4a', 'M4A (AAC)'], ['opus', 'OPUS (original)'], ['flac', 'FLAC'], ['wav', 'WAV']],
    mp4: [['mp4', 'MP4 (compatible)'], ['mkv', 'MKV (máx. calidad)'], ['webm', 'WEBM']],
};
const AUDIO_QUALITY = [['best', 'Máxima'], ['320k', '320 kbps'], ['256k', '256 kbps'], ['192k', '192 kbps'], ['128k', '128 kbps']];
const VIDEO_QUALITY = [['best', 'Máxima'], ['2160', '4K (2160p)'], ['1440', '1440p'], ['1080', '1080p'], ['720', '720p'], ['480', '480p'], ['360', '360p']];
// YouTube no ofrece H.264 por encima de 1080p, así que MP4 no llega a 1440p/4K
const MP4_MAX = ['best', '1080', '720', '480', '360'];
const LOSSLESS = ['flac', 'wav'];

// Preferencias del usuario. `format` y `metadata` guardan lo que eligió el usuario,
// aunque la UI muestre otra cosa temporalmente (p. ej. con enlaces de Spotify).
const state = {
    folder: '',
    format: 'mp3',
    metadata: true,
    downloading: false,
    env: null,        // resultado de check_environment()
    app: null,        // resultado de check_app_update()
    spotdlTotal: 0,   // canciones de la lista de Spotify ("Found N songs")
    spotdlDone: 0,
    skipped: 0,       // elementos omitidos porque ya los tenía
    newFiles: 0,      // elementos descargados de verdad en esta ejecución (los reemplazados también)
    updated: 0,       // elementos existentes a los que solo se les reescribieron los metadatos
    retagTotal: 0,    // elementos del historial a reetiquetar ("Actualizando metadatos de N")
    lastDest: '',     // último archivo descargado, para no contar dos veces video + audio
};

// Elementos UI
const $ = (id) => document.getElementById(id);
const urlInput = $('url');
const sourceBadge = $('source-badge');
const formatGroup = $('format');
const formatButtons = [...formatGroup.querySelectorAll('button')];
const formatHint = $('format-hint');
const btnFolder = $('btn-folder');
const advFormatSelect = $('adv-format');
const advQualitySelect = $('adv-quality');
const advHint = $('adv-hint');
const chkPlaylist = $('chk-playlist');
const lblPlaylist = $('lbl-playlist');
const chkMetadata = $('chk-metadata');
const metadataNote = $('metadata-note');
const chkSubs = $('chk-subs');
const lblSubs = $('lbl-subs');
const chkSponsor = $('chk-sponsor');
const lblSponsor = $('lbl-sponsor');
const existingSelect = $('existing');
const existingHint = $('existing-hint');
const btnAdvanced = $('btn-advanced');
const advancedPanel = $('advanced-panel');
const btnDownload = $('btn-download');
const btnCancel = $('btn-cancel');
const statusBox = $('status');
const statusText = $('status-text');
const statusPercent = $('status-percent');
const progressBar = $('progress-bar');
const consoleDiv = $('console');
const logDetails = document.querySelector('.log');
const envBanner = $('env-banner');
const btnUpdate = $('btn-update');
const btnCheck = $('btn-check');
const accountState = $('account-state');
const accountBrowser = $('account-browser');
const btnAccount = $('btn-account');
const chkAccount = $('chk-account');
const lblAccount = $('lbl-account');
const accountHelp = $('account-help');
const appBanner = $('app-banner');
const btnAppUpdate = $('btn-app-update');
const btnAppNotes = $('btn-app-notes');
const appNotes = $('app-notes');
const previewCard = $('preview');
const previewThumb = $('preview-thumb');
const previewListNote = $('preview-list-note');
const previewKnown = $('preview-known');

// Vista previa del enlace: espera a que se deje de escribir y descarta respuestas de enlaces anteriores
const PREVIEW_DELAY = 500;
const preview = {
    seq: 0,          // sube con cada enlace nuevo; una respuesta con otro número se ignora
    timer: null,
    url: '',
    status: 'idle',  // 'idle' | 'loading' | 'done'
    data: null,      // resultado de preview() en main.py
};

function load(key) {
    return localStorage.getItem(PREFIX + key);
}

function save(key, value) {
    localStorage.setItem(PREFIX + key, value);
}

// --- Origen del enlace ---

// Nombre de cada plataforma y el logo de Font Awesome que la acompaña (sprite en index.html).
// YouTube Music no tiene logo propio en Font Awesome: usa el de YouTube.
const BRANDS = {
    youtube: { label: 'YouTube', icon: 'fa-youtube', size: [18, 16] },
    youtube_music: { label: 'YouTube Music', icon: 'fa-youtube', size: [18, 16] },
    spotify: { label: 'Spotify', icon: 'fa-spotify', size: [15, 15] },
};

// [logo, nombre] para insertar con append(); sin logo para otros sitios
function brandLabel(source, fallback = 'Otro sitio') {
    const brand = BRANDS[source];
    if (!brand) return [fallback];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'brand-icon');
    svg.setAttribute('width', brand.size[0]);
    svg.setAttribute('height', brand.size[1]);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + brand.icon);
    svg.append(use);
    return [svg, brand.label];
}

// Escribe un texto de ayuda poniendo el logo delante de cada "YouTube", "YouTube Music" o "Spotify".
// Solo para textos propios de la app: no para el registro ni para títulos o rutas del usuario.
const BRAND_WORDS = /(YouTube Music|YouTube|Spotify)/;
const BRAND_KEYS = { 'YouTube Music': 'youtube_music', 'YouTube': 'youtube', 'Spotify': 'spotify' };

function setBrandText(el, text) {
    el.replaceChildren(...text.split(BRAND_WORDS).filter(Boolean).map(part => {
        const key = BRAND_KEYS[part];
        if (!key) return part;
        const span = document.createElement('span');
        span.className = `brand-inline ${key === 'spotify' ? 'spotify' : 'youtube'}`;
        span.append(...brandLabel(key));
        return span;
    }));
}

function getSource(url) {
    if (/spotify\.com|^spotify:/i.test(url)) return 'spotify';
    if (/youtube\.com|youtu\.be/i.test(url)) return 'youtube';
    return url.trim() ? 'other' : null;
}

function effectiveFormat() {
    return getSource(urlInput.value) === 'spotify' ? 'mp3' : state.format;
}

// spotDL siempre incrusta metadatos, y "Actualizar solo los metadatos" no tiene sentido sin ellos
function metadataLocked() {
    return getSource(urlInput.value) === 'spotify' || existingSelect.value === 'metadata';
}

// --- Actualización de la UI ---

function fillSelect(select, options) {
    select.innerHTML = options.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
}

function restoreSelect(select, value) {
    if (value && [...select.options].some(opt => opt.value === value)) {
        select.value = value;
    }
}

// Regenera los <select> avanzados para el tipo actual. Formato y calidad se guardan
// por tipo (audio/video) para no perder la elección al cambiar entre ambos.
function updateAdvancedOptions() {
    const mode = effectiveFormat();
    fillSelect(advFormatSelect, FORMAT_OPTIONS[mode]);
    restoreSelect(advFormatSelect, load(`advFormat_${mode}`) ?? load('advFormat'));
    updateQualityOptions(load(`advQuality_${mode}`) ?? load('advQuality'));
}

// Las calidades posibles dependen del formato (MP4 llega hasta 1080p)
function updateQualityOptions(preferred = advQualitySelect.value) {
    const mode = effectiveFormat();
    const options = mode === 'mp3'
        ? AUDIO_QUALITY
        : VIDEO_QUALITY.filter(([v]) => advFormatSelect.value !== 'mp4' || MP4_MAX.includes(v));
    fillSelect(advQualitySelect, options);
    restoreSelect(advQualitySelect, preferred);
    // En formatos sin pérdida el bitrate no aplica
    advQualitySelect.disabled = state.downloading || LOSSLESS.includes(advFormatSelect.value);
    updateHints();
}

function updateHints() {
    const fmt = advFormatSelect.value;
    const quality = advQualitySelect.value;
    let hint = '';
    if (LOSSLESS.includes(fmt)) {
        hint = 'El audio de origen ya viene comprimido: FLAC/WAV no mejoran el sonido, solo ocupan más. Útil para editar.';
        if (fmt === 'wav') hint += ' WAV no admite portada.';
    } else if (effectiveFormat() === 'mp3' && quality === 'best' && ['m4a', 'opus'].includes(fmt)) {
        hint = 'Se guarda el audio original, sin recodificar.';
    } else if (fmt === 'mp4') {
        hint = 'MP4 usa H.264 para que abra en cualquier reproductor (hasta 1080p). Para 1440p o 4K elige MKV.';
    } else if (fmt === 'webm') {
        hint = 'WEBM no admite portada incrustada.';
    }
    setBrandText(advHint, hint);
    advHint.hidden = !hint;
    updateExistingHint();
}

// Qué pasa con lo que ya está descargado: spotDL solo mira la carpeta destino, yt-dlp también el historial
function updateExistingHint() {
    const isSpotify = getSource(urlInput.value) === 'spotify';
    const mode = existingSelect.value;
    let hint;
    if (mode === 'replace') {
        hint = 'Se vuelve a bajar todo lo del enlace aunque ya lo tengas: si es una lista, todos sus temas. '
            + 'Los archivos de esta carpeta con el mismo nombre se sobrescriben; si lo tienes en otra carpeta, '
            + 'esa copia no se toca y aquí se baja otra.';
    } else if (mode === 'metadata') {
        hint = isSpotify
            ? 'Reescribe etiquetas y portada con los datos de Spotify sin volver a bajar el audio. Solo reconoce '
                + 'los archivos de esta carpeta que conservan el nombre y el formato que les dio la app; lo que falte se descarga.'
            : 'Reescribe etiquetas y portada de lo que ya tienes sin volver a bajar el audio, también en otras '
                + 'carpetas si lo bajaste con esta app. Lo que falte se descarga.';
    } else {
        hint = isSpotify
            ? 'spotDL omite las canciones que ya están en esta carpeta.'
            : 'No se vuelve a bajar lo que ya tienes, aunque esté en otra carpeta o formato.';
    }
    setBrandText(existingHint, hint);
    existingHint.classList.toggle('warn', mode === 'replace');
    existingHint.hidden = false;
}

function updateSourceUI() {
    const source = getSource(urlInput.value);
    const isSpotify = source === 'spotify';

    sourceBadge.className = 'source-badge';
    if (source) {
        sourceBadge.classList.add('visible', source);
        sourceBadge.replaceChildren(...brandLabel(source));
    }

    // spotDL no descarga video
    const shownFormat = effectiveFormat();
    formatButtons.forEach(btn => {
        btn.setAttribute('aria-checked', String(btn.dataset.value === shownFormat));
        btn.disabled = state.downloading || (isSpotify && btn.dataset.value === 'mp4');
    });
    formatHint.hidden = !(isSpotify && state.format === 'mp4');

    chkMetadata.disabled = state.downloading || metadataLocked();
    chkMetadata.checked = metadataLocked() || state.metadata;
    metadataNote.hidden = !isSpotify;

    // spotDL siempre baja la lista entera; la casilla no aplica
    lblPlaylist.hidden = isSpotify;
    // Subtítulos solo tienen sentido en video de YouTube
    lblSubs.hidden = !(source === 'youtube' && shownFormat === 'mp4');
    // SponsorBlock solo tiene datos de videos de YouTube (spotDL también baja de YouTube)
    lblSponsor.hidden = !(source === 'youtube' || isSpotify);

    if (advFormatSelect.dataset.mode !== shownFormat) {
        advFormatSelect.dataset.mode = shownFormat;
        updateAdvancedOptions();
    } else {
        updateExistingHint();
    }
    // Lo que se va a bajar depende del tipo y de la casilla de playlist
    renderPreview();
}

// --- Vista previa del enlace ---

function looksLikeLink(url) {
    return /^(https?:\/\/\S+\.\S+|spotify:\S+)/i.test(url)
        || /^(www\.|m\.|music\.)?(youtube\.com|youtu\.be|open\.spotify\.com)\//i.test(url);
}

// Pide la vista previa del enlace actual cuando el usuario deja de escribir o pega uno
function schedulePreview() {
    const url = urlInput.value.trim();
    if (url === preview.url) return;  // mismo enlace (p. ej. solo cambió un espacio)
    const api = window.pywebview?.api;
    const wasLoading = preview.status === 'loading';
    clearTimeout(preview.timer);
    const seq = ++preview.seq;
    preview.url = url;
    preview.data = null;

    if (!api || !looksLikeLink(url)) {
        preview.status = 'idle';
        renderPreview();
        // Una consulta vacía corta la que estaba en curso en main.py
        if (api && wasLoading) api.preview('', false).catch(() => {});
        return;
    }
    // La tarjeta del enlace anterior desaparece enseguida, no cuando llega la respuesta nueva
    preview.status = 'loading';
    renderPreview();
    preview.timer = setTimeout(async () => {
        let result;
        try {
            result = await api.preview(url, accountConnected && chkAccount.checked);
        } catch (err) {
            console.error(err);
            result = { ok: false, error: 'No se pudo leer la información del enlace.' };
        }
        if (seq !== preview.seq || result?.stale) return;  // el enlace cambió mientras se consultaba
        preview.data = result;
        preview.status = 'done';
        renderPreview();
    }, PREVIEW_DELAY);
}

function formatDuration(seconds) {
    if (!seconds) return '';
    const s = Math.round(seconds);
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function countLabel(info) {
    const n = info.count ?? 0;
    if (info.listKind === 'album') return n === 1 ? '1 tema' : `${n} temas`;
    return n === 1 ? '1 elemento' : `${n} elementos`;
}

function setNote(note, text) {
    note.hidden = !text;
    note.querySelector('span').textContent = text;
}

function renderPreview() {
    const { status, data } = preview;
    const ok = status === 'done' && data?.ok;
    previewCard.hidden = status === 'idle';
    $('preview-loading').hidden = status !== 'loading';
    $('preview-error').hidden = !(status === 'done' && !ok);
    $('preview-body').hidden = !ok;
    if (status === 'done' && !ok) {
        setBrandText($('preview-error-text'), data?.error || 'No se pudo leer la información del enlace.');
    }
    if (!ok) {
        setNote(previewListNote, '');
        setNote(previewKnown, '');
        return;
    }

    // Video dentro de una lista: la casilla "Bajar la playlist entera" decide qué se baja
    const wholeList = !lblPlaylist.hidden && chkPlaylist.checked;
    let info = data, listNote = '';
    if (data.playlist) {
        if (wholeList) {
            info = data.playlist;
            listNote = `Se bajará la playlist entera (${countLabel(data.playlist)}), no solo «${data.title}».`;
        } else {
            listNote = `Este video es parte de la playlist «${data.playlist.title}» (${countLabel(data.playlist)}). `
                + 'Se bajará solo el video; para bajar la lista entera activa «Bajar la playlist entera» en Opciones avanzadas.';
        }
    } else if (data.videoError) {
        listNote = wholeList
            ? `El video del enlace no está disponible (${data.videoError}); se bajará el resto de la playlist.`
            : 'El video del enlace no está disponible. Activa «Bajar la playlist entera» en Opciones avanzadas para bajar el resto de la lista.';
    }

    const isList = info.type === 'list';
    const meta = $('preview-meta');
    meta.textContent = '';
    const source = document.createElement('span');
    source.className = 'preview-source ' + ({ youtube: 'src-youtube', youtube_music: 'src-youtube', spotify: 'src-spotify' }[data.source] ?? '');
    source.append(...brandLabel(data.source, data.site || 'Otro sitio'));
    const kind = isList
        ? `${info.listKind === 'album' ? 'Álbum' : 'Playlist'} · ${countLabel(info)}`
        : (info.kind === 'audio' ? 'Tema' : 'Video');
    meta.append(source, ' · ' + [kind, formatDuration(!isList && info.duration)].filter(Boolean).join(' · '));

    $('preview-title').textContent = info.title || 'Sin título';
    const sub = [info.artist, info.album].filter(Boolean).join(' · ');
    $('preview-sub').textContent = sub;
    $('preview-sub').hidden = !sub;

    const list = $('preview-items');
    list.textContent = '';
    if (isList) {
        for (const title of info.items || []) {
            const li = document.createElement('li');
            li.textContent = title;
            li.title = title;
            list.append(li);
        }
        const rest = (info.count ?? 0) - (info.items?.length ?? 0);
        if (rest > 0) {
            const li = document.createElement('li');
            li.className = 'more';
            li.textContent = rest === 1 ? 'y 1 más' : `y ${rest} más`;
            list.append(li);
        }
    }
    list.hidden = !list.children.length;

    previewThumb.hidden = !info.thumbnail || previewThumb.dataset.failed === info.thumbnail;
    if (info.thumbnail && previewThumb.getAttribute('src') !== info.thumbnail) previewThumb.src = info.thumbnail;
    previewThumb.classList.toggle('square', data.source === 'spotify' || info.kind === 'audio' || info.listKind === 'album');

    setNote(previewListNote, listNote);

    // Historial de yt-dlp: lo ya descargado del mismo tipo (audio/video) cuyo archivo sigue existiendo
    const known = info.known?.[effectiveFormat() === 'mp4' ? 'video' : 'audio'];
    let knownText = '';
    if (known && !isList) {
        knownText = `Ya lo tienes en ${known.path}`;
    } else if (known) {
        knownText = known.count >= info.count
            ? 'Ya tienes todos sus elementos descargados.'
            : `Ya tienes ${known.count} de ${info.count} descargados (por ejemplo, ${known.path}).`;
    }
    setNote(previewKnown, knownText);
}

// Si la miniatura no carga (sin red, URL vencida) la tarjeta sigue igual, sin imagen
previewThumb.addEventListener('error', () => {
    previewThumb.dataset.failed = previewThumb.getAttribute('src');
    previewThumb.hidden = true;
});

function renderFolder() {
    const path = $('folder-path');
    btnFolder.classList.toggle('selected', !!state.folder);
    btnFolder.title = state.folder;
    // El span usa direction: rtl para recortar por la izquierda; el marcador LRM
    // evita que caracteres como "\" o ":" se reordenen al final.
    path.textContent = state.folder ? '‎' + state.folder + '‎' : 'Ninguna carpeta seleccionada';
    $('folder-action').textContent = state.folder ? 'Cambiar' : 'Elegir';
}

// --- Preferencias ---

function loadPreferences() {
    state.folder = load('folder') || '';
    state.format = load('format') === 'mp4' ? 'mp4' : 'mp3';
    state.metadata = load('metadata') !== 'false'; // por defecto true
    chkPlaylist.checked = load('playlist') === 'true';
    chkSubs.checked = load('subs') === 'true';
    chkSponsor.checked = load('sponsorblock') === 'true';
    // "Si ya lo tengo" no se guarda: al abrir siempre vuelve a omitir, para que nadie reemplace
    // o reetiquete una biblioteca entera por una elección olvidada de la vez anterior
    existingSelect.value = 'skip';
    chkAccount.checked = load('useAccount') !== 'false'; // por defecto true al conectar
    renderFolder();
    updateSourceUI();
}

function savePreferences() {
    const mode = effectiveFormat();
    save('folder', state.folder);
    save('format', state.format);
    save(`advFormat_${mode}`, advFormatSelect.value);
    save(`advQuality_${mode}`, advQualitySelect.value);
    save('playlist', chkPlaylist.checked);
    save('metadata', state.metadata);
    save('subs', chkSubs.checked);
    save('sponsorblock', chkSponsor.checked);
    save('useAccount', chkAccount.checked);
}

// --- Dependencias y actualizaciones ---

async function checkEnvironment() {
    if (!window.pywebview?.api) return;
    btnCheck.disabled = true;
    $('versions').textContent = 'Comprobando versiones…';
    try {
        state.env = await window.pywebview.api.check_environment();
        renderEnvironment();
    } catch (err) {
        $('versions').textContent = 'No se pudieron comprobar las versiones';
        console.error(err);
    } finally {
        btnCheck.disabled = false;
    }
}

function renderEnvironment() {
    const env = state.env;
    const names = { 'yt-dlp': 'yt-dlp', 'spotdl': 'spotDL' };
    renderVersions();

    const missing = env.packages.filter(p => !p.installed);
    const outdated = env.packages.filter(p => p.outdated);
    let title = '', detail = '', kind = 'warning', canUpdate = false;

    if (!env.ffmpeg) {
        title = 'Falta ffmpeg';
        detail = 'Sin ffmpeg no se puede convertir ni unir audio y video. Instálalo con: winget install ffmpeg';
        kind = 'error';
    } else if (missing.length) {
        title = `Falta instalar ${missing.map(p => names[p.name]).join(' y ')}`;
        detail = 'Pulsa Instalar o ejecuta: pip install -r requirements.txt';
        kind = 'error';
        canUpdate = true;
    } else if (outdated.length) {
        title = 'Hay actualizaciones disponibles';
        detail = outdated.map(p => `${names[p.name]} ${p.installed} → ${p.latest}`).join(', ')
            + '. YouTube y Spotify cambian seguido: con versiones viejas las descargas pueden fallar.';
        canUpdate = true;
    } else if (!env.deno) {
        title = 'Falta deno';
        detail = 'yt-dlp lo necesita para ver todos los formatos de YouTube. Instálalo con: winget install DenoLand.Deno';
    } else if (env.packages.some(p => p.blocked)) {
        const p = env.packages.find(p => p.blocked);
        title = `${names[p.name]} ${p.latest} disponible`;
        detail = 'spotDL todavía no es compatible con esa versión; se actualizará cuando spotDL lo permita.';
        kind = 'info';
    }

    envBanner.hidden = !title;
    envBanner.className = `banner ${kind}`;
    $('env-title').textContent = title;
    setBrandText($('env-detail'), detail);
    btnUpdate.hidden = !canUpdate;
    btnUpdate.querySelector('span').textContent = missing.length ? 'Instalar' : 'Actualizar';
}

function renderVersions() {
    const names = { 'yt-dlp': 'yt-dlp', 'spotdl': 'spotDL' };
    const parts = state.app ? [`Music Downloader ${state.app.current}`] : [];
    if (state.env) parts.push(...state.env.packages.map(p => `${names[p.name]} ${p.installed ?? 'no instalado'}`));
    if (parts.length) $('versions').textContent = parts.join(' · ');
}

// Acerca de: la versión sale de check_app_update(); el crédito de los íconos lo exige su licencia
$('btn-about').addEventListener('click', () => {
    if (state.app) $('about-version').textContent = `Versión ${state.app.current}`;
    $('about').showModal();
});

function hasPendingUpdates() {
    return state.env?.packages.some(p => p.outdated || !p.installed);
}

btnUpdate.addEventListener('click', async () => {
    if (state.downloading || !window.pywebview?.api) return;
    setDownloading(true, "Actualizando herramientas…");
    btnCancel.hidden = true;
    btnDownload.hidden = false;
    btnDownload.disabled = true;
    btnUpdate.disabled = true;
    btnUpdate.querySelector('.spinner').hidden = false;
    logDetails.open = true;

    const ok = await window.pywebview.api.update_tools();

    btnUpdate.disabled = false;
    btnUpdate.querySelector('.spinner').hidden = true;
    btnDownload.disabled = false;
    setDownloading(false);
    finishStatus(ok ? 'success' : 'error',
        ok ? "Herramientas actualizadas" : "No se pudo actualizar");
    await checkEnvironment();
});

btnCheck.addEventListener('click', () => {
    checkEnvironment();
    checkAppUpdate();
});

// --- Actualización de la app (releases de GitHub) ---

async function checkAppUpdate() {
    if (!window.pywebview?.api) return;
    try {
        state.app = await window.pywebview.api.check_app_update();
    } catch (err) {
        console.error(err);
        return;
    }
    renderVersions();
    renderAppUpdate();
}

// Las notas del release vienen en Markdown: se muestran como texto, sin la sintaxis
function plainNotes(markdown) {
    return markdown
        .replace(/\*\*|__|`/g, '')
        .replace(/^#+\s*/gm, '')
        .replace(/^>\s?/gm, '')
        .replace(/^[-*]\s+/gm, '• ')
        .trim();
}

function renderAppUpdate() {
    const info = state.app;
    appBanner.hidden = !info?.available;
    if (!info?.available) return;
    $('app-update-title').textContent = `Music Downloader ${info.latest} disponible`;
    $('app-update-detail').textContent = {
        git: `Tienes la ${info.current} desde el código del repositorio: actualiza con git pull.`,
        installer: `Tienes la ${info.current}. Esta versión se instala con el instalador completo.`,
    }[info.reason] ?? `Tienes la ${info.current}. La actualización tarda unos segundos y la app se reinicia sola.`;
    btnAppUpdate.hidden = info.reason === 'git';
    btnAppUpdate.querySelector('span').textContent = info.reason === 'installer' ? 'Descargar' : 'Actualizar';
    appNotes.textContent = plainNotes(info.notes);
    btnAppNotes.hidden = !appNotes.textContent;
}

btnAppNotes.addEventListener('click', () => {
    appNotes.hidden = !appNotes.hidden;
    btnAppNotes.setAttribute('aria-expanded', String(!appNotes.hidden));
});

btnAppUpdate.addEventListener('click', async () => {
    const api = window.pywebview?.api;
    if (state.downloading || !api) return;
    if (state.app?.reason === 'installer') {
        api.open_release_page();
        return;
    }
    setDownloading(true, `Actualizando a la versión ${state.app.latest}…`);
    btnCancel.hidden = true;
    btnDownload.hidden = false;
    btnDownload.disabled = true;
    btnAppUpdate.disabled = true;
    btnAppUpdate.querySelector('.spinner').hidden = false;
    logDetails.open = true;

    const result = await api.apply_app_update();
    if (result.ok) {
        // main.py ya abrió la versión nueva y cierra esta ventana
        setStatus('Listo: reiniciando con la versión nueva…');
        setProgress(100);
        return;
    }
    btnAppUpdate.disabled = false;
    btnAppUpdate.querySelector('.spinner').hidden = true;
    btnDownload.disabled = false;
    setDownloading(false);
    finishStatus('error', 'No se pudo actualizar la app');
    showExplanation(result.error);
});

// --- Eventos ---

btnAdvanced.addEventListener('click', () => {
    const expanded = advancedPanel.classList.toggle('expanded');
    btnAdvanced.setAttribute('aria-expanded', String(expanded));
});

formatButtons.forEach(btn => {
    btn.addEventListener('click', () => {
        state.format = btn.dataset.value;
        updateSourceUI();
        savePreferences();
    });
});

urlInput.addEventListener('input', () => {
    updateSourceUI();
    schedulePreview();
});

urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !state.downloading) btnDownload.click();
});

advFormatSelect.addEventListener('change', () => {
    updateQualityOptions();
    savePreferences();
});
advQualitySelect.addEventListener('change', () => {
    updateHints();
    savePreferences();
});
chkPlaylist.addEventListener('change', () => {
    savePreferences();
    renderPreview();
});
chkSubs.addEventListener('change', savePreferences);
chkSponsor.addEventListener('change', savePreferences);
existingSelect.addEventListener('change', updateSourceUI);
chkAccount.addEventListener('change', savePreferences);

// --- Cuenta de YouTube ---

let accountConnected = false;

async function loadAccount() {
    if (!window.pywebview?.api) return;
    renderAccount(await window.pywebview.api.account_status());
}

function renderAccount(status, error = '') {
    accountConnected = status.connected;
    accountState.classList.toggle('error', !!error);
    if (error) {
        setBrandText(accountState, error);
    } else if (status.connected) {
        accountState.textContent = `Conectada desde ${status.browser ?? 'el navegador'}${status.date ? ` (${status.date})` : ''}`;
    } else {
        accountState.textContent = status.browsers.length ? 'No conectada' : 'No se encontró ningún navegador compatible';
    }

    if (!status.connected) {
        const previous = accountBrowser.value || load('accountBrowser');
        fillSelect(accountBrowser, status.browsers);
        restoreSelect(accountBrowser, previous);
    }
    accountBrowser.hidden = status.connected || !status.browsers.length;
    btnAccount.hidden = !status.connected && !status.browsers.length;
    btnAccount.textContent = status.connected ? 'Desconectar' : 'Conectar';
    btnAccount.classList.toggle('danger', status.connected);
    lblAccount.hidden = !status.connected;
    accountHelp.hidden = status.connected && !error;
}

btnAccount.addEventListener('click', async () => {
    const api = window.pywebview?.api;
    if (!api || state.downloading) return;
    btnAccount.disabled = true;
    try {
        if (accountConnected) {
            await api.disconnect_account();
            renderAccount(await api.account_status());
        } else {
            save('accountBrowser', accountBrowser.value);
            btnAccount.textContent = 'Conectando…';
            const result = await api.connect_account(accountBrowser.value);
            if (result.ok) {
                chkAccount.checked = true;
                savePreferences();
            }
            renderAccount(await api.account_status(), result.ok ? '' : result.error);
        }
    } finally {
        btnAccount.disabled = false;
    }
});
chkMetadata.addEventListener('change', () => {
    if (!chkMetadata.disabled) state.metadata = chkMetadata.checked;
    savePreferences();
});

btnFolder.addEventListener('click', () => {
    if (!window.pywebview?.api) return;
    btnFolder.disabled = true;
    window.pywebview.api.choose_directory().then(folder => {
        if (folder) {
            state.folder = folder;
            renderFolder();
            savePreferences();
        }
    }).catch(err => {
        console.error("Error al seleccionar carpeta:", err);
    }).finally(() => {
        btnFolder.disabled = false;
    });
});

btnDownload.addEventListener('click', () => {
    const url = urlInput.value.trim();

    if (!url) {
        urlInput.focus();
        alert("Por favor ingresa un enlace válido.");
        return;
    }
    if (!state.folder) {
        alert("Por favor selecciona una carpeta de destino.");
        return;
    }
    if (!window.pywebview?.api) return;

    savePreferences();

    const tool = getSource(url) === 'spotify' ? 'spotdl' : 'yt-dlp';
    const options = {
        url: url,
        folder: state.folder,
        mainFormat: effectiveFormat(),
        advFormat: advFormatSelect.value,
        quality: advQualitySelect.value,
        playlist: !lblPlaylist.hidden && chkPlaylist.checked,
        metadata: chkMetadata.checked,
        subs: !lblSubs.hidden && chkSubs.checked,
        sponsorblock: !lblSponsor.hidden && chkSponsor.checked,
        existing: existingSelect.value,
        useAccount: accountConnected && chkAccount.checked,
    };

    setDownloading(true);
    window.pywebview.api.download(tool, options);
});

btnCancel.addEventListener('click', () => {
    btnCancel.disabled = true;
    btnCancel.querySelector('span').textContent = "Cancelando…";
    window.pywebview?.api.cancel();
});

// --- Estado de descarga ---

function setDownloading(active, initialStatus = "Preparando…") {
    state.downloading = active;
    btnDownload.hidden = active;
    btnCancel.hidden = !active;
    btnCancel.disabled = false;
    btnCancel.querySelector('span').textContent = "Cancelar";
    [urlInput, btnFolder, advFormatSelect, chkPlaylist, chkSubs, chkSponsor, existingSelect, btnUpdate, btnCheck,
        chkAccount, btnAccount, accountBrowser, btnAppUpdate].forEach(el => el.disabled = active);
    advQualitySelect.disabled = active || LOSSLESS.includes(advFormatSelect.value);
    chkMetadata.disabled = active || metadataLocked();
    formatButtons.forEach(btn => btn.disabled = active);

    if (active) {
        state.spotdlTotal = 0;
        state.spotdlDone = 0;
        state.skipped = 0;
        state.newFiles = 0;
        state.updated = 0;
        state.retagTotal = 0;
        state.lastDest = '';
        statusBox.hidden = false;
        statusBox.className = 'status';
        consoleDiv.innerHTML = '';
        const explain = document.getElementById('status-explain');
        if (explain) explain.hidden = true;
        setStatus(initialStatus);
        setProgress(null);
    } else {
        updateSourceUI();
    }
}

function setStatus(text) {
    statusText.textContent = text;
    statusText.title = text;
}

// null = progreso indeterminado
function setProgress(percent) {
    progressBar.classList.toggle('indeterminate', percent === null);
    progressBar.style.width = percent === null ? '' : percent + '%';
    statusPercent.textContent = percent === null ? '' : Math.round(percent) + '%';
}

// Traduce líneas conocidas de yt-dlp / spotDL a un texto de estado legible
function updateStatusFromLog(message) {
    let m;
    if ((m = message.match(/Downloading (?:item|video) (\d+) of (\d+)/i))) {
        setStatus(`Descargando elemento ${m[1]} de ${m[2]}…`);
    } else if ((m = message.match(/\[download\] Destination: (.+)$/))) {
        // Un video se baja en dos partes ("X.f137.mp4" y "X.f140.m4a"): se cuenta una vez
        const name = m[1].split(/[\\/]/).pop();
        const base = name.replace(/(\.f\d+)?\.\w+$/, '');
        if (base !== state.lastDest) state.newFiles++;
        state.lastDest = base;
        setStatus(`Descargando: ${name}`);
    } else if ((m = message.match(/^Ya lo tienes: (.+?)(?: → .*)?$/))) {
        // main.py lo escribe cuando omite algo que está en el historial o que ya existe en la carpeta
        state.skipped++;
        setStatus(`Ya lo tenías: ${m[1]}`);
    } else if ((m = message.match(/^Reemplazando: (.+?)(?: → .*)?$/))) {
        // Lo cuenta como nuevo la descarga que sigue (Destination / Downloaded)
        setStatus(`Reemplazando: ${m[1]}`);
    } else if ((m = message.match(/^Actualizando metadatos de (\d+) /))) {
        state.retagTotal = parseInt(m[1], 10);
        setStatus(message);
        setProgress(0);
    } else if ((m = message.match(/^Metadatos actualizados: (.+?)(?: → .*)?$/))) {
        // main.py lo escribe para yt-dlp (archivo existente reprocesado) y para spotDL (--overwrite metadata)
        state.updated++;
        const total = state.spotdlTotal || state.retagTotal;
        const done = state.spotdlTotal ? ++state.spotdlDone : state.updated;
        if (total > 1) {
            setStatus(`Metadatos actualizados (${done}/${total}): ${m[1]}`);
            setProgress(Math.min(100, done / total * 100));
        } else {
            setStatus(`Metadatos actualizados: ${m[1]}`);
        }
    } else if (/^Reintentando /.test(message)) {
        // Lo que explicaba el fallo del primer intento ya no aplica
        const explain = document.getElementById('status-explain');
        if (explain) explain.hidden = true;
        setStatus(message);
    } else if (/^\[(ExtractAudio|FFmpegExtractAudio)\]/.test(message)) {
        setStatus("Convirtiendo audio…");
    } else if (/^\[Merger\]/.test(message)) {
        setStatus("Uniendo audio y video…");
    } else if (/^\[SponsorBlock\]|^\[ModifyChapters\]/.test(message)) {
        setStatus("Quitando partes sin música…");
    } else if (/^\[(EmbedThumbnail|Metadata|EmbedSubtitle|ThumbnailsConvertor)\]/.test(message)) {
        setStatus("Incrustando metadatos…");
    } else if ((m = message.match(/^Found (\d+) songs? in (.+)$/))) {
        state.spotdlTotal = parseInt(m[1], 10);
        setStatus(`${m[1]} canciones en ${m[2]}`);
    } else if ((m = message.match(/^(?:Downloaded|Skipping) "(.+?)"/))) {
        // spotDL no informa porcentajes: el progreso es canciones hechas / total
        state.spotdlDone++;
        const skipped = message.startsWith('Skipping');
        if (skipped) state.skipped++; else state.newFiles++;
        const prefix = skipped ? 'Ya existía' : 'Descargado';
        if (state.spotdlTotal > 1) {
            setStatus(`${prefix} (${state.spotdlDone}/${state.spotdlTotal}): ${m[1]}`);
            setProgress(Math.min(100, state.spotdlDone / state.spotdlTotal * 100));
        } else {
            setStatus(`${prefix}: ${m[1]}`);
        }
    } else if (/^Processing query/i.test(message)) {
        setStatus("Buscando en Spotify…");
    }

    if ((m = message.match(/^\[download\]\s+(\d{1,3}(?:\.\d+)?)%/))) {
        setProgress(Math.min(100, parseFloat(m[1])));
    }
}

// Muestra bajo la barra de estado la causa probable del error, fuera del registro técnico
function showExplanation(text) {
    let box = document.getElementById('status-explain');
    if (!box) {
        box = document.createElement('p');
        box.id = 'status-explain';
        box.className = 'status-explain';
        progressBar.parentElement.after(box);
    }
    // En playlists puede haber varias causas distintas: se listan todas
    // El texto se guarda aparte porque el cuadro lleva logos (setBrandText)
    const previous = box.dataset.text || '';
    box.dataset.text = !box.hidden && previous && !previous.includes(text) ? previous + ' ' + text : text;
    setBrandText(box, box.dataset.text);
    box.hidden = false;
}

// Llamado desde Python
function appendLog(message, isError = false, isSuccess = false) {
    const entry = document.createElement('div');
    entry.className = 'log-entry';
    if (isError || /^(error\b|\w+Error\b)/i.test(message)) entry.classList.add('error');
    else if (/^(warning|advertencia)\b/i.test(message)) entry.classList.add('warning');
    // Explicaciones en español que main.py agrega tras errores conocidos (KNOWN_ERRORS)
    // Explicaciones de errores (KNOWN_ERRORS) y avisos de main.py: se destacan bajo la barra
    const notice = message.match(/^(?:Explicación|Aviso): (.+)$/);
    if (notice) {
        entry.classList.add('explain');
        showExplanation(notice[1]);
    }
    if (isSuccess) entry.classList.add('success');
    entry.textContent = message;

    const atBottom = consoleDiv.scrollHeight - consoleDiv.scrollTop - consoleDiv.clientHeight < 20;
    consoleDiv.appendChild(entry);
    if (atBottom) consoleDiv.scrollTop = consoleDiv.scrollHeight;

    updateStatusFromLog(message);
}

function finishStatus(status, text) {
    statusBox.classList.add(status);
    setStatus(text);
    setProgress(status === 'cancelled' ? 0 : 100);
}

// Llamado desde Python. status: 'success' | 'partial' | 'error' | 'cancelled'
function onDownloadComplete(status) {
    setDownloading(false);

    if (status === 'success') {
        const { skipped, newFiles, updated } = state;
        if (skipped && !newFiles && !updated) {
            finishStatus(status, skipped === 1 ? "Ya lo tenías: no se descargó nada" : "Ya tenías todo: no se descargó nada nuevo");
        } else if (updated && !newFiles && !skipped) {
            finishStatus(status, updated === 1 ? "Metadatos actualizados" : `Metadatos actualizados en ${updated} elementos`);
        } else if (skipped || updated) {
            const parts = [];
            if (newFiles) parts.push(newFiles === 1 ? '1 descargado' : `${newFiles} descargados`);
            if (updated) parts.push(`${updated} con metadatos actualizados`);
            if (skipped) parts.push(skipped === 1 ? '1 omitido porque ya lo tenías' : `${skipped} omitidos porque ya los tenías`);
            finishStatus(status, `¡Listo! ${parts.join(', ')}`);
        } else {
            finishStatus(status, "¡Descarga completada!");
        }
        appendLog("¡Descarga completada con éxito!", false, true);
    } else if (status === 'partial') {
        finishStatus(status, "Completado, pero algunos elementos fallaron");
        appendLog("Algunos elementos no se pudieron descargar; revisa los errores arriba.", true);
        logDetails.open = true;
    } else if (status === 'cancelled') {
        finishStatus(status, "Descarga cancelada");
    } else {
        finishStatus(status, "Hubo un error en la descarga");
        appendLog("Hubo un error en la descarga.", true, false);
        if (hasPendingUpdates()) {
            appendLog("Hay una actualización pendiente de las herramientas: actualizar suele resolver estos errores.", true);
        }
        logDetails.open = true;
    }
}

// Iniciar app
// Textos de ayuda fijos del HTML que nombran plataformas: con logo, como los que arma JS
setBrandText(accountHelp, accountHelp.textContent.trim());
loadPreferences();
// La API de Python se inyecta de forma asíncrona
function onApiReady() {
    checkAppUpdate();
    checkEnvironment();
    loadAccount();
    // Si se pegó un enlace antes de que llegara la API, consultarlo ahora
    preview.url = '';
    schedulePreview();
}
if (window.pywebview?.api) onApiReady();
else window.addEventListener('pywebviewready', onApiReady);
