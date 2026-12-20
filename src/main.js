import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { t, setLanguage, getLang } from "./i18n.js";
import { renderMarkdown } from "./markdown.js";
import { icon, hydrateIcons } from "./icons.js";
import { flag } from "./flags.js";

hydrateIcons();


// State
let discoveredDevices = [];
let availableReleases = [];
let detectedPorts = [];
let otaLocalFilePath = null;
let usbLocalFilePath = null;
let otaSource = "release"; // "release" | "file"
let usbSource = "release"; // "release" | "file"

function basename(path) {
  return path.split(/[\\/]/).pop();
}

// Wires a release/local-file segmented toggle: shows only the relevant
// form group and clears the other source's state so it can't linger and
// get picked up by mistake after switching back.
function setupSourceToggle({ prefix, onSwitch }) {
  const releaseBtn = document.getElementById(`${prefix}-source-release`);
  const fileBtn = document.getElementById(`${prefix}-source-file`);
  const releaseGroup = document.getElementById(`${prefix}-release-group`);
  const fileGroup = document.getElementById(`${prefix}-file-group`);

  function select(source) {
    releaseBtn.classList.toggle("active", source === "release");
    fileBtn.classList.toggle("active", source === "file");
    releaseGroup.classList.toggle("hidden", source !== "release");
    fileGroup.classList.toggle("hidden", source !== "file");
    onSwitch(source);
  }

  releaseBtn.addEventListener("click", () => select("release"));
  fileBtn.addEventListener("click", () => select("file"));
  return select;
}

const selectOtaSource = setupSourceToggle({
  prefix: "ota",
  onSwitch: (source) => {
    otaSource = source;
    otaLocalFilePath = null;
    otaLocalFirmwareInfo = null;
    updateLocalOtaFileStatus();
    const el = document.getElementById("ota-file-name");
    if (el) el.textContent = "";
  },
});

const selectUsbSource = setupSourceToggle({
  prefix: "usb",
  onSwitch: (source) => {
    usbSource = source;
    usbLocalFilePath = null;
    usbLocalFirmwareInfo = null;
    updateLocalUsbFileStatus();
    updateUsbFlashButton();
    const el = document.getElementById("usb-file-name");
    if (el) el.textContent = "";
  },
});

// DOM Elements
const tabs = document.querySelectorAll(".tab-btn");
const tabPanes = document.querySelectorAll(".tab-pane");
const btnScan = document.getElementById("btn-scan");
const scanLoading = document.getElementById("scan-loading");
const devicesContainer = document.getElementById("devices-container");
const emptyDevices = document.getElementById("empty-devices");
const emptyBtnRetry = document.getElementById("empty-btn-retry");
const emptyBtnWifi = document.getElementById("empty-btn-wifi");
const footerDongleSummary = document.getElementById("footer-dongle-summary");

const otaIpInput = document.getElementById("ota-ip");

// The update password field is shown only for a bridge that says it has one, or that could not be asked (so a
// password can still be given). It is asked again each time the address changes.
let otaPasswordCheck = 0;
async function refreshOtaPasswordField() {
  const group = document.getElementById("ota-password-group");
  const ip = otaIpInput.value.trim();
  const check = ++otaPasswordCheck;
  let needed = false;
  if (ip) {
    try {
      needed = (await invoke("ota_password_needed", { ip })) !== false;
    } catch (err) {
      needed = true;
    }
  }
  if (check !== otaPasswordCheck) return; // the address changed meanwhile
  group.classList.toggle("hidden", !needed);
  if (!needed) document.getElementById("ota-password").value = "";
}
let otaPasswordTimer = null;
otaIpInput.addEventListener("input", () => {
  clearTimeout(otaPasswordTimer);
  otaPasswordTimer = setTimeout(refreshOtaPasswordField, 600);
});
const btnUseDetectedIp = document.getElementById("btn-use-detected-ip");
const otaReleaseSelect = document.getElementById("ota-release-select");
const btnStartOta = document.getElementById("btn-start-ota");
const otaProgressBox = document.getElementById("ota-progress-box");
const otaProgressBar = document.getElementById("ota-progress-bar");
const otaStatusText = document.getElementById("ota-status-text");

const usbPortSelect = document.getElementById("usb-port-select");
const usbReleaseSelect = document.getElementById("usb-release-select");
const btnRefreshPorts = document.getElementById("btn-refresh-ports");
const btnStartUsbFlash = document.getElementById("btn-start-usb-flash");
const usbProgressBox = document.getElementById("usb-progress-box");
const usbProgressBar = document.getElementById("usb-progress-bar");
const usbStatusText = document.getElementById("usb-status-text");

function setupCustomSelect(selectEl) {
  if (!selectEl || selectEl._customSelect) return selectEl?._customSelect;

  selectEl.style.display = "none";

  const wrapper = document.createElement("div");
  wrapper.className = "custom-select-wrapper";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "custom-select-btn";
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");

  const labelSpan = document.createElement("span");
  labelSpan.className = "custom-select-label";

  const arrowSpan = document.createElement("span");
  arrowSpan.className = "custom-select-arrow";
  arrowSpan.innerHTML = icon("chevron-down");

  btn.appendChild(labelSpan);
  btn.appendChild(arrowSpan);

  const menu = document.createElement("ul");
  menu.className = "custom-select-menu hidden";
  menu.setAttribute("role", "listbox");

  wrapper.appendChild(btn);
  wrapper.appendChild(menu);

  selectEl.parentNode.insertBefore(wrapper, selectEl.nextSibling);

  function closeMenu() {
    wrapper.classList.remove("open");
    menu.classList.add("hidden");
    btn.setAttribute("aria-expanded", "false");
  }

  function openMenu() {
    document.querySelectorAll(".custom-select-wrapper.open").forEach((el) => {
      if (el !== wrapper) {
        el.classList.remove("open");
        el.querySelector(".custom-select-menu")?.classList.add("hidden");
        el.querySelector(".custom-select-btn")?.setAttribute("aria-expanded", "false");
      }
    });
    wrapper.classList.add("open");
    menu.classList.remove("hidden");
    btn.setAttribute("aria-expanded", "true");
    const sel = menu.querySelector(".custom-select-item.selected");
    if (sel) sel.scrollIntoView({ block: "nearest" });
  }

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (selectEl.disabled) return;
    if (wrapper.classList.contains("open")) {
      closeMenu();
    } else {
      openMenu();
    }
  });

  btn.addEventListener("keydown", (e) => {
    if (selectEl.disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!wrapper.classList.contains("open")) {
        openMenu();
      } else {
        const items = Array.from(menu.querySelectorAll(".custom-select-item:not(.disabled)"));
        const curr = items.findIndex((it) => it.classList.contains("selected"));
        const next = e.key === "ArrowDown" ? Math.min(items.length - 1, curr + 1) : Math.max(0, curr - 1);
        if (items[next]) items[next].click();
      }
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (wrapper.classList.contains("open")) {
        closeMenu();
      } else {
        openMenu();
      }
    }
  });

  function sync() {
    menu.innerHTML = "";
    const options = Array.from(selectEl.options);
    const selectedOpt = selectEl.options[selectEl.selectedIndex] || options[0];
    labelSpan.textContent = selectedOpt ? selectedOpt.textContent : "";
    btn.title = labelSpan.textContent;

    options.forEach((opt) => {
      const li = document.createElement("li");
      li.className = "custom-select-item";
      li.setAttribute("role", "option");
      li.setAttribute("data-value", opt.value);
      li.textContent = opt.textContent;
      li.title = opt.textContent;

      if (opt.disabled) li.classList.add("disabled");
      if (opt.value === selectEl.value) li.classList.add("selected");

      li.addEventListener("click", (e) => {
        e.stopPropagation();
        if (opt.disabled) return;
        selectEl.value = opt.value;
        labelSpan.textContent = opt.textContent;
        btn.title = opt.textContent;
        menu.querySelectorAll(".custom-select-item").forEach((it) => it.classList.remove("selected"));
        li.classList.add("selected");
        closeMenu();
        selectEl.dispatchEvent(new Event("change", { bubbles: true }));
      });

      menu.appendChild(li);
    });

    btn.disabled = selectEl.disabled;
    wrapper.classList.toggle("disabled", selectEl.disabled);
  }

  const origDescriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  if (origDescriptor && !selectEl._valueIntercepted) {
    selectEl._valueIntercepted = true;
    Object.defineProperty(selectEl, "value", {
      get() {
        return origDescriptor.get.call(this);
      },
      set(val) {
        origDescriptor.set.call(this, val);
        const opt = Array.from(this.options).find((o) => o.value === String(val));
        if (opt) {
          labelSpan.textContent = opt.textContent;
          btn.title = opt.textContent;
          menu.querySelectorAll(".custom-select-item").forEach((it) => {
            it.classList.toggle("selected", it.getAttribute("data-value") === String(val));
          });
        }
      },
    });
  }

  const observer = new MutationObserver(() => sync());
  observer.observe(selectEl, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });

  selectEl.addEventListener("change", () => {
    const selectedOpt = selectEl.options[selectEl.selectedIndex];
    if (selectedOpt) {
      labelSpan.textContent = selectedOpt.textContent;
      btn.title = selectedOpt.textContent;
      menu.querySelectorAll(".custom-select-item").forEach((it) => {
        it.classList.toggle("selected", it.getAttribute("data-value") === selectEl.value);
      });
    }
  });

  document.addEventListener("click", (e) => {
    if (!wrapper.contains(e.target)) closeMenu();
  });

  document.addEventListener("keydown", (e) => {
    if (!wrapper.classList.contains("open")) return;
    if (e.key === "Escape") {
      closeMenu();
      btn.focus();
    }
  });

  selectEl._customSelect = { sync, wrapper, btn, menu };
  selectEl._customSelectSync = sync;

  sync();
  return selectEl._customSelect;
}

