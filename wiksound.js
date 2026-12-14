"use strict";

const client = createSoundClient();
const grid = byId("grid");
const detail = byId("detail");
const feedback = byId("feedback");
const search = byId("search");
const clearSearch = byId("clearSearch");
const pills = byId("pills");
const catalogState = byId("catalogState");
const catalogMessage = byId("catalogMessage");
const catalogAction = byId("catalogAction");
const weeklySection = byId("weeklySection");
const weeklyNotice = byId("weeklyNotice");
const weeklyTracks = byId("weeklyTracks");
const favoritesToggle = byId("favoritesToggle");
const randomButton = byId("randomBtn");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let rouletteTimer;
let highlightedCard;
const reportDialog = byId("reportDialog");
const uploadDialog = byId("uploadDialog");
const uploadForm = byId("uploadForm");
const uploadButton = byId("uploadBtn");
const fileInput = byId("fileInput");
const playerBar = byId("playerBar");
const audio = byId("playerAudio");
const playerToggle = byId("playerToggle");
const seek = byId("playerSeek");
const volume = byId("playerVolume");
const allCategories = ["Бүгд", ...categories];
const audioTypes = { mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg" };
const favoritesKey = "wiksound:favorites";
const browserKeyStorage = "wiksound:play-browser";
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const playDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar" });
const playCountFormat = new Intl.NumberFormat("mn-MN");
const recordedPlays = new Set();
const soundFields = "public_id,title,category,keywords,source,created_at,file_url,file_name,storage_bucket";
const requestedId = new URLSearchParams(location.search).get("sound");
let allSounds = [];
let activeCategory = allCategories[0];
let detailSound = null;
let loading = true;
let loadFailed = false;
let catalogRequest = 0;
let selectedFile;
let submission;
let reportSound;
let currentSound;
let sourceExpiresAt = 0;
let playbackLoading = false;
let playbackRequest = 0;
let feedbackTimer;
let favorites = readFavorites();
let showFavorites = false;
let browserKey;
let weeklyPlays = null;
let weeklyFailed = false;
let weeklyRequest = 0;

function soundPage(id) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("sound", id);
  return url.href;
}

function soundCategory(sound) {
  return sound.category || "Бусад";
}

function filteredSounds() {
  return allSounds.filter((sound) => sound.public_id !== detailSound?.public_id
    && (activeCategory === allCategories[0] || soundCategory(sound) === activeCategory)
    && (!showFavorites || favorites.has(sound.public_id))
    && soundMatches(sound, search.value));
}

function readFavorites() {
  try {
    const ids = JSON.parse(localStorage.getItem(favoritesKey));
    if (Array.isArray(ids)) return new Set(ids.filter((id) => typeof id === "string" && uuidPattern.test(id)));
  } catch {
    // Browsing still works without persistent storage.
  }
  return new Set();
}

function updateFavoriteButton(button) {
  const saved = favorites.has(button.dataset.favoriteSound);
  button.textContent = saved ? "♥" : "♡";
  button.setAttribute("aria-pressed", saved);
  button.title = saved ? "Дуртай дуунаас хасах" : "Дуртай дуунд хадгалах";
}

function updateFavorites() {
  document.querySelectorAll("[data-favorite-sound]").forEach(updateFavoriteButton);
}

function favoriteButton(sound) {
  const button = action(null, () => {
    const saved = favorites.has(sound.public_id);
    if (saved) favorites.delete(sound.public_id);
    else favorites.add(sound.public_id);
    let message = saved ? "Дуртай дуунаас хаслаа." : "Дуртай дуунд хадгаллаа.";
    try {
      localStorage.setItem(favoritesKey, JSON.stringify([...favorites]));
    } catch {
      message += " Энэ үйлдэл зөвхөн нээлттэй хуудсанд хүчинтэй.";
    }
    updateFavorites();
    button.classList.toggle("burst", !saved && !reducedMotion.matches);
    if (showFavorites) {
      const focused = document.activeElement === button;
      renderList();
      if (focused && !button.isConnected) {
        (grid.querySelector("[data-favorite-sound]") || favoritesToggle).focus();
      }
    }
    notify(message);
  }, "icon-button favorite-button");
  button.dataset.favoriteSound = sound.public_id;
  button.onanimationend = () => button.classList.remove("burst");
  button.setAttribute("aria-label", "Дуртай дуугаар тэмдэглэх · " + sound.title);
  updateFavoriteButton(button);
  return button;
}

