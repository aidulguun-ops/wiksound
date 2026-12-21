// GitHub Pages serves static HTML. Resolve the published installer at runtime.
(() => {
  const version = document.getElementById("wbVersion");
  const download = document.getElementById("wbDownload");
  const details = document.getElementById("wbRelease");
  const label = document.getElementById("wbDownloadLabel");
  const releases = "https://github.com/aidulguun-ops/Wikbanner/releases";
  const interval = 5 * 60 * 1000;
  let checkedAt = 0;
  let checking = false;

  function display(release) {
    const tag = release.tag_name;
    if (release.draft !== false || release.prerelease !== false ||
        typeof tag !== "string" || !/^v?\d+\.\d+\.\d+$/.test(tag) ||
        !Array.isArray(release.assets)) return;

    const number = tag.replace(/^v/, "");
    const file = `Wikbanner-Setup-${number}.exe`;
    const url = `${releases}/download/${tag}/${file}`;
    const installer = release.assets.find(asset => asset.name === file &&
      asset.state === "uploaded" && asset.browser_download_url === url &&
      Number.isSafeInteger(asset.size) && asset.size > 0);

    // Only offer a direct EXE when it belongs to this exact release.
    const page = `${releases}/tag/${tag}`;
    version.textContent = "v" + number;
    version.hidden = false;
    details.href = page;
    download.href = installer ? url : page;
    label.textContent = installer ? "Windows-д татах" : "GitHub дээр үзэх";
    download.title = installer
      ? `Windows x64 · EXE · ${Math.max(1, Math.round(installer.size / 1048576))} МБ`
      : "GitHub Releases";
  }

  async function update() {
    if (document.hidden || checking || Date.now() - checkedAt < interval) return;
    checkedAt = Date.now();
    checking = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch("https://api.github.com/repos/aidulguun-ops/Wikbanner/releases/latest", {
        cache: "no-cache", credentials: "omit", signal: controller.signal
      });
      if (response.ok) display(await response.json());
    } catch {
      // Keep the last verified links or GitHub's stable /latest fallback.
    } finally {
      clearTimeout(timeout);
      checking = false;
    }
  }

  update();
  setInterval(update, interval);
  document.addEventListener("visibilitychange", update);
  window.addEventListener("pageshow", update);
})();