let isUsbFlashingInProgress = false;
let usbLocalFirmwareInfo = null;
let otaLocalFirmwareInfo = null;

async function inspectLocalFirmware(path) {
  try {
    return await invoke("inspect_firmware", { path });
  } catch (e) {
    console.warn("inspect_firmware failed:", e);
    return null;
  }
}

function updateLocalUsbFileStatus() {
  const el = document.getElementById("usb-file-psram-status");
  if (!el) return;
  if (!usbLocalFilePath || !usbLocalFirmwareInfo) {
    el.textContent = "";
    el.className = "status-msg hidden";
    return;
  }
  const info = usbLocalFirmwareInfo;
  if (!info.is_valid) {
    el.textContent = t("localFileInvalid");
    el.className = "status-msg status-error";
    return;
  }
  const isPsram = Boolean(lastBoardReport && typeof lastBoardReport === "object" && lastBoardReport.psram);
  if (isPsram && !info.has_psram) {
    el.textContent = t("localFileNoPsram");
    el.className = "status-msg status-warning";
  } else if (!isPsram && info.has_psram) {
    el.textContent = t("localFileRequiresPsram");
    el.className = "status-msg status-error";
  } else if (isPsram && info.has_psram) {
    el.textContent = t("localFilePsramMatch");
    el.className = "status-msg status-success";
  } else {
    el.textContent = "";
    el.className = "status-msg hidden";
  }
}

function updateLocalOtaFileStatus() {
  const el = document.getElementById("ota-file-psram-status");
  if (!el) return;
  if (!otaLocalFilePath || !otaLocalFirmwareInfo) {
    el.textContent = "";
    el.className = "status-msg hidden";
    return;
  }
  const info = otaLocalFirmwareInfo;
  if (!info.is_valid) {
    el.textContent = t("localFileInvalid");
    el.className = "status-msg status-error";
    return;
  }
  if (info.has_psram) {
    el.textContent = t("localFilePsramMatch");
    el.className = "status-msg status-success";
  } else {
    el.textContent = "";
    el.className = "status-msg hidden";
  }
}

function updateUsbFlashButton() {
  if (!btnStartUsbFlash) return;
  if (isUsbFlashingInProgress) {
    btnStartUsbFlash.disabled = true;
    return;
  }
  const port = usbPortSelect ? usbPortSelect.value : "";
  if (!port) {
    btnStartUsbFlash.disabled = true;
    return;
  }
  const report = lastBoardReport;
  if (report && typeof report === "object" && (report.state === "wrong_chip" || report.state === "flash_too_small")) {
    btnStartUsbFlash.disabled = true;
    return;
  }
  if (usbSource === "file" && (!usbLocalFilePath || (usbLocalFirmwareInfo && !usbLocalFirmwareInfo.is_valid))) {
    btnStartUsbFlash.disabled = true;
    return;
  }
  btnStartUsbFlash.disabled = false;
}

let showAllSerialPorts = false;
const checkboxShowAllPortsUsb = document.getElementById("checkbox-show-all-ports-usb");
const checkboxShowAllPortsWifi = document.getElementById("checkbox-show-all-ports-wifi");

function syncShowAllPorts(checked) {
  showAllSerialPorts = checked;
  if (checkboxShowAllPortsUsb) checkboxShowAllPortsUsb.checked = checked;
  if (checkboxShowAllPortsWifi) checkboxShowAllPortsWifi.checked = checked;
  if (typeof renderPorts === "function") renderPorts();
}

if (checkboxShowAllPortsUsb) {
  checkboxShowAllPortsUsb.addEventListener("change", (e) => syncShowAllPorts(e.target.checked));
}
if (checkboxShowAllPortsWifi) {
  checkboxShowAllPortsWifi.addEventListener("change", (e) => syncShowAllPorts(e.target.checked));
}

// USB Mode Toggle (Mise à jour vs Reset Factory)
const btnUsbModeUpdate = document.getElementById("usb-mode-update");
const btnUsbModeFactory = document.getElementById("usb-mode-factory");
let selectedUsbMode = "factory"; // "update" | "factory": first installation unless the board is found ready for an update

function hasPsramAsset(rel, mode) {
  if (!rel || !rel.assets) return false;
  if (mode === "factory") {
    return rel.assets.some((a) => (a.name.includes("factory-psram") || (a.name.includes("psram") && a.name.includes("factory"))) && a.name.endsWith(".bin"));
  }
  return rel.assets.some((a) => (a.name.includes("ota-psram") || (a.name.includes("psram") && !a.name.includes("factory") && !a.name.includes("bootloader"))) && a.name.endsWith(".bin"));
}

function updatePsramWarning() {
  const usbWarn = document.getElementById("usb-release-psram-warning");
  if (usbWarn) {
    const isPsram = Boolean(lastBoardReport && typeof lastBoardReport === "object" && lastBoardReport.psram);
    const tag = usbReleaseSelect ? usbReleaseSelect.value : "";
    const rel = (availableReleases || []).find((r) => r.tag_name === tag);
    if (isPsram && rel && !hasPsramAsset(rel, selectedUsbMode)) {
      usbWarn.textContent = t("releaseNoPsramWarning");
      usbWarn.classList.remove("hidden");
    } else {
      usbWarn.textContent = "";
      usbWarn.classList.add("hidden");
    }
  }
}

if (usbReleaseSelect) {
  usbReleaseSelect.addEventListener("change", updatePsramWarning);
}

if (btnUsbModeUpdate && btnUsbModeFactory) {
  btnUsbModeUpdate.addEventListener("click", () => {
    selectedUsbMode = "update";
    btnUsbModeUpdate.classList.add("active");
    btnUsbModeFactory.classList.remove("active");
    updatePsramWarning();
  });

  btnUsbModeFactory.addEventListener("click", () => {
    selectedUsbMode = "factory";
    btnUsbModeFactory.classList.add("active");
    btnUsbModeUpdate.classList.remove("active");
    updatePsramWarning();
  });
}

// The board on the selected port is read (nothing is written) to tell a new board from one that already runs Open
// Firenet, and the mode is preselected from it (issue #29). The user can still choose the other mode.
let boardCheck = 0;
let lastBoardKey = "";
let lastBoardReport = null;
function showBoardReport() {
  const status = document.getElementById("usb-board-status");
  if (!status) return;
  const report = lastBoardReport;
  if (!report) return;
  const btnCheck = document.getElementById("btn-check-board");
  if (btnCheck) btnCheck.classList.toggle("hidden", report !== "not_checked");
  if (typeof report === "string") {
    status.textContent = t({ checking: "boardChecking", unknown: "boardUnknown", running: "boardRunning", not_checked: "boardNotChecked" }[report]);
    return;
  }
  const key = { blank: "boardBlank", other_layout: "boardOther", ready: "boardReady", wrong_chip: "boardWrongChip", flash_too_small: "boardSmall" }[report.state];
  let text = t(key).replace("{chip}", report.chip.toUpperCase()).replace("{mb}", Math.round(report.flash_bytes / 1048576));
  if (report.psram && report.psram_bytes) {
    const psramMb = Math.round(report.psram_bytes / 1048576);
    text += ` · ${t("psramDetected").replace("{mb}", psramMb)}`;
  } else if (report.psram_bytes) {
    // Quad PSRAM (2 MB): the PSRAM build cannot use it, the board keeps the standard one.
    text += ` · ${t("psramQuad").replace("{mb}", Math.round(report.psram_bytes / 1048576))}`;
  }
  status.textContent = text;
  updatePsramWarning();
  updateLocalUsbFileStatus();
}
// `asked`: the user clicked "Check the board". Without it, only a port that is an ESP32 for sure is read: reading
// restarts the device, and a generic serial adapter may carry something that has nothing to do with us.
async function checkBoard(asked = false) {
  const status = document.getElementById("usb-board-status");
  const port = usbPortSelect.value;
  // The same board as last time (same port, same identity): it is not read again, reading restarts it.
  const seen = (detectedPorts || []).find((p) => p.port_name === port);
  const boardKey = seen ? `${seen.port_name}|${seen.description}` : "";
  if (!asked && boardKey && boardKey === lastBoardKey && lastBoardReport && lastBoardReport !== "checking") {
    showBoardReport();
    renderBoardBanner();
    updateUsbFlashButton();
    return;
  }
  lastBoardKey = boardKey;
  const check = ++boardCheck;
  updateUsbFlashButton();
  if (!port) {
    lastBoardReport = null;
    if (status) status.textContent = "";
    document.getElementById("btn-check-board").classList.add("hidden");
    renderBoardBanner();
    updateUsbFlashButton();
    return;
  }
  // A running Open Firenet shows the port that goes to the stove: the board cannot be read through it, but what it
  // is is known from its USB identity.
  const info = (detectedPorts || []).find((p) => p.port_name === port);
  if (info && info.is_open_firenet) {
    lastBoardReport = "running";
    showBoardReport();
    btnUsbModeUpdate.click();
    renderBoardBanner();
    updateUsbFlashButton();
    return;
  }
  if (!asked && !(info && info.is_espressif)) {
    lastBoardReport = "not_checked";
    showBoardReport();
    renderBoardBanner();
    updateUsbFlashButton();
    return;
  }
  lastBoardReport = "checking";
  showBoardReport();
  updateUsbFlashButton();
  let report = null;
  try {
    report = await invoke("probe_board", { port, lang: getLang() });
  } catch (err) {
    console.warn("board probe:", err);
  }
  if (check !== boardCheck) return; // another port was chosen meanwhile
  lastBoardReport = report || "unknown";
  showBoardReport();
  if (!report) {
    updateUsbFlashButton();
    return;
  }
  if (report.state === "ready") btnUsbModeUpdate.click();
  else btnUsbModeFactory.click();
  renderBoardBanner();
  updateUsbFlashButton();
}
usbPortSelect.addEventListener("change", () => {
  updateUsbFlashButton();
  checkBoard(false);
});
document.getElementById("btn-check-board").addEventListener("click", () => checkBoard(true));