favoritesToggle.onclick = () => {
  showFavorites = !showFavorites;
  renderList();
};
window.addEventListener("storage", (event) => {
  if (event.key !== favoritesKey && event.key !== null) return;
  favorites = readFavorites();
  if (showFavorites) renderList();
  updateFavorites();
});

function selectCategory(button, category) {
  const previous = pills.querySelector(".active");
  previous.classList.remove("active");
  previous.setAttribute("aria-pressed", "false");
  activeCategory = category;
  button.classList.add("active");
  button.setAttribute("aria-pressed", "true");
  // Scroll the category strip independently of the sticky search bar.
  const stripBounds = pills.getBoundingClientRect();
  const buttonBounds = button.getBoundingClientRect();
  const left = buttonBounds.left - stripBounds.left - 6;
  const right = buttonBounds.right - stripBounds.right + 6;
  if (left < 0 || right > 0) pills.scrollLeft += left < 0 ? left : right;
  renderList();
}

function renderPills() {
  pills.replaceChildren(...allCategories.map((category) => {
    const selected = category === activeCategory;
    const button = action(category, () => selectCategory(button, category), selected ? "pill active" : "pill");
    button.setAttribute("aria-pressed", selected);
    return button;
  }));
}

function notify(message) {
  clearTimeout(feedbackTimer);
  feedback.textContent = message;
  feedbackTimer = setTimeout(() => { feedback.textContent = ""; }, 4500);
}

function updatePlayButtons() {
  const active = Boolean(currentSound && (playbackLoading || !audio.paused && !audio.ended));
  for (const button of document.querySelectorAll("[data-play-sound], #playerToggle")) {
    const playing = active && (button === playerToggle || button.dataset.playSound === currentSound.public_id);
    button.classList.toggle("is-playing", playing);
    const label = playing ? "Түр зогсоох" : "Тоглуулах";
    const textLabel = button.querySelector(".play-label");
    if (textLabel) textLabel.textContent = label;
    else button.textContent = playing ? "" : "▶";
    button.setAttribute("aria-label", button.dataset.soundTitle ? label + " · " + button.dataset.soundTitle : label);
    button.closest(".sound")?.classList.toggle("playing", playing);
  }
}

function getBrowserKey() {
  if (browserKey) return browserKey;
  browserKey = crypto.randomUUID();
  try {
    const stored = localStorage.getItem(browserKeyStorage);
    if (stored && uuidPattern.test(stored)) browserKey = stored;
    else localStorage.setItem(browserKeyStorage, browserKey);
  } catch {
    // A session-only key still avoids repeat counts in the same tab.
  }
  return browserKey;
}

async function recordPlay() {
  if (!currentSound || audio.paused) return;
  const id = currentSound.public_id;
  const key = playDay.format(new Date()) + ":" + id;
  if (recordedPlays.has(key)) return;
  recordedPlays.add(key);
  try {
    const { error } = await client.rpc("wiksound_record_play", {
      sound_key: id,
      browser_key: getBrowserKey(),
    });
    if (error) throw error;
    await loadWeekly();
  } catch {
    recordedPlays.delete(key);
  }
}

function timeLabel(seconds) {
  const value = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}

function updateTimeline() {
  const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  const elapsed = duration ? Math.min(audio.currentTime, duration) : 0;
  seek.disabled = !duration;
  seek.max = String(duration || 1);
  seek.value = String(elapsed);
  seek.style.setProperty("--fill", (duration ? 100 * elapsed / duration : 0) + "%");
  seek.setAttribute("aria-valuetext", timeLabel(elapsed) + " / " + timeLabel(duration));
  byId("playerElapsed").textContent = timeLabel(elapsed);
  byId("playerDuration").textContent = timeLabel(duration);
}

function pausePlayback() {
  cancelRoulette();
  playbackRequest++;
  playbackLoading = false;
  audio.pause();
  updatePlayButtons();
}

function clearPlayerSource() {
  audio.removeAttribute("src");
  audio.load();
  sourceExpiresAt = 0;
  updateTimeline();
}

