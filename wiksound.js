"use strict";

const client = createSoundClient();
const grid = byId("grid");
const detail = byId("detail");
const feedback = byId("feedback");
const search = byId("search");
const reportDialog = byId("reportDialog");
const uploadButton = byId("uploadBtn");
const fileInput = byId("fileInput");
const allCategories = ["Бүгд", ...categories];
const soundFields = "public_id,title,category,keywords,source,created_at,file_url,file_name,storage_bucket";
const requestedId = new URLSearchParams(location.search).get("sound");
let allSounds = [];
let activeCategory = allCategories[0];
let detailSound = null;
let loading = true;
let loadFailed = false;
let selectedFile;
let submission;
let reportSound;
let activePlayer;
let playbackRequest = 0;

function soundPage(id) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("sound", id);
  return url.href;
}

function filteredSounds() {
  const sounds = allSounds.filter((sound) => sound.public_id !== detailSound?.public_id
    && (activeCategory === allCategories[0] || sound.category === activeCategory)
    && soundMatches(sound, search.value));
  if (!detailSound || activeCategory !== allCategories[0] || search.value.trim()) return sounds;
  const sameCategory = (sound) => Number(sound.category === detailSound.category);
  return sounds.sort((left, right) => sameCategory(right) - sameCategory(left));
}

function renderPills() {
  byId("pills").replaceChildren(...allCategories.map((category) => {
    const selected = category === activeCategory;
    const button = action(category, () => {
      activeCategory = category;
      renderPills();
      renderList();
    }, selected ? "pill active" : "pill");
    button.setAttribute("aria-pressed", selected);
    return button;
  }));
}

function pausePlayback() {
  playbackRequest++;
  activePlayer?.pause();
  activePlayer = null;
}

async function playSound(sound, player, button) {
  if (activePlayer === player && !player.paused) {
    pausePlayback();
    return;
  }
  pausePlayback();
  const request = playbackRequest;
  activePlayer = player;
  button.disabled = true;
  try {
    if (!player.src || (player.dataset.expires && Number(player.dataset.expires) <= Date.now())) {
      player.src = await audioUrl(client, sound);
      if (sound.storage_bucket === SUBMISSION_BUCKET) player.dataset.expires = String(Date.now() + 270000);
    }
    if (request === playbackRequest && player.isConnected) {
      player.hidden = false;
      await player.play();
    }
  } catch {
    if (request === playbackRequest) feedback.textContent = "Дууг тоглуулж чадсангүй. Дахин оролдоорой.";
  } finally {
    button.disabled = false;
  }
}

async function copySoundLink(sound) {
  const url = soundPage(sound.public_id);
  try {
    await navigator.clipboard.writeText(url);
    feedback.textContent = "Дууны хуудасны холбоосыг хууллаа.";
  } catch {
    window.prompt("Дууны холбоос", url);
  }
}

async function downloadSound(sound) {
  try {
    const link = element("a");
    link.href = await audioUrl(client, sound, true);
    link.download = sound.file_name || "";
    document.body.append(link);
    link.click();
    link.remove();
  } catch {
    feedback.textContent = "Татах холбоос үүсгэж чадсангүй.";
  }
}

function renderSound(sound, selected = false) {
  const card = element("article", null, selected ? "" : "sound");
  const header = element("div", null, "top");
  header.append(element("span", sound.category || "Бусад", "badge"));
  if (sound.created_at) {
    header.append(element("span", new Date(sound.created_at).toLocaleDateString("mn-MN"), "small"));
  }
  const title = selected ? element("h1", sound.title) : element("a", sound.title, "panel-title");
  if (!selected) title.href = soundPage(sound.public_id);
  const player = element("audio");
  player.controls = true;
  player.preload = "none";
  player.hidden = true;
  const play = action("▶", () => playSound(sound, player, play), "play");
  play.setAttribute("aria-label", "Тоглуулах");
  player.addEventListener("play", () => {
    if (activePlayer !== player) {
      pausePlayback();
      activePlayer = player;
    }
    play.textContent = "⏸";
    play.setAttribute("aria-label", "Түр зогсоох");
    card.classList.add("playing");
  });
  function showPaused() {
    play.textContent = "▶";
    play.setAttribute("aria-label", "Тоглуулах");
    card.classList.remove("playing");
  }
  player.addEventListener("pause", showPaused);
  player.addEventListener("ended", showPaused);
  const actions = element("div", null, "actions");
  actions.append(
    action("🔗 Линк хуулах", () => copySoundLink(sound)),
    action("⬇ Татах", () => downloadSound(sound)),
    action("Мэдэгдэх", () => {
      reportSound = sound;
      byId("reportForm").reset();
      byId("reportStatus").textContent = "";
      reportDialog.showModal();
    })
  );
  card.append(header, title);
  if (selected && sound.source) {
    const source = element("p", "Эх сурвалж · ", "muted");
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
  card.append(play, player, actions);
  return card;
}

function renderList() {
  if (grid.contains(activePlayer)) pausePlayback();
  byId("count").textContent = "";
  if (loading || loadFailed) {
    grid.replaceChildren(element("p", loading ? "Дууны жагсаалтыг ачаалж байна…" : "Дууны жагсаалтыг ачаалж чадсангүй.", "muted"));
    return;
  }
  const list = filteredSounds();
  const count = byId("count");
  count.textContent = (detailSound ? "Бусад дуу · " : "") + list.length + " дуу";
  const cards = list.map((sound) => renderSound(sound));
  grid.replaceChildren(...(cards.length ? cards : [element("p", "Тохирох дуу олдсонгүй.", "muted")]));
}

async function loadDetail() {
  if (requestedId === null) return;
  detail.hidden = false;
  detail.textContent = "Дууг ачаалж байна…";
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestedId)) {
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
  detail.replaceChildren(renderSound(data, true));
}