// After a first installation the window goes to the Wi-Fi tab and waits for the freshly installed dongle to show up
// among the ports, to select it. `installNext`: null, "waiting" or "found".
let installNext = null;
function renderInstallNext() {
  const note = document.getElementById("wifi-install-next");
  if (!note) return;
  note.classList.toggle("hidden", !installNext);
  if (!installNext) return;
  const next = { waiting: "installWaitingKey", stuck: "installStuck", found: "installPhoneHint", choose: "installChoose" }[installNext];
  note.textContent = `${t("installDoneNext")} ${t(next)}`;
}
// While the freshly installed dongle has not come back, there is nothing to send the Wi-Fi to.
function updateWifiSendButton() {
  const sendButton = document.getElementById("btn-send-wifi");
  const setPassButton = document.getElementById("btn-set-otapass");
  const portSelect = document.getElementById("wifi-port-select");
  const hasPort = Boolean(portSelect && portSelect.value);
  if (sendButton && !isWifiConfigInProgress) {
    sendButton.disabled = ["waiting", "stuck", "choose"].includes(installNext) || !hasPort;
  }
  if (setPassButton) {
    setPassButton.disabled = !hasPort;
  }
}
let installNextTimer = null;
let installFlashedPort = "";
let installDonglesBefore = [];
function startWifiAfterInstall(flashedPort) {
  clearTimeout(installNextTimer);
  installFlashedPort = flashedPort;
  document.querySelector('[data-tab="tab-wifi"]').click();
  // Flashed through a serial adapter (the board's UART port): the port stays the same, the Wi-Fi goes through it.
  const flashed = (detectedPorts || []).find((p) => p.port_name === flashedPort);
  if (flashed && !flashed.is_espressif) {
    wifiPortSelect.value = flashedPort;
    installNext = "found";
    renderInstallNext();
    updateWifiSendButton();
    document.getElementById("wifi-ssid").focus();
    return;
  }
  installNext = "waiting";
  updateWifiSendButton();
  // A board flashed while its BOOT button was held stays in flashing mode: say what to do when it does not come back.
  clearTimeout(installNextTimer);
  installNextTimer = setTimeout(() => {
    if (installNext === "waiting") {
      installNext = "stuck";
      renderInstallNext();
    }
  }, 12000);
  renderInstallNext();
  selectInstalledDongle();
}
// Choosing a port by hand ends the wait: the user knows which board to talk to.
document.getElementById("wifi-port-select").addEventListener("change", () => {
  if (["waiting", "stuck", "choose"].includes(installNext)) {
    clearTimeout(installNextTimer);
    installNext = null;
    renderInstallNext();
  }
  updateWifiSendButton();
});
// Selects, in the Wi-Fi tab, the port of the dongle that was just installed, once it is there. With several dongles
// plugged in: the one on the port that was flashed, else the only one that was not there before; when that cannot
// be told, the user chooses.
function selectInstalledDongle() {
  if (installNext !== "waiting" && installNext !== "stuck") return;
  const dongles = (detectedPorts || []).filter((p) => p.is_open_firenet);
  if (dongles.length === 0) return;
  const fresh = dongles.filter((p) => !installDonglesBefore.includes(p.port_name));
  const found =
    dongles.find((p) => p.port_name === installFlashedPort) ||
    (fresh.length === 1 ? fresh[0] : null) ||
    (dongles.length === 1 ? dongles[0] : null);
  clearTimeout(installNextTimer);
  if (!found) {
    installNext = "choose";
    renderInstallNext();
    updateWifiSendButton();
    return;
  }
  wifiPortSelect.value = found.port_name;
  installNext = "found";
  renderInstallNext();
  updateWifiSendButton();
  document.getElementById("wifi-ssid").focus();
}

// Dialog "a board was plugged in over USB": shown once for each board the installer recognised, unless the user is
// already on the USB tab or busy. "Later" closes it; nothing is switched without the user.
let boardModalSeen = "";
let boardGoneAt = 0;
// The dongle restarts after its Wi-Fi was sent: until then, one that comes back is not a new one.
let dongleRestartsUntil = 0;
function renderBoardBanner() {
  const modal = document.getElementById("board-modal");
  if (!modal) return;
  const report = lastBoardReport;
  const ready = report === "running" || (report && report.state === "ready");
  const fresh = report && (report.state === "blank" || report.state === "other_layout");
  const key = usbPortSelect.value && (ready || fresh) ? `${usbPortSelect.value}|${ready ? "ready" : "fresh"}` : "";
  if (!key) {
    if (!boardGoneAt) boardGoneAt = Date.now();
    modal.classList.add("hidden");
    return;
  }
  // Unplugged then plugged in again: it is announced again. A dongle that only restarted (after its Wi-Fi was
  // sent, for instance) comes back within seconds and is not.
  if (boardGoneAt && Date.now() - boardGoneAt > 10000) boardModalSeen = "";
  boardGoneAt = 0;
  if (ready && Date.now() < dongleRestartsUntil) boardModalSeen = key;
  const onUsbTab = document.getElementById("tab-usb").classList.contains("active");
  const busy = isUsbFlashingInProgress || isWifiConfigInProgress || isOtaInProgress || installNext;
  if (!modal.classList.contains("hidden")) {
    // Already open: keep its texts in the current language.
  } else if (key === boardModalSeen || onUsbTab || busy) {
    if (onUsbTab || busy) boardModalSeen = key; // seen on the tab itself, or the user is already dealing with it
    return;
  }
  boardModalSeen = key;
  document.getElementById("board-modal-title").textContent = t("boardModalTitle");
  // The port is named: with several boards plugged in, it tells which one this is about.
  const sentence = t(ready ? "bannerBoardReady" : "bannerBoardNew").replace(/\.\s*$/, "");
  const psramNote = report && report.psram && report.psram_bytes ? ` · ${t("psramDetected").replace("{mb}", Math.round(report.psram_bytes / 1048576))}` : "";
  document.getElementById("board-modal-text").textContent = `${sentence} (${usbPortSelect.value}${psramNote}).`;
  const go = document.getElementById("board-modal-go");
  go.textContent = t(ready ? "btnBannerUpdate" : "btnBannerInstall");
  go.onclick = () => {
    modal.classList.add("hidden");
    document.querySelector('[data-tab="tab-usb"]').click();
  };
  modal.classList.remove("hidden");
}
document.getElementById("board-modal-later").addEventListener("click", () => {
  document.getElementById("board-modal").classList.add("hidden");
});

// A board plugged in or removed while the window is open: the list of ports is read again (listing does not
// touch the devices).
let knownPorts = "";
let knownPortNames = null;
setInterval(async () => {
  if (isUsbFlashingInProgress || isWifiConfigInProgress || lastBoardReport === "checking") return;
  try {
    const ports = await invoke("list_serial_ports", { lang: getLang() });
    const names = ports.map((p) => p.port_name + "|" + p.description).join(",");
    if (knownPorts !== "" && names !== knownPorts) {
      // One dongle plugged in while nothing is going on: it is selected, and the dialog names its port. With
      // several at once, or in the middle of something, the choice stays where the user left it.
      const plugged = ports.filter((p) => (p.is_espressif || p.is_open_firenet) && !knownPortNames.includes(p.port_name));
      const idle = !isOtaInProgress && !installNext && confirmModal.classList.contains("hidden");
      refreshPorts(plugged.length === 1 && idle ? plugged[0].port_name : undefined);
    }
    knownPorts = names;
    knownPortNames = ports.map((p) => p.port_name);
  } catch (err) {
    /* the next round will try again */
  }
}, 3000);

// Confirmation Modal Elements (Partagé USB & OTA)
const confirmModal = document.getElementById("confirm-modal");
const modalIcon = document.getElementById("modal-icon");
const modalTitle = document.getElementById("modal-title");
const modalDesc = document.getElementById("modal-desc");
const modalTargetLabel = document.getElementById("modal-target-label");
const modalTargetVal = document.getElementById("modal-target-val");
const modalTargetFirmware = document.getElementById("modal-target-firmware");
const modalWarningText = document.getElementById("modal-warning-text");
const modalBtnCancel = document.getElementById("modal-btn-cancel");
const modalBtnConfirm = document.getElementById("modal-btn-confirm");
const modalConfirmIcon = document.getElementById("modal-confirm-icon");
const modalConfirmLabel = document.getElementById("modal-confirm-label");