async function playSound(sound, restart = false) {
  const sameSound = currentSound?.public_id === sound.public_id;
  if (sameSound && !restart && (playbackLoading || !audio.paused && !audio.ended)) {
    pausePlayback();
    return;
  }
  pausePlayback();
  const request = playbackRequest;
  currentSound = sound;
  if (!sameSound) clearPlayerSource();
  playerBar.hidden = false;
  document.body.classList.add("has-player");
  byId("playerTitle").textContent = sound.title;
  byId("playerTitle").title = sound.title;
  playbackLoading = true;
  updatePlayButtons();

  try {
    const expired = sourceExpiresAt && sourceExpiresAt <= Date.now();
    if (!audio.hasAttribute("src") || expired || audio.error) {
      const previousTime = sameSound && !restart && !audio.ended ? audio.currentTime : 0;
      const url = await audioUrl(client, sound);
      if (request !== playbackRequest) return;
      audio.src = url;
      if (previousTime) audio.currentTime = previousTime;
      sourceExpiresAt = sound.storage_bucket === SUBMISSION_BUCKET ? Date.now() + 270000 : 0;
    }
    if (restart) audio.currentTime = 0;
    await audio.play();
  } catch {
    if (request === playbackRequest) notify("Дууг тоглуулж чадсангүй. Дахин оролдоорой.");
  } finally {
    if (request === playbackRequest) {
      playbackLoading = false;
      updatePlayButtons();
    }
  }
}

for (const eventName of ["play", "pause", "ended"]) audio.addEventListener(eventName, updatePlayButtons);
audio.addEventListener("playing", recordPlay);
for (const eventName of ["playing", "pause", "waiting", "ended", "error", "emptied"]) {
  audio.addEventListener(eventName, () => {
    const playing = eventName === "playing";
    byId("wave").classList.toggle("active", playing);
    byId("logo").classList.toggle("active", playing);
  });
}
for (const eventName of ["loadedmetadata", "durationchange", "timeupdate"]) {
  audio.addEventListener(eventName, updateTimeline);
}
seek.oninput = () => {
  audio.currentTime = Number(seek.value);
  updateTimeline();
};
volume.oninput = () => {
  audio.volume = Number(volume.value);
  audio.muted = false;
};
byId("playerMute").onclick = () => {
  const silent = audio.muted || audio.volume === 0;
  if (audio.volume === 0) audio.volume = 1;
  audio.muted = !silent;
};
audio.addEventListener("volumechange", () => {
  const silent = audio.muted || audio.volume === 0;
  const mute = byId("playerMute");
  mute.classList.toggle("silent", silent);
  mute.setAttribute("aria-label", silent ? "Дууг нээх" : "Дууг хаах");
  volume.value = String(audio.volume);
  volume.style.setProperty("--fill", 100 * audio.volume + "%");
});
playerToggle.onclick = () => { if (currentSound) playSound(currentSound); };
byId("playerClose").onclick = () => {
  const trigger = [...document.querySelectorAll("[data-play-sound]")]
    .find((button) => button.dataset.playSound === currentSound?.public_id && !button.closest("[hidden]"));
  pausePlayback();
  currentSound = null;
  clearPlayerSource();
  playerBar.hidden = true;
  document.body.classList.remove("has-player");
  (trigger || search).focus();
};

async function downloadSound(sound) {
  try {
    const link = element("a");
    link.href = await audioUrl(client, sound, true);
    link.download = sound.file_name || "";
    document.body.append(link);
    link.click();
    link.remove();
  } catch {
    notify("Татах холбоос үүсгэж чадсангүй.");
  }
}

function soundActions(sound, showShareLabel = false) {
  const actions = element("div", null, "sound-actions");
  const copyControl = element("div", null, "copy-control");
  const copyStatus = element("span", null, "copy-status");
  copyStatus.setAttribute("role", "status");
  let copyTimer;
  const copy = action(showShareLabel ? "Линк хуулах" : "🔗", async () => {
    const url = soundPage(sound.public_id);
    try {
      await navigator.clipboard.writeText(url);
      clearTimeout(copyTimer);
      copyStatus.textContent = "Холбоосыг хууллаа.";
      copyTimer = setTimeout(() => { copyStatus.textContent = ""; }, 3500);
    } catch {
      window.prompt("Дууны холбоос", url);
    }
  }, showShareLabel ? "btn btn-dark" : "icon-button");
  copy.setAttribute("aria-label", "Линк хуулах");
  copy.title = "Линк хуулах";
  copyControl.append(copy, copyStatus);
  const menu = element("details", null, "sound-menu");
  const summary = element("summary", "⋯", "icon-button");
  summary.setAttribute("aria-label", "Дууны бусад үйлдэл");
  const options = element("div", null, "menu-options");
  options.append(
    action("Татах", () => {
      menu.open = false;
      summary.focus();
      downloadSound(sound);
    }),
    action("Мэдэгдэх", () => {
      menu.open = false;
      summary.focus();
      reportSound = sound;
      byId("reportForm").reset();
      byId("reportStatus").textContent = "";
      reportDialog.showModal();
    })
  );
  menu.append(summary, options);
  actions.append(favoriteButton(sound), copyControl, menu);
  return actions;
}