async function loadCatalog() {
  try {
    allSounds = await readPages(() => client.from("sounds").select(soundFields)
      .eq("status", "published").order("created_at", { ascending: false }).order("public_id"));
    loadFailed = false;
  } catch {
    loadFailed = true;
  } finally {
    loading = false;
  }
}

byId("cancelReport").onclick = () => reportDialog.close();
byId("reportForm").onsubmit = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const status = byId("reportStatus");
  button.disabled = true;
  status.textContent = "Дуу оруулж байна…";
  try {
    const { error } = await client.rpc("wiksound_report_sound", {
      sound_key: reportSound.public_id,
      reason_input: byId("reportReason").value,
      note_input: byId("reportNote").value.trim(),
    });
    if (error) throw error;
    reportDialog.close();
    feedback.textContent = "Мэдэгдлийг админд илгээлээ.";
  } catch {
    status.textContent = "Илгээж чадсангүй. Дахин оролдоорой.";
  } finally {
    button.disabled = false;
  }
};

const drop = byId("drop");
function selectFile(file) {
  if (!file || uploadButton.disabled) return;
  selectedFile = file;
  submission = null;
  byId("fileName").textContent = file.name + " (" + Math.round(file.size / 1024) + " KB)";
}
drop.onclick = () => fileInput.click();
drop.onkeydown = (event) => {
  if (event.key !== " " && event.key !== "Enter") return;
  event.preventDefault();
  fileInput.click();
};
fileInput.onchange = () => selectFile(fileInput.files[0]);
drop.ondragover = (event) => { event.preventDefault(); drop.classList.add("drag"); };
drop.ondragleave = () => drop.classList.remove("drag");
drop.ondrop = (event) => {
  event.preventDefault();
  drop.classList.remove("drag");
  selectFile(event.dataTransfer.files[0]);
};

uploadButton.onclick = async () => {
  const status = byId("uploadStatus");
  const title = byId("titleInput").value.trim();
  const source = byId("sourceInput").value.trim();
  const keywords = byId("keywordsInput").value.trim();
  const category = byId("catInput").value;
  const extension = selectedFile?.name.split(".").pop()?.toLowerCase();
  const audioTypes = { mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg" };
  if (!selectedFile?.size || !Object.hasOwn(audioTypes, extension) || selectedFile.size > 10485760) {
    status.textContent = "10 MB хүртэлх MP3, WAV эсвэл OGG файл сонгоорой.";
    return;
  }
  if (!title || !source) {
    status.textContent = "Дууны нэр болон эх сурвалжийг бичээрэй.";
    return;
  }
  const inputs = ["titleInput", "catInput", "sourceInput", "keywordsInput", "fileInput", "uploadBtn"].map(byId);
  inputs.forEach((input) => { input.disabled = true; });
  status.textContent = "Илгээж байна…";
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
    const { error: finishError } = await client.rpc("wiksound_finish_sound", { sound_key: submission.key });
    if (finishError) throw uploadError || finishError;
    status.textContent = "Дуу нийтлэгдлээ.";
    selectedFile = null;
    submission = null;
    inputs.filter((input) => input.tagName === "INPUT").forEach((input) => { input.value = ""; });
    byId("fileName").textContent = "Файл сонгогдоогүй";
    await loadCatalog();
    renderList();
  } catch {
    status.textContent = "Дууг илгээж чадсангүй. Дахин оролдоорой.";
  } finally {
    inputs.forEach((input) => { input.disabled = false; });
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

search.oninput = renderList;
byId("randomBtn").onclick = () => {
  const buttons = grid.querySelectorAll(".play");
  if (buttons.length) buttons[Math.floor(Math.random() * buttons.length)].click();
};
renderPills();
renderList();
Promise.all([loadCatalog(), loadDetail()]).then(renderList);