let currentConfirmAction = null;

function openConfirmModal({
  iconName = "zap",
  titleKey = "modalConfirmTitle",
  descKey = "modalConfirmDesc",
  targetLabelKey = "modalTargetPort",
  targetValue = "-",
  firmwareValue = "-",
  warningKey = "modalConfirmWarning",
  confirmIconName = "zap",
  confirmLabelKey = "modalBtnConfirm",
  onConfirm = null,
}) {
  currentConfirmAction = onConfirm;
  if (modalIcon) modalIcon.innerHTML = icon(iconName);
  if (modalTitle) {
    modalTitle.setAttribute("data-i18n", titleKey);
    modalTitle.textContent = t(titleKey);
  }
  if (modalDesc) {
    modalDesc.setAttribute("data-i18n", descKey);
    modalDesc.textContent = t(descKey);
  }
  if (modalTargetLabel) {
    modalTargetLabel.setAttribute("data-i18n", targetLabelKey);
    modalTargetLabel.textContent = t(targetLabelKey);
  }
  if (modalTargetVal) modalTargetVal.textContent = targetValue;
  if (modalTargetFirmware) modalTargetFirmware.textContent = firmwareValue;
  if (modalWarningText) {
    modalWarningText.setAttribute("data-i18n", warningKey);
    modalWarningText.textContent = t(warningKey);
  }
  if (modalConfirmIcon) modalConfirmIcon.innerHTML = icon(confirmIconName);
  if (modalConfirmLabel) {
    modalConfirmLabel.setAttribute("data-i18n", confirmLabelKey);
    modalConfirmLabel.textContent = t(confirmLabelKey);
  }
  confirmModal.classList.remove("hidden");
}

if (modalBtnCancel) {
  modalBtnCancel.addEventListener("click", () => {
    confirmModal.classList.add("hidden");
    currentConfirmAction = null;
  });
}

if (modalBtnConfirm) {
  modalBtnConfirm.addEventListener("click", () => {
    confirmModal.classList.add("hidden");
    if (typeof currentConfirmAction === "function") {
      const action = currentConfirmAction;
      currentConfirmAction = null;
      action();
    }
  });
}

if (confirmModal) {
  confirmModal.addEventListener("click", (e) => {
    if (e.target === confirmModal) {
      confirmModal.classList.add("hidden");
      currentConfirmAction = null;
    }
  });
}

// In-app information / alert modal replacing browser alerts
export function showInfoModal(message, options = {}) {
  return new Promise((resolve) => {
    const modal = document.getElementById("info-modal");
    if (!modal) {
      resolve();
      return;
    }
    const titleEl = document.getElementById("info-modal-title");
    const textEl = document.getElementById("info-modal-text");
    const iconEl = document.getElementById("info-modal-icon");
    const okBtn = document.getElementById("info-modal-ok");

    let type = options.type;
    const msgStr = String(message || "");
    if (!type) {
      const lower = msgStr.toLowerCase();
      if (
        msgStr.startsWith(t("alertErrorPrefix")) ||
        lower.includes("error") ||
        lower.includes("erreur") ||
        lower.includes("fehler") ||
        lower.includes("errore")
      ) {
        type = "error";
      } else if (
        lower.includes("enregistrés") ||
        lower.includes("saved") ||
        lower.includes("gespeichert") ||
        lower.includes("salvate") ||
        lower.includes("succès") ||
        lower.includes("success")
      ) {
        type = "success";
      } else {
        type = "info";
      }
    }

    let defaultTitle = t("modalTitleInfo");
    let iconName = "info";
    let iconClass = "icon-info";
    if (type === "error") {
      defaultTitle = t("modalTitleError");
      iconName = "alert-triangle";
      iconClass = "icon-error";
    } else if (type === "success") {
      defaultTitle = t("modalTitleSuccess");
      iconName = "check-circle";
      iconClass = "icon-success";
    }

    if (titleEl) {
      titleEl.textContent = options.title || defaultTitle;
    }
    if (textEl) {
      textEl.textContent = msgStr;
    }
    if (iconEl) {
      iconEl.className = `modal-icon ${iconClass}`;
      iconEl.innerHTML = icon(options.icon || iconName);
    }
    const actionBtn = document.getElementById("info-modal-action");
    if (actionBtn) {
      if (options.actionText && options.onAction) {
        actionBtn.textContent = options.actionText;
        actionBtn.classList.remove("hidden");
        actionBtn.onclick = (e) => {
          if (e) e.preventDefault();
          cleanup();
          options.onAction();
        };
        if (okBtn) {
          okBtn.className = "btn btn-secondary";
        }
      } else {
        actionBtn.classList.add("hidden");
        actionBtn.onclick = null;
        if (okBtn) {
          okBtn.className = "btn btn-primary";
        }
      }
    }

    if (okBtn) {
      okBtn.textContent = t("modalBtnOk");
    }

    modal.classList.remove("hidden");
    if (actionBtn && !actionBtn.classList.contains("hidden")) {
      actionBtn.focus();
    } else if (okBtn) {
      okBtn.focus();
    }

    const cleanup = () => {
      modal.classList.add("hidden");
      if (okBtn) okBtn.removeEventListener("click", onOk);
      if (actionBtn) actionBtn.onclick = null;
      document.removeEventListener("keydown", onKeyDown);
      resolve();
    };

    const onOk = (e) => {
      if (e) e.preventDefault();
      cleanup();
    };

    const onKeyDown = (e) => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        cleanup();
      }
    };

    if (okBtn) okBtn.addEventListener("click", onOk);
    document.addEventListener("keydown", onKeyDown);
  });
}

// Redirect any window.alert to the integrated modal
window.alert = (msg) => {
  showInfoModal(msg);
};

const wifiPortSelect = document.getElementById("wifi-port-select");
setupCustomSelect(otaReleaseSelect);
setupCustomSelect(usbPortSelect);
setupCustomSelect(usbReleaseSelect);
setupCustomSelect(wifiPortSelect);
const wifiSsid = document.getElementById("wifi-ssid");
const wifiPass = document.getElementById("wifi-pass");
const btnSendWifi = document.getElementById("btn-send-wifi");
const wifiStatusText = document.getElementById("wifi-status-text");

const releasesList = document.getElementById("releases-list");
const btnRefreshReleases = document.getElementById("btn-refresh-releases");

// État des opérations en cours
let isOtaInProgress = false;
let isWifiConfigInProgress = false;

function resetTransientUi() {
  if (!isOtaInProgress && otaProgressBox) {
    otaProgressBox.classList.add("hidden");
    if (otaProgressBar) otaProgressBar.style.width = "0%";
    if (otaStatusText) otaStatusText.textContent = "";
  }
  if (!isUsbFlashingInProgress && usbProgressBox) {
    usbProgressBox.classList.add("hidden");
    if (usbProgressBar) usbProgressBar.style.width = "0%";
    if (usbStatusText) usbStatusText.textContent = "";
  }
  if (!isWifiConfigInProgress && wifiStatusText) {
    wifiStatusText.textContent = "";
  }
}

// Banner "a newer version of the installer is available": filled once GitHub has answered, and again when the
// language changes.
let installerUpdate = null;
let installerVersion = "";
function renderUpdateBanner() {
  const banner = document.getElementById("update-banner");
  if (!banner) return;
  banner.classList.toggle("hidden", !installerUpdate);
  if (!installerUpdate) return;
  document.getElementById("update-banner-text").textContent = t("updateAvailable")
    .replace("{latest}", installerUpdate.version)
    .replace("{current}", installerVersion);
  const button = document.getElementById("update-banner-btn");
  button.textContent = t("btnGetUpdate");
  button.onclick = () => invoke("open_browser_url", { url: installerUpdate.url, lang: getLang() }).catch(() => {});
}

function updateDynamicButtons() {
  renderUpdateBanner();
  renderInstallNext();
  showBoardReport();
  renderBoardBanner();
  const scanLabel = btnScan ? btnScan.querySelector(".btn-label") : null;
  if (scanLabel) scanLabel.textContent = t("btnScan");
  const portsLabel = btnRefreshPorts ? btnRefreshPorts.querySelector(".btn-label") : null;
  if (portsLabel) portsLabel.textContent = t("btnRefreshPorts");
  const releasesLabel = btnRefreshReleases ? btnRefreshReleases.querySelector(".btn-label") : null;
  if (releasesLabel) releasesLabel.textContent = t("btnRefreshReleases");
  const retryLabel = emptyBtnRetry ? emptyBtnRetry.querySelector(".btn-label") : null;
  if (retryLabel) retryLabel.textContent = t("emptyBtnRetryScan");
  [otaReleaseSelect, usbPortSelect, usbReleaseSelect, wifiPortSelect].forEach((s) => s?._customSelectSync?.());
}