document.addEventListener("click", (event) => {
  for (const menu of document.querySelectorAll(".sound-menu[open]")) {
    if (!menu.contains(event.target)) menu.open = false;
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const menu = document.activeElement?.closest(".sound-menu[open]");
  if (menu) {
    menu.open = false;
    menu.querySelector("summary").focus();
  }
});

function soundMeta(sound) {
  const meta = element("div", null, "sound-meta");
  meta.append(element("span", soundCategory(sound), "badge"));
  if (sound.created_at) {
    const date = new Date(sound.created_at);
    const label = [date.getFullYear(), date.getMonth() + 1, date.getDate()].join(".");
    const published = element("time", label, "small sound-date");
    published.dateTime = sound.created_at;
    meta.append(published);
  }
  return meta;
}

function soundPlayButton(sound, labelled = false) {
  const play = action(labelled ? null : "▶", () => playSound(sound), labelled ? "btn btn-green detail-play" : "play");
  play.dataset.playSound = sound.public_id;
  play.dataset.soundTitle = sound.title;
  if (labelled) {
    const mark = element("span", "▶", "play-mark");
    mark.setAttribute("aria-hidden", "true");
    play.append(mark, element("span", "Тоглуулах", "play-label"));
  }
  return play;
}

function renderSound(sound) {
  const card = element("article", null, "sound");
  const row = element("div", null, "sound-row");
  const info = element("div", null, "sound-info");
  const title = element("a", sound.title, "panel-title");
  title.href = soundPage(sound.public_id);
  info.append(title, soundMeta(sound));
  row.append(soundPlayButton(sound), info, soundActions(sound));
  card.append(row);
  return card;
}

function renderWeeklySound(sound, plays) {
  const card = element("article", null, "sound sound-row weekly-track");
  card.dataset.weeklyId = sound.public_id;
  const play = soundPlayButton(sound);
  const save = favoriteButton(sound);
  const title = element("a", sound.title, "panel-title");
  title.href = soundPage(sound.public_id);
  play.dataset.weeklyAction = "play";
  title.dataset.weeklyAction = "link";
  save.dataset.weeklyAction = "favorite";
  const info = element("div", null, "sound-info");
  info.append(title, element("span", playCountFormat.format(plays) + " тоглуулалт", "small"));
  card.append(play, info, save);
  return card;
}

function hasFilters() {
  return showFavorites || activeCategory !== allCategories[0] || Boolean(search.value.trim());
}

function renderWeekly() {
  weeklySection.hidden = requestedId !== null || hasFilters() || loading || loadFailed;
  if (weeklySection.hidden) return;
  const soundsById = new Map(allSounds.map((sound) => [sound.public_id, sound]));
  const tracks = (weeklyPlays || []).flatMap((item) => {
    const sound = soundsById.get(item.sound_id);
    return sound ? [renderWeeklySound(sound, item.play_count)] : [];
  });
  const focused = document.activeElement;
  const focusedId = focused?.closest("[data-weekly-id]")?.dataset.weeklyId;
  const scrollLeft = weeklyTracks.scrollLeft;
  weeklyTracks.replaceChildren(...tracks);
  weeklyTracks.hidden = !tracks.length;
  weeklyTracks.scrollLeft = scrollLeft;
  weeklyNotice.hidden = Boolean(tracks.length);
  if (!tracks.length) {
    weeklyNotice.textContent = weeklyFailed ? "Түгээмэл дуунуудыг ачаалж чадсангүй."
      : weeklyPlays === null ? "Тоглуулалтыг ачаалж байна…" : "Одоогоор жагсаах дуу алга.";
  }
  if (focusedId) {
    const current = tracks.find((track) => track.dataset.weeklyId === focusedId);
    (current?.querySelector('[data-weekly-action="' + focused.dataset.weeklyAction + '"]') || favoritesToggle)
      .focus({ preventScroll: true });
  }
  updatePlayButtons();
}

async function loadWeekly() {
  const request = ++weeklyRequest;
  try {
    const { data, error } = await client.rpc("wiksound_weekly_popular");
    if (error) throw error;
    if (request === weeklyRequest) {
      weeklyPlays = data || [];
      weeklyFailed = false;
    }
  } catch {
    if (request === weeklyRequest) weeklyFailed = true;
  }
  if (request === weeklyRequest) renderWeekly();
}

function renderDetail(sound) {
  const card = element("article");
  const title = element("h1", sound.title);
  const actions = element("div", null, "detail-actions");
  actions.append(soundPlayButton(sound, true), soundActions(sound, true));
  card.append(soundMeta(sound), title, actions);
  if (sound.source) {
    const source = element("p", "Эх сурвалж · ", "muted sound-source");
    const url = httpUrl(sound.source);
    if (url) {
      const link = element("a", sound.source, "panel-title");
      link.href = url;
      source.append(link);
    } else {
      source.append(sound.source);
    }
    card.append(source);
  }
  return card;
}

function showCatalogState(message, label, onAction) {
  grid.replaceChildren();
  catalogState.hidden = false;
  catalogMessage.textContent = message;
  catalogAction.hidden = !label;
  catalogAction.textContent = label || "";
  catalogAction.onclick = onAction || null;
}

function updateSearch() {
  clearSearch.hidden = !search.value;
  renderList();
}

function resetFilters() {
  search.value = "";
  clearSearch.hidden = true;
  showFavorites = false;
  selectCategory(pills.querySelector("button"), allCategories[0]);
  search.focus();
}

function renderList() {
  cancelRoulette();
  favoritesToggle.setAttribute("aria-pressed", showFavorites);
  byId("favoritesMark").textContent = showFavorites ? "♥" : "♡";
  renderWeekly();
  const count = byId("count");
  count.textContent = "";
  if (loading) {
    showCatalogState("Дууны жагсаалтыг ачаалж байна…");
    return;
  }
  if (loadFailed) {
    showCatalogState("Дууны жагсаалтыг ачаалж чадсангүй.", "Дахин оролдох", async () => {
      catalogMessage.focus();
      loading = true;
      renderList();
      await loadCatalog();
      const focusedMessage = document.activeElement === catalogMessage;
      renderList();
      if (focusedMessage) (loadFailed ? catalogAction : search).focus();
    });
    return;
  }
  const list = filteredSounds();
  const filtered = hasFilters();
  const related = detailSound && !filtered ? list.filter((sound) => soundCategory(sound) === soundCategory(detailSound)) : [];
  if (detailSound) {
    byId("libraryTitle").textContent = related.length && related.length === list.length ? "Ижил ангиллын дуу" : "Бусад дуу";
  }
  if (!list.length) {
    if (showFavorites && !allSounds.some((sound) => favorites.has(sound.public_id))) {
      showCatalogState("Дуртай дуу хадгалаагүй байна.", "Бүх дуу харах", resetFilters);
    } else if (filtered) showCatalogState("Тохирох дуу олдсонгүй.", "Шүүлтүүр арилгах", resetFilters);
    else showCatalogState(detailSound ? "Сонсох өөр дуу алга." : "Нийтлэгдсэн дуу алга.");
    return;
  }
  catalogState.hidden = true;
  count.textContent = list.length + " дуу";
  if (related.length && related.length < list.length) {
    const rest = list.filter((sound) => soundCategory(sound) !== soundCategory(detailSound));
    grid.replaceChildren(element("h3", "Ижил ангиллын дуу", "grid-heading"), ...related.map(renderSound),
      element("h3", "Өөр ангиллын дуу", "grid-heading"), ...rest.map(renderSound));
  } else {
    grid.replaceChildren(...list.map(renderSound));
  }
  updatePlayButtons();
}

async function loadDetail() {
  if (requestedId === null) return;
  detail.hidden = false;
  detail.replaceChildren(element("p", "Дууг ачаалж байна…", "muted detail-message"));
  if (!uuidPattern.test(requestedId)) {
    detail.textContent = "Ийм дуу олдсонгүй.";
    return;
  }
  const { data, error } = await client.from("sounds").select(soundFields)
    .eq("status", "published").eq("public_id", requestedId).maybeSingle();
  if (error || !data) {
    detail.textContent = error ? "Дууг ачаалж чадсангүй." : "Ийм дуу олдсонгүй.";
    return;
  }
  detailSound = data;
  document.title = data.title + " · Wiksound";
  detail.replaceChildren(renderDetail(data));
  const heading = element("h2", "Бусад дуу", "library-heading");
  heading.id = "libraryTitle";
  heading.tabIndex = -1;
  byId("libraryTitle").replaceWith(heading);
  updatePlayButtons();
}

async function loadCatalog() {
  const request = ++catalogRequest;
  try {
    const data = await readPages(() => client.from("sounds").select(soundFields)
      .eq("status", "published").order("created_at", { ascending: false }).order("public_id"));
    if (request === catalogRequest) {
      allSounds = data;
      loadFailed = false;
    }
  } catch {
    if (request === catalogRequest) loadFailed = true;
  } finally {
    if (request === catalogRequest) loading = false;
  }
}

byId("cancelReport").onclick = () => reportDialog.close();
byId("reportForm").onsubmit = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const status = byId("reportStatus");
  button.disabled = true;
  status.textContent = "Илгээж байна…";
  try {
    const { error } = await client.rpc("wiksound_report_sound", {
      sound_key: reportSound.public_id,
      reason_input: byId("reportReason").value,
      note_input: byId("reportNote").value.trim(),
    });
    if (error) throw error;
    reportDialog.close();
    notify("Мэдэгдлийг админд илгээлээ.");
  } catch {
    status.textContent = "Илгээж чадсангүй. Дахин оролдоорой.";
  } finally {
    button.disabled = false;
  }
};

