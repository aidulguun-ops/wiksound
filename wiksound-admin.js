"use strict";

const client = createSoundClient();
const status = byId("status");
const login = byId("login");
const admin = byId("admin");
let sounds = [];
let reports = [];
let refreshRequest = 0;

async function refresh() {
  const request = ++refreshRequest;
  status.textContent = "Ачаалж байна…";
  try {
    const [updatedSounds, updatedReports] = await Promise.all([
      readPages(() => client.from("sounds").select("*")
        .order("created_at", { ascending: false }).order("public_id")),
      readPages(() => client.from("sound_reports").select("*")
        .is("resolved_at", null).order("created_at", { ascending: false }).order("id")),
    ]);
    if (request !== refreshRequest) return;
    sounds = updatedSounds;
    reports = updatedReports;
    render();
    status.textContent = "";
  } catch {
    if (request === refreshRequest) status.textContent = "Мэдээллийг ачаалж чадсангүй.";
  }
}

async function showSession(session) {
  if (session) {
    const { data, error } = await client.rpc("wiksound_is_admin");
    if (data === true && !error) {
      login.hidden = true;
      admin.hidden = false;
      await refresh();
      return;
    }
    await client.auth.signOut({ scope: "local" });
    status.textContent = error ? "Админ эрхийг шалгаж чадсангүй." : "Энэ бүртгэлд админ эрх байхгүй.";
  }
  refreshRequest++;
  sounds = [];
  reports = [];
  render();
  admin.hidden = true;
  login.hidden = false;
}

login.onsubmit = async (event) => {
  event.preventDefault();
  const button = byId("loginBtn");
  button.disabled = true;
  status.textContent = "Нэвтэрч байна…";
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: byId("email").value.trim(),
      password: byId("password").value,
    });
    byId("password").value = "";
    if (error) throw error;
    await showSession(data.session);
  } catch {
    status.textContent = "Нэвтэрч чадсангүй. Имэйл, нууц үгээ шалгаарай.";
  } finally {
    button.disabled = false;
  }
};

byId("logout").onclick = async () => {
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) {
    status.textContent = "Системээс гарч чадсангүй.";
    return;
  }
  status.textContent = "";
  await showSession(null);
};
byId("refresh").onclick = refresh;
byId("search").oninput = renderCatalog;

function adminAction(label, operation, className = "btn btn-dark") {
  return action(label, async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await operation();
    } catch (error) {
      status.textContent = "Үйлдэл амжилтгүй боллоо. " + error.message;
    } finally {
      button.disabled = false;
    }
  }, className);
}

async function updateSound(sound, changes) {
  const { data, error } = await client.from("sounds").update(changes)
    .eq("public_id", sound.public_id).eq("status", sound.status).select("public_id").maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Дууны төлөв өөрчлөгдсөн байна. Жагсаалтаа шинэчилнэ үү.");
}

async function removeSound(sound) {
  if (!confirm("Энэ дуу болон файлыг устгах уу?")) return;
  if (sound.status !== "removed") {
    await updateSound(sound, { status: "removed" });
  }
  try {
    if (sound.file_name) {
      const { error } = await client.storage.from(sound.storage_bucket).remove([sound.file_name]);
      if (error) throw error;
    }
    const { data, error } = await client.from("sounds").delete().eq("public_id", sound.public_id)
      .eq("status", "removed").select("public_id").maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Устгалын төлөв өөрчлөгдсөн байна.");
  } catch (error) {
    await refresh();
    throw error;
  }
  await refresh();
}

function soundEditor(sound) {
  const card = element("article", null, "sound");
  card.append(element("strong", sound.title), element("p", sound.category || "Бусад", "muted"));
  const buttons = element("div", null, "row");
  if (sound.status === "pending" || sound.status === "published") {
    const fields = element("div", null, "row");
    const inputs = [
      ["title", "Нэр", 120], ["source", "Эх сурвалж", 500], ["keywords", "Түлхүүр үг", 300],
    ].map(([key, label, limit]) => {
      const wrapper = element("label", label);
      const input = element("input");
      input.maxLength = limit;
      input.value = sound[key] || "";
      wrapper.append(input);
      fields.append(wrapper);
      return [key, input];
    });
    const changes = () => {
      const values = Object.fromEntries(inputs.map(([key, input]) => [key, input.value.trim()]));
      if (!values.title) throw new Error("Дууны нэрийг бичнэ үү.");
      return values;
    };
    const player = element("audio");
    player.controls = true;
    player.hidden = true;
    buttons.append(
      adminAction("Сонсох", async () => {
        player.src = await audioUrl(client, sound);
        player.hidden = false;
        await player.play();
      }),
      adminAction("Хадгалах", async () => {
        await updateSound(sound, changes());
        await refresh();
      })
    );
    if (sound.status === "pending") {
      buttons.append(adminAction("Баталж нийтлэх", async () => {
        const values = changes();
        if (!values.source) throw new Error("Эх сурвалжийг бичнэ үү.");
        await updateSound(sound, { ...values, status: "published" });
        await refresh();
      }, "btn btn-green"));
    }
    card.append(fields, player);
  }
  const removeLabel = sound.status === "pending" ? "Татгалзаж устгах" : "Устгах";
  buttons.append(adminAction(removeLabel, () => removeSound(sound), "btn btn-red"));
  card.append(buttons);
  return card;
}

function renderCatalog() {
  const published = sounds.filter((sound) => sound.status === "published"
    && soundMatches(sound, byId("search").value));
  byId("catalog").replaceChildren(...(published.length
    ? published.map(soundEditor) : [element("p", "Дуу олдсонгүй.", "muted")]));
}

function render() {
  const pending = sounds.filter((sound) => sound.status === "pending");
  byId("queue").replaceChildren(...(pending.length
    ? pending.map(soundEditor) : [element("p", "Хүлээгдэж буй дуу алга.", "muted")]));
  const cleanup = sounds.filter((sound) => sound.status === "removed"
    || (sound.status === "uploading" && Date.now() - Date.parse(sound.created_at) > 86400000));
  byId("cleanupSection").hidden = !cleanup.length;
  byId("cleanup").replaceChildren(...cleanup.map(soundEditor));
  const soundsById = new Map(sounds.map((sound) => [sound.public_id, sound]));
  const reportCards = reports.map((report) => {
    const card = element("article", null, "report");
    const sound = soundsById.get(report.sound_id);
    const title = element("strong", sound?.title || "Дуу");
    if (sound?.status === "published") {
      const link = element("a", sound.title);
      link.href = "./index.html?sound=" + encodeURIComponent(sound.public_id);
      title.replaceChildren(link);
    }
    card.append(title, element("p", reportReasons[report.reason], "muted"));
    if (report.note) card.append(element("p", report.note));
    card.append(adminAction("Шийдвэрлэсэн", async () => {
      const { error } = await client.from("sound_reports")
        .update({ resolved_at: new Date().toISOString() }).eq("id", report.id).is("resolved_at", null);
      if (error) throw error;
      await refresh();
    }));
    return card;
  });
  byId("reports").replaceChildren(...(reportCards.length
    ? reportCards : [element("p", "Шалгах мэдэгдэл алга.", "muted")]));
  renderCatalog();
}

client.auth.getSession().then(({ data, error }) => {
  if (error) {
    status.textContent = "Нэвтрэлтийн төлөвийг шалгаж чадсангүй.";
    return;
  }
  return showSession(data.session);
});