// Language selector dropdown with vector flags
function initLanguageDropdown() {
  const dropdown = document.getElementById("lang-dropdown");
  const btn = document.getElementById("lang-btn");
  const menu = document.getElementById("lang-menu");
  if (!dropdown || !btn || !menu) return;

  // Populate menu flag SVGs
  menu.querySelectorAll("[data-flag]").forEach((el) => {
    const lang = el.getAttribute("data-flag");
    el.innerHTML = flag(lang, `menu-${lang}`);
  });

  const closeDropdown = () => {
    dropdown.classList.remove("open");
    menu.classList.add("hidden");
    btn.setAttribute("aria-expanded", "false");
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = dropdown.classList.toggle("open");
    menu.classList.toggle("hidden", !isOpen);
    btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
  });

  menu.querySelectorAll(".lang-dropdown-item").forEach((item) => {
    const selectItem = () => {
      const lang = item.getAttribute("data-lang");
      if (lang) {
        setLanguage(lang, () => {
          updateDynamicButtons();
          renderDevices(discoveredDevices);
          renderReleasesList(availableReleases);
          populateReleaseDropdowns(availableReleases);
        });
      }
      closeDropdown();
    };

    item.addEventListener("click", (e) => {
      e.stopPropagation();
      selectItem();
    });

    item.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        selectItem();
      }
    });
  });

  document.addEventListener("click", (e) => {
    if (!dropdown.contains(e.target)) {
      closeDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && dropdown.classList.contains("open")) {
      closeDropdown();
      btn.focus();
    }
  });
}
initLanguageDropdown();

// 1. Tab Switching
tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    tabs.forEach((t) => t.classList.remove("active"));
    tabPanes.forEach((p) => p.classList.remove("active"));
    tab.classList.add("active");
    const targetId = tab.getAttribute("data-tab");
    const targetPane = document.getElementById(targetId);
    if (targetPane) targetPane.classList.add("active");
    resetTransientUi();
    renderBoardBanner();
  });
});

// 2. Scan Network
let isScanning = false;

async function runScan() {
  if (isScanning) return;
  isScanning = true;

  btnScan.disabled = true;
  if (emptyBtnRetry) emptyBtnRetry.disabled = true;
  btnScan.innerHTML = `<span class="btn-icon">${icon("refresh-cw")}</span> <span class="btn-label" data-i18n="btnScan">${t("btnScan")}</span>`;
  scanLoading.classList.remove("hidden");
  emptyDevices.classList.add("hidden");
  devicesContainer.innerHTML = "";

  try {
    discoveredDevices = await invoke("scan_network", { lang: getLang() });
    renderDevices(discoveredDevices);
    // Pre-fill the OTA IP field with the detected stove, but don't clobber
    // anything the user already typed in there themselves.
    if (discoveredDevices.length > 0 && !otaIpInput.value.trim()) {
      otaIpInput.value = discoveredDevices[0].ip;
      refreshOtaPasswordField();
    }
  } catch (err) {
    console.error("Erreur lors du scan réseau :", err);
    emptyDevices.classList.remove("hidden");
  } finally {
    scanLoading.classList.add("hidden");
    btnScan.disabled = false;
    if (emptyBtnRetry) emptyBtnRetry.disabled = false;
    btnScan.innerHTML = `<span class="btn-icon">${icon("refresh-cw")}</span> <span class="btn-label" data-i18n="btnScan">${t("btnScan")}</span>`;
    isScanning = false;
  }
}

function renderDevices(devices) {
  devicesContainer.innerHTML = "";
  if (!devices || devices.length === 0) {
    emptyDevices.classList.remove("hidden");
    footerDongleSummary.textContent = t("footerNoStove");
    return;
  }

  emptyDevices.classList.add("hidden");

  const d = devices[0]; // Exactement 1 poêle ciblé
  const modelName = d.stove_model || t("stoveModelDefault");
  footerDongleSummary.textContent = `${t("footerStoveActive")} ${modelName} (${d.ip})`;

  // Formatage du statut
  let displayState = d.stove_state;
  if (!displayState || displayState === "--" || displayState === "En veille / Connecté") {
    displayState = t("stoveStandby");
  }

  let displayVersion = d.firmware_version;
  if (!displayVersion || displayVersion.trim() === "" || displayVersion.toLowerCase() === "inconnue" || displayVersion.toLowerCase() === "unknown") {
    displayVersion = t("versionUnknown");
  } else if (!displayVersion.startsWith("v") && !displayVersion.startsWith("V")) {
    displayVersion = `v${displayVersion}`;
  }

  const card = document.createElement("div");
  card.className = "single-stove-card";

  card.innerHTML = `
    <div class="stove-card-header">
      <div class="stove-title-row">
        <span class="stove-flame-icon">${icon("flame")}</span>
        <div>
          <h2 class="stove-model-title">${modelName}</h2>
          <span class="stove-network-name">${d.hostname || "open-firenet.local"}</span>
        </div>
      </div>
      <span class="stove-status-badge">
        <span class="badge-dot"></span>
        ${displayState}
      </span>
    </div>

    <div class="stove-info-grid">
      <div class="info-tile">
        <span class="info-label">${t("labelIp")}</span>
        <a href="http://${d.ip}/" target="_blank" class="info-value info-link" title="http://${d.ip}/">
          ${d.ip} <span class="external-icon">${icon("external-link")}</span>
        </a>
      </div>

      <div class="info-tile">
        <span class="info-label">${t("labelHostname")}</span>
        <a href="http://${d.hostname || "open-firenet.local"}/" target="_blank" class="info-value info-link" title="http://${d.hostname || "open-firenet.local"}/">
          ${d.hostname || "open-firenet.local"} <span class="external-icon">${icon("external-link")}</span>
        </a>
      </div>

      <div class="info-tile">
        <span class="info-label">${t("labelFirmware")}</span>
        <span class="info-value version-tag">${displayVersion}</span>
      </div>

      <div class="info-tile">
        <span class="info-label">${t("labelWifiSignal")}</span>
        <span class="info-value signal-value">
          <span class="wifi-icon">${icon("wifi")}</span> ${d.wifi_rssi || "-62 dBm"}
        </span>
      </div>
    </div>

    <div class="stove-actions-row">
      <button class="btn btn-primary btn-lg btn-open-web" data-ip="${d.ip}">
        <span class="btn-icon">${icon("globe")}</span> ${t("btnOpenWeb")}
      </button>
      <button class="btn btn-secondary btn-lg btn-update-this" data-ip="${d.ip}">
        <span class="btn-icon">${icon("radio")}</span> ${t("btnUpdateOta")}
      </button>
    </div>
  `;

  devicesContainer.appendChild(card);

  // Événements boutons de la carte
  card.querySelector(".btn-update-this").addEventListener("click", () => {
    otaIpInput.value = d.ip;
    refreshOtaPasswordField();
    document.querySelector('[data-tab="tab-ota"]').click();
  });

  card.querySelector(".btn-open-web").addEventListener("click", async () => {
    const url = `http://${d.ip}/`;
    try {
      await invoke("open_browser_url", { url, lang: getLang() });
    } catch (err) {
      window.open(url, "_blank");
    }
  });
}

// Handlers empty-state
if (emptyBtnRetry) {
  emptyBtnRetry.addEventListener("click", runScan);
}
if (emptyBtnWifi) {
  emptyBtnWifi.addEventListener("click", () => {
    document.querySelector('[data-tab="tab-wifi"]').click();
  });
}

// 3. GitHub Releases
async function loadReleases() {
  btnRefreshReleases.disabled = true;
  btnRefreshReleases.innerHTML = `<span class="spinner-btn"></span> <span class="btn-label" data-i18n="checkingReleases">${t("checkingReleases")}</span>`;
  releasesList.innerHTML = `
    <div class="card loading-card">
      <h3>${t("checkingReleases")}</h3>
      <p>${t("checkingReleasesDesc")}</p>
      <div class="indeterminate-progress-bar">
        <div class="indeterminate-progress-fill"></div>
      </div>
    </div>
  `;

  try {
    availableReleases = await invoke("get_releases", { lang: getLang() });
    populateReleaseDropdowns(availableReleases);
    renderReleasesList(availableReleases);
  } catch (err) {
    console.error("Erreur récupération releases :", err);
    populateReleaseDropdowns([]);
    renderReleasesList([]);
  } finally {
    btnRefreshReleases.disabled = false;
    btnRefreshReleases.innerHTML = `<span class="btn-icon">${icon("refresh-cw")}</span> <span class="btn-label" data-i18n="btnRefreshReleases">${t("btnRefreshReleases")}</span>`;
  }
}

function formatReleaseOptionLabel(release) {
  const badgeText = release.prerelease ? t("badgePrerelease") : t("badgeStable");
  let name = (release.name || "").trim();
  // Strip redundant tag prefix at start of release name if present (e.g. "v4.9.1 - Buttons...")
  if (name.toLowerCase().startsWith(release.tag_name.toLowerCase())) {
    name = name.slice(release.tag_name.length).replace(/^[\s\-–:]+/, "").trim();
  }
  return name ? `${release.tag_name} (${badgeText}) - ${name}` : `${release.tag_name} (${badgeText})`;
}