const drop = byId("drop");
const uploadStatus = byId("uploadStatus");
const titleInput = byId("titleInput");
const sourceInput = byId("sourceInput");
const uploadControls = [drop, fileInput, titleInput, byId("catInput"), sourceInput,
  byId("keywordsInput"), uploadButton, byId("closeUpload")];

function fieldError(input, errorId, message) {
  byId(errorId).textContent = message;
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  return Boolean(message);
}

function uploadState(message, error = false) {
  uploadStatus.textContent = message;
  uploadStatus.toggleAttribute("data-error", error);
}

function fileExtension(file) {
  return file?.name.split(".").pop()?.toLowerCase();
}

function fileError(file) {
  if (!file) return "Эхлээд дууны файлаа сонгоорой.";
  if (!Object.hasOwn(audioTypes, fileExtension(file))) return "MP3, WAV эсвэл OGG файл сонгоорой.";
  if (file.size === 0) return "Файл хоосон байна.";
  if (file.size > 10485760) return "Файлын хэмжээ 10 МБ-аас их байна.";
  return "";
}

function selectFile(file) {
  if (!file || uploadButton.disabled) return;
  selectedFile = file;
  submission = null;
  byId("fileName").textContent = file.name + " · " + Math.max(1, Math.round(file.size / 1024)) + " КБ";
  fieldError(drop, "fileError", fileError(file));
  uploadState("");
}
byId("openUpload").onclick = () => { if (!uploadDialog.open) uploadDialog.showModal(); };
byId("closeUpload").onclick = () => uploadDialog.close();
uploadDialog.addEventListener("cancel", (event) => {
  if (uploadButton.disabled) event.preventDefault();
});
drop.onclick = () => {
  fileInput.value = "";
  fileInput.click();
};
fileInput.onchange = () => selectFile(fileInput.files[0]);
drop.ondragover = (event) => {
  event.preventDefault();
  if (!drop.disabled) drop.classList.add("drag");
};
drop.ondragleave = () => drop.classList.remove("drag");
drop.ondrop = (event) => {
  event.preventDefault();
  drop.classList.remove("drag");
  selectFile(event.dataTransfer.files[0]);
};
titleInput.oninput = () => { if (titleInput.value.trim()) fieldError(titleInput, "titleError", ""); };
sourceInput.oninput = () => { if (sourceInput.value.trim()) fieldError(sourceInput, "sourceError", ""); };

