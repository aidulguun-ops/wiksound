"use strict";

const SUBMISSION_BUCKET = "wiksound-submissions";
const categories = ["Сонгодог meme", "Хөөмий / Дуу", "Кино", "Спорт", "Reaction", "Бусад"];
const reportReasons = {
  copyright: "Зохиогчийн эрх",
  duplicate: "Давхардсан дуу",
  inappropriate: "Зохисгүй агуулга",
  other: "Бусад",
};
const byId = (id) => document.getElementById(id);

function createSoundClient() {
  return window.supabase.createClient(
    "https://fbdsawpsijehxywagnnl.supabase.co",
    "sb_publishable_Q3cBy07j6m7FPW5N79-6Cw_ZbDW791_"
  );
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(label, handler, className) {
  const button = element("button", label, className);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

const romanLetters = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z",
  и: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", ө: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ү: "u", ф: "f", х: "kh", ц: "ts",
  ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

function normalizeSearch(value) {
  return String(value ?? "").normalize("NFC").toLowerCase()
    .replace(/[а-яёөү]/g, (letter) => romanLetters[letter])
    .normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/k(?=h)/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function soundMatches(sound, query) {
  const text = normalizeSearch([sound.title, sound.category, sound.keywords].join(" "));
  return normalizeSearch(query).split(" ").every((word) => text.includes(word));
}

function httpUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

async function audioUrl(client, sound, download = false) {
  if (sound.storage_bucket === SUBMISSION_BUCKET) {
    const { data, error } = await client.storage.from(SUBMISSION_BUCKET)
      .createSignedUrl(sound.file_name, 300, download ? { download: true } : {});
    if (error) throw error;
    return data.signedUrl;
  }
  const url = httpUrl(sound.file_url);
  if (!url) throw new Error("Дууны файл олдсонгүй.");
  if (download && url.includes("/storage/v1/object/public/")) {
    const downloadUrl = new URL(url);
    downloadUrl.searchParams.set("download", "");
    return downloadUrl.href;
  }
  return url;
}

async function readPages(query) {
  const rows = [];
  const pageSize = 200;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query().range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}