function populateReleaseDropdowns(releases) {
  otaReleaseSelect.innerHTML = "";
  usbReleaseSelect.innerHTML = "";

  if (!releases || releases.length === 0) {
    const emptyOpt = document.createElement("option");
    emptyOpt.value = "";
    emptyOpt.textContent = t("noReleaseDesc");
    otaReleaseSelect.appendChild(emptyOpt);

    const emptyOptUsb = document.createElement("option");
    emptyOptUsb.value = "";
    emptyOptUsb.textContent = t("noReleaseDesc");
    usbReleaseSelect.appendChild(emptyOptUsb);
    return;
  }

  releases.forEach((r) => {
    const label = formatReleaseOptionLabel(r);
    const optOta = document.createElement("option");
    optOta.value = r.tag_name;
    optOta.textContent = label;
    otaReleaseSelect.appendChild(optOta);

    const optUsb = document.createElement("option");
    optUsb.value = r.tag_name;
    optUsb.textContent = label;
    usbReleaseSelect.appendChild(optUsb);
  });
  updatePsramWarning();
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return "";
  const k = 1024;
  const sizes = ["o", "Ko", "Mo", "Go"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
}

function getAssetIcon(name) {
  if (name.endsWith(".minisig")) return icon("lock");
  if (name.includes("factory") || name.includes("merged")) return icon("zap");
  if (name.includes("ota")) return icon("radio");
  if (name.includes("SHA256") || name.includes("sha256")) return icon("file-text");
  if (name.endsWith(".bin")) return icon("hard-drive");
  return icon("package");
}

function renderReleasesList(releases) {
  releasesList.innerHTML = "";
  if (!releases || releases.length === 0) {
    releasesList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">${icon("package")}</div>
        <h3>${t("noReleaseTitle")}</h3>
        <p>${t("noReleaseDesc")}</p>
      </div>
    `;
    return;
  }

  releases.forEach((r, index) => {
    const card = document.createElement("div");
    // Only the newest release shows its notes; the others are collapsed to keep the list short and smooth to scroll.
    card.className = index === 0 ? "release-card" : "release-card collapsed";

    const isPrerelease = r.prerelease;
    const badgeClass = isPrerelease ? "badge-prerelease" : "badge-stable";
    const badgeText = isPrerelease ? t("badgePrerelease") : t("badgeStable");
    const releaseTitle = r.name && r.name.trim() ? r.name : r.tag_name;
    // The tag is already shown in its own badge: drop it from the start of the title ("v3.2.0 - Foo" -> "Foo").
    const tagPrefix = new RegExp("^" + r.tag_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*[-–—:]?\\s*");
    const shortTitle = releaseTitle.replace(tagPrefix, "") || releaseTitle;
    const githubReleaseUrl = `https://github.com/openfirenet/open-firenet/releases/tag/${r.tag_name}`;

    const assetsHtml = (r.assets && r.assets.length > 0)
      ? `
        <div class="release-assets-section">
          <div class="release-assets-title">
            <span>${icon("folder-open")}</span> <span>${t("availableFiles")}</span>
          </div>
          <div class="release-assets-grid">
            ${r.assets.map((a) => `
              <a href="${a.browser_download_url}" class="asset-chip external-link" title="${a.name}">
                <span class="asset-icon">${getAssetIcon(a.name)}</span>
                <span class="asset-name">${a.name}</span>
                ${a.size ? `<span class="asset-size">(${formatBytes(a.size)})</span>` : ""}
                <span class="ext-icon">${icon("external-link")}</span>
              </a>
            `).join("")}
          </div>
        </div>
      `
      : "";

    const hasFactory = r.assets && r.assets.some(a => a.name.includes("factory") || a.name.includes("merged") || (a.name.endsWith(".bin") && !a.name.includes("ota")));
    const hasOta = r.assets && r.assets.some(a => a.name.includes("ota") || a.name.endsWith(".bin"));

    const actionsHtml = `
      <div class="release-actions-row">
        ${hasOta ? `
          <button class="btn btn-secondary btn-sm btn-quick-ota" data-tag="${r.tag_name}">
            <span class="btn-icon">${icon("radio")}</span> ${t("useForOta")}
          </button>
        ` : ""}
        ${hasFactory ? `
          <button class="btn btn-secondary btn-sm btn-quick-usb" data-tag="${r.tag_name}">
            <span class="btn-icon">${icon("zap")}</span> ${t("useForUsb")}
          </button>
        ` : ""}
      </div>
    `;

    card.innerHTML = `
      <div class="release-card-header">
        <div class="release-title-row">
          <span class="release-tag-badge">${r.tag_name}</span>
          <h3 class="release-title" title="${releaseTitle}">${shortTitle}</h3>
        </div>
        <div class="release-badges-row">
          <span class="release-type-badge ${badgeClass}">${badgeText}</span>
          <a href="${githubReleaseUrl}" class="github-link external-link" title="${t("viewOnGithub")}">
            GitHub <span class="ext-icon">${icon("external-link")}</span>
          </a>
          <span class="release-toggle" aria-hidden="true">${icon("chevron-down")}</span>
        </div>
      </div>

      <div class="release-body">
        ${renderMarkdown(r.body)}
      </div>

      ${assetsHtml}
      ${actionsHtml}
    `;

    releasesList.appendChild(card);

    // A click on the card header shows / hides the notes (the GitHub link keeps its own behaviour); the
    // header is also keyboard-operable.
    const header = card.querySelector(".release-card-header");
    header.setAttribute("role", "button");
    header.setAttribute("tabindex", "0");
    const syncToggle = () => {
      const collapsed = card.classList.contains("collapsed");
      header.setAttribute("aria-expanded", collapsed ? "false" : "true");
      header.title = collapsed ? t("showNotes") : t("hideNotes");
    };
    const toggleNotes = () => { card.classList.toggle("collapsed"); syncToggle(); };
    syncToggle();
    header.addEventListener("click", (e) => { if (!e.target.closest("a")) toggleNotes(); });
    header.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleNotes(); }
    });

    const btnOta = card.querySelector(".btn-quick-ota");
    if (btnOta) {
      btnOta.addEventListener("click", () => {
        selectOtaSource("release");
        otaReleaseSelect.value = r.tag_name;
        const otaTabBtn = document.querySelector('[data-tab="tab-ota"]');
        if (otaTabBtn) otaTabBtn.click();
      });
    }

    const btnUsb = card.querySelector(".btn-quick-usb");
    if (btnUsb) {
      btnUsb.addEventListener("click", () => {
        selectUsbSource("release");
        usbReleaseSelect.value = r.tag_name;
        const usbTabBtn = document.querySelector('[data-tab="tab-usb"]');
        if (usbTabBtn) usbTabBtn.click();
      });
    }
  });
}

function renderPorts(pluggedPort) {
  const keptUsbPort = usbPortSelect.value;
  const keptWifiPort = wifiPortSelect.value;
  usbPortSelect.innerHTML = "";
  wifiPortSelect.innerHTML = "";

  const allPorts = detectedPorts || [];
  const visiblePorts = showAllSerialPorts
    ? allPorts
    : allPorts.filter((p) => p.is_esp);

  if (visiblePorts.length === 0) {
    usbPortSelect.innerHTML = `<option value=''>${t("noPortDetected")}</option>`;
    wifiPortSelect.innerHTML = `<option value=''>${t("noPortDetected")}</option>`;
    checkBoard(false);
    updateUsbFlashButton();
    updateWifiSendButton();
    return;
  }

  visiblePorts.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p.port_name;
    opt.textContent = `${p.port_name} • ${p.description}`;
    usbPortSelect.appendChild(opt);

    const optWifi = document.createElement("option");
    optWifi.value = p.port_name;
    optWifi.textContent = `${p.port_name} • ${p.description}`;
    wifiPortSelect.appendChild(optWifi);
  });

  // A dongle that was just plugged in becomes the one the USB tab is about; otherwise the choice is kept.
  const usbPort = typeof pluggedPort === "string" ? pluggedPort : keptUsbPort;
  if (visiblePorts.some((p) => p.port_name === usbPort)) usbPortSelect.value = usbPort;
  if (visiblePorts.some((p) => p.port_name === keptWifiPort)) wifiPortSelect.value = keptWifiPort;
  checkBoard(false);
  updateUsbFlashButton();
  updateWifiSendButton();
  selectInstalledDongle();
}

async function refreshPorts(pluggedPort) {
  btnRefreshPorts.disabled = true;
  btnRefreshPorts.innerHTML = `<span class="spinner-btn"></span> <span class="btn-label" data-i18n="detectingPorts">${t("detectingPorts")}</span>`;
  usbPortSelect.innerHTML = `<option value=''>${t("detectingPorts")}</option>`;
  wifiPortSelect.innerHTML = `<option value=''>${t("detectingPorts")}</option>`;
  updateUsbFlashButton();
  updateWifiSendButton();

  try {
    detectedPorts = await invoke("list_serial_ports", { lang: getLang() });
    renderPorts(pluggedPort);
  } catch (err) {
    console.error("Erreur détection ports :", err);
    usbPortSelect.innerHTML = `<option value=''>${t("alertErrorPrefix")} USB</option>`;
    wifiPortSelect.innerHTML = `<option value=''>${t("alertErrorPrefix")} USB</option>`;
    updateUsbFlashButton();
    updateWifiSendButton();
  } finally {
    btnRefreshPorts.disabled = false;
    btnRefreshPorts.innerHTML = `<span class="btn-icon">${icon("refresh-cw")}</span> <span class="btn-label" data-i18n="btnRefreshPorts">${t("btnRefreshPorts")}</span>`;
  }
}