uploadForm.onsubmit = async (event) => {
  event.preventDefault();
  if (uploadButton.disabled) return;
  uploadState("");
  const title = titleInput.value.trim();
  const source = sourceInput.value.trim();
  const keywords = byId("keywordsInput").value.trim();
  const category = byId("catInput").value;
  const invalidFile = fieldError(drop, "fileError", fileError(selectedFile));
  const invalidTitle = fieldError(titleInput, "titleError", title ? "" : "Дууны нэрийг бичээрэй.");
  const invalidSource = fieldError(sourceInput, "sourceError", source ? "" : "Эх сурвалжийн линк эсвэл тайлбарыг бичээрэй.");
  if (invalidFile || invalidTitle || invalidSource) {
    const firstInvalid = uploadForm.querySelector('[aria-invalid="true"]');
    firstInvalid.focus();
    return;
  }
  const extension = fileExtension(selectedFile);
  uploadControls.forEach((input) => { input.disabled = true; });
  uploadState("Дуу оруулж байна…");
  try {
    const values = [title, source, keywords, category].join("\u0000");
    if (submission?.values !== values) submission = { key: crypto.randomUUID(), values };
    const { data: filename, error: reservationError } = await client.rpc("wiksound_reserve_sound", {
      sound_key: submission.key,
      title_input: title,
      category_input: category,
      source_input: source,
      keywords_input: keywords,
      extension_input: extension,
    });
    if (reservationError) throw reservationError;
    const { error: uploadError } = await client.storage.from(SUBMISSION_BUCKET)
      .upload(filename, selectedFile, { contentType: audioTypes[extension], upsert: false });
    uploadState("Дууг нийтэлж байна…");
    const { error: finishError } = await client.rpc("wiksound_finish_sound", { sound_key: submission.key });
    if (finishError) throw uploadError || finishError;
    selectedFile = null;
    submission = null;
    uploadForm.reset();
    byId("fileName").textContent = "Файл сонгогдоогүй";
    uploadState("");
    uploadDialog.close();
    notify("Дуу нийтлэгдлээ.");
    await loadCatalog();
    renderList();
  } catch {
    uploadState("Дууг нийтэлж чадсангүй. Дахин оролдоорой.", true);
  } finally {
    uploadControls.forEach((input) => { input.disabled = false; });
  }
};