// Journal of what the installer did, saved as a file to attach to a report.
document.getElementById("btn-save-journal").addEventListener("click", async (event) => {
  event.preventDefault();
  try {
    const path = await invoke("save_journal");
    showInfoModal(t("journalSaved").replace("{path}", path), { type: "success" });
  } catch (err) {
    showInfoModal(`${t("journalError")} ${err}`, { type: "error" });
  }
});

// 5. Actions
btnScan.addEventListener("click", runScan);
btnRefreshPorts.addEventListener("click", refreshPorts);
btnRefreshReleases.addEventListener("click", loadReleases);

btnUseDetectedIp.addEventListener("click", () => {
  if (discoveredDevices.length > 0) {
    otaIpInput.value = discoveredDevices[0].ip;
    refreshOtaPasswordField();
  } else {
    showInfoModal(t("alertNoStoveDetected"), { type: "info" });
  }
});

async function doOtaUpdate() {
  const ip = otaIpInput.value.trim();
  const tag = otaSource === "release" ? otaReleaseSelect.value : null;
  const localFile = otaSource === "file" ? otaLocalFilePath : null;

  isOtaInProgress = true;
  btnStartOta.disabled = true;
  otaProgressBox.classList.remove("hidden");
  otaProgressBar.style.width = "5%";
  otaStatusText.textContent = t("statusOtaSending");
  otaProgressBox.scrollIntoView({ behavior: "smooth", block: "nearest" });

  try {
    await invoke("update_ota_device", {
      ip,
      releaseTag: tag || null,
      customFile: localFile,
      lang: getLang(),
      password: document.getElementById("ota-password").value || null,
    });
    otaProgressBar.style.width = "100%";
    otaStatusText.innerHTML = `<span class="icon-success">${icon("check-circle")}</span> ${t("statusOtaOnline")}`;
    setTimeout(() => {
      showInfoModal(t("otaSuccessOnline"), { type: "success" });
      runScan();
    }, 400);
  } catch (err) {
    console.error("Erreur OTA :", err);
    otaStatusText.textContent = `${t("alertErrorPrefix")} ${err}`;
    const errStr = String(err || "");
    const isSlotSmall = errStr.includes("1310720") ||
      errStr.includes("Première installation") ||
      errStr.includes("First installation") ||
      errStr.includes("Erstinstallation") ||
      errStr.includes("Prima installazione");

    const modalOptions = { type: "error" };
    if (isSlotSmall) {
      modalOptions.actionText = t("btnGoFirstInstall");
      modalOptions.onAction = () => {
        selectedUsbMode = "factory";
        if (btnUsbModeFactory && btnUsbModeUpdate) {
          btnUsbModeFactory.classList.add("active");
          btnUsbModeUpdate.classList.remove("active");
        }
        if (tag && usbReleaseSelect) {
          selectUsbSource("release");
          usbReleaseSelect.value = tag;
        }
        const usbTabBtn = document.querySelector('[data-tab="tab-usb"]');
        if (usbTabBtn) usbTabBtn.click();
      };
    }
    showInfoModal(`${t("alertErrorPrefix")} ${err}`, modalOptions);
    refreshOtaPasswordField();
  } finally {
    // Clear the picked file so a later attempt in "file" mode doesn't
    // silently reuse a stale path.
    otaLocalFilePath = null;
    const otaFileNameEl = document.getElementById("ota-file-name");
    if (otaFileNameEl) otaFileNameEl.textContent = "";
    isOtaInProgress = false;
    btnStartOta.disabled = false;
  }
}

btnStartOta.addEventListener("click", () => {
  const ip = otaIpInput.value.trim();
  if (!ip) {
    showInfoModal(t("alertFillIp"), { type: "info" });
    return;
  }
  const tag = otaSource === "release" ? otaReleaseSelect.value : null;
  const localFile = otaSource === "file" ? otaLocalFilePath : null;

  if (otaSource === "release" && !tag) {
    showInfoModal(t("alertSelectVersionOrFile"), { type: "info" });
    return;
  }
  if (otaSource === "file" && !localFile) {
    showInfoModal(t("alertSelectVersionOrFile"), { type: "info" });
    return;
  }

  const firmwareDisplay = otaSource === "file" ? basename(localFile) : `${tag} (OTA Update)`;

  openConfirmModal({
    iconName: "radio",
    titleKey: "modalOtaConfirmTitle",
    descKey: "modalOtaConfirmDesc",
    targetLabelKey: "modalTargetIp",
    targetValue: ip,
    firmwareValue: firmwareDisplay,
    warningKey: "modalOtaConfirmWarning",
    confirmIconName: "radio",
    confirmLabelKey: "modalOtaBtnConfirm",
    onConfirm: doOtaUpdate,
  });
});

document.getElementById("ota-file-browse").addEventListener("click", async () => {
  const selected = await openFileDialog({
    multiple: false,
    filters: [{ name: "Firmware", extensions: ["bin"] }],
  });
  if (selected) {
    otaLocalFilePath = selected;
    document.getElementById("ota-file-name").textContent = basename(selected);
    otaLocalFirmwareInfo = await inspectLocalFirmware(selected);
    updateLocalOtaFileStatus();
  }
});

// Flash USB avec boîte de dialogue de confirmation préalable
async function doUsbFlash() {
  const port = usbPortSelect.value;
  const tag = usbSource === "release" ? usbReleaseSelect.value : null;
  const localFile = usbSource === "file" ? usbLocalFilePath : null;

  isUsbFlashingInProgress = true;
  btnStartUsbFlash.disabled = true;
  usbProgressBox.classList.remove("hidden");
  usbProgressBar.style.width = "5%";
  usbStatusText.textContent = t("statusFlashingUsb");
  usbProgressBox.scrollIntoView({ behavior: "smooth", block: "nearest" });

  try {
    installDonglesBefore = (detectedPorts || []).filter((p) => p.is_open_firenet).map((p) => p.port_name);
    await invoke("flash_usb_device", {
      port,
      releaseTag: tag || null,
      customFile: localFile,
      mode: selectedUsbMode,
      psram: Boolean(lastBoardReport && lastBoardReport.psram),
      lang: getLang(),
    });
    usbProgressBar.style.width = "100%";
    usbStatusText.innerHTML = `<span class="icon-success">${icon("check-circle")}</span> ${t("statusFlashingSuccess")}`;
    if (selectedUsbMode === "factory") {
      // A first installation: the next step is the Wi-Fi. The board restarts and comes back under another port.
      startWifiAfterInstall(port);
    } else {
      setTimeout(() => {
        showInfoModal(t("statusFlashingSuccess"), { type: "success" });
      }, 400);
    }
  } catch (err) {
    console.error("Erreur Flash USB :", err);
    usbStatusText.textContent = `${t("alertErrorPrefix")} ${err}`;
    showInfoModal(`${t("alertErrorPrefix")} ${err}`, { type: "error" });
  } finally {
    // Clear the picked file so a later attempt in "file" mode doesn't
    // silently reuse a stale path.
    usbLocalFilePath = null;
    const usbFileNameEl = document.getElementById("usb-file-name");
    if (usbFileNameEl) usbFileNameEl.textContent = "";
    isUsbFlashingInProgress = false;
    updateUsbFlashButton();
  }
}

btnStartUsbFlash.addEventListener("click", () => {
  const port = usbPortSelect.value;
  if (!port) {
    showInfoModal(t("alertSelectPort"), { type: "info" });
    return;
  }

  const tag = usbSource === "release" ? usbReleaseSelect.value : null;
  const localFile = usbSource === "file" ? usbLocalFilePath : null;

  if (usbSource === "release" && !tag) {
    showInfoModal(t("alertSelectVersionOrFile"), { type: "info" });
    return;
  }
  if (usbSource === "file" && !localFile) {
    showInfoModal(t("alertSelectVersionOrFile"), { type: "info" });
    return;
  }

  const modeLabel = selectedUsbMode === "factory" ? t("usbModeFactoryTitle") : t("usbModeUpdateTitle");
  const isPsram = Boolean(lastBoardReport && typeof lastBoardReport === "object" && lastBoardReport.psram);
  let warningKey = selectedUsbMode === "factory" ? "modalConfirmWarningFactory" : "modalConfirmWarning";
  let firmwareDisplay = "";
  if (usbSource === "file") {
    const fileHasPsram = usbLocalFirmwareInfo && usbLocalFirmwareInfo.has_psram;
    const filePsramNote = fileHasPsram ? " · PSRAM" : "";
    firmwareDisplay = `${basename(localFile)} (${modeLabel}${filePsramNote})`;
    if (usbLocalFirmwareInfo && !usbLocalFirmwareInfo.is_valid) {
      warningKey = "localFileInvalid";
    } else if (isPsram && !fileHasPsram) {
      warningKey = "localFileNoPsram";
    } else if (!isPsram && fileHasPsram) {
      warningKey = "localFileRequiresPsram";
    }
  } else {
    const rel = (availableReleases || []).find((r) => r.tag_name === tag);
    const relHasPsram = hasPsramAsset(rel, selectedUsbMode);
    const psramNote = isPsram ? (relHasPsram ? " · PSRAM" : "") : "";
    firmwareDisplay = `${tag} (${modeLabel}${psramNote})`;
    if (isPsram && !relHasPsram) {
      warningKey = "releaseNoPsramWarning";
    }
  }
  const portDisplay = isPsram && lastBoardReport.psram_bytes
    ? `${port} (${t("psramDetected").replace("{mb}", Math.round(lastBoardReport.psram_bytes / 1048576))})`
    : port;

  openConfirmModal({
    iconName: "zap",
    titleKey: "modalConfirmTitle",
    descKey: "modalConfirmDesc",
    targetLabelKey: "modalTargetPort",
    targetValue: portDisplay,
    firmwareValue: firmwareDisplay,
    warningKey: warningKey,
    confirmIconName: "zap",
    confirmLabelKey: "modalBtnConfirm",
    onConfirm: doUsbFlash,
  });
});