window.copyDonation = async () => {
  try {
    await navigator.clipboard.writeText("11003800 8099119955");
    const notice = byId("copiedMsg");
    notice.style.display = "block";
    setTimeout(() => { notice.style.display = "none"; }, 3000);
  } catch {
    window.prompt("Дансны дугаар", "11003800 8099119955");
  }
};

search.oninput = updateSearch;
clearSearch.onclick = () => {
  search.value = "";
  updateSearch();
  search.focus();
};
function cancelRoulette() {
  clearTimeout(rouletteTimer);
  highlightedCard?.classList.remove("roulette");
  highlightedCard = null;
  randomButton.classList.remove("rolling");
}

randomButton.onclick = () => {
  cancelRoulette();
  const sounds = filteredSounds();
  if (!sounds.length) return;
  const choices = sounds.length > 1 ? sounds.filter((sound) => sound.public_id !== currentSound?.public_id) : sounds;
  const selected = choices[Math.floor(Math.random() * choices.length)];
  if (reducedMotion.matches) return playSound(selected, true);

  const winner = grid.querySelector('[data-play-sound="' + selected.public_id + '"]')?.closest(".sound");
  if (!winner) return playSound(selected, true);
  const visible = [...grid.querySelectorAll(".sound")].filter(card => {
    const rect = card.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < innerHeight;
  });
  if (visible.length >= 2) randomButton.classList.add("rolling");
  let step = 0;
  function advance() {
    highlightedCard?.classList.remove("roulette");
    if (step === 5 || visible.length < 2 || reducedMotion.matches) {
      playSound(selected, true);
      if (!reducedMotion.matches) {
        if (visible.length < 2) randomButton.classList.add("rolling");
        winner.scrollIntoView({ block: "nearest", behavior: "smooth" });
        highlightedCard = winner;
        winner.classList.add("roulette");
        rouletteTimer = setTimeout(cancelRoulette, 560);
      }
      return;
    }
    highlightedCard = visible[step % visible.length];
    highlightedCard.classList.add("roulette");
    rouletteTimer = setTimeout(advance, 70 + 19 * step++);
  }
  advance();
};
renderPills();
renderList();
Promise.all([loadCatalog(), loadDetail()]).then(renderList);
if (requestedId === null) loadWeekly();