document.getElementById("usb-file-browse").addEventListener("click", async () => {
  const selected = await openFileDialog({
    multiple: false,
    filters: [{ name: "Firmware", extensions: ["bin"] }],
  });
  if (selected) {
    usbLocalFilePath = selected;
    document.getElementById("usb-file-name").textContent = basename(selected);
    usbLocalFirmwareInfo = await inspectLocalFirmware(selected);
    updateLocalUsbFileStatus();
    updateUsbFlashButton();
  }
});

btnSendWifi.addEventListener("click", async () => {
  const port = wifiPortSelect.value;
  const ssid = wifiSsid.value.trim();
  const pass = wifiPass.value;

  if (!port) {
    showInfoModal(t("alertSelectWifiPort"), { type: "info" });
    return;
  }
  if (!ssid) {
    showInfoModal(t("alertFillSsid"), { type: "info" });
    return;
  }
  // The chip's own port means the board sits in its flashing mode: no firmware is running to take the Wi-Fi.
  const wifiPortInfo = (detectedPorts || []).find((p) => p.port_name === port);
  if (wifiPortInfo && wifiPortInfo.is_espressif) {
    wifiStatusText.textContent = t("wifiBoardInFlashMode");
    return;
  }

  isWifiConfigInProgress = true;
  updateWifiSendButton();
  wifiStatusText.textContent = t("statusSearching");

  try {
    await invoke("configure_wifi", { port, ssid, password: pass, lang: getLang() });
    const successMsg = t("wifiConfigSuccess", { ssid });
    wifiStatusText.textContent = successMsg;
    dongleRestartsUntil = Date.now() + 60000;
    installNext = null; // the step after a first installation is done
    renderInstallNext();
    updateWifiSendButton();
    showInfoModal(successMsg, { type: "success" });
  } catch (err) {
    console.error("Erreur Wi-Fi :", err);
    wifiStatusText.textContent = `${t("alertErrorPrefix")} ${err}`;
    showInfoModal(`${t("alertErrorPrefix")} ${err}`, { type: "error" });
  } finally {
    isWifiConfigInProgress = false;
    updateWifiSendButton();
  }
});

// Écoute des événements en direct émis par Tauri
// --- Recording of a heating cycle ------------------------------------------------------------------------------
const recordIp = document.getElementById("record-ip");
const recordStatus = document.getElementById("record-status");
const recordLog = document.getElementById("record-log");
const btnRecordStart = document.getElementById("btn-record-start");
const btnRecordStop = document.getElementById("btn-record-stop");
const btnRecordNote = document.getElementById("btn-record-note");
const recordNote = document.getElementById("record-note");
function setRecording(running) {
  btnRecordStart.disabled = running;
  btnRecordStop.disabled = !running;
  btnRecordNote.disabled = !running;
  recordNote.disabled = !running;
  recordIp.disabled = running;
}
btnRecordStart.addEventListener("click", async () => {
  const ip = recordIp.value.trim() || otaIpInput.value.trim();
  if (!ip) {
    recordStatus.textContent = t("recordNeedIp");
    return;
  }
  recordIp.value = ip;
  recordLog.textContent = "";
  btnRecordSend.classList.add("hidden");
  try {
    const file = await invoke("start_recording", {
      ip,
      minutes: parseInt(document.getElementById("record-minutes").value, 10) || 120,
      password: document.getElementById("record-password").value || null,
      lang: getLang(),
    });
    recordStatus.textContent = t("recordRunning").replace("{file}", file);
    setRecording(true);
  } catch (err) {
    recordStatus.textContent = `${t("alertErrorPrefix")} ${err}`;
  }
});
btnRecordStop.addEventListener("click", () => invoke("stop_recording"));
function sendRecordNote() {
  const note = recordNote.value.trim();
  if (!note) return;
  invoke("add_recording_note", { note });
  recordNote.value = "";
}
btnRecordNote.addEventListener("click", sendRecordNote);
recordNote.addEventListener("keydown", (event) => {
  if (event.key === "Enter") sendRecordNote();
});
listen("record-line", (event) => {
  // The samples of the analog values go to the file only: the window shows changes and notes.
  if (String(event.payload).includes(" ANALOG ")) return;
  recordLog.textContent += event.payload + "\n";
  recordLog.scrollTop = recordLog.scrollHeight;
});
const btnRecordSend = document.getElementById("btn-record-send");
btnRecordSend.addEventListener("click", () =>
  invoke("open_browser_url", { url: "https://github.com/openfirenet/open-firenet/issues/new?template=heating_cycle.yml", lang: getLang() }).catch(() => {})
);
listen("record-done", (event) => {
  setRecording(false);
  btnRecordSend.classList.remove("hidden");
  recordStatus.textContent = t("recordDone").replace("{changes}", event.payload.changes).replace("{file}", event.payload.file);
});
listen("record-error", (event) => {
  setRecording(false);
  recordStatus.textContent = `${t("alertErrorPrefix")} ${event.payload}`;
});

listen("flash-status", (event) => {
  if (usbStatusText) usbStatusText.textContent = event.payload;
});

listen("flash-progress", (event) => {
  const payload = event.payload;
  if (!payload) return;
  const percent = typeof payload === "object" ? payload.percent : payload;
  const message = typeof payload === "object" ? payload.message : null;
  if (typeof percent === "number") {
    usbProgressBox.classList.remove("hidden");
    usbProgressBar.style.width = `${percent}%`;
  }
  if (message && usbStatusText) {
    usbStatusText.textContent = message;
  }
});

listen("ota-status", (event) => {
  if (otaStatusText) otaStatusText.textContent = event.payload;
});

listen("ota-progress", (event) => {
  const payload = event.payload;
  if (!payload) return;
  const percent = typeof payload === "object" ? payload.percent : payload;
  const message = typeof payload === "object" ? payload.message : null;
  if (typeof percent === "number") {
    otaProgressBox.classList.remove("hidden");
    otaProgressBar.style.width = `${percent}%`;
  }
  if (message && otaStatusText) {
    otaStatusText.textContent = message;
  }
});

// Intercepter tous les liens externes pour les ouvrir dans le navigateur par défaut de l'utilisateur
document.addEventListener("click", async (e) => {
  const link = e.target.closest("a");
  if (link && link.href) {
    const url = link.href;
    if (url.startsWith("http://") || url.startsWith("https://")) {
      e.preventDefault();
      try {
        await invoke("open_browser_url", { url, lang: getLang() });
      } catch (err) {
        console.error("Erreur ouverture navigateur natif :", err);
        window.open(url, "_blank");
      }
    }
  }
});

// Initialisation au démarrage
window.addEventListener("DOMContentLoaded", () => {
  // Appliquer la langue détectée ou sauvegardée
  setLanguage(getLang());
  updateDynamicButtons();

  // Tell when a newer version of the installer is published (silent without a network).
  invoke("check_installer_update", { lang: getLang() })
    .then((update) => {
      installerUpdate = update || null;
      renderUpdateBanner();
    })
    .catch(() => {});

  // Afficher la version de l'application
  invoke("get_app_version")
    .then((ver) => {
      const appVersionEl = document.getElementById("app-version");
      if (appVersionEl && ver) {
        appVersionEl.textContent = `v${ver}`;
      }
      installerVersion = ver || "";
      renderUpdateBanner();
    })
    .catch((err) => {
      console.warn("Version de l'application non disponible :", err);
    });

  // Lancement des scans asynchrones
  updateUsbFlashButton();
  updateWifiSendButton();
  runScan();
  refreshPorts();
  loadReleases();
});


// Update password of the dongle: set or removed over USB only (the dongle refuses it over the network).
document.getElementById("btn-set-otapass")?.addEventListener("click", async () => {
  const status = document.getElementById("otapass-status-text");
  const port = wifiPortSelect.value;
  if (!port) {
    status.textContent = `${t("alertErrorPrefix")} USB`;
    showInfoModal(t("alertSelectWifiPort"), { type: "info" });
    return;
  }
  status.textContent = t("statusSearching");
  try {
    const res = await invoke("set_ota_password", { port, password: document.getElementById("ota-newpass").value, lang: getLang() });
    status.textContent = res;
    document.getElementById("ota-newpass").value = "";
    showInfoModal(res, { type: "success" });
  } catch (err) {
    status.textContent = `${t("alertErrorPrefix")} ${err}`;
    showInfoModal(`${t("alertErrorPrefix")} ${err}`, { type: "error" });
  }
});
